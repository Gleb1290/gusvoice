import type { FastifyInstance } from 'fastify';
import { rateHit } from '../authGuard.js';
import { redisPub } from '../realtime.js';
import { registerDeviceRoutes } from '../routes/federationDevice.js';
import { refreshCapabilities } from './directorySync.js';
import { federation } from './instance.js';
import { instanceBanFor } from './instanceBan.js';
import { readInstanceMeta } from './instanceMeta.js';
import { getLink } from './links.js';
import { peerPublicKey } from './peerAuth.js';

/** Ключи соседей нужны только при регистрации. Восстановление обрабатывается локально. */
export async function federationDeviceRoutes(app: FastifyInstance) {
  await registerDeviceRoutes(app, {
    identity: () => federation.identity()?.instanceId ?? null,
    signingKey: () => federation.signingKey(),
    link: getLink,
    refresh: (link) => refreshCapabilities(link, Date.now(), { force: true }),
    paused: async () => (await readInstanceMeta()).paused,
    banned: instanceBanFor,
    key: async (link, kid) => (await peerPublicKey(link, kid)) ?? peerPublicKey(link, kid, true),
    limit: rateHit,
    putOnce: async (key, ttl) => (await redisPub.set(key, '1', 'PX', ttl, 'NX')) === 'OK',
    take: async (key) => (await redisPub.getdel(key)) === '1',
  });
}
