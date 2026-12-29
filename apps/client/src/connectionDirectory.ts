import { useEffect, useSyncExternalStore } from 'react';
import { apiFor } from './api';
import { activeInstanceId, instances, normalizeServerInput, updateInstance, type Instance } from './config';
import { homeEntry } from './configRules';
import { connectionKey, unboundGuest } from './connectionRules';
import { onBgGuestLinks, syncBgGateways } from './bgGateways';
import { dropGoneGuests, ensureGuestSession, guestEntryFor, onGuestEntriesChanged, renewKnownGuest } from './guestJoin';
import { enrollGuestDevice } from './guestDevice';
import { placeHidden, type RailPlace } from './railRules';
import { useStore } from './store';
import { connectionStatus, retryConnection, unifiedClientEnabled, useConnectionStates } from './unifiedClient';

type Directory = { owner: string; places: RailPlace[] };
let directory: Directory | null = null;
const listeners = new Set<() => void>();
function publish(value: Directory | null) {
  directory = value;
  for (const fn of listeners) fn();
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function useGuestDirectory(home: Instance | null): RailPlace[] | null {
  const scope = home && connectionKey(home);
  return useSyncExternalStore(subscribe, () => directory && directory.owner === scope ? directory.places : null);
}

function currentHome() {
  return homeEntry(instances(), activeInstanceId());
}

/** Индекс нужен для обнаружения новых мест и отзывов. Уже сохранённый маршрут
 * не ждёт ни ответа на /fed/my-guest, ни запуска компонента списка серверов. */
export function usePrepareConnections() {
  const rev = useStore((s) => s.guestLinksRev);
  const home = currentHome();
  const scope = unifiedClientEnabled() && home?.userId && home.token ? connectionKey(home) : null;
  const state = useConnectionStates();
  const ready = !!home && state.get(home.id) === 'ready';
  useEffect(() => {
    if (!scope || !ready || !home) {
      if (directory && directory.owner !== scope) publish(null);
      return;
    }
    let disposed = false;
    let pending = false;
    let dirty = false;
    let checked = 0;
    const owner = home;
    const current = () => {
      const active = currentHome();
      return !disposed && !!active && connectionKey(active) === scope;
    };
    async function prepare(list: RailPlace[]) {
      const queue = list.filter((place) => place.linkState === 'active' &&
        !placeHidden(place, owner.hiddenGuests) && place.servers.some((s) => s.state === 'active'));
      async function worker() {
        while (current()) {
          const place = queue.shift();
          if (!place) return;
          const existing = guestEntryFor(place.instanceId, place.domain);
          // Запись без сессии часто означает явное «Завершить сессию».
          // Не подписываемся заново по факту наличия членства на этом сервере.
          if (placeHidden(place, currentHome()?.hiddenGuests)) continue;
          if (existing ? !existing.token : unboundGuest(instances(), owner, place.instanceId, place.domain)) continue;
          try {
            const entry = existing ?? (await ensureGuestSession(place)).entry;
            if (!current() || entry.federationInstanceId !== place.instanceId) continue;
            const origin = normalizeServerInput(place.clientOrigin || '');
            if (origin && !entry.clientOrigin) updateInstance(entry.id, { clientOrigin: origin });
            const previous = connectionStatus(entry.id);
            if (previous === 'denied') continue;
            const refreshed = existing && await renewKnownGuest(entry);
            if (!current()) return;
            if (!existing || refreshed) {
              syncBgGateways(activeInstanceId());
              publish({ owner: scope!, places: [...list] });
              if (refreshed && (previous === 'expired' || previous === 'checking')) retryConnection(entry.id);
            }
            await enrollGuestDevice(entry.id);
          } catch {
            // Сбой одной площадки не останавливает подготовку остальных.
          }
        }
      }
      await Promise.all([worker(), worker()]);
    }
    async function refresh() {
      if (!current()) return;
      if (pending) { dirty = true; return; }
      pending = true;
      checked = Date.now();
      try {
        const api = apiFor(owner.id);
        const info = await api.instance();
        if (!current() || !info.federation) return;
        const view = await api.fedMyGuest();
        if (!current() || !Array.isArray(view?.places)) return;
        dropGoneGuests(owner.id, view.places);
        publish({ owner: scope!, places: view.places });
        await prepare(view.places);
      } catch {
        // Недоступный дом не отзывает существующие членства.
      } finally {
        pending = false;
        if (dirty && current()) { dirty = false; void refresh(); }
      }
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && Date.now() - checked > 600_000) void refresh();
    };
    const offLinks = onBgGuestLinks((id) => { if (id === owner.id) void refresh(); });
    const offEntries = onGuestEntriesChanged(() => syncBgGateways(activeInstanceId()));
    document.addEventListener('visibilitychange', onVisibility);
    const timer = window.setInterval(onVisibility, 12 * 60 * 60 * 1000);
    void refresh();
    return () => {
      disposed = true;
      window.clearInterval(timer);
      offLinks();
      offEntries();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [scope, rev, ready]);
}
