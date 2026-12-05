import { publishToUser } from '../realtime.js';
import { listBotActivities } from './botActivity.js';
import { activityChangeAudience, type BotActivityTarget } from './botActivityDeliveryRules.js';
import { botActivityDmAudience, botActivityServerAudience } from './botActivityVisibility.js';

/**
 * Route an invalidation using current access. Pass the affected targets on a write or clear:
 * a bot may have statuses in multiple places at the same time. Targets stay on the backend.
 * The one-argument form refreshes the audience of the current list.
 * IO errors reach the caller so an outbox retry can resend the invalidation.
 */
export async function notifyBotActivity(botId: string, changed?: readonly BotActivityTarget[]): Promise<void> {
  const targets = changed ?? await listBotActivities(botId);
  const audience = await activityChangeAudience(targets, {
    server: (serverId, channelId) => botActivityServerAudience(botId, serverId, channelId),
    dm: () => botActivityDmAudience(botId),
  });
  await Promise.all([...audience].map((id) => publishToUser(id, { t: 'bot.activity', botId })));
}
