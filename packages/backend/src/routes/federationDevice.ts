/**
 * Авторизация доверенного гостевого устройства (#296). Только подготовка зависит от дома.
 * Проверки на хосте никогда не создают новую теневую запись и не меняют поколение сессий.
 */
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  FED_ERRORS, FED_FEATURES, FED_IDENTITY_TTL_MS, FED_MEMBERSHIP_STATES, fedId, realClientIp, serializeGuestSession,
} from '@gusvoice/shared';
import { requireAuth, signToken } from '../auth.js';
import { TOKEN_TTL_S } from '../authRules.js';
import { db } from '../db/index.js';
import { federationGuestGrants, serverFederationExclusions, serverMembers, servers, users } from '../db/schema.js';
import { env } from '../env.js';
import {
  approveDevice, challengeKey, CHALLENGE_MS, deviceKey, newChallenge, signDeviceTicket,
  verifyApproval, verifyDeviceProof, verifyDeviceTicket,
} from '../federation/deviceTokens.js';
import { shadowUsername } from '../federation/guestRules.js';
import { linkVerdict } from '../federation/linkRules.js';
import type { StoredLink } from '../federation/linkService.js';
import type { SigningKeyPair } from '../federation/signingKeys.js';

interface DeviceDeps {
  identity(): string | null;
  signingKey(): Pick<SigningKeyPair, 'kid' | 'privateKeyDer'> | null;
  link(instanceId: string): Promise<StoredLink | null>;
  refresh(link: StoredLink): Promise<string[]>;
  paused(): Promise<boolean>;
  banned(home: string, owner: string): Promise<boolean>;
  key(link: StoredLink, kid: string): Promise<Buffer | null>;
  limit(key: string, max: number, seconds: number): Promise<number>;
  putOnce(key: string, ttlMs: number): Promise<boolean>;
  take(key: string): Promise<boolean>;
}

/** У хоста должен остаться хотя бы один открытый этому гостю сервер. Права на ресурсы проверяются отдельно. */
async function activeGuest(shadow: string, gen: number) {
  const [user] = await db.select({
    home: users.homeInstanceId, owner: users.homeUserId, homeGen: users.homeGen,
  }).from(users)
    .innerJoin(serverMembers, eq(serverMembers.userId, users.id))
    .innerJoin(servers, eq(servers.id, serverMembers.serverId))
    .leftJoin(serverFederationExclusions, and(
      eq(serverFederationExclusions.serverId, servers.id),
      eq(serverFederationExclusions.instanceId, users.homeInstanceId),
    ))
    .where(and(
      eq(users.id, shadow), eq(users.tokenGeneration, gen), isNull(users.deletedAt),
      isNotNull(users.homeInstanceId), isNotNull(users.homeUserId), eq(users.bot, false),
      eq(serverMembers.state, FED_MEMBERSHIP_STATES.active),
      eq(servers.federatedAccess, true), isNull(serverFederationExclusions.instanceId),
    )).limit(1);
  if (!user?.home || !user.owner) return null;
  return { home: user.home, owner: user.owner, homeGen: user.homeGen };
}

function deny(reply: FastifyReply, status = 401, error = 'identity-invalid') {
  return reply.code(status).send({ error });
}

function bodyOf(req: FastifyRequest) {
  return (req.body ?? {}) as Record<string, unknown>;
}

function supported(features: string[]) {
  return features.includes(FED_FEATURES.guests) && features.includes(FED_FEATURES.guestDevice1);
}

