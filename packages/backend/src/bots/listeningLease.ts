import { roomForChannel } from '@gusvoice/shared';
import { AccessToken, TrackSource } from 'livekit-server-sdk';
import { env } from '../env.js';
import { redisPub } from '../realtime.js';
import { BOT_LISTENING_LEASE_MS, listeningDigest, newListeningProof, type ListeningSource } from './listeningPolicy.js';
import { eligibleListeningBots, listListeningRoom, trustedListeningSources } from './listeningStore.js';

export const BOT_LISTENING_LEASE_INDEX = 'botlisten:leases';
const demandPrefix = 'botlisten:demand:';
const leasePrefix = 'botlisten:lease:';
const routePrefix = 'botlisten:route:';
const demandKey = (id: string) => demandPrefix + id;
const leaseKey = (id: string) => leasePrefix + id;
const routeKey = (channelId: string, botId: string) => routePrefix + listeningDigest(JSON.stringify([channelId, botId]));
const revisionKey = (botId: string) => 'botlisten:revision:' + listeningDigest(botId);
const listenerRoomOf = (id: string) => 'botlisten_' + id;
const MAX_LEASES = 32;
const DEMAND_MS = 45_000;
const LISTENER_TOKEN_S = 30;
const RENEW_IN_S = 15;
const RENEW_INTERVAL_MS = 3_000;
const RELAY_HEARTBEAT = 'botlisten:relay:alive';

type Demand = {
  id: string;
  channelId: string;
  botId: string;
  botSid: string;
  generation: string;
  credential: string;
  expiresAt: number;
};
export type BotListeningLease = {
  url: string;
  channelRoom: string;
  listenerRoom: string;
  channelToken: string;
  listenerToken: string;
  botId: string;
  botSid: string;
  sources: ListeningSource[];
  expiresAt: number;
};

async function listeningToken(room: string, identity: string, publish: boolean, subscribe: boolean, hidden = false) {
  const token = new AccessToken(env.livekit.apiKey, env.livekit.apiSecret, { identity, ttl: LISTENER_TOKEN_S });
  token.addGrant({
    room, roomJoin: true, canPublish: publish, canPublishSources: publish ? [TrackSource.MICROPHONE] : [],
    canSubscribe: subscribe, canPublishData: false, canUpdateOwnMetadata: false, hidden,
  });
  return token.toJwt();
}

export async function requestBotListening(channelId: string, botId: string, tokenHash: string, room?: string) {
  const checkedAt = Date.now();
  const revision = await redisPub.get(revisionKey(botId)) ?? '';
  const people = await listListeningRoom(channelId);
  const [bot] = await eligibleListeningBots(channelId, people.filter((p) => p.identity === botId));
  if (!bot || bot.tokenHash !== tokenHash) return { status: room ? 409 : 403 } as const;
  const now = Date.now();
  if (now - checkedAt >= BOT_LISTENING_LEASE_MS) return { status: 503 } as const;
  const demand: Demand = {
    id: newListeningProof(), channelId, botId, botSid: bot.sid, generation: bot.generation,
    credential: listeningDigest(tokenHash), expiresAt: now + DEMAND_MS,
  };
  const id = await redisPub.eval(`
    if (redis.call('GET', KEYS[3]) or '') ~= ARGV[1] then return 0 end
    local next = cjson.decode(ARGV[2])
    if next.expiresAt <= tonumber(ARGV[3]) then return 0 end
    local previousRaw = redis.call('GET', KEYS[2])
    local previous = previousRaw and cjson.decode(previousRaw)
    local matches = previous and previous.generation == next.generation and previous.botSid == next.botSid
        and previous.expiresAt > tonumber(ARGV[3])
    if ARGV[4] ~= '' and (not matches or previous.id ~= ARGV[4]) then return 0 end
    if redis.call('EXISTS', KEYS[4]) == 0 then return -2 end
    if matches then
      next.id = previous.id
    elseif previous then
      redis.call('ZREM', KEYS[1], previous.id)
      redis.call('DEL', ARGV[6] .. previous.id, ARGV[7] .. previous.id)
      redis.call('DEL', KEYS[2])
    end
    redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[3])
    if not redis.call('ZSCORE', KEYS[1], next.id) and redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[5]) then
      return -1
    end
    local value = cjson.encode(next)
    redis.call('ZADD', KEYS[1], next.expiresAt, next.id)
    redis.call('PEXPIRE', KEYS[1], ARGV[8])
    redis.call('SET', KEYS[2], value, 'PXAT', next.expiresAt)
    redis.call('SET', ARGV[6] .. next.id, value, 'PXAT', next.expiresAt)
    return next.id
  `, 4, BOT_LISTENING_LEASE_INDEX, routeKey(channelId, botId), revisionKey(botId), RELAY_HEARTBEAT,
  revision, JSON.stringify(demand), now, room ? room.slice('botlisten_'.length) : '',
  MAX_LEASES, demandPrefix, leasePrefix, DEMAND_MS);
  if (typeof id !== 'string') return { status: id === 0 ? 409 : 503 } as const;

  const privateRoom = listenerRoomOf(id);
  const token = await listeningToken(privateRoom, botId, false, true);
  return {
    status: 200,
    ticket: { room: privateRoom, token, url: env.livekit.urlExternal, expires_in: LISTENER_TOKEN_S, renew_in: RENEW_IN_S },
  } as const;
}

