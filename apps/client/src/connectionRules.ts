import { findGuestEntry, homeEntry, type Instance } from './configRules';

export type ConnectionState = 'checking' | 'ready' | 'offline' | 'denied' | 'expired';

export function connectionDenial(reason: unknown) {
  if (reason === 'federation.banned') return 'banned';
  if (reason === 'federation.paused') return 'paused';
  if (reason === 'federation.revoked' || reason === 'federation.trust_lost') return 'revoked';
  return null;
}

/** Только для маршрутизации уже сохранённых сессий. Подпись, срок и доступ проверяются на хосте. */
export function sessionInfo(token: string | null) {
  if (!token) return null;
  try {
    const body = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(body), (c) => c.charCodeAt(0))));
    if (!payload || typeof payload.sub !== 'string' || !payload.sub || (payload.typ && payload.typ !== 'auth')) return null;
    return {
      sub: payload.sub as string,
      username: typeof payload.username === 'string' ? payload.username as string : '',
      remembered: payload.rememberMe === true,
      generation: typeof payload.gen === 'number' ? payload.gen as number : 0,
      expires: typeof payload.exp === 'number' ? payload.exp * 1000 : 0,
      deviceUntil: typeof payload.deviceUntil === 'number' ? payload.deviceUntil * 1000 : 0,
    };
  } catch {
    return null;
  }
}

/** Устройство связывается с обеими личностями, двумя поколениями и проверенными адресами.
 * Продление на том же хосте сохраняет ключ. Выход или смена владельца разрывают привязку. */
export function deviceBinding(home: Instance, guest: Instance): { scope: string; origin: string; host: string } | null {
  const member = sessionInfo(home.token);
  const shadow = sessionInfo(guest.token);
  if (!member?.remembered || !shadow || !guest.guestOf || !belongsToAccount(guest, home) ||
      member.sub !== home.userId || shadow.sub !== guest.userId || !guest.federationInstanceId) return null;
  const [uid, origin, extra] = shadow.username.split('@');
  if (!origin || extra !== undefined || uid !== home.userId || origin === guest.federationInstanceId ||
      (home.federationInstanceId && home.federationInstanceId !== origin)) return null;
  return { scope: JSON.stringify([connectionKey(home), connectionKey(guest), origin]), origin, host: guest.federationInstanceId };
}

/** Старые сессии хоста содержат служебное имя homeUserId@homeInstanceId (guestRules.shadowUsername).
 * Ник и почта для сопоставления не годятся. При противоречии запись остаётся в реестре до нового
 * подтверждения на хосте, но профиль не получает её данные и автоматический вход. */
export function bindSavedGuests(list: readonly Instance[]): Instance[] {
  const homes = new Map(list.filter((item) => !item.guestOf).map((item) => [item.id, item]));
  return list.map((item) => {
    if (!item.guestOf || item.guestHomeUserId || !item.token) return item;
    const home = homes.get(item.guestOf);
    if (!home?.userId || home.apiUrl === item.apiUrl) return item;
    const owner = sessionInfo(home.token);
    const guest = sessionInfo(item.token);
    if (!owner || owner.sub !== home.userId || !guest || (item.userId && item.userId !== guest.sub)) return item;
    const [uid, site, extra] = guest.username.split('@');
    if (uid !== home.userId || !site || extra !== undefined ||
        (home.federationInstanceId && site !== home.federationInstanceId)) return item;
    return { ...item, guestHomeUserId: uid, userId: guest.sub };
  });
}

export function belongsToAccount(record: Instance, home: Instance): boolean {
  if (home.guestOf) return false;
  if (!record.guestOf) return record.id === home.id && record.userId === home.userId;
  return !!home.userId && record.guestOf === home.id &&
    record.guestHomeUserId === home.userId && record.apiUrl !== home.apiUrl;
}

/** У учётки и проекции на обслуживающей площадке могут быть разные userId.
 * localId указывает только на сохранённое подключение этого устройства. */
export interface SelectedAccount {
  localId: string;
  origin: string;
  userId: string;
}

export function selectedAccount(records: readonly Instance[], routeId: string | null): SelectedAccount | null {
  const home = accountHome(records, routeId);
  if (!home?.userId) return null;
  return { localId: home.id, origin: home.federationInstanceId || home.apiUrl, userId: home.userId };
}

export function sameAccount(a: SelectedAccount | null, b: SelectedAccount | null): boolean {
  return !!a && !!b && a.localId === b.localId && a.origin === b.origin && a.userId === b.userId;
}

/** Запрещаем переход на осиротевшую или чужую проекцию, даже при совпадении локальных id.
 * Отдельный вход возможен лишь через самостоятельную запись. */
export function routeChange(records: readonly Instance[], account: SelectedAccount | null, target: Instance) {
  const owner = selectedAccount(records, target.id);
  if (sameAccount(account, owner) && target.token) return 'navigate';
  return target.guestOf ? 'deny' : 'account';
}

/** Область данных одного участника на сервере. Маршрут, локальный id проекции и
 * адрес голосовой комнаты намеренно вне ключа. Старыми данными пользуемся
 * только после подтверждения доступа к серверу на текущем подключении. */
export function participantKey(account: SelectedAccount, origin: string, serverId: string): string {
  return JSON.stringify([account.origin, account.userId, origin, serverId]);
}

/** До v2 после явного выхода оставался только локальный id дома. Это признак
 * прежнего входа, но не разрешение присвоить профиль или повторить вход. */
export function unboundGuest(list: readonly Instance[], home: Instance, hostId: string, domain?: string): Instance | null {
  return findGuestEntry(list.filter((i) => i.guestOf === home.id && !i.guestHomeUserId), hostId, domain);
}

/** Смена адреса, поколения, владельца или федеративной личности делает результаты запроса устаревшими.
 * Штатное скользящее продление токена у той же учётки допустимо. */
export function connectionKey(record: Instance): string {
  const identity = sessionInfo(record.token);
  return JSON.stringify([record.id, record.apiUrl, record.guestOf, record.guestHomeUserId, record.federationInstanceId,
    record.userId, identity?.sub, identity?.generation, !!record.token]);
}

export function retryDelay(failures: number, random: number): number {
  const base = Math.min(60_000, 1_000 * (2 ** Math.max(0, failures - 1)));
  return Math.round(base * (0.8 + random * 0.4));
}

/** По умолчанию уведомления для гостя пересылает дом. Для прямой доставки нужно отдельное согласие.
 * undefined обозначает старый одиночный клиент без реестра, null — конфликт владельцев. */
export function accountHome(records: readonly Instance[], active: string | null): Instance | null | undefined {
  if (!records.length) return undefined;
  const selected = records.find((i) => i.id === active);
  const home = homeEntry(records, active);
  if (!home || !selected || !belongsToAccount(selected, home)) return null;
  return home;
}

export function pushDestination(records: readonly Instance[], active: string | null, link: string) {
  const owner = accountHome(records, active);
  if (!owner) return null;
  const [kind, host] = link.split(':');
  if (!['dm', 'ch', 'call', 'fed'].includes(kind)) return null;
  const entry = kind === 'fed'
    ? records.find((i) => i.guestOf && i.federationInstanceId === host && i.token && belongsToAccount(i, owner))
    : owner;
  if (!entry?.token) return null;
  return { id: entry.id, key: connectionKey(entry) };
}
