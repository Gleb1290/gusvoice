import { has, Permission } from '@gusvoice/shared';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../auth.js';
import { db } from '../db/index.js';
import { memberChanged } from '../memberEvents.js';
import { bans, federationLinks, instanceBans, invites, memberRoles, serverFederationExclusions, serverMembers, servers, users } from '../db/schema.js';
import { banActive, inviteRefusalForGuest } from '../federation/guestRules.js';
import { announceMembership } from '../federation/guestMembership.js';
import { FED_ERRORS, FED_MEMBERSHIP_STATES, type InviteScopeView } from '@gusvoice/shared';
import { env } from '../env.js';
import { listLinks } from '../federation/links.js';
import { linkDisplayNames } from '../federation/linkRules.js';
import { readInstanceMeta } from '../federation/instanceMeta.js';
import { getMemberContext } from '../permissions.js';
import { publishToServer } from '../realtime.js';
import { serializeInvite } from '../serialize.js';
import { inviteCode } from '../util.js';
import { buildBootstrap } from './servers.js';
import { inviteLockRemaining, recordInviteFailure } from '../inviteGuard.js';
import { clientIp } from '../authGuard.js';
import { isInviteSpent } from '../inviteRules.js';
import { inviteLockMessage, invitePreview, lookupInviteGuarded, usableInvite, type InviteLookupDeps } from '../inviteLookup.js';

type Reader = Pick<typeof db, 'select'>;

/** Сверка на самой площадке. Нужна строка членства именно этой учётки,
 * даже если администратор может открыть сервер без вступления. */
async function inviteActor(query: Reader, userId: string, serverId: string) {
  const [row] = await query.select({
    guest: { id: users.id, homeInstanceId: users.homeInstanceId, homeUserId: users.homeUserId },
    state: serverMembers.state,
    banned: bans.userId,
    deletedAt: users.deletedAt,
  }).from(users)
    .leftJoin(serverMembers, and(eq(serverMembers.userId, users.id), eq(serverMembers.serverId, serverId)))
    .leftJoin(bans, and(eq(bans.userId, users.id), eq(bans.serverId, serverId)))
    .where(eq(users.id, userId)).limit(1);
  const home = row?.guest.homeInstanceId ?? null;
  const homeUserId = row?.guest.homeUserId;
  const active = row?.state === FED_MEMBERSHIP_STATES.active;
  const returning = !!home && row?.state === FED_MEMBERSHIP_STATES.removed;
  let refusal: string | null = null;
  if (!row || row.deletedAt) refusal = 'invalid invite';
  else if (row.banned) refusal = 'вы забанены на этом сервере';
  else if (row.state && !active && !returning) refusal = FED_ERRORS.serverClosed;
  else if (home) {
    if (!env.federation.enabled || !homeUserId) refusal = FED_ERRORS.serverClosed;
    else {
      const [link] = await query.select({ state: federationLinks.state }).from(federationLinks)
        .where(eq(federationLinks.instanceId, home)).limit(1);
      const [ban] = await query.select({ expiresAt: instanceBans.expiresAt, removedAt: instanceBans.removedAt })
        .from(instanceBans).where(and(eq(instanceBans.homeInstanceId, home), eq(instanceBans.homeUserId, homeUserId))).limit(1);
      if (banActive(ban ?? null, Date.now())) refusal = FED_ERRORS.banned;
      else if (link?.state === 'paused' || (await readInstanceMeta(query)).paused) refusal = FED_ERRORS.paused;
      else if (link?.state !== 'active') refusal = FED_ERRORS.serverClosed;
    }
  }
  return { home, active, refusal, returning, guest: row?.guest };
}

async function excludedFor(query: Reader, serverId: string, instanceId: string) {
  const [excluded] = await query.select({ id: serverFederationExclusions.instanceId })
    .from(serverFederationExclusions)
    .where(and(eq(serverFederationExclusions.serverId, serverId), eq(serverFederationExclusions.instanceId, instanceId)))
    .limit(1);
  return !!excluded;
}

/** Замок перебора и поиск кода — общие у чтения и вступления (`inviteLookup.ts`). */
const inviteLookupDeps: InviteLookupDeps<typeof invites.$inferSelect> = {
  lockRemaining: (userId) => inviteLockRemaining(userId),
  recordFailure: (userId, ip) => recordInviteFailure(userId, ip),
  findInvite: async (code) => {
    const [invite] = await db.select().from(invites).where(eq(invites.code, code)).limit(1);
    return invite ?? null;
  },
};

