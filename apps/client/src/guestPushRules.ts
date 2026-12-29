import type { Instance } from './configRules';
import { accountHome, belongsToAccount, connectionKey, sessionInfo } from './connectionRules';
import type { PushPath } from './pushPathRules';

export const GUEST_PUSH_MAX = 8;
export type GuestPermission = {
  id: string; scope: string; deviceId: string; until: number;
};
export type GuestTarget = {
  id: string; scope: string; instanceId: string; entry: Instance; path: PushPath; until: number;
};

/** Согласие относится к одной паре учёток и конкретному способу доставки.
 * Перенос хоста на другой адрес, смена поколения или переход с отдельной темы на общий
 * адрес требуют нового согласия. Продление той же сессии меняет только срок. */
export function guestTargets(records: readonly Instance[], active: string | null, transport: (base?: string) => PushPath) {
  const home = accountHome(records, active);
  const owner = home && sessionInfo(home.token);
  const result = new Map<string, GuestTarget>();
  if (!home || !owner || owner.sub !== home.userId) return result;
  const seen = new Set<string>();
  for (const entry of records) {
    const host = entry.federationInstanceId;
    if (!entry.guestOf || !belongsToAccount(entry, home) || !host || seen.has(host)) continue;
    const user = sessionInfo(entry.token);
    if (!user || !user.expires || user.sub !== entry.userId) continue;
    const [uid, origin, extra] = user.username.split('@');
    if (!origin || origin === host || extra !== undefined || uid !== home.userId ||
        (home.federationInstanceId && origin !== home.federationInstanceId)) continue;
    const path = transport(entry.pushGateway);
    const scope = JSON.stringify([connectionKey(home), connectionKey(entry), origin, path, entry.pushGateway || '']);
    const until = Math.min(user.expires, user.deviceUntil || user.expires);
    result.set(entry.id, { id: entry.id, entry, scope, instanceId: host, path, until });
    seen.add(host);
  }
  return result;
}

/** На диске только согласия, случайные идентификаторы и последний подтверждённый срок.
 * Полномочие на доставку у хоста возникает только по успешно подтверждённому запросу. */
export function readGuestPermissions(raw: string | null, allowed: ReadonlyMap<string, GuestTarget>): GuestPermission[] {
  try {
    const rows: unknown = JSON.parse(raw ?? '[]');
    if (!Array.isArray(rows)) return [];
    const result: GuestPermission[] = [];
    for (const item of rows) {
      const match = allowed.get(item?.id);
      if (!match || match.scope !== item.scope || typeof item.deviceId !== 'string' || !/^[a-f0-9]{32}$/.test(item.deviceId) ||
          !Number.isSafeInteger(item.until) || item.until < 0 ||
          result.some((old) => old.id === match.id || old.deviceId === item.deviceId)) continue;
      result.push({ id: match.id, scope: match.scope, deviceId: item.deviceId, until: Math.min(item.until, match.until) });
      if (result.length >= GUEST_PUSH_MAX) break;
    }
    return result;
  } catch { return []; }
}

export function guestRoutes(grants: readonly GuestPermission[], targets: ReadonlyMap<string, GuestTarget>, now: number) {
  return grants.flatMap((grant) => {
    const binding = targets.get(grant.id);
    if (!binding || grant.scope !== binding.scope) return [];
    const until = Math.min(grant.until, binding.until);
    return until > now ? [{ deviceId: grant.deviceId, instanceId: binding.instanceId, until }] : [];
  });
}
