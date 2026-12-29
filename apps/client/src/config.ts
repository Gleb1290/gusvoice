import {
  hostOf,
  instanceFrom,
  migrateRegistry,
  normalizeServerInput,
  serverHost,
  stripSlash,
  type Instance,
  type InstanceServer,
  type RuntimeConfig,
  type ServerConfig,
} from './configRules';
import { isTauri } from './hotkeys';
import { endGuestSessions as endGuestSessionsWith, logoutFamilyCore } from './logoutFamilyRules';
import { deleteConvCache, deleteConvCacheForInstance } from './convCache';
import { forgetDevice } from './guestDeviceStore';
import { bindPlaceOwner, lastPlace, rememberPlace, forgetUserPlaces } from './lastPlace';
import { clearChannelNavigation } from './channelNavigation';
import { cacheWipeOnRemove, convCacheKey as navigationOwner } from './convCacheRules';
import { bindSavedGuests, sessionInfo } from './connectionRules';

// Чистые правила (нормализация адреса, переход реестра) — в `configRules.ts`, там же и типы.
// Реэкспорт, чтобы компоненты продолжали импортировать их из `./config`.
export type { Instance, InstanceServer, ServerConfig } from './configRules';
export { normalizeServerInput, serverHost } from './configRules';
export { pushDestination, accountHome } from './connectionRules';

declare global {
  interface Window {
    __GUSVOICE_CONFIG__?: RuntimeConfig;
  }
}

const SERVER_KEY = 'gv_server'; // legacy single-server (pre-#7)
const TOKEN_KEY = 'gv_token'; // legacy single-token (pre-#7)
const INSTANCES_KEY = 'gv_instances';
const ACTIVE_KEY = 'gv_active_instance';
// У другого окна свой маршрут. Из общего реестра берём начальный выбор только
// при загрузке, иначе клик во второй вкладке заменит адрес живого транспорта.
let windowRoute: string | null | undefined;

/** Public "picker" clients (desktop .exe/.msi + Android APK) are published here. Used as the download
 *  FALLBACK on instances without their own signed build feed (turnkey → /download/windows 503s): the
 *  picker clients connect to ANY server via the server-picker, so they're the right client for a
 *  self-hoster with no build pipeline. (#48) A rebrand points this at its own releases page. */
export const RELEASES_URL = 'https://github.com/Gleb1290/gusvoice/releases/latest';

const injected: RuntimeConfig = window.__GUSVOICE_CONFIG__ ?? {};

/**
 * Кеш посчитанного `config` (само вычисление и зачем оно живое — ниже, у `config`).
 *
 * 🔴 **Объявлены ЗДЕСЬ, а не рядом с `config`, и это не вкусовщина.** `migrate()` вызывается на
 * загрузке модуля и пишет в реестр, а запись зовёт `invalidateConfig()`. Пока объявление стояло
 * ниже по файлу, к моменту вызова переменная была в мёртвой зоне `let` — и приложение падало
 * насмерть ещё до первой отрисовки: `Cannot access 'resolvedCache' before initialization`, чёрный
 * экран у КАЖДОГО, у кого реестр на старте меняется (то есть у всех при первом заходе).
 *
 * ⚠️ Правило шире одного случая: всё, к чему тянется `migrate()`, обязано быть объявлено ВЫШЕ его
 * вызова. Типы такого не ловят, и сборка тоже — только запуск.
 */
let resolvedCache: ResolvedConfig | null = null;
const registryListeners = new Set<() => void>();
/** Для привязок устройства. Уведомляем сразу после смены адреса, сессии или аккаунта. */
export function onRegistryChange(fn: () => void) {
  registryListeners.add(fn);
  return () => { registryListeners.delete(fn); };
}
function registryChanged() {
  for (const fn of registryListeners) fn();
}

/** Сбросить посчитанный конфиг — зовётся из любой записи в реестр. */
export function invalidateConfig(): void {
  resolvedCache = null;
}