export async function stopBotListening(channelId: string, botId: string, tokenHash: string, room?: string) {
  await redisPub.eval(`
    local raw = redis.call('GET', KEYS[2])
    if raw then
      local current = cjson.decode(raw)
      if current.credential ~= ARGV[1] or (ARGV[2] ~= '' and current.id ~= ARGV[2]) then return 0 end
      redis.call('ZREM', KEYS[1], current.id)
      redis.call('DEL', KEYS[2], ARGV[3] .. current.id, ARGV[4] .. current.id)
    elseif ARGV[2] ~= '' then
      return 0
    end
    redis.call('INCR', KEYS[3])
    redis.call('PEXPIRE', KEYS[3], 60000)
    return 1
  `, 3, BOT_LISTENING_LEASE_INDEX, routeKey(channelId, botId), revisionKey(botId),
  listeningDigest(tokenHash), room ? room.slice('botlisten_'.length) : '', demandPrefix, leasePrefix);
}

type Change = { channelIds?: string[] } | { removeSource: string };

/** End revoked rooms or redact a particular source while preserving the original lease deadline. */
export async function invalidateBotListening(botId: string, change: Change = {}) {
  const channels = 'channelIds' in change ? change.channelIds : undefined;
  const source = 'removeSource' in change ? change.removeSource : '';
  // The number of active demands is capped. Resolve candidate keys before the atomic change.
  const ids = await redisPub.zrange(BOT_LISTENING_LEASE_INDEX, 0, MAX_LEASES - 1);
  const rawRows = ids.length ? await redisPub.mget(...ids.map(demandKey)) : [];
  const routes = rawRows.flatMap((raw) => {
    if (!raw) return [];
    const demand = JSON.parse(raw) as Demand;
    return demand.botId === botId && (!channels || channels.includes(demand.channelId)) ? [{
      id: demand.id,
      route: routeKey(demand.channelId, botId).slice(routePrefix.length),
    }] : [];
  });
  await redisPub.eval(`
    redis.call('INCR', KEYS[2])
    redis.call('PEXPIRE', KEYS[2], 60000)
    for _, entry in ipairs(cjson.decode(ARGV[1])) do
      local raw = redis.call('GET', ARGV[3] .. entry.id)
      if raw then
        local key = ARGV[4] .. entry.id
        if ARGV[2] == '' then
          local route = ARGV[5] .. entry.route
          if redis.call('GET', route) == raw then redis.call('DEL', route) end
          redis.call('DEL', ARGV[3] .. entry.id, key)
          redis.call('ZREM', KEYS[1], entry.id)
        else
          local previous = redis.call('GET', key)
          if previous then
            local lease = cjson.decode(previous)
            local remaining = {}
            for _, source in ipairs(lease.sources) do
              if source.identity ~= ARGV[2] then table.insert(remaining, source) end
            end
            lease.sources = remaining
            local encoded = cjson.encode(lease)
            if #remaining == 0 then encoded = string.gsub(encoded, '"sources":{}', '"sources":[]', 1) end
            redis.call('SET', key, encoded, 'XX', 'KEEPTTL')
          end
        end
      end
    end
  `, 2, BOT_LISTENING_LEASE_INDEX, revisionKey(botId), JSON.stringify(routes), source, demandPrefix, leasePrefix, routePrefix);
}

