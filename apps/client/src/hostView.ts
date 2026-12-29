import { activeInstance, instances } from './config';
import { bgUnread } from './bgGateways';
import { connectionKey } from './connectionRules';
import { recentProfile, unifiedClientEnabled } from './unifiedClient';
import { useStore } from './store';

type View = Pick<ReturnType<typeof useStore.getState>,
  'servers' | 'pushMutedServers' | 'pushMutedDmUsers' | 'pushMuteUntil' | 'pushAlwaysTargets' | 'blockedUsers'>;

// Привязка живёт ровно столько, сколько подтверждённый профиль. Не храним каналы,
// тексты сообщений, роли или баланс. При открытии сервера всегда запрашиваем его права.
const views = new Map<string, { scope: string; at: number; view: View }>();
const loaded = new Map<string, number>();

export function noteViewLoaded() {
  const record = activeInstance();
  if (record && unifiedClientEnabled()) loaded.set(record.id, Date.now());
}

export function rememberHostView() {
  const record = activeInstance();
  const state = useStore.getState();
  const at = record && loaded.get(record.id);
  if (!at || !record || !recentProfile(record) || state.switching || state.user?.id !== record.userId) return;
  const { servers, pushMutedServers, pushMutedDmUsers, pushMuteUntil, pushAlwaysTargets, blockedUsers } = state;
  views.set(record.id, {
    scope: connectionKey(record), at,
    view: {
      servers: servers.map(({ lastMessage: _preview, ...server }) => server),
      pushMutedServers, pushMutedDmUsers, pushMuteUntil, pushAlwaysTargets, blockedUsers,
    },
  });
}

export function forgetHostViews() {
  views.clear();
  loaded.clear();
}

export function restoreHostView(id: string) {
  const record = instances().find((i) => i.id === id);
  const saved = views.get(id);
  if (!record || !saved || !recentProfile(record) || Date.now() - saved.at > 15_000 ||
      saved.scope !== connectionKey(record) || record.servers?.length !== saved.view.servers.length ||
      !record.servers.every((s) => saved.view.servers.some((item) => item.id === s.id))) return null;
  const badge = bgUnread()[id];
  if (!badge || badge.down) return null;
  const unreadServers: Record<string, number> = {};
  const mentionServers: Record<string, number> = {};
  for (const [serverId, counts] of Object.entries(badge.servers)) {
    if (counts.unread) unreadServers[serverId] = counts.unread;
    if (counts.mentions) mentionServers[serverId] = counts.mentions;
  }
  return { ...saved.view, unreadServers, mentionServers };
}
