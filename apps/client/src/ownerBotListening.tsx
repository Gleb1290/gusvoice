import { useSyncExternalStore } from 'react';
import { api, apiFor } from './api';
import { onOwnerBotListening } from './bgGateways';
import { activeInstanceId, instances } from './config';
import { useStore } from './store';
import { toast, updateToast } from './toast';

const latest = new Map<string, boolean>();
const listeners = new Set<() => void>();
const keyOf = (instanceId: string | null, userId: string, botId: string) => JSON.stringify([instanceId, userId, botId]);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function installOwnerBotListeningNotifications(): () => void {
  return onOwnerBotListening(({ instanceId, userId, botId, allowed }) => {
    latest.set(keyOf(instanceId, userId, botId), allowed);
    for (const listener of listeners) listener();

    const instance = instanceId ? instances().find((item) => item.id === instanceId) : undefined;
    const title = allowed ? 'Инстанс разрешил боту доступ к микрофонам' : 'Инстанс отозвал у бота доступ к микрофонам';
    const subtitle = (name: string) => instance?.name ? `${name} · ${instance.name}` : name;
    const notice = toast('info', title, subtitle(`Бот ${botId}`));
    const client = instanceId ? apiFor(instanceId) : api;
    void client.myBots().then(({ bots }) => {
      const bot = bots.find((item) => item.id === botId);
      if (bot) updateToast(notice, { subtitle: subtitle(bot.displayName || bot.username) });
    }).catch(() => { /* Keep the identifier if the name could not be loaded. */ });
  });
}

export function OwnerBotListeningStatus({ botId }: { botId: string }) {
  const userId = useStore((state) => state.user?.id);
  const instanceId = activeInstanceId();
  const allowed = useSyncExternalStore(subscribe, () =>
    userId ? latest.get(keyOf(instanceId, userId, botId)) : undefined,
  );
  if (allowed === undefined) return null;
  return (
    <p className="muted" role="status">
      {allowed ? 'По последнему уведомлению инстанса доступ к микрофонам разрешён.'
        : 'По последнему уведомлению инстанса разрешение на доступ к микрофонам отозвано.'}
    </p>
  );
}
