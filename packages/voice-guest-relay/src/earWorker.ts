import { fork } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { Redis } from 'ioredis';
import { readEarLease, sameEarRoute } from './earLease.ts';
import type { EarAdmission, EarLease } from './earLease.ts';
import { CLEANUP_MS, Sessions } from './supervisor.ts';
import type { MediaCommand, MediaEvent } from './supervisor.ts';

const POLL_MS = 750;
const REDIS_IO_MS = 1200;
const HEARTBEAT = 'botlisten:relay:alive';
const INDEX = 'botlisten:leases';
const LEASE = 'botlisten:lease:';

export type EarCommand = MediaCommand<EarLease> |
  { type: 'refresh'; id: string; generation: number; expiresAt: number; sources: EarAdmission[] };

const readLeases = `
local leases = {}
for _, id in ipairs(redis.call('ZRANGEBYSCORE', KEYS[1], '(' .. ARGV[2], '+inf', 'LIMIT', 0, 32)) do
  local key = ARGV[1] .. id
  local value = redis.call('GET', key)
  if value then
    table.insert(leases, {id, value, redis.call('PTTL', key)})
  end
end
redis.call('SET', KEYS[2], '1', 'EX', 8)
return leases
`;

export function startEarWorker(): () => void {
  const redis = new Redis(process.env.REDIS_URL ?? 'redis://redis:6379', {
    enableOfflineQueue: false,
    autoResendUnfulfilledCommands: false,
    commandTimeout: REDIS_IO_MS,
    connectTimeout: REDIS_IO_MS,
    maxRetriesPerRequest: 0,
    retryStrategy: () => POLL_MS,
  });
  let media: ChildProcess | undefined;
  let epoch = 0;
  let inFlight: symbol | undefined;
  let closing = false;
  const sessions = new Sessions<EarLease>({
    send,
    refresh({ id, lease }, generation) {
      return send({ type: 'refresh', id, generation, expiresAt: lease.expiresAt, sources: lease.sources });
    },
    reset: () => { media?.kill('SIGKILL'); },
    clearReady: () => {},
  }, sameEarRoute);

  function send(command: EarCommand): boolean {
    if (command.type === 'start' && !media) {
      try {
        const child = fork(new URL('./earMedia.ts', import.meta.url), {
          execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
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
      } catch {
        return false;
      }
    }

    if (!media?.connected || media.killed) return false;
    const child = media;
    child.send(command, (error) => { if (error) child.kill('SIGKILL'); });
    return true;
  }

  function lostRedis(): void {
    ++epoch;
    sessions.closeAll();
  }

  async function poll(): Promise<void> {
    if (closing || inFlight || redis.status !== 'ready') return;
    const request = Symbol();
    inFlight = request;
    const currentEpoch = epoch;
    const sampledAt = performance.now();
    const wallTime = Date.now();
    const watchdog = setTimeout(() => {
      lostRedis();
      redis.disconnect(true);
      if (inFlight === request) inFlight = undefined;
    }, REDIS_IO_MS);
    try {
      const rows = await redis.eval(readLeases, 2, INDEX, HEARTBEAT, LEASE, wallTime) as [string, string, number][];
      if (currentEpoch !== epoch || closing) return;
      const snapshots = rows.flatMap(([id, raw, ttl]) => {
        const snapshot = readEarLease(id, raw, ttl, sampledAt, wallTime);
        return snapshot ? [snapshot] : [];
      });
      sessions.reconcile(snapshots);
    } catch {
      if (currentEpoch === epoch) {
        lostRedis();
        redis.disconnect(true);
      }
    } finally {
      clearTimeout(watchdog);
      if (inFlight === request) inFlight = undefined;
    }
  }

  const timer = setInterval(() => { void poll(); }, POLL_MS);
  redis.on('ready', () => { void poll(); });
  redis.on('close', lostRedis);
  redis.on('error', lostRedis);

  return () => {
    closing = true;
    clearInterval(timer);
    sessions.closeAll();
    if (redis.status === 'ready') void redis.del(HEARTBEAT).catch(() => undefined);
    setTimeout(() => {
      media?.kill('SIGKILL');
      redis.disconnect();
    }, CLEANUP_MS);
  };
}
