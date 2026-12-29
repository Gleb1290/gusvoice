import { CAP_CONV1, FED_CLOSE_REASONS, mentionsMe, type GatewayServerMessage, type GameActivity, type UnreadSummary, type User } from '@gusvoice/shared';
import { activeInstanceId, instances, rememberInstanceServers, updateInstance, type Instance } from './config';
import { homeEntry } from './configRules';
import { belongsToAccount, connectionKey, retryDelay, sessionInfo } from './connectionRules';
import { acceptProfile, reportConnection, retryConnection, unifiedClientEnabled } from './unifiedClient';
import { reconcileUnreadCount } from './channelRules';
import { PING_MS, socketStale } from './socketHealth';
import { gatewayIdentity, GatewayTransport, presenceIdentity, PresenceTransport } from './gatewayTransport';
import { onReady, onRetryDue, onSubRejected, wantSub } from './gatewaySubs';

/**
 * Одновременные шлюзы (#139, §5.7): соединения с инстансами, КУДА ЧЕЛОВЕК СЕЙЧАС НЕ СМОТРИТ.
 *
 * **Что это даёт.** До сих пор живым был ровно один инстанс — тот, на котором стоит человек. Серверы
 * остальных рейл показывал снимком, но без единого счётчика: пока ты гостишь у соседа, дома могли
 * написать, позвать по имени, позвать в голос — и узнать об этом можно было, только сходив туда.
 * Теперь шлюз каждой записи реестра открыт, и значки стоят там, где события происходят.
 *
 * 🔴 **Это НЕ второй экземпляр приложения.** Фоновый шлюз не трогает стор, не грузит истории, не
 * играет звуки и не знает ни про каналы, ни про людей. Он считает ровно то, что нужно значку:
 * сколько непрочитанного и сколько упоминаний на каждом сервере того инстанса. Всё остальное
 * появляется, когда человек туда переходит и шлюз становится основным.
 *
 * ⚠️ **Начальные числа берём у самого инстанса** (`GET /unread`), а не начинаем с нуля: иначе значок
 * показывал бы «что прилетело, пока приложение открыто», и человек, запустивший клиент утром, не
 * увидел бы ничего из вчерашнего.
 *
 * ⚠️ **Счётчики живут в памяти, а не в хранилище.** Пережившее перезапуск число врало бы: прочитать
 * сообщения могли с телефона, и восстановленный значок звал бы туда, где уже пусто. На старте
 * спрашиваем заново — это один лёгкий запрос на инстанс.
 *
 * ⚠️ Токен протух (401) — сокет не открываем вовсе: человек увидит экран входа, когда перейдёт туда
 * сам. Стучаться в инстанс, который нас больше не знает, бессмысленно.
 */

/** Что фоновый инстанс знает про непрочитанное. Ключи серверов — `serverId` ТОГО инстанса. */
export interface BgUnread {
  servers: Record<string, { unread: number; mentions: number }>;
  /** Сколько бесед в личке с непрочитанным. */
  dms: number;
  /**
   * Инстанс НЕ ОТВЕЧАЕТ (15.10): две попытки подряд кончились сетью, таймаутом или 5xx. Счётчиков тогда нет (пусто честнее
   * вчерашнего), а рейл красит группу серой с «не отвечает» (`railRules`, `RailGroupView.silent`) — но не убирает: упасть
   * может и живая связка. Ответил — признак снимается сам (следующий удачный `/unread` пишет запись заново).
   */
  down?: true;
}

/** Локальный id записи реестра → её счётчики. Записи без соединения здесь нет вовсе. */
export type BgUnreadMap = Record<string, BgUnread>;

let state: BgUnreadMap = {};
const listeners = new Set<(m: BgUnreadMap) => void>();

/**
 * События ГОЛОСА с фонового инстанса (01.10). Голос переживает переход между инстансами: человек смотрит дом, а
 * сидит у соседа — и шлюз соседа у него теперь фоновый. Перемещение модератором и закрытие сервера должны дойти до
 * голоса и так; применяет их подписчик (`App`), сам модуль стор не трогает (иначе цикл импорта `api → bgGateways`).
 */
export type BgVoiceEvent = {
  instanceId: string;
  msg: Extract<GatewayServerMessage, { t: 'voice.move' }> | Extract<GatewayServerMessage, { t: 'server.access_closed' }>;
};
const voiceListeners = new Set<(e: BgVoiceEvent) => void>();
type HomeCall = Extract<GatewayServerMessage, { t: 'call.state' }>;
type CallListener = (home: string, event?: HomeCall) => void;
const callListeners = new Set<CallListener>();

export function onBgHomeCall(listener: CallListener): () => void {
  callListeners.add(listener);
  return () => { callListeners.delete(listener); };
}

