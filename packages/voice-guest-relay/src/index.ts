import { fork } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { Redis } from 'ioredis';
import { startEarWorker } from './earWorker.ts';
import { readLease, sameRoute } from './lease.ts';
import type { LeaseSnapshot } from './lease.ts';
import { CLEANUP_MS, Sessions } from './supervisor.ts';
import type { MediaCommand, MediaEvent } from './supervisor.ts';

const POLL_MS = 750;
const REDIS_IO_MS = 1200;
const MEDIA_IDLE_MS = 60_000;
const HEARTBEAT = 'voiceguest:relay:alive';
const INDEX = 'voiceguest:leases';
const LEASE = 'voiceguest:lease:';
const READY = 'voiceguest:ready:';
const DEMAND = 'voiceguest:demand:';

const readLeases = `
local leases = {}
for _, id in ipairs(redis.call('SMEMBERS', KEYS[1])) do
  local key = ARGV[1] .. id
  local value = redis.call('GET', key)
  if value then
    table.insert(leases, {id, value, redis.call('PTTL', key)})
  end
end
redis.call('SET', KEYS[2], '1', 'EX', 8)
return leases
`;

const refreshSession = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[2], '1', 'EX', 6)
if ARGV[2] == '1' then
  redis.call('SET', KEYS[3], '1', 'EX', 60, 'XX')
end
return 1
`;

const redis = new Redis(process.env.REDIS_URL ?? 'redis://redis:6379', {
  enableOfflineQueue: false,
  autoResendUnfulfilledCommands: false,
  commandTimeout: REDIS_IO_MS,
  connectTimeout: REDIS_IO_MS,
  maxRetriesPerRequest: 0,
  retryStrategy: () => POLL_MS,
});

let media: ChildProcess | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
let redisEpoch = 0;
let pollInFlight: symbol | undefined;
let shuttingDown = false;

const stopEarWorker = startEarWorker();
const sessions = new Sessions({
  send: sendMedia,
  reset: () => { media?.kill('SIGKILL'); },
  clearReady(id) {
    if (redis.status === 'ready') void redis.del(READY + id).catch(() => undefined);
  },
}, sameRoute);

function sendMedia(command: MediaCommand): boolean {
  if (command.type === 'start') {
    clearTimeout(idle);
    idle = undefined;
    if (!media) {
      const child = fork(new URL('./media.ts', import.meta.url), {
        execArgv: [],
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        // The RTC child only needs the two room tokens sent over IPC.
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
      });
      media = child;
      child.on('message', (event: MediaEvent) => {
        if (media === child) sessions.onMedia(event);
      });
      child.on('error', () => child.kill('SIGKILL'));
      child.on('close', () => {
        if (media !== child) return;
        media = undefined;
        sessions.mediaExited();
      });
    }
  }

  if (!media?.connected || media.killed) return false;
  const child = media;
  // send() returning false can mean backpressure. The callback signals a failed send.
  child.send(command, (error) => { if (error) child.kill('SIGKILL'); });
  return true;
}

function idleMedia(): void {
  if (!sessions.idle || !media || idle) return;
  idle = setTimeout(() => {
    idle = undefined;
    if (sessions.idle) media?.kill('SIGTERM');
  }, MEDIA_IDLE_MS);
}

function redisLost(): void {
  ++redisEpoch;
  sessions.closeAll();
}

redis.on('close', redisLost);
redis.on('error', redisLost);

async function poll(): Promise<void> {
  if (shuttingDown || pollInFlight || redis.status !== 'ready') return;
  const request = Symbol();
  pollInFlight = request;
  const epoch = redisEpoch;
  const sampledAt = performance.now();
  const wallTime = Date.now();
  // Closing media is independent of Redis's socket, command timeout and pending promises.
  const watchdog = setTimeout(() => {
    redisLost();
    redis.disconnect(true);
    pollInFlight = undefined;
  }, REDIS_IO_MS);
  try {
    const rows = await redis.eval(readLeases, 2, INDEX, HEARTBEAT, LEASE) as [string, string, number][];
    if (epoch !== redisEpoch || shuttingDown) return;
    const snapshots: LeaseSnapshot[] = [];
    for (const [id, raw, ttl] of rows) {
      const snapshot = readLease(id, raw, ttl, sampledAt, wallTime);
      if (snapshot) snapshots.push(snapshot);
    }
    sessions.reconcile(snapshots);
    const writes = redis.pipeline();
    for (const { current, hasGuest } of sessions.readySessions()) {
      const { id, raw } = current;
      writes.eval(refreshSession, 3, LEASE + id, READY + id, DEMAND + id, raw, hasGuest ? '1' : '0');
    }
    if (!writes.length) return;
    const results = await writes.exec();
    if (epoch === redisEpoch && results?.some(([error]) => error)) throw new Error('Redis write failed');
  } catch {
    if (epoch === redisEpoch) {
      redisLost();
      redis.disconnect(true);
    }
  } finally {
    clearTimeout(watchdog);
    if (pollInFlight === request) pollInFlight = undefined;
  }
}

const timer = setInterval(() => {
  idleMedia();
  void poll();
}, POLL_MS);
redis.on('ready', () => { void poll(); });

function shutdown(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(timer);
  clearTimeout(idle);
  stopEarWorker();
  sessions.closeAll();
  if (redis.status === 'ready') void redis.del(HEARTBEAT).catch(() => undefined);
  setTimeout(() => {
    media?.kill('SIGKILL');
    redis.disconnect();
    process.exit(0);
  }, CLEANUP_MS);
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
