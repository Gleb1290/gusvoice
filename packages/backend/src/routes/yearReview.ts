import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../auth.js';
import { yearReviewEnabled } from '../instanceSetup.js';
import { ownYearReview } from '../yearReview.js';

export async function yearReviewRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { serverId: string } }>('/servers/:serverId/year-review', { preHandler: requireAuth }, async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const report = await yearReviewEnabled() && await ownYearReview(req.params.serverId, req.user!.sub);
    if (!report || !await yearReviewEnabled()) return reply.code(404).send({ error: 'not found' });
    return { report };
  });
}
