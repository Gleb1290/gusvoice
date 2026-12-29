import { useSyncExternalStore } from 'react';
import { activeInstanceId, instances, updateInstance, type Instance } from './config';
import { homeEntry } from './configRules';
import { connectionDenial, deviceBinding, sessionInfo } from './connectionRules';
import { forgetDevice, savedDevice, saveDevice } from './guestDeviceStore';
import { setToken } from './api';

const DAY = 86_400_000;
type Status = 'not-remembered' | 'legacy' | 'unavailable' | 'denied' | 'expired' | 'pending' | number;
const status = new Map<string, Status>();
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
function report(id: string, value: Status) {
  status.set(id, value);
  for (const fn of listeners) fn();
}
export function useDeviceStatus(id?: string) {
  const get = () => id ? status.get(id) : undefined;
  return useSyncExternalStore(subscribe, get, get);
}

function currentBinding(id: string) {
  const records = instances();
  const home = homeEntry(records, activeInstanceId());
  const guest = records.find((r) => r.id === id);
  if (!home || !guest) return null;
  const binding = deviceBinding(home, guest);
  return binding && { ...binding, home, guest };
}

function encode(bytes: ArrayBuffer) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

class DeviceError extends Error {
  constructor(readonly status: number, readonly reason?: string) { super('Не удалось подтвердить устройство'); }
}
const failures = new Map<string, NonNullable<ReturnType<typeof connectionDenial>>>();
export function recoveryFailure(id: string) { return failures.get(id); }

async function request<T>(record: Instance, path: string, body?: unknown, auth = false): Promise<T> {
  const control = new AbortController();
  const timeout = setTimeout(() => control.abort(), 8000);
  try {
    const res = await fetch(record.apiUrl + '/api/fed/' + path, {
      signal: control.signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
      method: body ? 'POST' : 'GET',
      headers: {
        ...(auth ? { Authorization: 'Bearer ' + record.token } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new DeviceError(res.status, (await res.json().catch(() => null))?.error);
    return await res.json();
  } finally { clearTimeout(timeout); }
}

async function supports(record: Instance, expected: string) {
  const doc = await request<{ instance_id: string; features: string[] }>(record, 'v1/instance');
  if (doc.instance_id !== expected) throw new DeviceError(403);
  return Array.isArray(doc.features) && doc.features.includes('guest-device1');
}

const enrolling = new Map<string, Promise<void>>();

/** Выдачу согласуют дом и хост. Обычная сессия продолжает работать при любом сбое подготовки. */
export async function enrollGuestDevice(id: string): Promise<void> {
  const binding = currentBinding(id);
  if (!binding) return report(id, 'not-remembered');
  const { guest, home, origin, host, scope } = binding;
  const existing = enrolling.get(scope);
  if (existing) return existing;
  const current = () => currentBinding(id)?.scope === scope;
  const task = async () => {
    const saved = await savedDevice(id);
    if (!current()) return;
    if (saved?.scope === scope && saved.expires > Date.now() && Date.now() - saved.confirmed < DAY) {
      report(id, saved.expires);
      return;
    }
    if (!crypto?.subtle) return report(id, 'unavailable');
    report(id, 'pending');
    if (!await supports(home, origin) || !await supports(guest, host)) {
      if (current()) report(id, 'legacy');
      return;
    }
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
    const publicKey = encode(await crypto.subtle.exportKey('spki', pair.publicKey));
    if (!current()) return;
    const proof = await request<{ token: string }>(home, 'device-token', { instance_id: host, public_key: publicKey }, true);
    if (!current() || !proof.token) return;
    const reply = await request<{ ticket: string; expires_at: number }>(guest, 'v1/device/register', { token: proof.token }, true);
    if (!current() || !reply.ticket || !Number.isFinite(reply.expires_at) || reply.expires_at <= Date.now()) return;
    await saveDevice(id, {
      key: pair.privateKey, scope, ticket: reply.ticket, expires: reply.expires_at, confirmed: Date.now(),
    }, current);
    if (current()) report(id, reply.expires_at);
  };
  const promise = task().catch((e) => {
    if (current()) report(id, e instanceof DeviceError && e.status === 403 ? 'denied' : 'unavailable');
  });
  enrolling.set(scope, promise);
  try { await promise; } finally { enrolling.delete(scope); }
}

export type Recovery = 'renewed' | 'absent' | 'denied' | 'retry';
const recovering = new Map<string, Promise<Recovery>>();

/** Вызывается после 401 просроченного входа. На явный отзыв действующей сессии
 * не отвечаем попыткой входа. Вся процедура обращается только к сохранённому Б. */
export async function recoverGuestDevice(record: Instance): Promise<Recovery> {
  failures.delete(record.id);
  const binding = currentBinding(record.id);
  const old = sessionInfo(record.token);
  if (!old?.expires || instances().find((i) => i.id === record.id)?.token !== record.token) return 'absent';
  if (old.expires > Date.now() + 30_000) {
    forgetDevice(record.id);
    report(record.id, 'denied');
    return 'denied';
  }
  if (!binding || binding.guest.token !== record.token) return 'absent';
  const { scope, guest } = binding;
  const pending = recovering.get(scope);
  if (pending) return pending;
  const current = () => {
    const live = currentBinding(guest.id);
    return live?.scope === scope && live.guest.token === guest.token;
  };
  const task = async (): Promise<Recovery> => {
    const saved = await savedDevice(guest.id).catch(() => undefined);
    if (!saved || saved.scope !== scope || !current()) return 'absent';
    if (Date.now() >= saved.expires) {
      forgetDevice(guest.id);
      report(guest.id, 'expired');
      return 'absent';
    }
    const { ticket, key } = saved;
    const { challenge } = await request<{ challenge: string }>(guest, 'v1/device/challenge', { ticket });
    if (!current() || !challenge) return 'absent';
    const bytes = new TextEncoder().encode(JSON.stringify(['gv-guest-device1', ticket, challenge]));
    const signature = encode(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, bytes));
    if (!current()) return 'absent';
    const res = await request<{ user_id: string; token: string }>(guest, 'v1/device/recover', { ticket, challenge, signature });
    const jwt = sessionInfo(res.token);
    if (!current() || !jwt || jwt.sub !== guest.userId || res.user_id !== guest.userId || !jwt.deviceUntil ||
        jwt.deviceUntil > saved.expires || jwt.expires > jwt.deviceUntil || jwt.expires <= Date.now() ||
        jwt.generation !== old.generation || jwt.username !== old.username) return 'denied';
    if (activeInstanceId() === guest.id) setToken(res.token);
    else updateInstance(guest.id, { token: res.token });
    report(guest.id, saved.expires);
    return 'renewed';
  };
  const promise = task().catch((e): Recovery => {
    if (!current()) return 'absent';
    if (e instanceof DeviceError && [401, 403, 409].includes(e.status)) {
      failures.set(guest.id, connectionDenial(e.reason) ?? 'revoked');
      if (e.status !== 409) forgetDevice(guest.id);
      report(guest.id, 'denied');
      return 'denied';
    }
    return 'retry';
  });
  recovering.set(scope, promise);
  try { return await promise; } finally { recovering.delete(scope); }
}
