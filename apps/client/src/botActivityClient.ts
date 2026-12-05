import { useMemo, useSyncExternalStore } from 'react';
import { api } from './api';
import type { BotActivityScope } from './botActivity';
import { createBotActivityCache } from './botActivityCache';

export const botActivityCache = createBotActivityCache(async (scope, signal) => api.botActivities(scope, signal));

export function useBotActivitySnapshot(serverId?: string, botId?: string) {
  const { get, subscribe } = useMemo(() => {
    const scope: BotActivityScope | undefined = serverId ? { serverId } : botId ? { botId } : undefined;
    return {
      get: () => scope && botActivityCache.get(scope),
      subscribe: (onChange: () => void) => scope ? botActivityCache.subscribe(scope, onChange) : () => {},
    };
  }, [serverId, botId]);
  return useSyncExternalStore(subscribe, get);
}
