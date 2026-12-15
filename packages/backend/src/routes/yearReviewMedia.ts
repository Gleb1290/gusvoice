import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../auth.js';
import { rateHit, retryMessage } from '../authGuard.js';
import { yearReviewEnabled } from '../instanceSetup.js';
import { canViewYearReview } from '../yearReview.js';
import { yearReviewMedia } from '../yearReviewMedia.js';

export async function yearReviewMediaRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);
  app.get<{ Params: { serverId: string } }>('/servers/:serverId/year-review/status', async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const enabled = await yearReviewEnabled() && await canViewYearReview(req.params.serverId, req.user!.sub);
    return { enabled, media: enabled && yearReviewMedia.full };
  });

  app.get<{ Params: { serverId: string; pack: string } }>('/servers/:serverId/year-review/assets/:pack', async (req, reply) => {
    const { serverId, pack } = req.params;
    const user = req.user!.sub;
    if (!(await yearReviewEnabled()) || !(await canViewYearReview(serverId, user))) {
      return reply.code(404).send({ error: 'unavailable' });
    }
    const wait = await rateHit('year-review:' + user, 90, 60);
    if (wait) return reply.header('Retry-After', String(wait)).code(429).send({ error: retryMessage(wait) });
    const asset = await yearReviewMedia.open(pack);
    if (!asset) return reply.code(404).send({ error: 'unavailable' });
    const privateMedia = pack === 'film' || pack === 'song';
    if ('length' in asset) reply.header('Content-Length', asset.length);
    return reply.type(asset.type)
      .header('Cache-Control', privateMedia ? 'private, no-store' : 'private, max-age=3600')
      .header('X-Content-Type-Options', 'nosniff')
      .send(asset.stream);
  });
}