export interface OwnerBotListeningEvent {
  instanceId: string | null;
  userId: string;
  botId: string;
  allowed: boolean;
}

const ownerBotListeningListeners = new Set<(event: OwnerBotListeningEvent) => void>();

export function onOwnerBotListening(fn: (event: OwnerBotListeningEvent) => void): () => void {
  ownerBotListeningListeners.add(fn);
  return () => { ownerBotListeningListeners.delete(fn); };
}

export function deliverOwnerBotListening(instanceId: string | null, userId: string | null, payload: unknown): void {
  if (!userId || !payload || typeof payload !== 'object') return;
  const { t, botId, allowed } = payload as { t?: unknown; botId?: unknown; allowed?: unknown };
  if (t !== 'self.botListening' || typeof botId !== 'string' || !botId.trim() || botId.length > 128 ||
      typeof allowed !== 'boolean') return;
  for (const listener of ownerBotListeningListeners) listener({ instanceId, userId, botId, allowed });
}

/**
 * Событие `federation.guest_links` с ФОНОВОГО шлюза (15.10): дом этой записи сообщает, что связка с инстансом, где человек
 * гость, сменилась. Подписчик — `guestGone.ts` (перечитать «Где я гость» у этого дома); модуль сам стор не трогает.
 */
const guestLinksListeners = new Set<(instanceId: string) => void>();

export function onBgGuestLinks(fn: (instanceId: string) => void): () => void {
  guestLinksListeners.add(fn);
  return () => {
    guestLinksListeners.delete(fn);
  };
}

/** Две неудачи подряд по сети/таймауту/5xx — инстанс «не отвечает» (`BgUnread.down`). Одна — ещё не повод: моргнула сеть. */
const DOWN_AFTER_FAILS = 2;
/** Предел ожидания фонового запроса: мёртвый хост за NAT-дырой иначе держал бы «загрузку» минутами, а признак — не вставал. */
const ASK_TIMEOUT_MS = 15_000;

export function onBgVoiceEvent(fn: (e: BgVoiceEvent) => void): () => void {
  voiceListeners.add(fn);
  return () => {
    voiceListeners.delete(fn);
  };
}

export function bgUnread(): BgUnreadMap {
  return state;
}

