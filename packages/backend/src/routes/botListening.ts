import { has, Permission, roomForChannel } from '@gusvoice/shared';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { BOT_LISTENING_AUDIT_ACTION, writeInstanceAudit } from '../audit.js';
import { requireAuth, requireSuperAdmin } from '../auth.js';
import { clientIp, rateHit } from '../authGuard.js';
import { invalidateBotListening, startBotListeningLeases } from '../bots/listeningLease.js';
import { BOT_LISTENING_MAX_CHANNELS } from '../bots/listeningPolicy.js';
import {
  activeListeningHuman, confirmHumanListening, listeningBotsForGuest, listeningBotsForUser,
  setGuestListeningChoice, settingsChannels, setUserListeningChoice, userListeningChoices, voiceChannelFilter,
} from '../bots/listeningStore.js';
import { db } from '../db/index.js';
import { auditLog, bots, channels, users } from '../db/schema.js';
import { requireLocalUser } from '../guestGuard.js';
import { activeVoiceParticipantSid } from '../livekit.js';
import { getChannelPermissions } from '../permissions.js';
import { publishToUser } from '../realtime.js';
import { loadVoiceGuestSession, voiceGuestBearer } from '../voiceGuestStore.js';

const pathId = z.string().min(1).max(128);
const adminBotParams = z.object({ id: pathId });
const botParams = z.object({ botId: pathId });
const settingsParams = botParams.extend({ serverId: pathId });
const channelParams = z.object({ channelId: pathId });
const participantSid = z.string().min(1).max(128).regex(/^PA_[\w-]+$/);
const choice = z.object({ allowed: z.boolean() }).strict();
const guestChoice = choice.extend({ participantSid }).strict();
const confirmation = z.object({ participantSid, proof: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict();
const channelList = z.object({ channelIds: z.array(pathId).max(BOT_LISTENING_MAX_CHANNELS) }).strict();

const ordinary = { preHandler: requireAuth, bodyLimit: 1024 };
const superAdmin = { preHandler: requireSuperAdmin, bodyLimit: 1024 };
const serverAdmin = { preHandler: [requireAuth, requireLocalUser], bodyLimit: 16_384 };
const guest = { bodyLimit: 1024 };

async function limited(reply: FastifyReply, subject: string, max: number): Promise<boolean> {
  const wait = await rateHit('botlisten:' + subject, max, 60);
  if (!wait) return false;
  reply.header('Retry-After', wait).code(429).send({ error: 'too many listening requests' });
  return true;
}

async function authenticateGuest(req: FastifyRequest, reply: FastifyReply) {
  if (await limited(reply, 'guest-ip:' + clientIp(req), 180)) return null;
  const token = voiceGuestBearer(req.headers.authorization);
  const session = token ? await loadVoiceGuestSession(token) : null;
  if (!session) reply.code(401).send({ error: 'guest voice session has ended' });
  return session;
}

export async function botListeningRoutes(api: FastifyInstance) {
  api.addHook('onRequest', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store');
    reply.header('Referrer-Policy', 'no-referrer');
  });
  let stop: (() => void) | undefined;
  api.addHook('onReady', async () => {
    stop = startBotListeningLeases(() => api.log.warn('Bot listening lease refresh interrupted'));
  });
  api.addHook('onClose', async () => stop?.());

  const invalidate = async (botId: string, change?: Parameters<typeof invalidateBotListening>[1]) => {
    try {
      await invalidateBotListening(botId, change);
    } catch {
      api.log.warn('Bot listening invalidation unavailable; leases expire independently');
    }
  };

  api.get('/admin/bots/:id/listening', superAdmin, async (req, reply) => {
    const { id } = adminBotParams.parse(req.params);
    const [result] = await db.select({ allowed: bots.listeningAllowed }).from(bots)
      .innerJoin(users, eq(users.id, bots.userId)).where(and(eq(bots.userId, id), isNull(users.deletedAt)));
    return result ?? reply.code(404).send({ error: 'bot not found' });
  });

  api.patch('/admin/bots/:id/listening', superAdmin, async (req, reply) => {
    const { id } = adminBotParams.parse(req.params);
    const { allowed } = choice.parse(req.body);
    const result = await db.transaction(async (tx) => {
      const [bot] = await tx.select({ allowed: bots.listeningAllowed, ownerId: bots.ownerId })
        .from(bots).innerJoin(users, eq(users.id, bots.userId))
        .where(and(eq(bots.userId, id), isNull(users.deletedAt)))
        .for('no key update', { of: bots });
      if (!bot) return null;
      if (bot.allowed === allowed) return { changed: false } as const;

      await tx.update(bots).set({ listeningAllowed: allowed, listeningGeneration: randomUUID() })
        .where(eq(bots.userId, id));
      await writeInstanceAudit(tx, req.user!.sub, BOT_LISTENING_AUDIT_ACTION, {
        targetType: 'bot', targetId: id, data: { allowed },
      });
      return { changed: true, ownerId: bot.ownerId } as const;
    });
    if (!result) return reply.code(404).send({ error: 'bot not found' });
    if (result.changed) {
      if (!allowed) await invalidate(id);
      await publishToUser(result.ownerId, { t: 'self.botListening', botId: id, allowed }).catch(() => {
        api.log.warn('Bot listening owner notification unavailable');
      });
    }
    return { allowed };
  });

  api.get('/admin/bots/:id/listening/audit', superAdmin, async (req) => {
    const { id } = adminBotParams.parse(req.params);
    const { limit } = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) }).parse(req.query);
    const rows = await db.select({
      id: auditLog.id, actorId: auditLog.actorId, data: auditLog.data, createdAt: auditLog.createdAt,
    }).from(auditLog).where(and(
      isNull(auditLog.serverId), eq(auditLog.action, BOT_LISTENING_AUDIT_ACTION),
      eq(auditLog.targetType, 'bot'), eq(auditLog.targetId, id),
    )).orderBy(desc(auditLog.createdAt), desc(auditLog.id)).limit(limit);
    return { entries: rows.map(({ id, actorId, data, createdAt }) => ({
      id, actorId, allowed: data.allowed === true, createdAt: createdAt.toISOString(),
    })) };
  });

  const serverSettings = async (req: FastifyRequest, reply: FastifyReply) => {
    const { serverId, botId } = settingsParams.parse(req.params);
    const replacement = req.method === 'PUT' ? channelList.parse(req.body).channelIds : undefined;
    const settings = await settingsChannels(serverId, botId, req.user!.sub, replacement);
    if (settings.status === 200) {
      if (settings.revoked?.length) await invalidate(botId, { channelIds: settings.revoked });
      return { channelIds: settings.channelIds };
    }
    return reply.code(settings.status).send({ error: settings.status === 400 ? 'invalid voice channels' : 'server bot inaccessible' });
  };
  api.get('/servers/:serverId/bots/:botId/listening', serverAdmin, serverSettings);
  api.put('/servers/:serverId/bots/:botId/listening', serverAdmin, serverSettings);

  api.get('/me/bot-listening', ordinary, async (req, reply) => {
    const userId = req.user!.sub;
    if (!(await activeListeningHuman(userId))) return reply.code(403).send({ error: 'human account required' });
    return { bots: await userListeningChoices(userId) };
  });

  api.put('/me/bot-listening/:botId', ordinary, async (req, reply) => {
    const { botId } = botParams.parse(req.params);
    const { allowed } = choice.parse(req.body);
    const userId = req.user!.sub;
    if (!(await activeListeningHuman(userId))) return reply.code(403).send({ error: 'human account required' });
    if (allowed && await limited(reply, 'user-choice:' + userId, 120)) return;
    if (!(await setUserListeningChoice(userId, botId, allowed))) return reply.code(404).send({ error: 'bot not found' });
    if (!allowed) await invalidate(botId, { removeSource: userId });
    return { allowed };
  });

  api.get('/channels/:channelId/bot-listeners', ordinary, async (req, reply) => {
    const { channelId } = channelParams.parse(req.params);
    const userId = req.user!.sub;
    if (await limited(reply, 'user-roster:' + userId, 120)) return;
    const [channel] = await db.select({ id: channels.id }).from(channels).where(voiceChannelFilter(channelId));
    if (!channel || !(await activeListeningHuman(userId))) return reply.code(404).send({ error: 'voice channel not found' });
    const access = await getChannelPermissions(channelId, userId);
    if (!(access && has(access.permissions, Permission.VIEW_CHANNEL | Permission.CONNECT)) &&
        !(await activeVoiceParticipantSid(roomForChannel(channelId), userId))) {
      return reply.code(404).send({ error: 'voice channel not found' });
    }
    return { bots: await listeningBotsForUser(channelId, userId) };
  });

  api.post('/channels/:channelId/voice/bot-listening/confirm', ordinary, async (req, reply) => {
    const { channelId } = channelParams.parse(req.params);
    const { participantSid, proof } = confirmation.parse(req.body);
    const userId = req.user!.sub;
    if (!(await activeListeningHuman(userId))) return reply.code(403).send({ error: 'human account required' });
    if (await limited(reply, 'human-confirm:' + userId, 60)) return;
    const [channel] = await db.select({ id: channels.id }).from(channels).where(voiceChannelFilter(channelId));
    if (!channel || !(await confirmHumanListening(channelId, userId, participantSid, proof))) {
      return reply.code(409).send({ error: 'voice session has changed or is not active' });
    }
    return reply.code(204).send();
  });

  api.get('/voice-guest/session/bot-listeners', guest, async (req, reply) => {
    const session = await authenticateGuest(req, reply);
    if (!session || await limited(reply, 'guest-roster:' + session.id, 120)) return;
    return { bots: await listeningBotsForGuest(session) };
  });

  api.put('/voice-guest/session/bot-listeners/:botId', guest, async (req, reply) => {
    const session = await authenticateGuest(req, reply);
    if (!session || await limited(reply, 'guest-choice:' + session.id, 120)) return;
    const { botId } = botParams.parse(req.params);
    const { allowed, participantSid } = guestChoice.parse(req.body);
    if (!(await setGuestListeningChoice(session, botId, participantSid, allowed))) {
      return reply.code(409).send({ error: 'voice session has changed or listening is unavailable' });
    }
    if (!allowed) await invalidate(botId, { removeSource: 'voiceguest:' + session.id });
    return { allowed };
  });
}
