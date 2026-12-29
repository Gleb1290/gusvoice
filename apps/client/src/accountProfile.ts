import type { GatewayServerMessage, User } from '@gusvoice/shared';
import { useEffect, useSyncExternalStore } from 'react';
import { api, apiFor } from './api';
import { activeInstance, activeInstanceId, instances, type Instance } from './config';
import { accountHome, connectionKey } from './connectionRules';
import { linkedSession } from './memberDirectRules';
import { useStore } from './store';
import { acceptProfile, onConnectionEnd, recentProfile, useConnectionStates } from './unifiedClient';

type StatusUpdate = Parameters<typeof api.setStatus>[0];
type StatusEvent = Extract<GatewayServerMessage, { t: 'self.status' | 'user.status' }>;
type Owner = { home: Instance; key: string; epoch: number };
const confirmLogin = 'Подтвердите вход в свою учётку, чтобы изменить статус.';
const listeners = new Set<() => void>();
let snapshot: { key: string; user: User } | null = null;
let loading: { key: string; epoch: number } | null = null;
let request = 0;

function owner(): Owner | null {
  const { user, instanceEpoch, switching } = useStore.getState();
  if (switching || !user?.homeInstance) return null;
  const host = activeInstance();
  const home = accountHome(instances(), activeInstanceId());
  if (!host || !home || host.userId !== user.id || !linkedSession(home, host, user.homeInstance.instanceId)) return null;
  return { home, key: connectionKey(home), epoch: instanceEpoch };
}

function current(source: Owner) {
  const now = owner();
  return now?.key === source.key && now.epoch === source.epoch;
}

function publish(source: Owner, user: User) {
  if (user.homeInstance || user.id !== source.home.userId || !current(source)) return;
  snapshot = { key: source.key, user };
  acceptProfile(source.home, user);
  // Автоматика и виджет видят авторитетный статус. Домашние id, почта,
  // роли и настройки учётки в состояние открытого сервера не копируются.
  useStore.getState().applySelfStatus(user.status, user.statusAuto === true);
  listeners.forEach((f) => f());
}

onConnectionEnd((id) => {
  if (!id || id === owner()?.home.id || !owner()) {
    snapshot = null;
    loading = null;
    ++request;
    listeners.forEach((f) => f());
  }
});

export function observeAccountStatus(inst: Instance, msg: StatusEvent) {
  if (inst.guestOf || (msg.t === 'user.status' && msg.userId !== inst.userId)) return;
  const source = owner();
  if (!source || source.key !== connectionKey(inst)) return;
  const profile = snapshot?.key === source.key ? snapshot.user : recentProfile(source.home);
  if (!profile) return;
  publish(source, msg.t === 'self.status'
    ? { ...profile, status: msg.status, statusAuto: msg.statusAuto }
    : { ...profile, customStatus: msg.customStatus });
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};

/** Никаких запросов к серверу участника за данными собственной учётки. */
export function useAccountProfile() {
  const active = useStore((s) => s.user);
  const epoch = useStore((s) => s.instanceEpoch);
  const switching = useStore((s) => s.switching);
  const states = useConnectionStates();
  const cached = useSyncExternalStore(subscribe, () => snapshot);
  const source = active?.homeInstance && !switching ? owner() : null;
  const key = source?.key;
  const state = source && states.get(source.home.id);
  const ready = !!source && state !== 'denied' && state !== 'expired' && state !== 'offline';
  useEffect(() => {
    if (!source || !ready || (loading && loading.key === key && loading.epoch === epoch)) return;
    const profile = recentProfile(source.home);
    if (profile) {
      publish(source, profile);
      return;
    }
    const job = loading = { key: source.key, epoch };
    const before = request;
    const previous = snapshot;
    void apiFor(source.home.id).me().then((user) => {
      if (loading === job && before === request && snapshot === previous) publish(source, user);
    }).catch(() => {}).finally(() => { if (loading === job) loading = null; });
  }, [key, epoch, ready, state]);
  const user = !active?.homeInstance ? active : ready && cached?.key === key ? cached?.user : null;
  return { user, home: source?.home, ready: active?.homeInstance ? !!user : !!active };
}

/** Сначала подтверждение дома. Зеркалим только опубликованную часть
 * и только сессиям той же учётки, не затрагивая самостоятельные профили. */
export async function saveAccountStatus(body: StatusUpdate) {
  const { user, instanceEpoch: epoch, switching } = useStore.getState();
  if (!user || switching) throw new Error(confirmLogin);
  const ticket = ++request;
  if (!user.homeInstance) {
    const updated = await api.setStatus(body);
    const now = useStore.getState();
    if (ticket === request && now.instanceEpoch === epoch && now.user?.id === user.id && !now.user.homeInstance &&
        updated.id === user.id && !updated.homeInstance) now.setAuth(updated);
    return;
  }
  const source = owner();
  if (!source) throw new Error(confirmLogin);
  const updated = await apiFor(source.home.id).setStatus(body);
  if (ticket !== request || !current(source)) return;
  if (updated.id !== source.home.userId || updated.homeInstance) throw new Error(confirmLogin);
  publish(source, updated);
  if (body.status && updated.status !== body.status) return;
  for (const entry of instances()) {
    if (!linkedSession(source.home, entry, user.homeInstance.instanceId)) continue;
    void apiFor(entry.id).setStatus(body).catch(() => {});
  }
}
