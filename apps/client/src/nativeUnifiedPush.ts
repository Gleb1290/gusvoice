import { api, apiFor, deviceTimeZone, getToken } from './api';
import { activeInstanceId, config, instances, pushDestination, accountHome } from './config';
import { switchInstance } from './instanceSwitch';
import { parsePushKeys } from './pushKeys';
import { isAndroid } from './hotkeys';
import { subscribeToServer } from './sockets';
import { useCall } from './callStore';
import { useStore } from './store';
import { offerInviteLink } from './deepLinkInvite';
import { choosePushPath } from './pushPathRules';

/**
 * UnifiedPush registration bridge (Android). The native shell (MainActivity `GusVoiceNative`) drives
 * the ntfy distributor; here we kick registration off, read back the endpoint it assigns, and register
 * that endpoint with the GusVoice backend (with the user's auth token) so pushes for DMs / @mentions
 * wake this device even when the app process is dead. No-op on web/desktop and on older APKs that lack
 * the push bridge methods. See UnifiedPushReceiver.kt + backend push.ts.
 */
interface GusVoicePushBridge {
  registerForPush(): void;
  getPushEndpoint(): string;
  hasPushDistributor(): boolean;
  unregisterPush(): void;
  /** #118: returns "dm:<id>" / "ch:<serverId>:<channelId>" from a notification tap, then clears it. */
  consumePendingDeepLink?(): string;
  /**
   * Embedded distributor (multi-instance builds): start our OWN foreground socket to the instance's
   * ntfy (address from /config.json discovery) and return the endpoint URL to register with the
   * backend. No separate ntfy app needed. Absent on older APKs → we fall back to the external path.
   */
  enableEmbeddedPush?(ntfyBase: string): string;
  disableEmbeddedPush?(): void;
  embeddedPushEndpoint?(): string;
  /**
   * Ключи шифрования пуша этого устройства (#213): JSON `{"p256dh":"…","auth":"…"}` (base64url). Закрытый
   * ключ не покидает телефон. Нет метода (старый APK) — регистрируемся без ключей, пуш придёт без текста.
   */
  pushKeys?(): string;
  /**
   * Уведомления как у Telegram (Р1, G17): что умеет приложение — JSON-массив признаков (`["read1","reply1"]`), уходит в
   * `/api/push/register` как `caps`. Нет метода (старый APK) — признаков нет, сервер шлёт как раньше.
   */
  notifCaps?(): string;
  /**
   * Чем отвечать из шторки (Р1, G17): JSON `[{apiUrl, token, userId, active}]` по всем инстансам со входом. Нативка
   * выбирает запись по `uid` из пуша и шлёт «Ответить» / «Прочитано» сама, без открытия приложения. Пустой список —
   * выход: стереть.
   */
  setNotifAuth?(json: string): void;
  /** #247: есть ли в сборке встроенный распространитель (в сборке Google Play — нет). Нет метода (старый APK) — есть. */
  embeddedPushAllowed?(): boolean;
  /**
   * Пуш магазина (#247): Google FCM в сборке Google Play. `storePushAvailable` — сборка Play И есть Google Play services;
   * `storePushStart` — запросить токен (асинхронно); `storePushEndpoint` — адрес шлюза FCM бэкенда или "" (токена ещё
   * нет); `storePushStop` — отозвать токен. Нет методов (F-Droid-сборка старше #247) — пуша магазина нет.
   */
  storePushAvailable?(): boolean;
  storePushStart?(): void;
  storePushEndpoint?(): string;
  storePushStop?(): void;
  prepareGuestPush?(deviceId: string, instanceId: string, ntfyBase: string): string;
  setGuestPushRoutes?(routes: string): boolean;
  hasGuestPushRoute?(id: string, instance: string, until: string): boolean;
}

function bridge(): GusVoicePushBridge | null {
  if (!isAndroid()) return null;
  const b = (window as unknown as { GusVoiceNative?: Partial<GusVoicePushBridge> }).GusVoiceNative;
  // The same object carries the #89 voice methods; guard on a push method so an older installed APK
  // (voice-bridge only) is treated as "no push".
  return b && typeof b.registerForPush === 'function' ? (b as GusVoicePushBridge) : null;
}