export function onBgUnread(fn: (m: BgUnreadMap) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function publish(): void {
  state = { ...state };
  for (const fn of listeners) fn(state);
}

/** Одно живое фоновое соединение. */
interface BgLink {
  /** Только идентификаторы для счётчика. Тексты и участников получать не нужно. */
  unreadDialogs?: Set<string>;
  recount?: ReturnType<typeof setTimeout>;
  instanceId: string;
  scope: string;
  socket: WebSocket | null;
  transport?: GatewayTransport;
  /** id человека на ТОМ инстансе — приходит в `ready`. Без него не отличить своё сообщение от чужого. */
  userId: string | null;
  /** Ник и домашний ник — по ним считаем упоминание (§5.5: гостя зовут `@ник@домен`). */
  me: { username: string | null; home: { username: string; domain: string } | null };
  lastRecv: number;
  ping: ReturnType<typeof setInterval> | null;
  retry: ReturnType<typeof setTimeout> | null;
  /** Сколько раз подряд не получилось: пауза растёт, чтобы мёртвый инстанс не молотил сеть. */
  fails: number;
  closed: boolean;
  /** Только в памяти до смены входа. У нового токена может остаться прежнее поколение. */
  rejectedToken?: string;
}

const links = new Map<string, BgLink>();
const parkedPresence = new Map<string, PresenceTransport>();
// На каждом хосте сверяем профиль и счётчики параллельно. Передний план и
// уже подключённая комната не должны ждать запуска всей очереди соседей.
const queued = new Map<BgLink, Instance>();
const starting = new Set<BgLink>();
const BACKGROUND_LIMIT = 3;

function drain() {
  for (const [link, inst] of queued) {
    if (starting.size >= BACKGROUND_LIMIT) break;
    if (starting.has(link)) continue;
    queued.delete(link);
    if (link.closed || link.socket || links.get(inst.id) !== link) continue;
    starting.add(link);
    void open(inst, link).catch(() => {
      if (!link.closed && !link.socket) {
        link.fails++;
        scheduleRetry(link, inst);
      }
    }).finally(() => {
      starting.delete(link);
      drain();
    });
  }
}

function scheduleOpen(inst: Instance, link: BgLink) {
  if (!unifiedClientEnabled()) return void open(inst, link);
  queued.set(link, inst);
  drain();
}

/** После сна/смены сети перепроверяем только отставшие соединения. Бан и выход
 * никогда не сбрасываются событием online. */
export function resumeBackground() {
  if (!unifiedClientEnabled()) return;
  for (const link of links.values()) {
    if (link.closed) continue;
    const saved = current(link.instanceId, link.scope);
    if (!saved) continue;
    if (link.transport && !link.transport.usable(link.scope)) link.transport.close();
    if (!link.retry) continue;
    clearTimeout(link.retry);
    link.retry = null;
    scheduleOpen(saved, link);
  }
}

// Доступность игр уже загружена на первом открытии. Живой шлюз поддерживает её дельтами
// и в фоне. При разрыве новая физическая сессия начинает со свежего снимка.
const activities = new WeakMap<GatewayTransport, Record<string, GameActivity>>();
export function gatewayActivities(wire: GatewayTransport) {
  return activities.get(wire);
}

type Recovery = 'renewed' | 'denied' | 'retry' | 'absent';
let recoverGuest: ((inst: Instance) => Promise<Recovery>) | undefined;

export function setBackgroundRecovery(recover?: (inst: Instance) => Promise<Recovery>): void {
  recoverGuest = recover;
}

function backgroundLink(inst: Instance): BgLink {
  return {
    instanceId: inst.id, scope: connectionKey(inst), socket: null, userId: null,
    me: { username: null, home: null }, lastRecv: 0, ping: null, retry: null, fails: 0, closed: false,
  };
}

function current(id: string, scope: string): Instance | undefined {
  const saved = instances().find((i) => i.id === id);
  return saved?.token && connectionKey(saved) === scope ? saved : undefined;
}

function makeTransport(inst: Instance): GatewayTransport {
  const { id, apiUrl, userId } = inst;
  const scope = connectionKey(inst);
  return new GatewayTransport(new WebSocket(wsUrl(apiUrl)), id, scope, () => {
    const saved = current(id, scope);
    return saved ? gatewayIdentity(saved.token, bgPresent) : null;
  }, userId);
}

export function gatewayScope(inst: Instance | null): string | null {
  return unifiedClientEnabled() && inst?.token ? connectionKey(inst) : null;
}

export function reconnectDelay(failures: number): number {
  return retryDelay(failures, Math.random());
}

/** Закрытый WebSocket сам по себе ничего не говорит об авторизации. Проверяем её на том же хосте. */
export async function activeGatewayRefused(wire: GatewayTransport): Promise<'expired' | 'denied' | null> {
  const inst = current(wire.instanceId, wire.scope);
  if (!inst) return null;
  try {
    const me = await ask<User>(inst, '/auth/me');
    if (inst.userId && me.id !== inst.userId) return 'denied';
  } catch (error) {
    // 401 от токена, успевшего обновиться, не должен аннулировать новую сессию.
    if (current(inst.id, wire.scope)?.token !== inst.token) return null;
    const status = (error as { status?: number }).status;
    if (status === 401) return 'expired';
    if (status === 403) return 'denied';
  }
  return null;
}

export function gatewayStatus(wire: GatewayTransport, status: 'ready' | 'offline' | 'denied' | 'expired'): void {
  const saved = current(wire.instanceId, wire.scope);
  if (!saved) return;
  if (status === 'expired' || status === 'denied') {
    // Активный сокет уже отключён. При переходе на соседний сервер с теми же
    // данными входа не начинаем цикл повторных отказов в фоне.
    const rejected = backgroundLink(saved);
    links.set(saved.id, rejected);
    refused(rejected, status);
    if (status === 'expired') retryConnection(saved.id);
  } else reportConnection(saved.id, status);
}

/** Перехватить живой сокет можно и между TCP connect и ready. Старая попытка /auth/me при этом теряет владение. */
export function foregroundGateway(inst: Instance): GatewayTransport {
  const link = links.get(inst.id);
  if (link) {
    const existing = link.transport;
    const take = existing?.usable(connectionKey(inst));
    links.delete(inst.id);
    if (take) {
      link.transport = undefined;
      link.socket = null;
    }
    stop(link);
    if (take && existing) return existing;
  }
  return makeTransport(inst);
}

export function presenceScope(inst: Instance): string {
  return JSON.stringify([connectionKey(inst), inst.presenceWs]);
}

export function foregroundPresence(inst: Instance): PresenceTransport {
  const scope = presenceScope(inst);
  const old = parkedPresence.get(inst.id);
  parkedPresence.delete(inst.id);
  if (old?.usable(scope)) return old;
  old?.close(true);
  return new PresenceTransport(new WebSocket(inst.presenceWs), inst.id, scope, () => {
    const saved = current(inst.id, connectionKey(inst));
    return saved && scope === presenceScope(saved) ? presenceIdentity(saved.token) : null;
  });
}

export function parkPresence(inst: Instance, wire: PresenceTransport): void {
  if (!wire.usable(presenceScope(inst))) return wire.close(true);
  parkedPresence.get(inst.id)?.close(true);
  parkedPresence.set(inst.id, wire);
  wire.bind({
    // Сам транспорт обновляет последний снимок. Восстановление отключённого presence ждёт открытия площадки.
    message() {},
    closed() { if (parkedPresence.get(inst.id) === wire) parkedPresence.delete(inst.id); },
  });
}

function stopPresence(id: string): void {
  parkedPresence.get(id)?.close(true);
  parkedPresence.delete(id);
}

function userMentions(me: User): BgLink['me'] {
  return {
    username: me.homeInstance ? null : me.username,
    home: me.homeInstance ? { username: me.username, domain: me.homeInstance.domain } : null,
  };
}

/** Сначала передаём доставку. Проверка сессии и сверка счётчиков не оставляют окна без голосовых событий. */
export function parkGateway(
  inst: Instance, wire: GatewayTransport, me: User, initial: BgUnread,
  games?: Record<string, GameActivity>,
  unreadDialogs?: Set<string>,
): void {
  if (!wire.usable(connectionKey(inst)) || (inst.userId && me.id !== inst.userId) ||
      (wire.ready && me.id !== wire.ready.userId)) return wire.close(true);
  if (games) activities.set(wire, { ...games });
  const previous = links.get(inst.id);
  if (previous) stop(previous);
  const link = backgroundLink(inst);
  link.unreadDialogs = unreadDialogs;
  link.userId = wire.ready?.userId ?? me.id;
  link.me = userMentions(me);
  links.set(inst.id, link);
  state[inst.id] = initial;
  // Здесь уже есть проверенный профиль и согласованные счётчики. Повторный /auth/me
  // и /unread понадобятся при реальном обрыве, а не при смене открытого сервера.
  bindBackground(inst, link, wire.socket, wire);
  publish();
}

/** Запрос к ЧУЖОМУ инстансу его же токеном. Общий `api` тут не годится: он говорит с активным. */
async function ask<T>(inst: Instance, path: string): Promise<T> {
  if (unifiedClientEnabled()) {
    const saved = instances().find((i) => i.id === inst.id);
    if (!saved?.token || connectionKey(inst) !== connectionKey(saved)) throw new Error('Вход изменился');
    inst = saved;
  }
  const res = await fetch(`${inst.apiUrl}/api${path}`, {
    headers: inst.token ? { Authorization: `Bearer ${inst.token}` } : {},
    ...(typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? { signal: AbortSignal.timeout(ASK_TIMEOUT_MS) }
      : {}),
  });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  const result = await res.json() as T;
  if (unifiedClientEnabled()) {
    const saved = instances().find((i) => i.id === inst.id);
    if (!saved?.token || connectionKey(saved) !== connectionKey(inst)) throw new Error('Вход изменился');
    const fresh = res.headers.get('x-refresh-token');
    // Учитываем реальную активность при подготовке приложения, но не продлеваем
    // забытый вход ночными повторами и не затираем более позднюю сессию.
    if (path === '/auth/me' && bgPresent && fresh && fresh !== inst.token &&
        saved.token === inst.token && links.get(inst.id)?.scope === connectionKey(inst) &&
        sessionInfo(fresh)?.sub === saved.userId && connectionKey({ ...saved, token: fresh }) === connectionKey(saved)) {
      updateInstance(inst.id, { token: fresh });
    }
  }
  return result;
}

function wsUrl(apiUrl: string): string {
  const u = new URL(apiUrl);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  u.pathname = '/gateway';
  u.search = '';
  return u.toString();
}

function bump(instanceId: string, serverId: string, mention: boolean): void {
  const cur = state[instanceId] ?? { servers: {}, dms: 0 };
  const s = cur.servers[serverId] ?? { unread: 0, mentions: 0 };
  state[instanceId] = {
    ...cur,
    servers: { ...cur.servers, [serverId]: { unread: s.unread + 1, mentions: s.mentions + (mention ? 1 : 0) } },
  };
  publish();
}

function bumpDm(instanceId: string): void {
  const cur = state[instanceId] ?? { servers: {}, dms: 0 };
  state[instanceId] = { ...cur, dms: cur.dms + 1 };
  publish();
}

function stop(link: BgLink): void {
  if (link.recount) clearTimeout(link.recount);
  queued.delete(link);
  link.closed = true;
  if (link.ping) clearInterval(link.ping);
  if (link.retry) clearTimeout(link.retry);
  link.ping = null;
  link.retry = null;
  try {
    if (link.transport) link.transport.close(true);
    else link.socket?.close();
  } catch {
    /* сокет уже мёртв — закрывать нечего */
  }
  link.socket = null;
  link.transport = undefined;
}

function scheduleRetry(link: BgLink, inst: Instance): void {
  if (link.closed || link.retry) return;
  // 5 с, 10 с, 20 с… до минуты: фоновый инстанс не срочен, а сеть жалеть стоит — соединений
  // столько же, сколько записей в реестре.
  const wait = unifiedClientEnabled() ? retryDelay(link.fails, Math.random()) : Math.min(60_000, 5_000 * 2 ** Math.min(link.fails, 4));
  link.retry = setTimeout(() => {
    link.retry = null;
    if (!link.closed) scheduleOpen(inst, link);
  }, wait);
}

function refused(link: BgLink, reason: 'denied' | 'expired'): void {
  if (unifiedClientEnabled()) link.rejectedToken = current(link.instanceId, link.scope)?.token ?? undefined;
  stop(link);
  stopPresence(link.instanceId);
  delete state[link.instanceId];
  reportConnection(link.instanceId, reason);
  publish();
}

async function open(inst: Instance, link: BgLink, recovered = false): Promise<void> {
  if (!inst.token || link.closed) return;
  if (unifiedClientEnabled()) {
    const saved = current(inst.id, link.scope);
    if (!saved) return stop(link);
    inst = saved;
  }

  // Числа ДО сокета: так значок верен с первой секунды, а не «с момента, как мы подключились».
  // Вместе с ними — КТО Я НА ТОМ ИНСТАНСЕ: без ника упоминания считались бы только в стартовой
  // сводке, а живое «@ник, глянь» приходило бы обычным непрочитанным, без красной отметки. Гостя
  // при этом зовут `@ник@домен` (§5.5), и его домашние поля тоже здесь.
  try {
    const [sum, me] = await Promise.all([ask<UnreadSummary>(inst, '/unread'), ask<User>(inst, '/auth/me')]);
    if (link.closed) return;
    if (unifiedClientEnabled() && (!me?.id || (inst.userId && me.id !== inst.userId))) {
      return refused(link, 'denied');
    }
    acceptProfile(inst, me);
    link.me = userMentions(me);
    link.unreadDialogs = sum.dms === 0 ? new Set() : undefined;
    state[link.instanceId] = { servers: sum.servers, dms: sum.dms };
    publish();
  } catch (e) {
    if (link.closed) return;
    let status = (e as { status?: number }).status;
    if (unifiedClientEnabled() && (status === 401 || status === 403)) {
      const saved = current(inst.id, link.scope);
      if (!saved) return stop(link);
      // Пока запрос летел, вход уже продлился. Отказ относится к старому токену.
      if (saved.token !== inst.token) return open(saved, link, recovered);
      if (status === 403) return refused(link, 'denied');
    }
    if (status === 401) {
      if (!unifiedClientEnabled() || !inst.guestOf || !recoverGuest || recovered) return refused(link, 'expired');
      if (!current(inst.id, link.scope)) return stop(link);
      const result = await recoverGuest(inst).catch(() => 'retry' as const);
      if (link.closed) return;
      if (result !== 'renewed') {
        const saved = current(inst.id, link.scope);
        if (!saved) return stop(link);
        if (saved.token !== inst.token) return open(saved, link, true);
      }
      if (result === 'denied') {
        if (current(inst.id, link.scope)?.token === inst.token && inst.id !== activeInstanceId()) {
          updateInstance(inst.id, { token: null });
        }
        return refused(link, 'denied');
      }
      if (result === 'absent') return refused(link, 'expired');
      if (result === 'renewed') {
        const fresh = instances().find((i) => i.id === inst.id);
        if (!fresh?.token || inst.userId !== fresh.userId || inst.apiUrl !== fresh.apiUrl ||
            inst.guestOf !== fresh.guestOf || inst.guestHomeUserId !== fresh.guestHomeUserId ||
            inst.federationInstanceId !== fresh.federationInstanceId) return stop(link);
        if (connectionKey(fresh) !== link.scope) {
          stop(link);
          stopPresence(inst.id);
          link = backgroundLink(fresh);
          links.set(inst.id, link);
        }
        return open(fresh, link, true);
      }
      status = undefined;
    }
    link.fails += 1;
    // 15.10: сеть, таймаут или 5xx дважды подряд — «не отвечает» (`BgUnread.down`). 4xx — инстанс отвечает, просто отказом.
    if (link.fails >= DOWN_AFTER_FAILS && (status === undefined || status >= 500) && !state[link.instanceId]?.down) {
      reportConnection(inst.id, 'offline');
      state[link.instanceId] = { servers: {}, dms: 0, down: true };
      publish();
    }
    scheduleRetry(link, inst);
    return;
  }

  if (link.closed) return;
  const identification = unifiedClientEnabled() ? instances().find((i) => i.id === inst.id) : inst;
  if (!identification?.token || connectionKey(identification) !== link.scope) return stop(link);
  const transport = unifiedClientEnabled() ? makeTransport(identification) : undefined;
  bindBackground(identification, link, transport?.socket ?? new WebSocket(wsUrl(inst.apiUrl)), transport);
}

function bindBackground(inst: Instance, link: BgLink, socket: WebSocket, transport?: GatewayTransport): void {
  link.transport = transport;
  const pendingSummaries = new Map<string, object>();
  link.socket = socket;

  function refreshServerUnread(serverId: string): void {
    const request = {};
    pendingSummaries.set(serverId, request);
    const before = state[link.instanceId]?.servers[serverId];
    void ask<UnreadSummary>(inst, '/unread')
      .then((sum) => {
        if (link.socket !== socket || pendingSummaries.get(serverId) !== request) return;
        const current = state[link.instanceId];
        if (!current) return;
        const live = current.servers[serverId];
        const snapshot = sum.servers[serverId];
        const unread = reconcileUnreadCount(snapshot?.unread ?? 0, before?.unread ?? 0, live?.unread ?? 0);
        const mentions = reconcileUnreadCount(snapshot?.mentions ?? 0, before?.mentions ?? 0, live?.mentions ?? 0);
        if (unread === (live?.unread ?? 0) && mentions === (live?.mentions ?? 0)) return;
        const servers = { ...current.servers };
        if (unread || mentions) servers[serverId] = { unread, mentions };
        else delete servers[serverId];
        state[link.instanceId] = { ...current, servers };
        publish();
      })
      .catch(() => {})
      .finally(() => {
        if (pendingSummaries.get(serverId) === request) pendingSummaries.delete(serverId);
      });
  }

  const openLegacy = () => {
    // Нас успели закрыть (человек перешёл на этот инстанс — шлюз ведёт `sockets.ts`).
    if (link.socket !== socket) {
      socket.close();
      return;
    }
    link.lastRecv = Date.now();
    // D4 (08.10): приложение скрыто — соседский шлюз тоже не считает нас «в сети» (`setBgPresent`).
    socket.send(JSON.stringify({ t: 'identify', token: inst.token, caps: [CAP_CONV1], ...(bgPresent ? {} : { hidden: true }) }));
    link.ping = setInterval(() => {
      if (socket.readyState !== WebSocket.OPEN) return;
      if (socketStale(link.lastRecv, Date.now())) {
        socket.close();
        return;
      }
      socket.send(JSON.stringify({ t: 'ping' }));
    }, PING_MS);
  };

  function subscribe(id: string): void {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ t: 'subscribe', serverId: id }));
  }

  const message = (msg: GatewayServerMessage) => {
    if (link.socket !== socket) return;
    link.lastRecv = Date.now();
    switch (msg.t) {
      case 'self.status':
      case 'user.status':
        if (!inst.guestOf && (msg.t === 'self.status' || msg.userId === inst.userId)) {
          void import('./accountProfile').then(({ observeAccountStatus }) => {
            if (link.socket === socket && current(inst.id, link.scope)) observeAccountStatus(inst, msg);
          });
        }
        return;
      case 'call.state':
        if (transport && !inst.guestOf && current(inst.id, transport.scope)) {
          for (const listener of callListeners) listener(inst.id, msg);
        }
        return;
      case 'server.invalidate':
        // §5.6.1. Пустой id в личном событии означает отзыв сессии, в том числе у старых хостов.
        if (transport && !msg.serverId) void activeGatewayRefused(transport).then((reason) => {
          if (reason && link.socket === socket) refused(link, reason);
        });
        return;
      case 'ready': {
        link.userId = msg.userId;
        link.fails = 0;
        if (transport && !inst.guestOf && !transport.callsChecked && callListeners.size) {
          transport.callsChecked = true;
          for (const listener of callListeners) listener(inst.id);
        }
        if (transport) {
          for (const id of onReady(transport.subs)) subscribe(id);
          for (const s of inst.servers ?? []) for (const id of wantSub(transport.subs, s.id)) subscribe(id);
        }
        /**
         * Подписки — после `ready`, как и в основном шлюзе (#126: подписка раньше получала отказ
         * «identify first», и клиент молча оставался без серверных событий). Заодно обновляем снимок
         * серверов в реестре: рейл рисует неактивные инстансы именно по нему, а старел он до
         * следующего перехода туда.
         */
        void ask<{ id: string; name: string; iconUrl?: string | null }[]>(inst, '/servers')
          .then((list) => {
            if (link.socket !== socket) return;
            for (const s of list) {
              if (transport) for (const id of wantSub(transport.subs, s.id)) subscribe(id);
              else subscribe(s.id);
            }
            rememberInstanceServers(
              link.instanceId,
              list.map((s) => ({ id: s.id, name: s.name, iconUrl: s.iconUrl ?? null })),
            );
            if (unifiedClientEnabled()) publish();
          })
          .catch(() => {
            /* попробуем на следующем подключении — из-за списка сокет не рвём */
          });
        return;
      }
      case 'error': {
        if (!msg.serverId || !transport) return;
        const id = msg.serverId;
        const retry = onSubRejected(transport.subs, id, msg.message);
        if (retry) setTimeout(() => {
          for (const due of onRetryDue(transport.subs, id, retry.gen)) subscribe(due);
        }, retry.delayMs);
        return;
      }
      case 'user.activity': {
        const games = transport && activities.get(transport);
        if (games) {
          if (msg.activity) games[msg.userId] = msg.activity;
          else delete games[msg.userId];
        }
        return;
      }
      case 'channel.update': {
        const { channel } = msg;
        if (channel.type === 'text' && 'forceMuted' in channel && typeof channel.forceMuted === 'boolean') {
          refreshServerUnread(channel.serverId);
        }
        return;
      }
      case 'message.create': {
        if ('forceMuted' in msg && msg.forceMuted === true) return;
        if (link.userId && msg.message.author.id === link.userId) return;
        bump(link.instanceId, msg.serverId, mentionsMe(msg.message.content, link.me.username, link.me.home, msg.message.mentionEveryone !== false));
        return;
      }
      /* ЛС (вывод старых `dm.*`, шаг 3): шлюз с `caps: ['conv1']` получает `conv.change`. Точку на иконке инстанса даёт ТОЛЬКО
         новое чужое сообщение (`created`, автор ≠ я); сводки без сообщения, правки, надгробия и `ConvLeft` — не считаются.
         Сосед без `conv1` (старый сервер) `conv.change` не пришлёт — точки ЛС там не будет (допустимо, правило 11). */
      case 'conv.change': {
        if (transport && !inst.guestOf && msg.conversation?.id) {
          const item = msg.conversation;
          if (link.unreadDialogs) {
            if ('left' in item || item.archived || !item.unread) link.unreadDialogs.delete(item.id);
            else link.unreadDialogs.add(item.id);
            state[inst.id] = { ...state[inst.id], dms: link.unreadDialogs.size };
            publish();
          } else if (!link.recount) {
            // При холодном старте /unread даёт лишь число бесед. Первый пакет изменений
            // сверяем с сервером, иначе вторая реплика в том же чате увеличит счётчик.
            link.recount = setTimeout(() => {
              link.recount = undefined;
              if (link.closed || link.socket !== socket) return;
              void ask<UnreadSummary>(inst, '/unread').then((sum) => {
                if (link.closed || link.socket !== socket) return;
                if (!sum.dms) link.unreadDialogs = new Set();
                state[inst.id] = { ...state[inst.id], dms: sum.dms };
                publish();
              }).catch(() => {});
            }, 350);
          }
          return;
        }
        if (!msg.created || !msg.message || 'gone' in msg.message) return;
        if (link.userId && msg.message.author.id === link.userId) return;
        bumpDm(link.instanceId);
        return;
      }
      case 'federation.guest_links': {
        for (const l of guestLinksListeners) l(link.instanceId);
        return;
      }
      case 'self.botListening':
        return deliverOwnerBotListening(link.instanceId, link.userId, msg);
      case 'server.access_restored':
        if (transport) for (const id of wantSub(transport.subs, msg.serverId)) subscribe(id);
        return;
      case 'voice.move':
      case 'server.access_closed': {
        for (const l of voiceListeners) l({ instanceId: link.instanceId, msg });
        if (transport && msg.t === 'server.access_closed' && link.socket === socket) {
          if (msg.reason === FED_CLOSE_REASONS.bannedByInstance || msg.reason === FED_CLOSE_REASONS.linkGone) {
            refused(link, 'denied');
          } else {
            const counts = state[inst.id];
            if (counts?.servers[msg.serverId]) {
              const servers = { ...counts.servers };
              delete servers[msg.serverId];
              state[inst.id] = { ...counts, servers };
              publish();
            }
          }
        }
        return;
      }
      default:
        return;
    }
  };

  const closed = () => {
    if (link.socket !== socket) return;
    link.socket = null;
    link.transport = undefined;
    if (link.ping) clearInterval(link.ping);
    link.ping = null;
    link.fails += 1;
    scheduleRetry(link, inst);
  };

  if (transport) transport.bind({ message, closed });
  else {
    socket.onopen = openLegacy;
    socket.onmessage = (ev) => {
      let msg: GatewayServerMessage;
      try { msg = JSON.parse(ev.data as string) as GatewayServerMessage; } catch { return; }
      message(msg);
    };
    socket.onclose = closed;
  }
}

