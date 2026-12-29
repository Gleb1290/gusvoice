import { activeInstanceId, channelOrigin, instances } from './config';
import { channelDestination } from './channelLinkRules';
import { requestFeedJump } from './feedJump';
import { switchInstance } from './instanceSwitch';
import { setPendingOpen, type PendingOpen } from './pendingOpen';
import { useStore } from './store';
import { subscribeToServer } from './sockets';
import { toast } from './toast';
import { connectionStatus, retryConnection, unifiedClientEnabled } from './unifiedClient';

let navigation = 0;

/** Повторяем проверку после каждой страницы. В это время пользователь может
 * уже открыть ЛС или одноимённый канал другого хоста. */
export async function revealMessage(channelId: string, messageId: string, stale: () => boolean) {
  const request = ++navigation;
  let more = true;
  for (let page = 0; ; page++) {
    if (stale() || request !== navigation) return;
    const s = useStore.getState();
    if (s.currentChannelId !== channelId || s.view !== 'server' || s.mobilePane !== 'content' ||
        !s.bootstrap?.channels.some((c) => c.id === channelId && c.type === 'text')) return;
    if (s.messagesByChannel[channelId]?.some((m) => m.id === messageId)) {
      requestFeedJump(channelId, messageId);
      return;
    }
    if (!more || page === 40) break;
    more = await s.loadOlderMessages(channelId);
  }
  if (!stale() && request === navigation && useStore.getState().currentChannelId === channelId) {
    toast('info', 'Сообщение не найдено в доступной истории');
  }
}

async function openHere(target: PendingOpen) {
  const origin = useStore.getState();
  const stale = () => origin.instanceEpoch !== useStore.getState().instanceEpoch ||
    target.instanceId !== activeInstanceId() || origin.user?.id !== useStore.getState().user?.id;
  try {
    await origin.openServer(target.serverId, target.channelId);
    if (stale()) return;
    const s = useStore.getState();
    if (s.currentServerId !== target.serverId || s.view !== 'server') return;
    subscribeToServer(target.serverId);
    if (!s.bootstrap?.channels.some((c) => c.id === target.channelId)) {
      toast('info', 'Канал больше недоступен');
    } else if (target.channelId && target.messageId) {
      await revealMessage(target.channelId, target.messageId, stale);
    }
  } catch {
    if (!stale()) toast('error', 'Не удалось открыть канал по ссылке');
  }
}

/** При старте и смене хоста канал открывается после проверки профиля и загрузки списка. */
export function routeChannelLink(url: string, starting = false) {
  if (!unifiedClientEnabled()) return false;
  const active = activeInstanceId();
  const destination = channelDestination(url, instances(), active, channelOrigin);
  if (!destination) return false;
  const here = destination.instanceId === active;
  const ready = here && connectionStatus(destination.instanceId) === 'ready' && !!useStore.getState().user;
  if (!starting && ready) void openHere(destination);
  else {
    setPendingOpen(destination);
    if (!here) void switchInstance(destination.instanceId);
    else if (!starting) retryConnection(destination.instanceId);
  }
  return true;
}
