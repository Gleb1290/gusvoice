import { randomUUID } from 'node:crypto';
import { has, Permission } from '@gusvoice/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.js';
import { channels, serverBots } from '../db/schema.js';
import { getChannelPermissions } from '../permissions.js';
import { redisPub } from '../realtime.js';
import { notifyBotActivity } from './botActivityNotify.js';
import { dueActivityWork, runActivityTransaction, type BotActivityOperation } from './botActivityRedis.js';
import { BotApiError } from './botRules.js';
import { clearMyActivityParams, setMyActivityParams, type BotActivity } from './botWire.js';

const DEFAULT_TTL = 300;
export type ActivityScope = { server_id?: string; chat_id?: string };
type ActivityContent = Omit<BotActivity, 'expires_at' | 'updated_at'>;
type StoredActivity = { content: string; updated: number; expires: number };
type PendingActivity = { scope: ActivityScope };

const scopeOf = ({ server_id, chat_id }: ActivityScope) => chat_id ? 'c:' + chat_id : server_id ? 's:' + server_id : 'global';
const transact = (botId: string, operation: BotActivityOperation, ticket = randomUUID(), scope?: string, content?: string, ttl?: number) =>
  runActivityTransaction(redisPub, botId, operation, ticket, scope, content, ttl);
const forbidden = () => new BotApiError(403, 'Forbidden: activity scope is unavailable');

function activityOf(raw: string): BotActivity {
  const entry = JSON.parse(raw) as StoredActivity;
  const content = JSON.parse(entry.content) as ActivityContent;
  return { ...content, updated_at: entry.updated, expires_at: entry.expires };
}

async function memberServers(botId: string, serverIds: readonly string[]): Promise<Set<string>> {
  if (serverIds.length === 0) return new Set();
  const rows = await db.select({ id: serverBots.serverId }).from(serverBots)
    .where(and(eq(serverBots.botId, botId), inArray(serverBots.serverId, [...new Set(serverIds)])));
  return new Set(rows.map(({ id }) => id));
}

async function canSeeVoice(botId: string, channelId: string, serverId: string, query: Pick<typeof db, 'select'> = db) {
  const permissions = await getChannelPermissions(channelId, botId, query);
  return permissions?.serverId === serverId
    && has(permissions.permissions, Permission.VIEW_CHANNEL);
}

function checkMutation(result: unknown): void {
  if (result === -1) throw forbidden();
  if (typeof result === 'number' && result > 1) {
    const wait = result - 1;
    throw new BotApiError(429, 'Too Many Requests: retry after ' + wait, wait);
  }
}

export async function setBotActivity(botId: string, params: unknown): Promise<BotActivity> {
  const { server_id, chat_id, expires_in, ...content } = setMyActivityParams.parse(params);
  const write = async (scope: ActivityScope): Promise<BotActivity> => {
    const result = await transact(botId, 'set', randomUUID(), scopeOf(scope),
      JSON.stringify({ ...content, ...scope }), expires_in ?? DEFAULT_TTL);
    checkMutation(result);
    if (typeof result !== 'string') throw new Error('Invalid activity write result');
    return activityOf(result);
  };
  if (!server_id && !chat_id) return write({});

  return db.transaction(async (tx) => {
    let serverId = server_id;
    if (chat_id) {
      const [channel] = await tx.select({ serverId: channels.serverId }).from(channels)
        .where(and(eq(channels.id, chat_id), eq(channels.type, 'voice'))).limit(1);
      serverId = channel?.serverId;
    }
    if (!serverId) throw forbidden();
    // Uninstall waits for the write or wins first and removes the installation row.
    const [installation] = await tx.select({ id: serverBots.botId }).from(serverBots)
      .where(and(eq(serverBots.botId, botId), eq(serverBots.serverId, serverId))).for('key share');
    if (!installation || (chat_id && !(await canSeeVoice(botId, chat_id, serverId, tx)))) throw forbidden();
    return write({ server_id: serverId, chat_id });
  });
}

export async function clearBotActivity(botId: string, params: unknown): Promise<true> {
  const { all, ...scope } = clearMyActivityParams.parse(params);
  // Clearing an absent or inaccessible scope returns the same result and only affects this bot's data.
  checkMutation(await transact(botId, all ? 'all' : 'clear', randomUUID(), scopeOf(scope)));
  return true;
}

export async function renewBotActivity(botId: string): Promise<true> {
  await transact(botId, 'heartbeat');
  return true;
}

export async function clearBotActivities(botId: string): Promise<void> {
  await transact(botId, 'admin_all');
}

export async function clearBotServerActivities(botId: string, serverId: string): Promise<void> {
  await transact(botId, 'admin_server', randomUUID(), serverId);
}

export async function clearBotChannelActivity(botId: string, channelId: string, source: 'leave' | 'presence' = 'leave'): Promise<void> {
  await transact(botId, source === 'presence' ? 'presence_exit' : 'exit', randomUUID(), scopeOf({ chat_id: channelId }));
}

/** Current state for the bot and the delivery layer, which separately authorizes each viewer. */
export async function listBotActivities(botId: string): Promise<BotActivity[]> {
  const raw = await transact(botId, 'list');
  if (!Array.isArray(raw)) throw new Error('Invalid activity list result');
  const activities = raw.map(activityOf);
  const accessible = await memberServers(botId, activities.flatMap((activity) => activity.server_id ? [activity.server_id] : []));
  const checked = await Promise.all(activities.map(async (activity) => {
    const { server_id: serverId, chat_id: channelId } = activity;
    if (!serverId) return !channelId;
    return accessible.has(serverId) && (!channelId || await canSeeVoice(botId, channelId, serverId));
  }));
  const now = Math.floor(Date.now() / 1000);
  return activities.filter((activity, i) => checked[i] && activity.expires_at > now);
}

/** Any backend process can drain due work. Redis reserves each notification and retries interrupted sends. */
export function startBotActivityJobs(): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const { expirations, notifications } = await dueActivityWork(redisPub);
      await Promise.all(expirations.map((botId) => transact(botId, 'expire')));
      const ids = await notifications();
      await Promise.allSettled(ids.map(async (botId) => {
        const ticket = randomUUID();
        try {
          const entries = await transact(botId, 'claim', ticket);
          if (!Array.isArray(entries) || entries.length === 0) return;
          const changed: ActivityScope[] = [];
          for (let i = 1; i < entries.length; i += 2) {
            changed.push((JSON.parse(entries[i]) as PendingActivity).scope);
          }
          await notifyBotActivity(botId, changed);
          await transact(botId, 'sent', ticket, '', JSON.stringify(entries));
        } catch (error) {
          console.warn('[bots] activity notification:', error);
        }
      }));
    } catch (error) {
      console.warn('[bots] activity jobs:', error);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => { void tick(); }, 200);
  timer.unref();
  return () => clearInterval(timer);
}
