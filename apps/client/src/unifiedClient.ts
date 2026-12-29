import { useSyncExternalStore } from 'react';
import type { User } from '@gusvoice/shared';
import type { Instance } from './configRules';
import { connectionKey, type ConnectionState } from './connectionRules';

/** Читается один раз при запуске. Переключение работающих шлюзов посреди перехода небезопасно. */
const enabled = (() => {
  try { return localStorage.getItem('gv_unified_client') !== '0'; } catch { return true; }
})();

export function unifiedClientEnabled(): boolean {
  return enabled;
}

const listeners = new Set<() => void>();
const retryListeners = new Set<(id: string) => void>();
const endListeners = new Set<(id?: string) => void>();
export function onConnectionEnd(fn: (id?: string) => void) {
  endListeners.add(fn);
  return () => { endListeners.delete(fn); };
}
const profiles = new Map<string, { key: string; user: User; at: number }>();
let states: ReadonlyMap<string, ConnectionState> = new Map();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};
const snapshot = () => states;

export function useConnectionStates(): ReadonlyMap<string, ConnectionState> {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export function reportConnection(id: string, value: ConnectionState | undefined): void {
  if (value !== 'ready' && value !== 'checking') profiles.delete(id);
  if (!enabled || states.get(id) === value) return;
  const next = new Map(states);
  if (value) next.set(id, value);
  else next.delete(id);
  states = next;
  if (value === 'denied' || value === 'expired') for (const fn of endListeners) fn(id);
  for (const listener of listeners) listener();
}

export function connectionStatus(id: string): ConnectionState | undefined {
  return states.get(id);
}

export function onConnectionRetry(fn: (id: string) => void) {
  retryListeners.add(fn);
  return () => { retryListeners.delete(fn); };
}

export function retryConnection(id: string) {
  for (const fn of retryListeners) fn(id);
}

/** Короткий буфер уже полученного /auth/me. В localStorage не попадают ни профиль, ни его права. */
export function acceptProfile(instance: Instance, user: User) {
  if (!enabled || !instance.token || !user.id || (instance.userId && user.id !== instance.userId)) return;
  profiles.set(instance.id, { key: connectionKey(instance), user, at: Date.now() });
  reportConnection(instance.id, 'ready');
}

export function recentProfile(instance: Instance): User | null {
  const cached = profiles.get(instance.id);
  if (!enabled || !cached || !instance.token || states.get(instance.id) !== 'ready' ||
      cached.key !== connectionKey(instance) || Date.now() - cached.at > 30_000) return null;
  return cached.user;
}

export function forgetConnections() {
  for (const fn of endListeners) fn();
  profiles.clear();
  states = new Map();
  for (const listener of listeners) listener();
}
