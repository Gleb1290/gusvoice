import { has, Permission } from '@gusvoice/shared';
import { aliasedTable, and, eq, isNull, notExists, or } from 'drizzle-orm';
import { superAdminId } from '../auth.js';
import { conversationShownTo, findDirect } from '../conversations.js';
import { db } from '../db/index.js';
import { bots, channels, conversationMembers, conversations, serverBots, serverMembers, userBlocks, users } from '../db/schema.js';
import { getChannelAudience, getChannelPermissions, getServerChannelPermissions } from '../permissions.js';

const botMember = aliasedTable(serverMembers, 'activity_bot_member');
const botConversationMember = aliasedTable(conversationMembers, 'activity_bot_conversation_member');

function activeInstallation() {
  return and(
    eq(botMember.serverId, serverBots.serverId), eq(botMember.userId, serverBots.botId), eq(botMember.state, 'active'),
  );
}

/** Read the block relationship from the database, including on a second gateway process. */
function unblocked(viewerId: string | typeof conversationMembers.userId | typeof serverMembers.userId, botId: string | typeof serverBots.botId) {
  return notExists(db.select({ id: userBlocks.blockerId }).from(userBlocks).where(or(
    and(eq(userBlocks.blockerId, viewerId), eq(userBlocks.blockedId, botId)),
    and(eq(userBlocks.blockerId, botId), eq(userBlocks.blockedId, viewerId)),
  )));
}

export async function serverActivityView(serverId: string, viewerId: string) {
  const permissions = await getServerChannelPermissions(serverId, viewerId);
  if (!permissions) return null;
  const installations = await db.select({
    botId: serverBots.botId, hidden: serverBots.activityHidden, disabledAt: bots.disabledAt,
  })
    .from(serverBots)
    .innerJoin(botMember, activeInstallation())
    .innerJoin(bots, eq(bots.userId, serverBots.botId))
    .innerJoin(users, eq(users.id, serverBots.botId))
    .where(and(eq(serverBots.serverId, serverId), isNull(users.deletedAt), unblocked(viewerId, serverBots.botId)));
  return { installations, permissions };
}

export async function canSeeBotActivityInDm(botId: string, viewerId: string): Promise<boolean> {
  const conv = await findDirect(viewerId, botId);
  if (!conv) return false;
  const [member] = await db.select({ id: conversationMembers.userId }).from(conversationMembers)
    .innerJoin(botConversationMember, and(
      eq(botConversationMember.conversationId, conversationMembers.conversationId),
      eq(botConversationMember.userId, botId), isNull(botConversationMember.leftAt),
    ))
    .where(and(eq(conversationMembers.conversationId, conv.id), eq(conversationMembers.userId, viewerId),
      isNull(conversationMembers.leftAt), unblocked(viewerId, botId)));
  return !!member && await conversationShownTo(conv.id, viewerId);
}

export async function botActivityDmAudience(botId: string): Promise<string[]> {
  const rows = await db.select({ userId: conversationMembers.userId, conversationId: conversations.id })
    .from(conversationMembers)
    .innerJoin(conversations, and(eq(conversations.id, conversationMembers.conversationId), eq(conversations.kind, 'direct')))
    .innerJoin(botConversationMember, and(
      eq(botConversationMember.conversationId, conversations.id),
      eq(botConversationMember.userId, botId), isNull(botConversationMember.leftAt),
    ))
    .innerJoin(users, eq(users.id, conversationMembers.userId))
    .where(and(isNull(conversationMembers.leftAt), eq(users.bot, false), isNull(users.deletedAt),
      unblocked(conversationMembers.userId, botId)));
  const visible = await Promise.all(rows.map(async ({ conversationId, userId }) =>
    await conversationShownTo(conversationId, userId) ? userId : null));
  return visible.filter((id): id is string => id !== null);
}

/** Bot activity in this voice channel also ends when the bot loses access. */
export async function botActivityChannel(botId: string, channelId: string) {
  const [room] = await db.select({ serverId: channels.serverId }).from(channels)
    .innerJoin(serverBots, and(eq(serverBots.serverId, channels.serverId), eq(serverBots.botId, botId)))
    .innerJoin(botMember, activeInstallation())
    .where(and(eq(channels.id, channelId), eq(channels.type, 'voice'), eq(serverBots.activityHidden, false)));
  if (!room) return null;
  const access = await getChannelPermissions(channelId, botId);
  if (!access || !has(access.permissions, Permission.VIEW_CHANNEL)) return null;
  return room;
}

export async function botActivityServerAudience(botId: string, serverId?: string, channelId?: string): Promise<string[]> {
  if (channelId && (!serverId || (await botActivityChannel(botId, channelId))?.serverId !== serverId)) return [];
  const visible = channelId ? await getChannelAudience(channelId) : null;
  if (channelId && (!visible || visible.serverId !== serverId)) return [];

  const rows = await db.selectDistinct({ userId: serverMembers.userId }).from(serverBots)
    .innerJoin(botMember, activeInstallation())
    .innerJoin(serverMembers, and(eq(serverMembers.serverId, serverBots.serverId), eq(serverMembers.state, 'active')))
    .innerJoin(users, eq(users.id, serverMembers.userId))
    .where(and(eq(serverBots.botId, botId), eq(serverBots.activityHidden, false),
      serverId ? eq(serverBots.serverId, serverId) : undefined,
      eq(users.bot, false), isNull(users.deletedAt), unblocked(serverMembers.userId, botId)));
  const allowed = visible ? new Set(visible.userIds) : null;
  const recipients = rows.map(({ userId }) => userId).filter((id) => !allowed || allowed.has(id));
  const admin = superAdminId();
  if (admin && !recipients.includes(admin) && (!allowed || allowed.has(admin))) {
    const [installation] = await db.select({ botId: serverBots.botId }).from(serverBots)
      .innerJoin(botMember, activeInstallation())
      .where(and(eq(serverBots.botId, botId), eq(serverBots.activityHidden, false),
        serverId ? eq(serverBots.serverId, serverId) : undefined, unblocked(admin, botId))).limit(1);
    if (installation) recipients.push(admin);
  }
  return recipients;
}
