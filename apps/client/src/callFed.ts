/**
 * ЛС между инстансами, Э6 (#141, `fedcall1`): входящий звонок живёт на ДРУГОМ инстансе — у звонящего (`DmCall.host`). Комната LiveKit,
 * ответ, отклонение, знак жизни и «положить» — туда (`<apiBase>/api/calls/:id/*`) по гостевой сессии, которую выдаёт НАШ дом:
 * `GET /conv/:id/fallback?for=call` (сессия выдаётся и соседу без `dm4`, нужен только `dmcall1`). Транспорт — `apiVia` (Э5).
 * Исходящий звонок идёт как прежде через свой дом. Контракт — `docs/codemap/server.md` «ЛС между инстансами, этап Э6».
 */
import type { DmCall } from '@gusvoice/shared';
import { api, apiFor, apiVia, type Api } from './api';
import { activeInstanceId, instances } from './config';
import { resolveCallHome, sameCallHome, type CallHome } from './callHomeRules';
import { unifiedClientEnabled } from './unifiedClient';
import { credsUsable, parseCreds, type ViaCreds } from './fedViaRules';

/** Берём сессию заново, когда до конца меньше минуты. */
const SESSION_MIN_LEFT_MS = 60_000;

const sessions = new Map<string, ViaCreds>();
const pending = new Map<string, Promise<ViaCreds>>();

export function currentCallHome(): CallHome | null | undefined {
  return unifiedClientEnabled() ? resolveCallHome(instances(), activeInstanceId()) : undefined;
}

export function clearCallSessions(): void {
  sessions.clear();
  pending.clear();
}

/**
 * Сессия на инстансе звонящего для этого звонка. Кеш в памяти (звонок короткий, на диск токен не пишем); одновременные
 * запросы сливаются в один. Сессия другого инстанса, чем `call.host.instanceId`, не годится — токен чужому не отдаём.
 */
export async function hostSession(call: DmCall, home = currentCallHome()): Promise<ViaCreds> {
  const host = call.host;
  if (!host) throw new Error('not a hosted call');
  if (home === null || !sameCallHome(home, currentCallHome())) throw new Error('Аккаунт звонка сменился');
  const key = JSON.stringify([home?.id ?? activeInstanceId(), home?.userId, call.conversationId, host.instanceId]);
  const have = sessions.get(key);
  if (have && credsUsable(have, Date.now() + SESSION_MIN_LEFT_MS)) return have;
  let p = pending.get(key);
  if (!p) {
    p = (home ? apiFor(home.id) : api)
      .convFallback(call.conversationId, 'call')
      .then((raw) => {
        const c = parseCreds(raw);
        if (!c || c.instanceId !== host.instanceId) throw new Error('federation.unsupported');
        if (pending.get(key) !== p || !sameCallHome(home, currentCallHome())) throw new Error('Аккаунт звонка сменился');
        sessions.set(key, c);
        return c;
      })
      .finally(() => { if (pending.get(key) === p) pending.delete(key); });
    pending.set(key, p);
  }
  // Пока дом недоступен, медиа и пинг живут у звонящего. Продлеваем без задержки последней минуты звонка.
  if (credsUsable(have, Date.now())) {
    void p.catch(() => {});
    return have;
  }
  return p;
}

/** Клиент API для звонка: у входящего с другого инстанса — по сессии на инстансе звонящего, иначе обычный (свой дом). */
export async function callApiFor(call: DmCall, home = currentCallHome()): Promise<Api> {
  if (home === null || !sameCallHome(home, currentCallHome())) throw new Error('Аккаунт звонка сменился');
  if (call.host) return apiVia(await hostSession(call, home));
  return home ? apiFor(home.id) : api;
}
