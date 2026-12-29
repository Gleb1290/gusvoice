import { CAP_CONV1, FEATURE_CONV2, FEATURE_FEDM1, FEATURE_FEDM4, FEATURE_USERS1, parseRemoteHandle } from '@gusvoice/shared';
import type { RemoteUserHit, User, UserSearchHit } from '@gusvoice/shared';

const unsafeDomain = /[\s@/?#\\\p{Cf}]/u;

// Имя площадки меняет её владелец, а отображаемое имя — сам участник.
// Адрес берём только из учётной записи в подтверждённом ростере.
export function memberAddress(user: Pick<User, 'username' | 'homeInstance'>, localDomain?: string): string {
  const domain = user.homeInstance ? user.homeInstance.domain : localDomain;
  const login = user.username.trim();
  if (!login || /[\s@\p{Cf}]/u.test(login) ||
      (user.homeInstance && !domain) || (domain && unsafeDomain.test(domain))) {
    return 'Адрес не подтверждён';
  }
  return '@' + login + (domain ? '@' + domain : '');
}

/** Дом человека, если он гость: пусто — человек этого инстанса. Форма — как в ростере (`User`). */
type Home = User['homeInstance'] | null;

/**
 * Почему личка с этим человеком не откроется. `null` — откроется.
 *
 * ⚠️ Возвращает готовую фразу, а не флаг: в трёх местах из четырёх её показывают как есть, и
 * собирать предложение заново в каждом значило бы получить три разных объяснения одному запрету.
 */
export function dmBlockText(me: Home, target: Home, fedDm = false, viaHome = false): string | null {
  // Разрешаем попытку только там, где вызывается openDmWith. Сервер подтвердит пару,
  // а собственная площадка — возможность начать переписку.
  if (viaHome) {
    if (target && (!target.instanceId || !target.domain || unsafeDomain.test(target.domain))) return 'Адрес участника не подтверждён.';
    if (me) return me.instanceId ? null : 'Подтвердите вход в свою учётку, чтобы написать.';
    if (target && !fedDm) return 'ЛС между этими площадками недоступны.';
    return null;
  }
  if (me) return 'Вы здесь гость с другого инстанса — личка отсюда пока не работает. Она появится позже.';
  // Э1 (#141, `fedm1`): сервер открывает переписку с человеком связанного инстанса через его дом — отказ скажет он сам.
  if (target) return fedDm ? null : 'Личка с людьми других инстансов появится позже.';
  return null;
}

/**
 * Запрос поиска человека связанного инстанса (Э1, `fedm1`): `@имя@домен` уходит на сервер как есть; иначе `null` — ищем
 * обычным `userSearchQuery`. Без признака `fedm1` — всегда `null`.
 */
export function dmRemoteQuery(raw: string, fedDm: boolean): string | null {
  return fedDm && parseRemoteHandle(raw) ? raw.trim() : null;
}

/** У полного адреса нет запасного поиска по созвучному локальному нику. */
export function directoryLookup(raw: string, domain: string | undefined, fed: boolean) {
  const handle = parseRemoteHandle(raw);
  const local = !!handle && handle.domain === domain?.toLowerCase();
  const username = local ? handle.username : userSearchQuery(raw);
  const remote = !local && fed && handle ? raw.trim() : null;
  return { username, remote, exact: !!handle };
}

/** Старая выдача не должна оставаться кликабельной при изменении адреса.
 * Если один адрес присвоен разным парам, выбирать по нему небезопасно. */
export function directoryRecipients(rows: readonly RemoteUserHit[], query: string, domain?: string): RemoteUserHit[] {
  const handle = parseRemoteHandle(query);
  const prefix = userSearchQuery(query);
  const byAddress = new Map<string, RemoteUserHit | null>();
  for (const row of rows) {
    if (!row.instanceId || !row.homeUserId || !row.instance?.domain || !row.username) continue;
    const parsed = parseRemoteHandle(remoteHandle(row));
    if (!parsed || parsed.domain === domain?.toLowerCase()) continue;
    if (handle ? parsed.username !== handle.username || parsed.domain !== handle.domain
      : !prefix || !parsed.username.startsWith(prefix)) continue;
    const key = parsed.username + '@' + parsed.domain;
    const prev = byAddress.get(key);
    if (prev === undefined) byAddress.set(key, row);
    else if (prev && (prev.instanceId !== row.instanceId || prev.homeUserId !== row.homeUserId)) byAddress.set(key, null);
  }
  return [...byAddress.values()].filter((row): row is RemoteUserHit => !!row);
}

/** Подпись человека связанного инстанса под именем: `@имя@домен`. */
export function remoteHandle(u: Pick<RemoteUserHit, 'username' | 'instance'>): string {
  return u.instance.domain ? `@${u.username}@${u.instance.domain}` : `@${u.username}`;
}

/** Сервер умеет «Написать» людям связанных инстансов (Э1, #141, `fedm1`). */
export function serverFedDm(features: readonly string[] | null | undefined): boolean {
  return !!features?.includes(FEATURE_FEDM1);
}

/**
 * Э4 (#141, `fedm4`): показывать ли статус собеседника в ЛС (карточка из ЛС). У человека другого инстанса (`peerHome`) — только если сервер
 * объявил `fedm4`. Копия `peerPresenceShown` из `convSyncRules.ts` (шапка беседы): у проверок закрытые перечни зависимостей — модули
 * друг друга они не пропускают; условие обязано совпадать.
 */
export function peerPresenceShown(peerHome: boolean, features: readonly string[] | null | undefined): boolean {
  return !peerHome || !!features?.includes(FEATURE_FEDM4);
}

/**
 * Э4 (#141): `homeInstance` человека другого инстанса из ЛС (теневой пользователь) — он лежит в записи беседы (`dms[].otherUser`),
 * а в ростере серверов его нет, и `useGuestHome` вернул бы `null`: карточка и профиль, открытые из ЛС, не называли бы инстанс
 * (в шапке беседы — только значок с подсказкой). Нужно только для строки «с инстанса …»; право писать и жаловаться он не меняет.
 */
export function dmPeerHome(
  dms: readonly { group?: unknown; saved?: unknown; otherUser: { id: string; homeInstance?: Home } }[] | undefined,
  userId: string | undefined,
): Home | null {
  if (!userId) return null;
  return dms?.find((d) => !d.group && !d.saved && d.otherUser.id === userId)?.otherUser.homeInstance ?? null;
}

/** Подпись под пустым списком личек: гостю писать некому вовсе, и звать его в участников незачем. */
export function dmEmptyHint(me: Home): string {
  return me
    ? 'Гостю с другого инстанса личка пока недоступна — она появится позже.'
    : 'Откройте участников сервера и нажмите на человека, чтобы написать ему.';
}

/**
 * Сервер без бесед ЛС (нет `conv1` + `conv2`: коробки ≤ 0.8.17, паблик 0.8.17) — у клиента там ЛС нет (решение владельца
 * 09.10: старого пути `/api/dm*` у клиента больше нет). Список ЛС показывает заглушку `DM_SERVER_UPDATE_TEXT`; каналы и
 * голос работают как раньше. Признаки ещё не пришли (`null`) — не заглушка: решение ждёт `/auth/me`.
 */
export function dmNeedsServerUpdate(features: readonly string[] | null | undefined): boolean {
  if (!features) return false;
  return !(features.includes(CAP_CONV1) && features.includes(FEATURE_CONV2));
}

/** Текст заглушки списка ЛС у сервера без бесед (`dmNeedsServerUpdate`). */
export const DM_SERVER_UPDATE_TEXT = 'ЛС на этом сервере требуют обновления сервера';

/** Человек в списке «Написать»: ровно то, что нужно строке выбора и проверке `dmBlockText` (у собеседника беседы дома нет). */
export type DmCandidate = Pick<User, 'id' | 'username' | 'displayName' | 'avatarUrl' | 'homeInstance'>;

/** Сколько людей показывает список «Написать»; больше — ищут по имени. */
export const DM_CANDIDATES_MAX = 50;

/**
 * Кому предложить написать (список «Написать», 04.10). Участников чужих серверов в сторе нет: ростер ОДИН — открытого
 * сервера (`store.members`; `openServer` его обнуляет, так что в сессии, где сервер не открывали, он пуст и лист был
 * «Некому написать»). Поэтому к нему добавлены собеседники существующих бесед: они известны списку и без открытого
 * сервера. Порядок: ростер как есть, затем собеседники, которых в нём нет (в порядке бесед). Один человек — одна строка
 * (и в ростере, и в беседе — запись ростера: у неё есть `homeInstance`) при ЛЮБОМ запросе: id занят ДО поиска (см. `add`).
 * Себя нет. Поиск — подстрока имени или логина победившей записи, без регистра; «@» впереди запроса срезается (05.10:
 * «@bob» не находил даже участника открытого сервера — «@» сравнивался как буква). Не больше `limit`.
 *
 * ⚠️ Стёртый аккаунт беседы (`gone:<id>` без логина — `convSyncRules.summaryToDm`) не предлагается: открыть с ним
 * беседу нечем, а клик по нему дошёл бы до сервера с несуществующим id.
 */
export function dmComposeCandidates(p: {
  /** Ростер открытого сервера (`store.members`). */
  members: readonly { user: DmCandidate }[];
  /** Беседы (`store.dms`): собеседники. */
  dms: readonly { otherUser: DmCandidate }[];
  meId: string | null | undefined;
  query: string;
  limit?: number;
  /** Подпись из моих контактов (`peerName.ts`, решение владельца 08.10 п.27): запрос ищется и по ней. */
  nameOf?: (userId: string, fallback: string) => string;
}): DmCandidate[] {
  const q = p.query.trim().replace(/^@/, '').toLowerCase();
  const limit = p.limit ?? DM_CANDIDATES_MAX;
  const seen = new Set<string>();
  const out: DmCandidate[] = [];
  const add = (u: DmCandidate) => {
    if (out.length >= limit || u.id === p.meId || seen.has(u.id)) return;
    // ⚠️ id занимается ДО поиска: человека представляет первая запись (ростер раньше бесед) при любом запросе. Если
    // занимать после, то по прежнему имени (человек его сменил, а в беседе осталось старое) проходила бы запись беседы
    // вместо записи ростера — в ней нет `homeInstance`, и гостю предложили бы закрытую личку (`dmBlockText`).
    seen.add(u.id);
    const label = p.nameOf ? p.nameOf(u.id, u.displayName) : u.displayName;
    // Полный адрес ищется по каталогу. Подпись контакта или псевдоним в виде чужого адреса здесь не годятся.
    if (q.includes('@')) return;
    if (q && !u.displayName.toLowerCase().includes(q) && !label.toLowerCase().includes(q) && !u.username.toLowerCase().includes(q)) return;
    out.push(u);
  };
  for (const m of p.members) add(m.user);
  // Группа (07.10, `groups1`: `group:<беседа>`) и «Избранное» (08.10, `saved1`: `saved:<беседа>`) — не люди, «лично» им не написать.
  for (const d of p.dms) if (!d.otherUser.id.startsWith('gone:') && !d.otherUser.id.startsWith('group:') && !d.otherUser.id.startsWith('saved:')) add(d.otherUser);
  return out;
}

// ─── «Написать» по @имени: поиск людей инстанса (05.10, признак сервера `users1`) ────────────────────────────────────

/**
 * Сервер ищет людей своего инстанса по логину (`GET /users/search`, `users1`) — только тогда «Написать» спрашивает его и
 * учит пустым окном «Введите @имя». Сервер без признака ручки не знает: окно ведёт себя как раньше (свои кандидаты).
 */
export function serverSearchesUsers(features: readonly string[] | null | undefined): boolean {
  return !!features?.includes(FEATURE_USERS1);
}

/** Пауза в наборе перед запросом поиска: логин набирают руками, и спрашивать сервер на каждую букву незачем. */
export const USER_SEARCH_DELAY_MS = 300;

/**
 * Что спросить у сервера по набранному в «Написать»: логин без «@» в нижнем регистре или `null` — не спрашивать. То же
 * правило, что у сервера (`backend/src/userSearchRules.ts`, `normalizeUserQuery`): пробелы по краям и один «@» впереди
 * срезаются, логин — 3–32 знака латиницы, цифр и `_ . -`. Кириллица и пробелы внутри — не логин: по имени ищут только
 * среди своих (`dmComposeCandidates`), сервер по отображаемому имени не ищет (решение 05.10).
 */
export function userSearchQuery(raw: string): string | null {
  const q = raw.trim().replace(/^@/, '');
  return /^[A-Za-z0-9_.-]{3,32}$/.test(q) ? q.toLowerCase() : null;
}

/**
 * Найденные на сервере — блоком «На этом инстансе» ПОД своими кандидатами: без тех, кто уже есть выше (один человек —
 * одна строка; запись кандидата главнее — у неё есть дом и онлайн), без меня. Пока ответ на новый запрос в пути, прежние
 * найденные остаются, но только те, чей логин начинается с нового запроса: список не мигает и не держит лишних.
 * `query` — текущий `userSearchQuery`; `null` — найденных не показывать.
 */
export function dmSearchHits(p: {
  hits: readonly UserSearchHit[];
  candidates: readonly { id: string }[];
  meId: string | null | undefined;
  query: string | null;
}): UserSearchHit[] {
  const q = p.query;
  if (!q) return [];
  const taken = new Set(p.candidates.map((c) => c.id));
  return p.hits.filter((h) => h.id !== p.meId && !taken.has(h.id) && h.username.toLowerCase().startsWith(q));
}

/** Поиск в «Написать»: запрос в пути, ответ пришёл, отказ (текст — для человека: 429 — «Слишком много попыток…»). */
export type DmSearchState = { state: 'loading' } | { state: 'done' } | { state: 'error'; error: string };

/**
 * Подпись пустого окна «Написать» (`.sheet-empty`); `null` — строки есть, подписи нет. Сервер без поиска (или я гость) —
 * прежнее «Некому написать…»; набрано не @имя — «Введите @имя» (решение 05.10: пустое окно учит искать, а не звать в
 * сервер); запрос в пути — «Ищем…»; отказ — его текст; никого — «По запросу «@bob» никого нет» (как «… бесед нет» у окна
 * пересылки).
 */
export function dmComposeHint(p: {
  /** Сервер ищет людей (`serverSearchesUsers`) и я не гость. */
  searchOn: boolean;
  /** Сколько строк в окне: свои кандидаты и найденные. */
  shown: number;
  /** Набранное, как есть. */
  query: string;
  /** Поиск по `userSearchQuery`; `null` — не ищем (набрано не @имя или поиск выключен). */
  search: DmSearchState | null;
}): string | null {
  if (p.shown > 0) return null;
  if (!p.searchOn) return 'Некому написать — откройте сервер с участниками.';
  if (!p.search) return 'Введите @имя';
  if (p.search.state === 'loading') return 'Ищем…';
  if (p.search.state === 'error') return p.search.error;
  return `По запросу «${p.query.trim()}» никого нет`;
}
