import { useEffect, useSyncExternalStore } from 'react';
import { apiFor } from './api';
import { activeInstanceId, instances, onRegistryChange } from './config';
import { guestPushBridge, onPushChange } from './nativeUnifiedPush';
import { connectionStatus, onConnectionEnd, unifiedClientEnabled, useConnectionStates } from './unifiedClient';
import {
  GUEST_PUSH_MAX, guestRoutes, guestTargets, readGuestPermissions, type GuestPermission, type GuestTarget,
} from './guestPushRules';

const KEY = 'gv_guest_push_v1';
type State = 'pending' | 'ready' | 'legacy' | 'endpoint' | 'offline' | 'rejected' | 'storage';
const state = new Map<string, State>();
const listeners = new Set<() => void>();
let grants: GuestPermission[] = [];
let revision = 0;
const snapshot = () => revision;
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
function changed() {
  revision++;
  for (const fn of listeners) fn();
}
function targets() {
  const b = guestPushBridge();
  if (!b || !unifiedClientEnabled()) return new Map<string, GuestTarget>();
  return guestTargets(instances(), activeInstanceId(), b.path);
}

function randomId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');
}

function persist() {
  try {
    if (grants.length) localStorage.setItem(KEY, JSON.stringify(grants));
    else localStorage.removeItem(KEY);
    return true;
  } catch { return false; }
}

let draftsVersion = 0;
const lastAttempt = new WeakMap<GuestPermission, number>();

function applyRoutes(requested?: GuestPermission) {
  const b = guestPushBridge();
  if (!b) return false;
  const routes = guestRoutes(grants, targets(), Date.now());
  if (!routes.length) draftsVersion++;
  if (b.apply(routes)) return true;
  // Android сохраняет пригодные маршруты даже при отказе одной из площадок.
  const confirmed = new Set(routes.filter(b.confirmed).map((r) => r.deviceId));
  for (const grant of grants) {
    if (!grant.until || confirmed.has(grant.deviceId)) continue;
    grant.until = 0;
    state.set(grant.id, 'storage');
  }
  persist();
  return !!requested && confirmed.has(requested.deviceId);
}

function unregister(grant: GuestPermission) {
  // При смене владельца ни один запрос прежнего аккаунта не уходит от лица следующего.
  if (targets().get(grant.id)?.scope === grant.scope) {
    void apiFor(grant.id).unregisterPush(grant.deviceId).catch(() => {});
  }
}

function drop(remove: (grant: GuestPermission) => boolean) {
  const old = grants.filter(remove);
  if (!old.length) return;
  grants = grants.filter((g) => !old.includes(g));
  for (const row of old) state.delete(row.id);
  persist();
  applyRoutes();
  changed();
  for (const grant of old) unregister(grant);
}

function current(grant: GuestPermission) {
  if (!grants.includes(grant)) return;
  const next = targets().get(grant.id);
  return next?.scope === grant.scope && next.until > Date.now() ? next : undefined;
}

async function supported(target: GuestTarget) {
  const url = new URL(target.entry.apiUrl + '/api/fed/v1/instance');
  if (url.protocol !== 'https:' || url.username || url.password) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, { credentials: 'omit', redirect: 'error', cache: 'no-store', signal: controller.signal });
    if (!response.ok) return false;
    const doc = await response.json();
    return doc?.instance_id === target.instanceId && Array.isArray(doc.features) && doc.features.includes('guest-push1');
  } finally { clearTimeout(timer); }
}

