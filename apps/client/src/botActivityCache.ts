import { parseBotActivitySnapshot, type BotActivityScope, type BotActivitySnapshot } from './botActivity';

type Entry = {
  scope: BotActivityScope;
  listeners: Set<() => void>;
  snapshot?: BotActivitySnapshot;
  pending?: { abort: AbortController; dirty: boolean };
};

function scopeKey(scope: BotActivityScope): string {
  return 'serverId' in scope ? `server:${scope.serverId}` : `bot:${scope.botId}`;
}

export function createBotActivityCache(load: (scope: BotActivityScope, signal: AbortSignal) => Promise<unknown>) {
  const entries = new Map<string, Entry>();
  let session = 0;

  function publish(entry: Entry, snapshot?: BotActivitySnapshot) {
    if (entry.snapshot === snapshot) return;
    entry.snapshot = snapshot;
    for (const listener of entry.listeners) listener();
  }

  function clear(entry: Entry) {
    const pending = entry.pending;
    entry.pending = undefined;
    pending?.abort.abort();
    publish(entry);
  }

  function refresh(entry: Entry) {
    if (entry.pending) {
      entry.pending.dirty = true;
      return;
    }
    const request = { abort: new AbortController(), dirty: false };
    entry.pending = request;
    void load(entry.scope, request.abort.signal)
      .then((response) => {
        if (entry.pending === request && !request.dirty) publish(entry, parseBotActivitySnapshot(response));
      })
      .catch((error: unknown) => {
        if (entry.pending !== request || request.dirty) return;
        const status = (error as { status?: number } | null)?.status;
        if (status === 401 || status === 403 || status === 404 || status === 405 || status === 501) publish(entry);
      })
      .finally(() => {
        if (entry.pending !== request) return;
        entry.pending = undefined;
        // Извещение могло прийти после того, как сервер сформировал ответ на GET.
        if (request.dirty) refresh(entry);
      });
  }

  return {
    get: (scope: BotActivityScope) => entries.get(scopeKey(scope))?.snapshot,
    subscribe(scope: BotActivityScope, listener: () => void): () => void {
      const key = scopeKey(scope);
      let entry = entries.get(key);
      if (entry) {
        entry.listeners.add(listener);
      } else {
        entry = { scope, listeners: new Set([listener]) };
        entries.set(key, entry);
        refresh(entry);
      }
      const active = entry;
      return () => {
        active.listeners.delete(listener);
        if (active.listeners.size) return;
        entries.delete(key);
        clear(active);
      };
    },
    onBotChanged(botId: string) {
      for (const entry of entries.values()) {
        // Бот мог впервые выставить статус на любом открытом сервере.
        if ('serverId' in entry.scope || entry.scope.botId === botId) refresh(entry);
      }
    },
    onServerAccessChanged(serverId: string, reload = true) {
      const entry = entries.get(scopeKey({ serverId }));
      if (!entry) return;
      clear(entry);
      if (reload) refresh(entry);
    },
    onGatewayReady() {
      for (const entry of entries.values()) refresh(entry);
    },
    onGatewayLost() {
      for (const entry of entries.values()) clear(entry);
    },
    onSessionEnded() {
      session++;
      for (const entry of entries.values()) clear(entry);
    },
    async setHidden(serverId: string, botId: string, hidden: boolean, save: () => Promise<unknown>) {
      const startedIn = session;
      await save();
      if (startedIn !== session) return;
      const entry = entries.get(scopeKey({ serverId }));
      if (!entry) return;
      if (entry.snapshot) {
        const byBot = new Map(entry.snapshot.byBot);
        const hiddenBotIds = new Set(entry.snapshot.hiddenBotIds);
        byBot.delete(botId);
        if (hidden) hiddenBotIds.add(botId);
        else hiddenBotIds.delete(botId);
        publish(entry, { byBot, hiddenBotIds });
      }
      refresh(entry);
    },
  };
}