export async function inviteRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', requireAuth);

  // Create an invite for a server, with optional expiry (minutes) and max-uses.
  app.post('/servers/:id/invites', async (req, reply) => {
    const { id: serverId } = z.object({ id: z.string() }).parse(req.params);
    const body = z
      .object({
        expiresInMinutes: z.number().int().min(1).max(525_600).nullable().optional(),
        maxUses: z.number().int().min(1).max(1000).nullable().optional(),
      })
      .parse(req.body ?? {});

    const ctx = await getMemberContext(serverId, req.user!.sub);
    if (!ctx) return reply.code(404).send({ error: 'not a member' });
    if (!has(ctx.serverPermissions, Permission.CREATE_INVITE)) return reply.code(403).send({ error: 'forbidden' });

    const expiresAt = body.expiresInMinutes ? new Date(Date.now() + body.expiresInMinutes * 60_000) : null;
    const [row] = await db
      .insert(invites)
      .values({ code: inviteCode(), serverId, inviterId: req.user!.sub, expiresAt, maxUses: body.maxUses ?? null })
      .returning();
    return reply.code(201).send(serializeInvite(row));
  });

  // List a server's active (non-expired, non-exhausted) invites. CREATE_INVITE.
  app.get('/servers/:id/invites', async (req, reply) => {
    const { id: serverId } = z.object({ id: z.string() }).parse(req.params);
    const ctx = await getMemberContext(serverId, req.user!.sub);
    if (!ctx) return reply.code(404).send({ error: 'not a member' });
    if (!has(ctx.serverPermissions, Permission.CREATE_INVITE)) return reply.code(403).send({ error: 'forbidden' });

    const rows = await db.select().from(invites).where(eq(invites.serverId, serverId)).orderBy(desc(invites.createdAt));
    return rows.filter((r) => !isInviteSpent(r, Date.now())).map(serializeInvite);
  });

  /**
   * Где сработает ссылка этого сервера (§4.2, требование 13).
   *
   * 🔴 Маршрут живёт ЗДЕСЬ, а не среди федеративных: те регистрируются только при включённой
   * федерации, а подсказка нужна всегда — на инстансе без федерации она честно говорит «только для
   * своих». Окно создания ссылки не должно знать, включена ли федерация, чтобы решить, спрашивать ли.
   */
  app.get('/servers/:id/invite-scope', async (req, reply): Promise<InviteScopeView | undefined> => {
    const { id: serverId } = z.object({ id: z.string() }).parse(req.params);
    const ctx = await getMemberContext(serverId, req.user!.sub);
    if (!ctx) return reply.code(404).send({ error: 'not a member' });
    if (!has(ctx.serverPermissions, Permission.CREATE_INVITE)) return reply.code(403).send({ error: 'forbidden' });

    const [server] = await db.select().from(servers).where(eq(servers.id, serverId)).limit(1);
    const meta = await readInstanceMeta();
    const base: InviteScopeView = {
      clientOrigin: env.clientOrigin,
      instanceName: meta.name,
      federated: !!server?.federatedAccess,
      peers: [],
    };
    if (!env.federation.enabled || !base.federated) return base;

    // Исключения по связке (§5.3): сервер может быть открыт всем, кроме одного соседа, — и называть
    // его в подсказке значило бы обещать вход, которого не будет.
    const excluded = new Set(
      (
        await db
          .select({ instanceId: serverFederationExclusions.instanceId })
          .from(serverFederationExclusions)
          .where(eq(serverFederationExclusions.serverId, serverId))
      ).map((r) => r.instanceId),
    );
    const links = await listLinks();
    // Имена — с защитой от одноимённых (F-11, мегаприёмка 23.09): сосед, назвавшийся как мы, в подсказке
    // «где сработает» выглядел бы нашим же инстансом.
    const names = linkDisplayNames(links, (await readInstanceMeta()).name);
    base.peers = links
      .filter((l) => l.state === 'active' && !excluded.has(l.instanceId))
      .map((l) => names.get(l.instanceId) ?? l.domain);
    return base;
  });

  // Inspect an invite (server name/id). Порядок защиты от перебора и отказ гостю — `inviteLookup.ts`.
  app.get('/invites/:code', async (req, reply) => {
    const { code } = z.object({ code: z.string() }).parse(req.params);
    const res = await invitePreview(
      {
        ...inviteLookupDeps,
        findServer: async (serverId) => {
          const [server] = await db.select().from(servers).where(eq(servers.id, serverId)).limit(1);
          return server ?? null;
        },
        homeOf: (userId, serverId) => inviteActor(db, userId, serverId),
        excludedFor: (serverId, instanceId) => excludedFor(db, serverId, instanceId),
        now: () => Date.now(),
      },
      { userId: req.user!.sub, ip: clientIp(req), code },
    );
    return reply.header('Cache-Control', 'no-store').code(res.status).send(res.body);
  });

  // Revoke an invite — the inviter, or anyone with CREATE_INVITE on its server.
  app.delete('/invites/:code', async (req, reply) => {
    const { code } = z.object({ code: z.string() }).parse(req.params);
    const [invite] = await db.select().from(invites).where(eq(invites.code, code)).limit(1);
    if (!invite) return reply.code(404).send({ error: 'invalid invite' });
    if (invite.inviterId !== req.user!.sub) {
      const ctx = await getMemberContext(invite.serverId, req.user!.sub);
      if (!ctx || !has(ctx.serverPermissions, Permission.CREATE_INVITE)) return reply.code(403).send({ error: 'forbidden' });
    }
    await db.delete(invites).where(eq(invites.code, code));
    return reply.code(204).send();
  });

  // Accept an invite — join the server. Increments the use counter on a real join.
  app.post('/invites/:code', async (req, reply) => {
    const { code } = z.object({ code: z.string() }).parse(req.params);
    const userId = req.user!.sub;

    // Защита от перебора — та же, что у чтения (`lookupInviteGuarded`): в блокировке код не ищем вовсе,
    // промах считаем, и если он включил блокировку — 429, иначе обычный 404.
    const ip = clientIp(req);
    const found = await lookupInviteGuarded(inviteLookupDeps, { userId, ip, code });
    if (found.kind === 'locked') return reply.code(429).send({ error: inviteLockMessage(found.retryS) });
    if (found.kind === 'missing') return reply.code(404).send({ error: 'invalid invite' });
    // Защита от перебора уже пройдена. Под блокировкой заново читаем
    // лимит и членство, чтобы две вкладки не списали одно приглашение дважды.
    const result = await db.transaction(async (tx) => {
      const [invite] = await tx.select().from(invites).where(eq(invites.code, code)).for('update').limit(1);
      if (!invite || invite.serverId !== found.invite.serverId) return { status: 404, error: 'invalid invite' } as const;
      const { serverId } = invite;
      const actor = await inviteActor(tx, userId, serverId);
      if (actor.refusal) return { status: 403, error: actor.refusal } as const;
      const now = Date.now();
      const usable = usableInvite(invite, actor, now);
      if (!usable) return { status: 410, error: 'invite expired' } as const;
      if (actor.home) {
        const [server] = await tx.select({ federatedAccess: servers.federatedAccess })
          .from(servers).where(eq(servers.id, serverId)).limit(1);
        const refusal = inviteRefusalForGuest({
          invite: usable, server: server ?? null,
          excludedForLink: await excludedFor(tx, serverId, actor.home), now,
        });
        if (refusal) return { status: 403, error: refusal } as const;
      }
      if (actor.active) return { status: 200, joined: false } as const;
      const membershipKey = and(eq(serverMembers.serverId, serverId), eq(serverMembers.userId, userId));
      if (actor.returning) {
        // После удаления старые роли не возвращаются. Условное обновление
        // исключает оживление уже закрытого членства и повторное списание.
        const [changed] = await tx.update(serverMembers)
          .set({ state: FED_MEMBERSHIP_STATES.active, joinedAt: new Date(now), closedAt: null,
            joinMethod: 'invite', invitedBy: invite.inviterId })
          .where(and(membershipKey, eq(serverMembers.state, FED_MEMBERSHIP_STATES.removed)))
          .returning({ id: serverMembers.userId });
        if (!changed) return { status: 409, error: 'membership changed' } as const;
        await tx.delete(memberRoles).where(and(eq(memberRoles.serverId, serverId), eq(memberRoles.userId, userId)));
      } else {
        const [added] = await tx.insert(serverMembers).values({
          serverId, userId, joinMethod: actor.home ? 'invite' : null,
          invitedBy: actor.home ? invite.inviterId : null,
        }).onConflictDoNothing().returning({ id: serverMembers.userId });
        if (!added) return { status: 409, error: 'membership changed' } as const;
      }
      await tx.update(invites).set({ uses: sql`${invites.uses} + 1` }).where(eq(invites.code, code));
      return { status: 200, joined: true, guest: actor.home ? actor.guest : null } as const;
    });

    if (result.status !== 200) return reply.code(result.status).send({ error: result.error });
    const { serverId } = found.invite;
    if (result.joined) {
      // Никогда не оповещаем до коммита и не дублируем события при простом открытии.
      await publishToServer(serverId, { t: 'server.invalidate', serverId });
      if (result.guest) await announceMembership({ guest: result.guest, serverId, state: FED_MEMBERSHIP_STATES.active });
      memberChanged({ serverId, userId, actorId: userId, from: 'left', to: 'member' });
    }
    return buildBootstrap(serverId, userId);
  });
}
