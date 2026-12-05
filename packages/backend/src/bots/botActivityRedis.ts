import type { Redis } from 'ioredis';

const EXPIRES = 'bot:activity:expires';
const NOTIFY = 'bot:activity:notify';

export type BotActivityOperation = 'set' | 'clear' | 'all' | 'admin_all' | 'admin_server' | 'exit' | 'presence_exit' | 'list' | 'heartbeat' | 'expire' | 'claim' | 'sent';

/** One Redis transaction for data, rate limits, deadlines, and the delivery queue. */
const transaction = `
local data, deadlines, lease, expires, notify, gates, claim, rate, scopes, pending, pendingDue =
  KEYS[1], KEYS[2], KEYS[3], KEYS[4], KEYS[5], KEYS[6], KEYS[7], KEYS[8], KEYS[9], KEYS[10], KEYS[11]
local bot, op, scope, content, ttl, ticket = ARGV[1], ARGV[2], ARGV[3], ARGV[4], tonumber(ARGV[5]), ARGV[6]
local clock = redis.call('TIME')
local now = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
local leaseMs, notifyMs, retryMs = 60000, 2000, 10000

local function scheduleNotify()
  local first = redis.call('ZRANGE', pendingDue, 0, 0, 'WITHSCORES')
  if #first == 0 then
    redis.call('ZREM', notify, bot)
  else
    local reservedUntil = now + math.max(0, redis.call('PTTL', claim))
    redis.call('ZADD', notify, math.max(reservedUntil, tonumber(first[2])), bot)
  end
end

local function changed(field, target)
  local earliest = math.max(now, tonumber(redis.call('ZSCORE', gates, field)) or now)
  redis.call('HSET', pending, field, cjson.encode({ scope = target, revision = ticket }))
  redis.call('ZADD', pendingDue, 'LT', earliest, field)
  scheduleNotify()
end

local function remove(field)
  local target = redis.call('HGET', scopes, field)
  if target then changed(field, cjson.decode(target)) end
  redis.call('HDEL', scopes, field)
  redis.call('ZREM', deadlines, field)
  redis.call('HDEL', data, field)
end

local function updateDeadline()
  local first = redis.call('ZRANGE', deadlines, 0, 0, 'WITHSCORES')
  if #first == 0 then
    redis.call('ZREM', expires, bot)
  else
    local leaseEnd = tonumber(redis.call('GET', lease))
    redis.call('PEXPIREAT', data, leaseEnd)
    -- Scope metadata (IDs only) survives the lease until its removal has been queued.
    redis.call('ZADD', expires, math.min(leaseEnd, tonumber(first[2])), bot)
  end
end

local function cleanup()
  if redis.call('EXISTS', lease) == 0 then
    local fields = redis.call('HKEYS', scopes)
    for _, field in ipairs(fields) do remove(field) end
    redis.call('DEL', data, deadlines)
    redis.call('ZREM', expires, bot)
    return
  end
  local expired = redis.call('ZRANGEBYSCORE', deadlines, '-inf', now)
  if #expired == 0 then return end
  for _, field in ipairs(expired) do remove(field) end
  updateDeadline()
end

local function isInVoice(field)
  local raw = redis.call('GET', 'presence:ch:' .. string.sub(field, 3))
  if not raw then return false end
  local ok, roster = pcall(cjson.decode, raw)
  if not ok or type(roster) ~= 'table' then return false end
  for _, participant in ipairs(roster) do
    if type(participant) == 'table' and participant.userId == bot then return true end
  end
  return false
end

local function renew()
  redis.call('SET', lease, now + leaseMs, 'PXAT', now + leaseMs)
  updateDeadline()
end

if op == 'claim' then
  local due = tonumber(redis.call('ZSCORE', notify, bot))
  if not due or due > now then return 0 end
  if redis.call('EXISTS', claim) == 1 then return 0 end
  local fields = redis.call('ZRANGEBYSCORE', pendingDue, '-inf', now, 'LIMIT', 0, 64)
  if #fields == 0 then scheduleNotify(); return 0 end
  local batch = {}
  redis.call('SET', claim, ticket, 'PX', retryMs)
  redis.call('ZREMRANGEBYSCORE', gates, '-inf', now)
  for _, field in ipairs(fields) do
    table.insert(batch, field)
    table.insert(batch, redis.call('HGET', pending, field))
    redis.call('ZADD', gates, now + notifyMs, field)
    redis.call('ZADD', pendingDue, now + retryMs, field)
  end
  redis.call('PEXPIRE', gates, notifyMs)
  scheduleNotify()
  return batch
end
if op == 'sent' then
  if redis.call('GET', claim) ~= ticket then return 0 end
  redis.call('DEL', claim)
  local sent = cjson.decode(content)
  for i = 1, #sent, 2 do
    local field = sent[i]
    if redis.call('HGET', pending, field) == sent[i + 1] then
      redis.call('HDEL', pending, field)
      redis.call('ZREM', pendingDue, field)
    else
      local earliest = math.max(now, tonumber(redis.call('ZSCORE', gates, field)) or now)
      redis.call('ZADD', pendingDue, earliest, field)
    end
  end
  scheduleNotify()
  return 1
end

cleanup()
if op == 'expire' then return 1 end
if op == 'heartbeat' then renew(); return 1 end

if op == 'list' then
  local pairs = redis.call('HGETALL', data)
  local result, removed = {}, false
  for i = 1, #pairs, 2 do
    local field = pairs[i]
    if string.sub(field, 1, 2) ~= 'c:' or isInVoice(field) then
      table.insert(result, pairs[i + 1])
    else
      remove(field)
      removed = true
    end
  end
  if removed then updateDeadline() end
  return result
end

if op == 'exit' or op == 'presence_exit' then
  if op == 'presence_exit' and isInVoice(scope) then return 1 end
  remove(scope)
  updateDeadline()
  return 1
end

if op == 'admin_all' or op == 'admin_server' then
  local targets = redis.call('HGETALL', scopes)
  for i = 1, #targets, 2 do
    if op == 'admin_all' or cjson.decode(targets[i + 1]).server_id == scope then
      remove(targets[i])
    end
  end
  updateDeadline()
  return 1
end

local fields
if op == 'all' then
  fields = redis.call('HKEYS', data)
else
  fields = { scope }
  local previous = redis.call('HGET', data, scope)
  if op == 'set' then
    if string.sub(scope, 1, 2) == 'c:' and not isInVoice(scope) then return -1 end
    if previous then
      local entry = cjson.decode(previous)
      if entry.content == content and entry.ttl == ttl then return previous end
    end
  elseif not previous then return 1 end
end
if #fields == 0 then return 1 end

local function limited(key, cap, window)
  redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
  local count = redis.call('ZCARD', key)
  if count < cap then return 0 end
  local oldest = redis.call('ZRANGE', key, 0, count - cap, 'WITHSCORES')
  return math.ceil((tonumber(oldest[#oldest]) + window - now) / 1000)
end

local retry = limited(rate, 30, 60000)
for _, field in ipairs(fields) do
  retry = math.max(retry, limited(rate .. ':' .. field, 5, 10000))
end
if retry > 0 then return retry + 1 end

local function hit(key, window)
  redis.call('ZADD', key, now, ticket)
  redis.call('PEXPIRE', key, window)
end
hit(rate, 60000)
for _, field in ipairs(fields) do hit(rate .. ':' .. field, 10000) end

if op ~= 'set' then
  for _, field in ipairs(fields) do remove(field) end
  updateDeadline()
  return 1
end

if redis.call('EXISTS', lease) == 0 then renew() end
local updated = math.floor(now / 1000)
local entry = cjson.encode({ content = content, ttl = ttl, updated = updated, expires = updated + ttl })
redis.call('HSET', data, scope, entry)
redis.call('ZADD', deadlines, (updated + ttl) * 1000, scope)
local activity = cjson.decode(content)
local target = { server_id = activity.server_id, chat_id = activity.chat_id }
redis.call('HSET', scopes, scope, cjson.encode(target))
changed(scope, target)
updateDeadline()
return entry
`;

export function runActivityTransaction(
  redis: Pick<Redis, 'eval'>, botId: string, operation: BotActivityOperation, ticket: string,
  scope = '', content = '', ttl = 0,
) {
  const key = 'bot:activity:' + botId + ':';
  return redis.eval(transaction, 11, key + 'data', key + 'deadlines', key + 'lease',
    EXPIRES, NOTIFY, key + 'gates', key + 'claim', key + 'rate', key + 'scopes', key + 'pending', key + 'pendingDue',
    botId, operation, scope, content, ttl, ticket);
}

export async function dueActivityWork(redis: Pick<Redis, 'time' | 'zrangebyscore'>) {
  const [seconds, micros] = await redis.time();
  const now = Number(seconds) * 1000 + Math.floor(Number(micros) / 1000);
  const expirations = await redis.zrangebyscore(EXPIRES, '-inf', now, 'LIMIT', 0, 64);
  return { expirations, notifications: () => redis.zrangebyscore(NOTIFY, '-inf', now, 'LIMIT', 0, 64) };
}
