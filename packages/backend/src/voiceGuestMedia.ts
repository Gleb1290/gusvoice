import { BOT_LISTENING_VERSION, isBotListeningRelayIdentity, roomForChannel, type VoiceParticipant } from '@gusvoice/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { AccessToken, TrackSource } from 'livekit-server-sdk';
import { clientIp, rateHit } from './authGuard.js';
import { env } from './env.js';
import { redisPub } from './realtime.js';
import { loadVoiceGuestSession, loadVoiceGuestSessionById } from './routes/voiceGuests.js';

type Session = NonNullable<Awaited<ReturnType<typeof loadVoiceGuestSession>>>;
const active = 'voiceguest:leases';
const demand = (id: string) => 'voiceguest:demand:' + id;
const lease = (id: string) => 'voiceguest:lease:' + id;
const ready = (id: string) => 'voiceguest:ready:' + id;
const identity = (id: string) => 'voiceguest:' + id;
const isolatedRoom = (id: string) => 'guestvoice_' + id;

export async function voiceGuestsAvailable(): Promise<boolean> {
  return (await redisPub.exists('voiceguest:relay:alive')) === 1;
}

async function mediaToken(
  room: string, participant: string, name: string, publish: boolean, seconds: number, metadata?: string,
) {
  const token = new AccessToken(env.livekit.apiKey, env.livekit.apiSecret, {
    identity: participant, name, ttl: seconds, metadata,
  });
  token.addGrant({
    roomJoin: true, room, canSubscribe: true, canPublish: publish,
    canPublishSources: publish ? [TrackSource.MICROPHONE] : [],
    canPublishData: false, canUpdateOwnMetadata: false,
  });
  return token.toJwt();
}

// A browser only gets credentials for its own isolated room. The worker holds the
// real-channel credential and must stop forwarding as soon as this lease expires.
async function renew(id: string) {
  const checkedAt = Date.now();
  const wanted = await redisPub.exists(demand(id));
  const session = wanted ? await loadVoiceGuestSessionById(id) : null;
  if (!session) {
    await redisPub.eval(`
      if ARGV[2] == '0' and redis.call('EXISTS',KEYS[2]) == 1 then return 0 end
      redis.call('SREM',KEYS[1],ARGV[1])
      return redis.call('DEL',KEYS[2],KEYS[3],KEYS[4])
    `, 4, active, demand(id), lease(id), ready(id), id, String(wanted));
    return;
  }
  const expiresAt = new Date(session.expiresAt).getTime();
  const remaining = Math.floor((expiresAt - Date.now()) / 1000);
  if (remaining < 1) return;
  const guestRoom = isolatedRoom(id);
  const channelRoom = roomForChannel(session.channelId);
  const guestIdentity = identity(id);
  const canSpeak = session.mode === 'speak';
  const ttl = Math.min(remaining, 90);
  const [channelToken, guestRoomToken] = await Promise.all([
    mediaToken(channelRoom, guestIdentity, session.nickname, canSpeak, ttl),
    mediaToken(guestRoom, 'relay:' + id, 'GusVoice', true, ttl),
  ]);
  const value = JSON.stringify({
    url: env.livekit.urlInternal.replace(/^http/, 'ws'), channelToken, guestRoomToken,
    channelRoom, guestRoom, guestIdentity, canSpeak, expiresAt,
  });
  await redisPub.eval(`
    if redis.call('EXISTS',KEYS[1]) == 1 then
      return redis.call('SET',KEYS[2],ARGV[1],'PXAT',ARGV[2])
    end
  `, 2, demand(id), lease(id), value, String(Math.min(expiresAt, checkedAt + 9000)));
}

async function authenticate(req: FastifyRequest, reply: FastifyReply) {
  reply.header('Cache-Control', 'no-store');
  const retry = await rateHit('guest-media:' + clientIp(req), 240, 60);
  if (retry) {
    reply.header('Retry-After', retry).code(429).send({ error: 'Слишком много запросов' });
    return null;
  }
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(req.headers.authorization ?? '');
  const session = match ? await loadVoiceGuestSession(match[1]) : null;
  if (!session) reply.code(401).send({ error: 'Гостевой доступ завершён' });
  return session;
}

async function participants(session: Session) {
  const raw = await redisPub.get('presence:ch:' + session.channelId);
  const people: VoiceParticipant[] = raw ? JSON.parse(raw) : [];
  return people.filter((p) => p.userId !== identity(session.id) && !isBotListeningRelayIdentity(p.userId))
    .map((p) => ({ id: p.userId, name: p.displayName }));
}

export async function voiceGuestMediaRoutes(api: FastifyInstance) {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const ids = await redisPub.smembers(active);
      await Promise.all(ids.map(renew));
    } catch {
      api.log.warn('Guest voice lease refresh interrupted');
    } finally {
      busy = false;
    }
  };
  let timer: ReturnType<typeof setInterval> | undefined;
  api.addHook('onReady', async () => { timer = setInterval(() => void tick(), 3000); timer.unref(); });
  api.addHook('onClose', async () => { clearInterval(timer); });

  api.get('/voice-guest/session', async (req, reply) => {
    const session = await authenticate(req, reply);
    if (!session) return;
    const { serverName, channelName, nickname, mode, expiresAt } = session;
    return { serverName, channelName, nickname, mode, expiresAt, participants: await participants(session) };
  });

  api.post('/voice-guest/session/voice', async (req, reply) => {
    const session = await authenticate(req, reply);
    if (!session) return;
    if (!(await voiceGuestsAvailable())) {
      return reply.code(503).send({ code: 'guest_voice_unavailable', error: 'Гостевой голос сейчас недоступен' });
    }
    const admitted = await redisPub.eval(`
      if redis.call('SISMEMBER',KEYS[1],ARGV[1]) == 0 and redis.call('SCARD',KEYS[1]) >= 32 then return 0 end
      redis.call('SADD',KEYS[1],ARGV[1])
      redis.call('SET',KEYS[2],'1','EX',60)
      return 1
    `, 2, active, demand(session.id), session.id);
    if (!admitted) return reply.code(503).send({ error: 'Все гостевые места для голоса заняты' });
    if (!(await redisPub.exists(ready(session.id)))) {
      return reply.header('Retry-After', 1).code(503).send({ code: 'guest_voice_starting', error: 'Подключаем голос' });
    }
    const seconds = Math.min(30, Math.floor((new Date(session.expiresAt).getTime() - Date.now()) / 1000));
    if (seconds < 1) return reply.code(401).send({ error: 'Гостевой доступ завершён' });
    const room = isolatedRoom(session.id);
    const capability = (req.body as { botListening?: unknown } | null | undefined)?.botListening;
    const metadata = capability === BOT_LISTENING_VERSION ? JSON.stringify({ botListeningGuest: capability }) : undefined;
    const token = await mediaToken(room, identity(session.id), session.nickname, session.mode === 'speak', seconds, metadata);
    return { room, token, url: env.livekit.urlExternal, participants: await participants(session) };
  });
}
