import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { requireAuth } from '../auth.js';
import { changeExternalPolicy } from '../externalPolicy.js';
import { publishToServer } from '../realtime.js';
import { serializeRole } from '../serialize.js';

const params = z.object({ id: z.string().min(1) });
const proposal = z.object({ separate: z.boolean() }).strict();
const confirmation = proposal.extend({ revision: z.string().regex(/^[0-9a-f]{64}$/) });

export async function externalPolicyRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', requireAuth);
  app.post('/servers/:id/external-policy/preview', async (req, reply) => {
    const { id } = params.parse(req.params);
    const { separate } = proposal.parse(req.body);
    const result = await changeExternalPolicy(id, req.user!.sub, separate);
    if (!result.ok) return reply.code(result.code).send({ error: result.error });
    return reply.header('Cache-Control', 'no-store').send(result.preview);
  });

  app.put('/servers/:id/external-policy', async (req, reply) => {
    const { id: serverId } = params.parse(req.params);
    const { separate, revision } = confirmation.parse(req.body);
    const userId = req.user!.sub;
    const result = await changeExternalPolicy(serverId, userId, separate, revision);
    if (!result.ok) return reply.code(result.code).send({ error: result.error });
    const { roleId, roles } = result.saved!;
    await writeAudit(serverId, userId, separate ? 'role.create' : 'role.delete', {
      targetId: roleId, targetType: 'role',
      data: { name: 'Участники с других площадок', source: result.preview.source,
        affectedMembers: result.preview.memberCount, overrides: result.preview.overrides.length },
    });
    await publishToServer(serverId, { t: 'server.invalidate', serverId }, { permissionsChanged: true });
    return { roles: roles.map((row) => ({
      ...serializeRole(row),
      ...(row.isEveryone ? { canSetExternalPolicy: true } : {}),
    })).sort((a, b) => a.position - b.position) };
  });
}