/** Признаки приложения из моста (`notifCaps`); сбой или старый APK — `undefined` (регистрация без признаков). */
function notifCaps(b: GusVoicePushBridge): string[] | undefined {
  if (typeof b.notifCaps !== 'function') return undefined;
  try {
    const v: unknown = JSON.parse(b.notifCaps());
    return Array.isArray(v) ? v.filter((c): c is string => typeof c === 'string').slice(0, 10) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Передать нативке, чем отвечать из шторки (Р1, G17): адрес и токен каждого инстанса со входом. Токен и так лежит в
 * хранилище этого же приложения (localStorage WebView); нативка держит копию в своих личных настройках. Зовётся при
 * старте, входе, возврате в приложение и выходе. Нет метода (старый APK) — ничего.
 */
export function syncNotifAuth(): void {
  const b = bridge();
  if (!b || typeof b.setNotifAuth !== 'function') return;
  const registry = instances();
  const active = registry.length ? accountHome(registry, activeInstanceId())?.id : null;
  const list = registry
    .filter((i) => i.token && i.apiUrl && i.id === active)
    .map((i) => ({ apiUrl: i.apiUrl, token: i.token, userId: i.userId ?? '', active: i.id === active }));
  try {
    b.setNotifAuth(JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

/** Ключи шифрования из моста; любой сбой — `null` (регистрация без ключей лучше, чем никакой). Разбор — `pushKeys.ts`. */
function pushKeys(b: GusVoicePushBridge): { p256dh: string; auth: string } | null {
  if (typeof b.pushKeys !== 'function') return null;
  try {
    return parsePushKeys(b.pushKeys()); // сам вызов моста тоже может бросить
  } catch {
    return null;
  }
}

const DEVICE_KEY = 'gv_push_device_id';
function deviceId(): string {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = `and-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

let inFlight = false;
let registered = false;
let registration = 0;
let ownerKey = '';
type PushEvent = 'stop' | 'endpoint';
const pushListeners = new Set<(event: PushEvent) => void>();
export function onPushChange(fn: (event: PushEvent) => void) {
  pushListeners.add(fn);
  return () => { pushListeners.delete(fn); };
}

function registrationTarget() {
  const registry = instances();
  if (!registry.length) return getToken() ? { key: 'single', client: api, gateway: config.pushGateway } : null;
  const owner = accountHome(registry, activeInstanceId());
  if (!owner?.token) return null;
  return {
    key: JSON.stringify([owner.id, owner.userId, owner.apiUrl]),
    client: apiFor(owner.id),
    gateway: owner.pushGateway,
  };
}

function sendEndpoint(b: GusVoicePushBridge, endpoint: string, generation: number) {
  const target = registrationTarget();
  if (!target || target.key !== ownerKey || generation !== registration) return false;
  registered = true;
  for (const fn of pushListeners) fn('endpoint');
  void target.client.registerPush(endpoint, deviceId(), pushKeys(b), notifCaps(b), deviceTimeZone()).catch(() => {
    if (generation === registration) registered = false;
  });
  return true;
}

/** Пуш магазина (Google FCM, #247) есть: сборка Google Play и Google Play services на устройстве. Сбой моста — нет. */
function storeAvailable(b: GusVoicePushBridge): boolean {
  if (typeof b.storePushAvailable !== 'function' || typeof b.storePushEndpoint !== 'function') return false;
  try {
    return b.storePushAvailable() === true;
  } catch {
    return false;
  }
}

/** Путь пуша этого устройства — правило `choosePushPath` (`pushPathRules.ts`) над ответами моста. */
function pushPath(b: GusVoicePushBridge, pushGateway: string | undefined) {
  let embeddedAllowed = true;
  try {
    embeddedAllowed = b.embeddedPushAllowed?.() ?? true;
  } catch {
    /* старый/сломанный мост — как раньше */
  }
  return choosePushPath({
    storeAvailable: storeAvailable(b),
    embeddedBridge: typeof b.enableEmbeddedPush === 'function',
    embeddedAllowed,
    pushGateway,
  });
}

/** У гостя отдельная пара ключей даже при общем адресе FCM или внешнего распространителя. */
export function guestPushBridge() {
  const b = bridge();
  if (!b || typeof b.prepareGuestPush !== 'function' || typeof b.setGuestPushRoutes !== 'function') return null;
  return {
    path: (base?: string) => pushPath(b, base),
    prepare(id: string, host: string, base: string | undefined) {
      const path = pushPath(b, base);
      const endpoint = path === 'store' ? b.storePushEndpoint?.() : path === 'external' ? b.getPushEndpoint() : '';
      if (path !== 'embedded' && !endpoint) return null;
      const raw = b.prepareGuestPush!(id, host, path === 'embedded' ? base! : '');
      if (!raw) return null;
      const result = JSON.parse(raw);
      if (result?.rotate === true) return 'rotate' as const;
      if (typeof result?.endpoint !== 'string' || (endpoint && endpoint !== result.endpoint)) return null;
      const url = new URL(result.endpoint);
      if (url.protocol !== 'https:' || url.username || url.password || url.hash) return null;
      if (path === 'embedded' && url.origin !== new URL(base!).origin) return null;
      const keys = parsePushKeys(JSON.stringify(result.keys));
      return keys ? { endpoint: result.endpoint as string, keys } : null;
    },
    apply(routes: { deviceId: string; instanceId: string; until: number }[]) {
      try { return b.setGuestPushRoutes!(JSON.stringify(routes)) === true; } catch { return false; }
    },
    confirmed(route: { deviceId: string; instanceId: string; until: number }) {
      try { return b.hasGuestPushRoute?.(route.deviceId, route.instanceId, String(route.until)) === true; }
      catch { return false; }
    },
  };
}

/**
 * Пуши идут через магазин (Google FCM, #247) — гайд настройки (`UserSettingsModal`, AndroidInstallTab) не предлагает
 * ставить ntfy. Вне Android и в F-Droid-сборке — false.
 */
export function storePushActive(): boolean {
  const b = bridge();
  return !!b && storeAvailable(b);
}

/**
 * Опрос адреса, который нативка выдаёт асинхронно (внешний распространитель, токен FCM): раз в секунду, до 20 раз;
 * появился — регистрация на бэкенде. Не дождались — до следующего возврата в приложение (адрес стабилен).
 */
function pollEndpoint(b: GusVoicePushBridge, read: () => string): void {
  const generation = registration;
  let tries = 0;
  const iv = window.setInterval(() => {
    if (generation !== registration) return window.clearInterval(iv);
    tries += 1;
    let endpoint = '';
    try {
      endpoint = read();
    } catch {
      /* ignore */
    }
    if (endpoint && sendEndpoint(b, endpoint, generation)) {
      window.clearInterval(iv);
      inFlight = false;
    } else if (tries >= 20) {
      window.clearInterval(iv); // give up until next foreground/boot — the endpoint is stable once set
      inFlight = false;
    }
  }, 1000);
}

/**
 * Kick off registration and, once the distributor hands back an endpoint (async round-trip), register
 * it with the backend. Idempotent: guarded so rapid calls don't stack, and the backend upserts per
 * (user, device). Requires an auth token — safe to call before login (no-ops until one exists).
 */
export function startPushRegistration(): void {
  const b = bridge();
  if (!b) return;
  const target = registrationTarget();
  if (!target) return;
  syncNotifAuth();
  if (ownerKey === target.key && (registered || inFlight)) return;
  ownerKey = target.key;
  registration++;
  registered = false;
  const path = pushPath(b, target.gateway);

  // Первым — пуш магазина (Google FCM, сборка Google Play, #247): токен приходит асинхронно, адрес — опросом.
  if (path === 'store') {
    inFlight = true;
    try {
      b.storePushStart?.();
    } catch (e) {
      console.warn('[push] storePushStart failed', e);
    }
    pollEndpoint(b, () => b.storePushEndpoint?.() ?? '');
    return;
  }

  // Preferred: EMBEDDED distributor (no second app). Needs the instance's ntfy address from discovery
  // (config.pushGateway). enableEmbeddedPush starts our foreground socket and returns the endpoint
  // synchronously — no polling needed. Absent on older APKs → fall through to the external path below.
  if (path === 'embedded' && b.enableEmbeddedPush && target.gateway) {
    inFlight = true;
    let endpoint = '';
    try {
      endpoint = b.enableEmbeddedPush(target.gateway);
    } catch (e) {
      console.warn('[push] enableEmbeddedPush failed', e);
    }
    inFlight = false;
    if (endpoint) sendEndpoint(b, endpoint, registration);
    return;
  }

  // Fallback: EXTERNAL UnifiedPush distributor (a separate ntfy app).
  // На чистом Android вызов registerAppWithDialog при каждом возврате
  // перекрывает приложение предложением установки и перехватывает «Назад».
  // Гид установки остаётся в настройках. Старый мост без проверки работает как раньше.
  if (typeof b.hasPushDistributor === 'function' && !hasPushDistributor()) return;
  inFlight = true;
  try {
    b.registerForPush();
  } catch (e) {
    console.warn('[push] registerForPush failed', e);
  }
  // The endpoint arrives asynchronously (distributor round-trip); poll the native prefs a few times.
  pollEndpoint(b, () => b.getPushEndpoint());
}

/** Unregister this device from push (on logout) so a previous account stops waking this phone. */
export function stopPushRegistration(): void {
  for (const fn of pushListeners) fn('stop');
  const previousKey = ownerKey;
  registration++;
  ownerKey = '';
  queuedTap = null;
  registered = false;
  inFlight = false;
  const b = bridge();
  if (!b) return;
  // Tell the backend first (we still hold the token), then drop the distributor registration.
  const target = registrationTarget();
  if (target && (!previousKey || previousKey === target.key)) void target.client.unregisterPush(deviceId()).catch(() => {});
  // Новый аккаунт установит свой контекст при регистрации. Между входами отвечать некому.
  try {
    b.setNotifAuth?.('[]');
  } catch {
    /* ignore */
  }
  try {
    b.unregisterPush();
  } catch {
    /* ignore */
  }
  // Embedded distributor (multi-instance builds): stop our foreground socket too.
  try {
    b.disableEmbeddedPush?.();
  } catch {
    /* ignore */
  }
  // Пуш магазина (#247): отозвать токен FCM — следующий вход получит новый.
  try {
    b.storePushStop?.();
  } catch {
    /* ignore */
  }
}

/** True if a UnifiedPush distributor (the ntfy app) is installed — used by the settings guide (P4). */
export function hasPushDistributor(): boolean {
  try {
    return bridge()?.hasPushDistributor() ?? false;
  } catch {
    return false;
  }
}

let navigating = false;
let queuedTap: { link: string; key: string } | null = null;

/**
 * Navigate to a deep-link target from a notification tap: "dm:<id>", "ch:<serverId>:<channelId>" или
 * "fed:<instanceId>:<serverId>:<channelId>".
 *
 * 🔴 Последний вид — событие на ЧУЖОМ инстансе (#139, F5, требование 33): пуш приехал через дом,
 * потому что телефон зарегистрирован у него, а открывать надо то место, где написали. Ищем запись
 * реестра по `federationInstanceId` и переходим туда обычным путём — тем же, что и клик по серверу
 * соседа в рейле.
 */
async function navigateDeepLink(link: string): Promise<void> {
  const start = useStore.getState();
  const current = () => useStore.getState().instanceEpoch === start.instanceEpoch &&
    useStore.getState().user?.id === start.user?.id;
  const s = {
    ...start,
    loadDms: async () => {
      await start.loadDms();
      if (!current()) throw new Error('Переход отменён');
    },
  };
  if (link.startsWith('invite:')) {
    // Ссылка-приглашение (#139, F4): открываем ОКНО ПРОВЕРКИ, а не вступаем. Решение о входе
    // принимает человек, увидев карточку сервера, — ссылка из мессенджера этого права не даёт.
    offerInviteLink(link.slice('invite:'.length));
    return;
  }
  if (link.startsWith('call:')) {
    /*
     * «Ответить» входящего звонка из уведомления / полноэкранного экрана Android (G73, `CallNotifier.kt`): открыть беседу и
     * принять звонок обычным путём (`callStore.answer`). Звонок берём у сервера (`resync`) — сокет шлюза после холодного
     * старта мог ещё не прислать `call.state`; уже не звонит (отменили, ответили на ПК) — остаёмся в беседе.
     */
    const [callId, dmId] = link.slice(5).split(':');
    if (!callId || !dmId) return;
    await s.loadDms();
    await s.selectDm(dmId);
    if (!current()) return;
    const call = useCall.getState();
    if (call.call?.id !== callId) await call.resync();
    if (!current()) return;
    const now = useCall.getState().call;
    if (now?.id === callId && now.phase === 'ringing') await useCall.getState().answer();
    return;
  }
  if (link.startsWith('dm:')) {
    const dmId = link.slice(3);
    if (!dmId) return;
    // MainLayout renders the DM from the `dms` list — make sure the conversation is present first.
    await s.loadDms();
    await s.selectDm(dmId);
  } else if (link.startsWith('ch:') || link.startsWith('fed:')) {
    const rest = link.startsWith('ch:') ? link.slice(3) : link.split(':').slice(2).join(':');
    const sep = rest.indexOf(':');
    const serverId = sep >= 0 ? rest.slice(0, sep) : '';
    const channelId = sep >= 0 ? rest.slice(sep + 1) : rest;
    if (!channelId) return;
    if (serverId && s.currentServerId !== serverId) {
      await s.openServer(serverId, channelId);
      if (!current() || useStore.getState().currentServerId !== serverId) return;
      subscribeToServer(serverId);
    }
    if (!useStore.getState().bootstrap?.channels.some((channel) => channel.id === channelId)) return;
    s.setView('server');
    if (useStore.getState().currentChannelId !== channelId) await s.openChannel(channelId);
  }
}

/**
 * Consume a pending deep-link from a notification tap (if any) and navigate to it. Called on boot
 * (once authed) and on every foreground. No-op on web/desktop, when signed out, or when there's
 * nothing pending. Errors (e.g. a stale/inaccessible target) are swallowed — a failed jump must never
 * break resume.
 *
 * `true` — забрали ссылку, которая ВЕДЁТ куда-то (беседа, канал, сосед): тогда запуск не открывает «последнее место»
 * поверх неё. Приглашение только показывает окно проверки и никуда не ведёт — для него `false`, иначе после закрытия
 * окна человек остался бы на пустом экране.
 */
export function consumeDeepLink(preparing = false): boolean {
  const b = bridge();
  if (!b || navigating || typeof b.consumePendingDeepLink !== 'function') return false;
  const registry = instances();
  const active = activeInstanceId();
  if (!getToken() && !accountHome(registry, active)?.token) return false;
  let link = '';
  try {
    link = b.consumePendingDeepLink();
  } catch {
    /* older APK without the method */
  }
  const saved = queuedTap;
  queuedTap = null;
  const fresh = !!link;
  if (!link) link = saved?.link ?? '';
  if (!link) return false;
  const invite = link.startsWith('invite:');
  const destination = pushDestination(registry, active, link);
  if (!invite && registry.length && !destination) return false;
  const key = destination?.key ?? 'local';
  if (!fresh && (key !== saved?.key || (destination && destination.id !== active))) return false;
  if (destination && destination.id !== active) {
    queuedTap = { link, key };
    void switchInstance(destination.id);
    return true;
  }
  if (preparing || !useStore.getState().user) {
    queuedTap = { link, key };
    return false;
  }
  navigating = true;
  void navigateDeepLink(link)
    .catch((e) => console.warn('[push] deep-link navigation failed', e))
    .finally(() => {
      navigating = false;
    });
  return !link.startsWith('invite:');
}

/** Run registration at boot (if already logged in) and whenever the app returns to the foreground. */
export function initPushRegistration(): void {
  if (!isAndroid()) return;
  // Новый токен FCM при живой странице (#247, `MainActivity.sendPushEndpointChanged`): адрес сменился — регистрироваться
  // заново (бэкенд перезапишет запись этого устройства).
  (window as unknown as { __gvPushEndpointChanged?: () => void }).__gvPushEndpointChanged = () => {
    if (inFlight) return; // идёт опрос — он и заберёт новый адрес
    registered = false;
    startPushRegistration();
  };
  startPushRegistration();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      startPushRegistration();
      // A notification tap that resumed us (singleTask → onNewIntent) leaves a pending deep-link.
      consumeDeepLink();
    }
  });
}
