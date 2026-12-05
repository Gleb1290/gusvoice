import { has, Permission } from '@gusvoice/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { listBotActivities } from '../bots/botActivity.js';
import { visibleBotActivities } from '../bots/botActivityDeliveryRules.js';
import { botActivityChannel, canSeeBotActivityInDm, serverActivityView } from '../bots/botActivityVisibility.js';
import { botById, readBotSettings } from '../bots/botStore.js';

const id = z.string().min(1).max(64);
const query = z.union([z.object({ serverId: id }).strict(), z.object({ botId: id }).strict()]);
type Activity = Awaited<ReturnType<typeof listBotActivities>>[number];
type ActivityList = { activities: { botId: string; activity: Activity }[]; hiddenBotIds: string[] };

export async function readBotActivityList(req: FastifyRequest, reply: FastifyReply) {
  const target = query.safeParse(req.query);
  reply.header('Cache-Control', 'private, no-store');
  if (!target.success) return reply.code(400).send({ error: 'provide exactly one of serverId or botId' });

  const viewerId = req.user!.sub;
  const enabled = (await readBotSettings()).enabled;
  const result: ActivityList = { activities: [], hiddenBotIds: [] };

  if ('botId' in target.data) {
    const { botId } = target.data;
    if (!(await canSeeBotActivityInDm(botId, viewerId))) return reply.code(404).send({ error: 'not found' });
    const row = await botById(botId);
    if (!row) return reply.code(404).send({ error: 'not found' });
    if (enabled && !row.bot.disabledAt && !row.user.deletedAt) {
      const activities = await visibleBotActivities(await listBotActivities(botId), { kind: 'dm' });
      result.activities = activities.map((activity) => ({ botId, activity }));
    }
    return result;
  }

  const { serverId } = target.data;
  const view = await serverActivityView(serverId, viewerId);
  if (!view) return reply.code(404).send({ error: 'not a member' });
  result.hiddenBotIds = view.installations.filter((bot) => bot.hidden).map((bot) => bot.botId);
  if (!enabled) return result;

  const visible = await Promise.all(view.installations.filter((bot) => !bot.hidden && !bot.disabledAt).map(async ({ botId }) => {
    const activities = await visibleBotActivities(await listBotActivities(botId), {
      kind: 'server',
      serverId,
      async canSeeChannel(channelId) {
        if (!has(view.permissions.get(channelId) ?? 0n, Permission.VIEW_CHANNEL)) return false;
        return (await botActivityChannel(botId, channelId))?.serverId === serverId;
      },
    });
    return activities.map((activity) => ({ botId, activity }));
  }));
  result.activities = visible.flat();
  return result;
}