// Только один незавершённый выпуск ключа. Отказ от согласия всегда синхронный,
// даже когда запрос регистрации ещё идёт. Повторно проверяем владельца после всех await.
const pending = new Set<GuestPermission>();
let running = false;
async function register(grant: GuestPermission) {
  const b = guestPushBridge();
  const target = current(grant);
  if (!b || !target) return;
  lastAttempt.set(grant, Date.now());
  const report = (value: State) => {
    if (!current(grant)) return;
    state.set(grant.id, value);
    changed();
  };
  report('pending');
  try {
    const capable = await supported(target);
    if (!current(grant)) return;
    if (!capable) return report('legacy');
    const prepare = () => b.prepare(grant.deviceId, target.instanceId, target.entry.pushGateway);
    let params = prepare();
    if (params === 'rotate') {
      unregister(grant);
      grant.until = 0;
      grant.deviceId = randomId();
      if (!persist()) return report('storage');
      applyRoutes();
      params = prepare();
    }
    if (!params || params === 'rotate') return report('endpoint');
    const sent = current(grant);
    if (!sent) return;
    const version = draftsVersion;
    await apiFor(grant.id).registerPush(params.endpoint, grant.deviceId, params.keys, ['guest1']);
    if (!current(grant)) {
      unregister(grant);
      return;
    }
    if (version !== draftsVersion) {
      // Пока шёл POST, сняли последнюю другую подписку. ОС удалила временный ключ.
      // Повторная регистрация с тем же deviceId заменит старый маршрут атомарно.
      pending.add(grant);
      return;
    }
    grant.until = sent.until;
    if (!persist() || !applyRoutes(grant)) {
      grant.until = 0;
      persist();
      unregister(grant);
      report('storage');
      return;
    }
    report('ready');
  } catch (e) {
    const status = (e as { status?: number })?.status;
    if (status === 401 || status === 403 || status === 400) {
      if (current(grant)) {
        grant.until = 0;
        persist();
        applyRoutes();
        report('rejected');
      }
    } else report('offline');
  }
}

async function schedule(reason: 'check' | 'endpoint' | 'resume' = 'check') {
  const live = targets();
  drop((grant) => live.get(grant.id)?.scope !== grant.scope || connectionStatus(grant.id) === 'denied');
  for (const grant of grants) {
    const binding = live.get(grant.id)!;
    if (binding.until <= Date.now() || connectionStatus(grant.id) !== 'ready') continue;
    const elapsed = Date.now() - (lastAttempt.get(grant) ?? 0);
    const needsRefresh = grant.until < binding.until || (reason === 'resume' && elapsed >= 300_000);
    if (reason === 'endpoint' || (state.get(grant.id) !== 'pending' && needsRefresh && elapsed >= 15_000)) pending.add(grant);
  }
  if (running) return;
  running = true;
  try {
    for (const grant of pending) {
      pending.delete(grant);
      await register(grant);
    }
  } finally { running = false; }
}

export function setGuestPermission(target: GuestTarget, allow: boolean) {
  const match = (g: GuestPermission) => g.scope === target.scope && g.id === target.id;
  if (!allow) {
    drop(match);
    return;
  }
  if (grants.some(match) || targets().get(target.id)?.scope !== target.scope || grants.length >= GUEST_PUSH_MAX ||
      connectionStatus(target.id) !== 'ready') return;
  grants.push({ id: target.id, scope: target.scope, deviceId: randomId(), until: 0 });
  if (!persist()) {
    grants = grants.filter((g) => !match(g));
    state.set(target.id, 'storage');
  }
  changed();
  void schedule();
}

export function useGuestPermissions() {
  useSyncExternalStore(subscribe, snapshot);
  const connections = useConnectionStates();
  return Array.from(targets().values(), (target) => {
    const grant = grants.find((g) => g.scope === target.scope);
    return {
      target, allowed: !!grant, active: !!grant && grant.until > Date.now(),
      status: state.get(target.id), online: connections.get(target.id) === 'ready',
      full: grants.length >= GUEST_PUSH_MAX,
    };
  });
}

/** Один контроллер у корня приложения. При недоступном доме работает с записью Б напрямую. */
export function useGuestPush() {
  const connections = useConnectionStates();
  useEffect(() => {
    const b = guestPushBridge();
    if (!b) return;
    try { grants = readGuestPermissions(localStorage.getItem(KEY), targets()); } catch { grants = []; }
    persist();
    applyRoutes();
    changed();
    const registry = onRegistryChange(() => {
      if (grants.length) void schedule();
    });
    const onEnd = onConnectionEnd((id) => {
      if (!id) drop(() => true);
      else if (connectionStatus(id) === 'denied') drop((g) => g.id === id);
    });
    const push = onPushChange((event) => {
      if (event === 'stop') drop(() => true);
      else if (grants.length) void schedule('endpoint');
    });
    const visible = () => {
      if (grants.length && document.visibilityState === 'visible') void schedule('resume');
    };
    document.addEventListener('visibilitychange', visible);
    return () => {
      registry(); onEnd(); push();
      document.removeEventListener('visibilitychange', visible);
    };
  }, []);
  useEffect(() => {
    if (grants.length) void schedule();
  }, [connections]);
}