export async function registerDeviceRoutes(app: FastifyInstance, deps: DeviceDeps) {
  // Ошибка разбора JSON может содержать часть исходного тела. Не отдавать её ни в журнал, ни в ответ.
  app.setErrorHandler((err, req, reply) => {
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 400 && status < 500) return deny(reply, status, 'bad-request');
    req.log.error({ route: req.routeOptions.url }, 'Guest device authorization unavailable');
    return deny(reply, 503, 'unavailable');
  });
  // Отдельный бюджет, чтобы сбой привязки нового устройства не заглушал обычный вход.
  app.addHook('onRequest', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    const ip = realClientIp(req.headers['x-forwarded-for'], req.ip);
    const wait = await deps.limit('fed:device:ip:' + ip, 300, 60);
    if (wait > 0) return deny(reply.header('retry-after', String(wait)), 429, 'rate-limited');
  });

  async function limited(reply: FastifyReply, id: string) {
    const wait = await deps.limit('fed:device:user:' + id, 60, 300);
    if (!wait) return false;
    deny(reply.header('retry-after', String(wait)), 429, 'rate-limited');
    return true;
  }

  // Запрашивать новые возможности соседа допустимо только при настройке.
  async function enrollmentLink(peer: string) {
    const link = await deps.link(peer);
    if (!link || linkVerdict(link, await deps.paused())) return null;
    if (!supported(link.features) && !supported(await deps.refresh(link))) return null;
    return link;
  }

  const authenticated = { preHandler: requireAuth, bodyLimit: 4096 };
  app.post('/fed/device-token', authenticated, async (req, reply) => {
    const user = req.user!;
    if (user.rememberMe !== true) return deny(reply, 403, 'remember-required');
    if (await limited(reply, user.sub)) return;
    const body = bodyOf(req);
    const host = fedId(body.instance_id);
    const spki = body.public_key;
    if (!host || typeof spki !== 'string' || !deviceKey(spki)) return deny(reply, 400, 'bad-request');
    const home = deps.identity();
    const key = deps.signingKey();
    if (!home || !key) return deny(reply, 503, FED_ERRORS.paused);
    if (!await enrollmentLink(host)) return deny(reply, 409, FED_ERRORS.unsupported);
    // Учитываем реальный gen, даже если локальная проверка Bearer ещё использует кеш.
    // Регистрируем только там, где дом уже раньше ручался за вошедшего человека.
    const [me] = await db.select({ id: users.id, gen: users.tokenGeneration }).from(users)
      .innerJoin(federationGuestGrants, eq(federationGuestGrants.userId, users.id))
      .where(and(
        eq(users.id, user.sub), eq(users.tokenGeneration, user.gen ?? 0), isNull(users.homeInstanceId),
        isNull(users.deletedAt), eq(users.bot, false), eq(users.verified, true), isNotNull(users.approvedAt),
        eq(federationGuestGrants.instanceId, host),
      )).limit(1);
    if (!me) return deny(reply, 403, FED_ERRORS.guestForbidden);
    return approveDevice({ home, owner: me.id, host, homeGen: me.gen, spki }, key, Date.now());
  });

  app.post('/fed/v1/device/register', authenticated, async (req, reply) => {
    const { sub: shadow, gen = 0 } = req.user!;
    if (await limited(reply, shadow)) return;
    const { token } = bodyOf(req);
    if (typeof token !== 'string') return deny(reply, 400, 'bad-request');
    const host = deps.identity();
    const guest = await activeGuest(shadow, gen);
    if (!host || !guest) return deny(reply, 403, FED_ERRORS.serverClosed);
    const link = await enrollmentLink(guest.home);
    if (!link) return deny(reply, 409, FED_ERRORS.unsupported);
    const approval = await verifyApproval(token, (kid) => deps.key(link, kid), Date.now);
    if (!approval || approval.home !== guest.home || approval.owner !== guest.owner ||
        approval.homeGen !== guest.homeGen || approval.host !== host) return deny(reply, 403);
    if (await deps.banned(guest.home, guest.owner)) return deny(reply, 403, FED_ERRORS.banned);
    // Для долговременной привязки сбой Redis обязан прервать выдачу.
    if (!await deps.putOnce('fed:device:approve:' + guest.home + ':' + approval.nonce, 300_000)) return deny(reply, 403);
    const now = Date.now();
    if (approval.at + FED_IDENTITY_TTL_MS <= now) return deny(reply, 403);
    return signDeviceTicket({ host, shadow, gen, ...guest, spki: approval.spki }, approval.at, now, env.jwtSecret);
  });

  app.post('/fed/v1/device/challenge', { bodyLimit: 4096 }, async (req, reply) => {
    const { ticket } = bodyOf(req);
    const host = deps.identity();
    if (!host || typeof ticket !== 'string') return deny(reply);
    const now = Date.now();
    const grant = verifyDeviceTicket(ticket, host, now, env.jwtSecret);
    if (!grant) return deny(reply);
    if (await limited(reply, grant.shadow)) return;
    const challenge = newChallenge();
    const ttl = Math.min(CHALLENGE_MS, grant.exp * 1000 - now);
    if (!await deps.putOnce(challengeKey(ticket, challenge), ttl)) return deny(reply, 503, 'unavailable');
    return { challenge, expires_at: now + ttl };
  });

  app.post('/fed/v1/device/recover', { bodyLimit: 4096 }, async (req, reply) => {
    const { ticket, challenge, signature } = bodyOf(req);
    const host = deps.identity();
    if (!host || typeof ticket !== 'string' || typeof challenge !== 'string') return deny(reply);
    const grant = verifyDeviceTicket(ticket, host, Date.now(), env.jwtSecret);
    if (!grant || !verifyDeviceProof(ticket, grant.spki, challenge, signature)) return deny(reply);
    if (!await deps.take(challengeKey(ticket, challenge))) return deny(reply);
    if (await limited(reply, grant.shadow)) return;
    // Никаких запросов к дому. Утрата доверия, отзыв и бан, известные хосту, обязательны.
    const link = await deps.link(grant.home);
    if (!link) return deny(reply, 403, FED_ERRORS.noLink);
    const refusal = linkVerdict(link, await deps.paused());
    if (refusal) return deny(reply, 409, refusal);
    if (!supported(link.features)) return deny(reply, 409, FED_ERRORS.unsupported);
    if (await deps.banned(grant.home, grant.owner)) return deny(reply, 403, FED_ERRORS.banned);
    const guest = await activeGuest(grant.shadow, grant.gen);
    if (!guest || guest.home !== grant.home || guest.owner !== grant.owner || guest.homeGen !== grant.homeGen) {
      return deny(reply, 403, FED_ERRORS.serverClosed);
    }
    const nowS = Math.floor(Date.now() / 1000);
    if (nowS >= grant.exp || deps.identity() !== host) return deny(reply);
    // Не перечитывать новое поколение для выпуска JWT. Гонка с отзывом должна погасить и его.
    const token = signToken({
      sub: grant.shadow, username: shadowUsername(grant.home, grant.owner), gen: grant.gen, deviceUntil: grant.exp,
    });
    const expiresAt = Math.min(grant.exp, nowS + TOKEN_TTL_S) * 1000;
    return serializeGuestSession({ userId: grant.shadow, token, expiresAt });
  });
}