async function endCheckedDemand(demand: Demand, raw: string) {
  await redisPub.eval(`
    if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
    if redis.call('GET', KEYS[3]) == ARGV[1] then redis.call('DEL', KEYS[3]) end
    redis.call('ZREM', KEYS[4], ARGV[2])
    return redis.call('DEL', KEYS[1], KEYS[2])
  `, 4, demandKey(demand.id), leaseKey(demand.id), routeKey(demand.channelId, demand.botId),
  BOT_LISTENING_LEASE_INDEX, raw, demand.id);
}

async function renew(id: string) {
  const checkedAt = Date.now();
  const raw = await redisPub.get(demandKey(id));
  if (!raw) return;
  const demand = JSON.parse(raw) as Demand;
  const revision = await redisPub.get(revisionKey(demand.botId)) ?? '';
  const expiresAt = Math.min(demand.expiresAt, checkedAt + BOT_LISTENING_LEASE_MS);
  const selection = await trustedListeningSources(demand.channelId, demand.botId, demand.botSid, demand.generation);
  if (!selection) {
    await endCheckedDemand(demand, raw);
    return;
  }
  if (expiresAt <= Date.now()) return;

  const channelRoom = roomForChannel(demand.channelId);
  const listenerRoom = listenerRoomOf(id);
  const [channelToken, listenerToken] = await Promise.all([
    listeningToken(channelRoom, 'botlisten:' + id, false, true, true),
    listeningToken(listenerRoom, 'botlisten-relay:' + id, true, false),
  ]);
  const lease: BotListeningLease = {
    url: env.livekit.urlInternal.replace(/^http/, 'ws'), channelRoom, listenerRoom, channelToken, listenerToken,
    botId: demand.botId, botSid: demand.botSid, sources: selection.sources, expiresAt,
  };
  await redisPub.eval(`
    if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
    if (redis.call('GET', KEYS[3]) or '') ~= ARGV[4] then return 0 end
    local previous = redis.call('GET', KEYS[2])
    if previous and cjson.decode(previous).expiresAt > tonumber(ARGV[3]) then return 0 end
    return redis.call('SET', KEYS[2], ARGV[2], 'PXAT', ARGV[3])
  `, 3, demandKey(id), leaseKey(id), revisionKey(demand.botId), raw, JSON.stringify(lease), expiresAt, revision);
}

export function startBotListeningLeases(onError: () => void): () => void {
  let running = false;
  const refresh = async () => {
    if (running) return;
    running = true;
    try {
      const ids = await redisPub.zrangebyscore(BOT_LISTENING_LEASE_INDEX, Date.now(), '+inf', 'LIMIT', 0, MAX_LEASES);
      for (let offset = 0; offset < ids.length; offset += 4) {
        const results = await Promise.allSettled(ids.slice(offset, offset + 4).map(renew));
        if (results.some((result) => result.status === 'rejected')) onError();
      }
    } catch {
      onError();
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void refresh(), RENEW_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
