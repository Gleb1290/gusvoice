import { canPublishScreen, has, isVoiceAccountIdentity, Permission, roomForChannel } from '@gusvoice/shared';
import { and, eq } from 'drizzle-orm';
import { db } from './db/index.js';
import { channels } from './db/schema.js';
import { activeVoiceRooms, disconnectUser, listVoiceParticipants, restrictVoicePublishing } from './livekit.js';
import { botPublishGrant, publishSources } from './livekitRules.js';
import { getChannelPermissionsForServers } from './permissions.js';

const join = Permission.VIEW_CHANNEL | Permission.CONNECT;

const voice = { activeVoiceRooms, listVoiceParticipants, disconnectUser, restrictVoicePublishing };

export async function syncVoice(serverId: string, media = voice) {
  const rooms = await db.select({ id: channels.id }).from(channels)
    .where(and(eq(channels.serverId, serverId), eq(channels.type, 'voice')));
  const byName = new Map(rooms.map((c) => [roomForChannel(c.id), c.id]));
  const active = await media.activeVoiceRooms([...byName.keys()]);
  const contexts = new Map<string, ReturnType<typeof getChannelPermissionsForServers>>();
  let failed = false;
  for (const room of active) {
    const channelId = byName.get(room);
    if (!channelId) continue;
    try {
      const people = await media.listVoiceParticipants(room);
      for (const p of people) {
        // У слушателей по ссылке и ретрансляторов отдельный допуск, их нет в server_members.
        if (!isVoiceAccountIdentity(p.identity)) continue;
        const screen = p.identity.endsWith('#screen');
        const userId = screen ? p.identity.slice(0, -7) : p.identity;
        try {
          if (!contexts.has(userId)) contexts.set(userId, getChannelPermissionsForServers(userId, [serverId]));
          const server = (await contexts.get(userId)!).get(serverId);
          const rights = server?.perms.get(channelId) ?? 0n;
          const bot = server?.ctx.isBot;
          if (!has(rights, join) || (screen && !canPublishScreen(rights)) || (bot && !has(rights, Permission.SPEAK))) {
            await media.disconnectUser(room, p.identity);
          } else if (!screen && p.permission) {
            const allowed = bot ? botPublishGrant(rights).canPublishSources : publishSources(rights);
            await media.restrictVoicePublishing(room, p.identity, p.permission, allowed, !bot && has(rights, Permission.SEND_MESSAGES));
          }
        } catch { failed = true; }
      }
    } catch { failed = true; }
  }
  if (failed) throw new Error('incomplete voice access refresh');
}

// Не выпускаем параллельные обновления одного сервера с устаревшими правами. Если пока шёл
// запрос что-то изменилось, всегда перечитываем свежую политику в следующем проходе.
const pending = new Map<string, { dirty: boolean; work: Promise<void> }>();
const retry = new Map<string, NodeJS.Timeout>();

export function refreshVoiceAccess(serverId: string, attempt = 0): Promise<void> {
  const current = pending.get(serverId);
  if (current) {
    current.dirty = true;
    return current.work;
  }
  clearTimeout(retry.get(serverId));
  retry.delete(serverId);
  const state = { dirty: false, work: Promise.resolve() };
  state.work = (async () => {
    try {
      do {
        state.dirty = false;
        await syncVoice(serverId);
      } while (state.dirty);
    } catch {
      console.warn('[permissions] LiveKit access refresh failed', { serverId, attempt });
      const delay = [1000, 5000, 30000][attempt];
      if (delay) retry.set(serverId, setTimeout(() => void refreshVoiceAccess(serverId, attempt + 1), delay).unref());
    } finally { pending.delete(serverId); }
  })();
  pending.set(serverId, state);
  return state.work;
}