function makeId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `i_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  }
}

function readInstances(): Instance[] {
  try {
    const a = JSON.parse(localStorage.getItem(INSTANCES_KEY) || 'null');
    return Array.isArray(a) ? (a as Instance[]) : [];
  } catch {
    return [];
  }
}

function writeInstances(list: Instance[]): void {
  invalidateConfig();
  try {
    localStorage.setItem(INSTANCES_KEY, JSON.stringify(list));
    registryChanged();
  } catch {
    /* storage unavailable */
  }
}

function readActiveId(): string | null {
  if (windowRoute !== undefined) return windowRoute;
  try {
    return windowRoute = localStorage.getItem(ACTIVE_KEY);
  } catch {
    return null;
  }
}

function writeActiveId(id: string | null): void {
  windowRoute = id;
  invalidateConfig();
  try {
    if (id) localStorage.setItem(ACTIVE_KEY, id);
    else localStorage.removeItem(ACTIVE_KEY);
    registryChanged();
  } catch {
    /* storage unavailable */
  }
}

/** The legacy single server the user chose via the old picker (pre-#7). */
function legacyStoredServer(): ServerConfig | null {
  try {
    const raw = localStorage.getItem(SERVER_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Partial<ServerConfig>;
    return s && typeof s.apiUrl === 'string' && s.apiUrl ? (s as ServerConfig) : null;
  } catch {
    return null;
  }
}

/** The build-time / nginx-injected base, if any (embedded builds). */
function envBase(): ServerConfig | null {
  const apiUrl = injected.apiUrl || import.meta.env.VITE_API_URL || null;
  if (!apiUrl) return null;
  return {
    apiUrl,
    presenceWs: injected.presenceWs || import.meta.env.VITE_PRESENCE_WS || '',
    pushGateway: injected.pushGateway || import.meta.env.VITE_PUSH_GATEWAY || '',
    ntfyServer: injected.ntfyServer || import.meta.env.VITE_NTFY_SERVER || '',
    diagEnabled: injected.diagEnabled === true,
    economyEnabled: injected.economyEnabled === true,
  };
}

function legacyToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

/**
 * One-time migration from the legacy single `gv_server`/`gv_token` to the instance registry (#7).
 * Runs at module load, BEFORE `config` is computed, so an existing session is never logged out.
 * Сам переход — чистый `migrateRegistry` (правила и порядок шагов описаны там); здесь только
 * чтение/запись `localStorage`.
 */
function migrate(): void {
  const before = readInstances();
  const next = migrateRegistry({
    instances: before,
    activeId: readActiveId(),
    legacy: legacyStoredServer(),
    envBase: envBase(),
    injected,
    legacyToken: legacyToken(),
    newId: makeId,
  });

  const bound = bindSavedGuests(next.instances);
  if (JSON.stringify(bound) !== JSON.stringify(before)) writeInstances(bound);
  try {
    // Маркер ставится последним. Не удаляем прежние ключи, чтобы прежний клиент мог прочитать их при откате.
    if (!localStorage.getItem('gv_connections_schema')) {
      // Последнее посещённое место могло остаться у соседа, хотя выбрана домашняя запись.
      // Присваиваем его только владельцу того же подтверждённого входа.
      for (const current of bound) {
        if (!current.userId || sessionInfo(current.token)?.sub !== current.userId ||
            (current.guestOf && !current.guestHomeUserId)) continue;
        const old = lastPlace(current.id);
        if (!old) continue;
        if (!lastPlace(current.id, current.userId)) rememberPlace(old, current.userId);
        break;
      }
      localStorage.setItem('gv_connections_schema', '2');
    }
  } catch { /* повтор при следующем запуске */ }
  if (next.activeId !== readActiveId()) writeActiveId(next.activeId);

  // Legacy gv_server is fully superseded; gv_token is kept mirrored by setToken() for safety.
  if (before.length === 0) {
    try {
      localStorage.removeItem(SERVER_KEY);
    } catch {
      /* ignore */
    }
  }
}
migrate();
bindPlaceOwner((id) => readInstances().find((i) => i.id === id)?.userId);

// ---- Registry accessors (#7) ---------------------------------------------------------------------

/** All saved instances, sorted by their list position. */
export function instances(): Instance[] {
  return readInstances().slice().sort((a, b) => a.order - b.order);
}

/** The currently-active instance (what `config`/`api` resolve to at boot), or null. */
export function activeInstance(): Instance | null {
  const id = readActiveId();
  const list = readInstances();
  return (id ? list.find((i) => i.id === id) : list[0]) ?? null;
}

export function activeInstanceId(): string | null {
  return activeInstance()?.id ?? null;
}

/** У окна Tauri и открытого сайта адрес может не совпадать с адресом выбранного сервера. */
export function channelOrigin(host = activeInstance()): string {
  const api = host?.apiUrl || config.apiUrl;
  if (!isTauri() && stripSlash(envBase()?.apiUrl) === stripSlash(api)) return window.location.origin;
  if (host?.clientOrigin) return normalizeServerInput(host.clientOrigin);
  if (host?.domain) return normalizeServerInput((api.startsWith('http://') ? 'http://' : 'https://') + host.domain);
  try { return new URL(api).protocol + '//' + serverHost(api); } catch { return ''; }
}

/** Mark an instance active. Caller restarts the app so all config re-resolves from it. */
export function setActiveInstance(id: string): void {
  if (readInstances().some((i) => i.id === id)) writeActiveId(id);
}

export function updateInstance(id: string, patch: Partial<Instance>): void {
  const list = readInstances();
  const idx = list.findIndex((i) => i.id === id);
  if (idx < 0) return;
  const prev = list[idx];
  if (prev.guestOf && (patch.token === null || (patch.apiUrl && patch.apiUrl !== prev.apiUrl) ||
      (patch.federationInstanceId && patch.federationInstanceId !== prev.federationInstanceId))) forgetDevice(id);
  if (patch.userId && prev.userId && prev.userId !== patch.userId) {
    clearLocalProfile(prev);
    list[idx] = { ...prev, servers: [], hiddenGuests: {}, superAdmin: false, avatarUrl: undefined, ...patch };
  } else list[idx] = { ...prev, ...patch };
  writeInstances(list);
}

/** Patch the active instance's record (used by setToken / post-login profile cache). */
export function updateActiveInstance(patch: Partial<Instance>): void {
  const id = activeInstanceId();
  if (id) updateInstance(id, patch);
}

/**
 * Запомнить, супер-админ ли аккаунт активной записи (`Instance.superAdmin`, 23.09). Гостевые записи не
 * трогаем: там живой профиль — учётка у соседа, и её «нет прав» затёрло бы домашний снимок. Пишем только
 * при изменении — зовётся на каждой загрузке профиля.
 */
export function noteActiveSuperAdmin(superAdmin: boolean): void {
  const cur = activeInstance();
  if (!cur || cur.guestOf || !!cur.superAdmin === superAdmin) return;
  updateInstance(cur.id, { superAdmin });
}

/** Add a new (token-less) instance from a discovered ServerConfig. Optionally make it active. */
export function addInstance(cfg: ServerConfig, opts?: { name?: string; activate?: boolean }): Instance {
  const list = readInstances();
  const order = list.length ? Math.max(...list.map((i) => i.order)) + 1 : 0;
  const inst = instanceFrom(cfg, null, order, makeId());
  if (opts?.name) inst.name = opts.name;
  writeInstances([...list, inst]);
  if (opts?.activate) writeActiveId(inst.id);
  return inst;
}

/** Восстановление старого подключения после явного подтверждения. Сохраняем
 * место в списке, но не привязываем снимок прежних прав к новой сессии. */
export function replaceEndedGuest(previous: Instance, cfg: ServerConfig, patch: Partial<Instance>): Instance | null {
  const list = readInstances();
  const index = list.findIndex((i) => i.id === previous.id);
  const old = list[index];
  if (!old?.guestOf || old.guestOf !== previous.guestOf || old.guestHomeUserId || old.token !== previous.token ||
      old.apiUrl !== previous.apiUrl || (old.token && old.userId !== patch.userId)) return null;
  clearLocalProfile(old);
  forgetDevice(old.id);
  list[index] = { ...instanceFrom(cfg, null, old.order, old.id), ...patch, guestOf: old.guestOf };
  writeInstances(list);
  return readInstances().find((i) => i.id === old.id && i.token === patch.token) ?? null;
}

/**
 * Forget an instance (drops its token too). If it was active, activate the first remaining one.
 *
 * 🔴 Дом уходит — с ним и его гостевые записи (аудит 19.09, F-23): иначе они оставались в реестре с
 * живыми токенами, и фоновые шлюзы продолжали к ним подключаться от имени аккаунта, которого у
 * человека здесь больше нет. Хостам при этом сообщаем «завершить сессию» — как при выходе.
 */
function clearLocalProfile(inst: Instance) {
  if (!inst.userId) return;
  clearChannelNavigation(navigationOwner(inst, inst.apiUrl, inst.userId));
  forgetUserPlaces(inst.id, inst.userId);
  try {
    localStorage.removeItem('gv_voice_session:' + inst.id);
    for (let i = localStorage.length - 1; i >= 0; --i) {
      const key = localStorage.key(i);
      if (key?.startsWith('gv_') && key.endsWith('@' + inst.id)) localStorage.removeItem(key);
    }
  } catch { /* недоступно */ }
}

export function removeInstance(id: string): void {
  const all = readInstances();
  for (const entry of all) if (entry.id === id || entry.guestOf === id) {
    clearLocalProfile(entry);
    if (entry.guestOf && entry.id === id) forgetDevice(entry.id);
  }
  endGuestSessions(all.filter((i) => i.guestOf === id));
  const list = all.filter((i) => i.id !== id && i.guestOf !== id);
  // Кеш бесед этого инстанса и его гостевых записей (ЛС этап 2, `convCache.ts`) уходит вместе с записью реестра — но не
  // кеш другой записи того же сервера (`convCacheRules.cacheWipeOnRemove`).
  const wipe = cacheWipeOnRemove(all.filter((x) => x.id === id || x.guestOf === id), list);
  for (const inst of wipe.instances) void deleteConvCacheForInstance(inst);
  for (const key of wipe.keys) void deleteConvCache(key);
  writeInstances(list);
  const active = readActiveId();
  if (active === null || !list.some((i) => i.id === active)) writeActiveId(list[0]?.id ?? null);
}

/**
 * Попросить хосты завершить гостевые сессии — ДО того, как токены будут стёрты (F-23).
 *
 * «Выйти» раньше забывало токены только в браузере: на хостах они жили до своего срока, и угнанный
 * токен переживал нажатие. Сам запрос (адрес, `keepalive`, «без ожидания») — в `logoutFamilyRules.ts`
 * под тестами; здесь только настоящая сеть. `fetch` берётся в момент вызова, внутри `try` у правила:
 * без окна его может не быть, и это не повод ломать выход.
 */
function endGuestSessions(guests: Instance[]): void {
  for (const guest of guests) forgetDevice(guest.id);
  endGuestSessionsWith(guests, (url, init) => fetch(url, init));
}

/**
 * Запомнить, какие серверы у этой записи (§5.7).
 *
 * 🔴 Ради рейла: он обязан показывать серверы ВСЕХ инстансов всегда, а живой шлюз у нас пока один.
 *
 * ⚠️ Зовётся ТОЛЬКО с удачного ответа списка серверов, поэтому пустой список здесь значит «серверов
 * правда не осталось», а не «сеть не ответила», — и тогда снимок честно очищается. Сорванный запрос
 * сюда не доходит вовсе: он бросает исключение выше.
 * ⚠️ Пишем, только если список ИЗМЕНИЛСЯ: `loadServers()` зовётся часто (после каждого вступления и
 * выхода), а каждая запись в реестр — это `JSON.stringify` всего реестра в `localStorage`.
 */
export function rememberInstanceServers(id: string, servers: InstanceServer[]): void {
  const cur = readInstances().find((i) => i.id === id);
  if (!cur) return;
  const next = servers.map((s) => ({
    id: s.id, name: s.name, iconUrl: s.iconUrl ?? null,
    ...(s.originInstanceId && { originInstanceId: s.originInstanceId }),
  }));
  if (JSON.stringify(cur.servers ?? []) === JSON.stringify(next)) return;
  updateInstance(id, { servers: next });
}

/**
 * Выйти из аккаунта ЦЕЛИКОМ: у дома и у всех его гостевых записей (#139, §5.7).
 *
 * 🔴 **Повод — «пришлось нажать „Выйти“ дважды»** (найдено владельцем 19.09). Гостевая сессия принадлежит
 * дому: токен хосту выдан под его поручительство. Но «Выйти» стирал токен только АКТИВНОЙ записи, и
 * если человек стоял в гостях, после перезагрузки его возвращало домой — где он по-прежнему вошедший.
 * Со стороны это выглядит как «кнопка не сработала»: человек жал второй раз, и только тогда выходил.
 *
 * ⚠️ Семья — это дом и ЕГО гости, а не весь реестр: у человека может быть несколько своих аккаунтов
 * на разных инстансах, и выход из одного не должен выбрасывать из остальных.
 *
 * Решение и порядок — в чистом `logoutFamilyCore` (`logoutFamilyRules.ts`, под тестами): хостам
 * «завершить сессию» уходит внутри ядра, пока токены ещё на руках (F-23), а стираем уже здесь, записью
 * возвращённого списка. Записи нет — в хранилище не пишем вовсе.
 */
export function logoutFamily(id: string | null): void {
  const all = readInstances();
  const self = all.find((entry) => entry.id === id);
  const home = self?.guestOf ?? self?.id;
  const next = logoutFamilyCore(all, id, endGuestSessions);
  if (home && next) writeInstances(next.map((entry) => {
    if (entry.id !== home && entry.guestOf !== home) return entry;
    clearLocalProfile(entry);
    return { ...entry, servers: [], superAdmin: false };
  }));
}

export function renameInstance(id: string, name: string): void {
  const trimmed = name.trim();
  const fallback = serverHost(readInstances().find((i) => i.id === id)?.apiUrl || '');
  updateInstance(id, { name: trimmed || fallback });
}

/**
 * True for a generic "picker" build — nothing baked in and nothing injected. Only these builds show
 * the legacy "change server" affordance (embedded builds have a fixed home instance). Multi-instance
 * switching is offered on ANY native build — desktop AND mobile (see multiInstanceEnabled()).
 */
export function isPickerBuild(): boolean {
  return !injected.apiUrl && !import.meta.env.VITE_API_URL;
}

/**
 * Gate for the multi-instance switcher UI (#7). Enabled on any NATIVE shell — desktop AND mobile
 * (the Android app must be able to pick/switch servers too, not just connect to a single one). A
 * browser can opt in via `localStorage.gv_mi_debug='1'` to iterate/screenshot it in the web preview
 * (harmless: no real user sets it, and switching falls back to a page reload on web).
 */
export function multiInstanceEnabled(): boolean {
  if (isTauri()) return true; // native shell — desktop OR mobile (was desktop-only)
  try {
    return localStorage.getItem('gv_mi_debug') === '1';
  } catch {
    return false;
  }
}

// ---- Active config: живое, а не замороженное на загрузке (§5.7) ---------------------------------

/**
 * 🔴 **Раньше это был замороженный объект**, посчитанный один раз при загрузке модуля: смена
 * инстанса обязана была перезапускать приложение, иначе `config.apiUrl` продолжал указывать на
 * прежний. Переход между инстансами перестал быть перезапуском (`instanceSwitch.ts`), поэтому
 * поля стали геттерами и всегда отвечают по АКТИВНОЙ записи реестра.
 *
 * ⚠️ Значения кешируются до первой записи в реестр: `config.apiUrl` читается на каждом запросе, а
 * `activeInstance()` каждый раз разбирает JSON из хранилища. Сброс кеша — в `writeInstances` и
 * `writeActiveId`, то есть в ЕДИНСТВЕННЫХ местах, где реестр меняется.
 * ⚠️ Из-за геттеров нельзя разворачивать конфиг в переменные на загрузке модуля
 * (`const { apiUrl } = config`) — это снова заморозит его. Обращаться полем в момент нужды.
 */
interface ResolvedConfig {
  apiUrl: string;
  presenceWs: string;
  pushGateway: string;
  ntfyServer: string;
  diagEnabled: boolean;
  economyEnabled: boolean;
}

function resolveConfig(): ResolvedConfig {
  const boot = activeInstance();
  return {
    apiUrl: boot?.apiUrl || injected.apiUrl || import.meta.env.VITE_API_URL || 'http://localhost:4000',
    presenceWs: boot?.presenceWs || injected.presenceWs || import.meta.env.VITE_PRESENCE_WS || 'ws://localhost:4001',
    pushGateway: boot?.pushGateway || injected.pushGateway || import.meta.env.VITE_PUSH_GATEWAY || '',
    ntfyServer: boot?.ntfyServer || injected.ntfyServer || import.meta.env.VITE_NTFY_SERVER || '',
    // ⚠️ Строго `=== true`: у инстанса, который про диагностику ничего не знает, поле отсутствует, и
    // это должно читаться как «выключено», а не как «неизвестно, попробуем».
    diagEnabled: (boot?.diagEnabled ?? injected.diagEnabled) === true,
    economyEnabled: (boot?.economyEnabled ?? injected.economyEnabled) === true,
  };
}

function current(): ResolvedConfig {
  return (resolvedCache ??= resolveConfig());
}

export const config: ResolvedConfig = {
  get apiUrl() {
    return current().apiUrl;
  },
  get presenceWs() {
    return current().presenceWs;
  },
  get pushGateway() {
    return current().pushGateway;
  },
  get ntfyServer() {
    return current().ntfyServer;
  },
  get diagEnabled() {
    return current().diagEnabled;
  },
  get economyEnabled() {
    return current().economyEnabled;
  },
};

/**
 * True when this build must ask the user which server to connect to: a native (desktop/mobile) shell
 * with NO instance chosen and nothing baked in. The web build is never in picker mode; a desktop build
 * that bakes VITE_API_URL (or has a migrated instance) skips it too.
 */
export function needsServerPick(): boolean {
  return isTauri() && !activeInstance()?.apiUrl && !injected.apiUrl && !import.meta.env.VITE_API_URL;
}

/** The active instance as a plain ServerConfig (for the settings "change server" row), or null. */
export function currentServer(): ServerConfig | null {
  const a = activeInstance();
  return a
    ? {
        apiUrl: a.apiUrl,
        presenceWs: a.presenceWs,
        pushGateway: a.pushGateway,
        ntfyServer: a.ntfyServer,
        diagEnabled: a.diagEnabled,
        economyEnabled: a.economyEnabled,
      }
    : null;
}

/**
 * Fetch <base>/config.json — the instance discovery doc — and return its server config. Throws on any
 * failure (unreachable / not a GusVoice instance / no apiUrl) so the picker can show "check the address".
 */
export async function fetchDiscovery(rawInput: string): Promise<ServerConfig> {
  const base = normalizeServerInput(rawInput);
  if (!base) throw new Error('empty server address');
  const res = await fetch(`${base}/config.json`, { headers: { accept: 'application/json' }, mode: 'cors' });
  if (!res.ok) throw new Error(`discovery HTTP ${res.status}`);
  const d = (await res.json()) as Partial<ServerConfig>;
  if (!d || typeof d.apiUrl !== 'string' || !d.apiUrl) throw new Error('not a GusVoice instance (no apiUrl)');
  return {
    apiUrl: stripSlash(d.apiUrl),
    clientOrigin: base,
    presenceWs: stripSlash(d.presenceWs),
    pushGateway: stripSlash(d.pushGateway),
    ntfyServer: stripSlash(d.ntfyServer),
    diagEnabled: d.diagEnabled === true,
    economyEnabled: d.economyEnabled === true,
  };
}

/** Legacy first-run picker path: seed instance #1 from the chosen server and make it active. */
export function saveServer(cfg: ServerConfig): void {
  addInstance(cfg, { activate: true });
}

/** Legacy "change server": forget the active instance (→ picker or next instance on reload). */
export function clearServer(): void {
  const id = activeInstanceId();
  if (id) removeInstance(id);
}

/**
 * Restart the app so all config/token re-resolve from the (now) active instance. On the desktop this
 * is a real process relaunch (tauri-plugin-process); in a browser it's a page reload — both re-run the
 * frozen `config` above from the active instance. Used by the instance switcher (#7).
 */
export async function restartApp(): Promise<void> {
  if (isTauri()) {
    try {
      // Перезапуск идёт мимо штатного выхода — идущий показ иначе выглядел бы падением (#112).
      const { endShareBeforeExit } = await import('./updater');
      await endShareBeforeExit();
      const { relaunch } = await import('@tauri-apps/plugin-process');
      await relaunch();
      return;
    } catch (e) {
      console.warn('[instances] relaunch failed, reloading webview:', e);
    }
  }
  location.reload();
}

/** Derive the gateway ws:// URL from the REST base URL. */
export function gatewayWsUrl(): string {
  const u = new URL(config.apiUrl);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  u.pathname = '/gateway';
  u.search = '';
  return u.toString();
}

/**
 * Base URL for the DeepFilterNet3 noise-filter assets (wasm + onnx model), which the client
 * nginx serves same-origin under /noise/ (baked into the image — no external CDN at runtime).
 * The web client is same-origin, so we use its own origin. The desktop app runs from tauri://,
 * which can't serve them, so we derive the prod web origin from the API URL (api.X -> X).
 */
export function noiseAssetBase(): string {
  const origin = window.location.origin;
  if (origin.startsWith('http')) return `${origin}/noise/deepfilternet3`;
  try {
    const u = new URL(config.apiUrl);
    const host = u.host.replace(/^api\./, '');
    return `${u.protocol}//${host}/noise/deepfilternet3`;
  } catch {
    return '/noise/deepfilternet3';
  }
}