/**
 * «Видно / скрыто» (08.10, #211, D4) для соседских шлюзов — то же, что кадр `visible` шлюзу текущего инстанса
 * (`sockets.sendGatewayVisible`): свёрнутое приложение не «в сети» и там. Старый соседский шлюз кадр молча пропускает.
 */
let bgPresent = true;
export function setBgPresent(on: boolean): void {
  if (bgPresent === on) return;
  bgPresent = on;
  const frame = JSON.stringify({ t: 'visible', on });
  for (const link of links.values()) {
    if (link.socket && link.socket.readyState === WebSocket.OPEN) link.socket.send(frame);
  }
}

export function syncBgGateways(activeId: string | null, voiceId?: string | null): void {
  const want = new Map<string, Instance>();
  const records = instances();
  const home = homeEntry(records, activeId);
  for (const inst of records) {
    if (inst.id === activeId) continue;
    if (!inst.token) continue;
    if (unifiedClientEnabled() && (!home || !belongsToAccount(inst, home))) continue;
    want.set(inst.id, inst);
  }

  // В промежутке между выбором записи и входом оставляем её живой шлюз на месте.
  // foregroundGateway присоединит к нему стор. Незавершённый вход не создаёт второго шлюза.
  const selected = unifiedClientEnabled() ? records.find((item) => item.id === activeId && item.token) : undefined;
  for (const [id, wire] of parkedPresence) {
    const expected = id === activeId ? selected : want.get(id);
    if (!expected || !wire.usable(presenceScope(expected))) stopPresence(id);
  }

  for (const [id, link] of links) {
    const expected = id === activeId ? selected : want.get(id);
    if (expected && link.scope === connectionKey(expected) &&
        (!link.closed || (link.rejectedToken && link.rejectedToken === expected.token))) continue;
    stop(link);
    links.delete(id);
    if (id !== activeId) reportConnection(id, undefined);
    // Счётчики закрытой записи убираем: для активной их показывает стор, а для записи без токена их
    // просто нет. Оставить старое число значило бы показывать вчерашнее.
    if (state[id]) {
      delete state[id];
      publish();
    }
  }

  const priority = (id: string) => id === voiceId ? 0 : id === home?.id ? 1 : 2;
  for (const [id, inst] of [...want].sort(([a], [b]) => priority(a) - priority(b))) {
    if (links.has(id)) continue;
    const link = backgroundLink(inst);
    links.set(id, link);
    scheduleOpen(inst, link);
  }
}

