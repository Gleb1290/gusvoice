import { FED_ERRORS } from '@gusvoice/shared';
import { and, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../auth.js';
import { heavyReadBlock, retryMessage } from '../authGuard.js';
import { isBlockedBy } from '../blocks.js';
import { db } from '../db/index.js';
import { serverMembers, users } from '../db/schema.js';
import { federation } from '../federation/instance.js';
import { isInstanceId } from '../federation/instanceIdentity.js';
import { getLink } from '../federation/links.js';
import { requireLocalUser } from '../guestGuard.js';
import { getMemberContext } from '../permissions.js';

const id = z.string().min(1).max(64);
const member = z.object({ id, uid: id });
const recipient = z.object({ instanceId: id.refine(isInstanceId), homeUserId: id });

/** Адрес для открытия 1:1. У сервера узнаём только пару действующего участника.
 * Дом подтверждает собственную пару и прямую связь. Политику отправки, в том числе
 * приватность адресата, по-прежнему проверяет /conv/direct, затем его дом. */
export async function memberAddressRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', requireAuth);
  app.addHook('preHandler', async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const wait = await heavyReadBlock(req.user!.sub);
    if (wait) return reply.code(429).header('Retry-After', String(wait)).send({ error: retryMessage(wait) });
  });

  app.get('/servers/:id/members/:uid/address', async (req, reply) => {
    const { id: serverId, uid } = member.parse(req.params);
    const me = req.user!.sub;
    const unavailable = () => reply.code(404).send({ error: 'member unavailable' });
    if (uid === me || !(await getMemberContext(serverId, me))) return unavailable();
    const [target] = await db.select({ home: users.homeInstanceId, userId: users.homeUserId })
      .from(serverMembers).innerJoin(users, eq(users.id, serverMembers.userId))
      .where(and(eq(serverMembers.serverId, serverId), eq(serverMembers.userId, uid),
        eq(serverMembers.state, 'active'), eq(users.bot, false), isNull(users.deletedAt))).limit(1);
    const self = federation.identity()?.instanceId;
    if (!target || !self || await isBlockedBy(me, uid)) return unavailable();
    if (target.home === null && target.userId === null) return { instanceId: self, homeUserId: uid };
    if (!target.home || target.home === self || !target.userId || (await getLink(target.home))?.state !== 'active') {
      return unavailable();
    }
    return { instanceId: target.home, homeUserId: target.userId };
  });

  app.get('/users/me/address', { preHandler: requireLocalUser }, async (req, reply) => {
    const me = req.user!.sub;
    const self = federation.identity()?.instanceId;
    if (!self) return reply.code(403).send({ error: FED_ERRORS.dmUnavailable });
    const target = z.union([z.object({}).strict(), recipient]).parse(req.query);
    if ('instanceId' in target) {
      // Не принимаем тень за местного даже при совпадении id. Для другого дома
      // строка может ещё не существовать до первого сообщения.
      const here = target.instanceId === self;
      if (!here) {
        const link = await getLink(target.instanceId);
        if (link?.state === 'paused') return reply.code(403).send({ error: FED_ERRORS.paused });
        if (link?.state !== 'active') return reply.code(403).send({ error: FED_ERRORS.noLink });
      }
      const [row] = await db.select({ id: users.id }).from(users)
        .where(here ? and(eq(users.id, target.homeUserId), isNull(users.homeInstanceId))
          : and(eq(users.homeInstanceId, target.instanceId), eq(users.homeUserId, target.homeUserId))).limit(1);
      // Отсутствие записи неотличимо от незаблокированного адресата.
      // Чужой список блокировок не проверяем и не раскрываем.
      if (row && await isBlockedBy(me, row.id)) {
        return reply.code(403).send({ error: FED_ERRORS.dmUnavailable });
      }
    }
    return { instanceId: self, homeUserId: me };
  });
}