/**
 * Повторить действие на всех фоновых инстансах (§5.7: «клиент шлёт статус на каждый инстанс, где
 * открыт шлюз»).
 *
 * **Зачем.** Онлайн человек становится сам собой — по факту открытого шлюза. А вот «не беспокоить»,
 * своя подпись и «Играет в X» ставятся запросом, и уходил он только активному инстансу: у соседа,
 * где человек гость, он светился обычным зелёным «в сети», сколько бы раз ни ставил «не беспокоить»
 * дома. Для статуса это не косметика — он означает «ко мне сейчас не стучаться».
 *
 * ⚠️ Отправляем и забываем: инстанс может лежать, и из-за него не должно падать действие, которое
 * человеку УЖЕ удалось на его собственном. Не доехало — доедет при следующей смене статуса.
 */
export function mirrorToBg(method: 'PATCH' | 'POST', path: string, body: unknown): void {
  const registry = instances();
  const owner = homeEntry(registry, activeInstanceId());
  if (!owner?.userId) return;
  for (const [, link] of links) {
    const inst = registry.find((i) => i.id === link.instanceId);
    if (!inst?.token || link.closed || link.scope !== connectionKey(inst) || !belongsToAccount(inst, owner)) continue;
    void fetch(`${inst.apiUrl}/api${path}`, {
      method, redirect: 'error', credentials: 'omit',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${inst.token}` },
      body: JSON.stringify(body),
    }).catch(() => {
      /* фоновый инстанс недоступен — статус доедет со следующей сменой */
    });
  }
}

/** Закрыть всё — выход из аккаунта и размонтирование приложения. */
export function stopBgGateways(): void {
  for (const [, link] of links) stop(link);
  links.clear();
  for (const id of parkedPresence.keys()) stopPresence(id);
  state = {};
  publish();
}

/**
 * Погасить счётчики записи, куда человек только что перешёл.
 *
 * ⚠️ Зовётся до того, как поднимется основной шлюз: иначе значок «5 непрочитанных» висел бы на
 * сервере, который человек уже открыл, — до следующего сообщения.
 */
export function clearBgUnread(instanceId: string): void {
  if (!state[instanceId]) return;
  delete state[instanceId];
  publish();
}
