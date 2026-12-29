/**
 * Звонки 1:1 в ЛС (08.10, #211, С5, `calls1`) — состояние звонка на этом устройстве. Сервер — источник правды: каждое
 * событие `call.state` (сокет, `sockets.ts`) и ответ ручки кладутся через `apply`; что показать — `callView.callViewFor`.
 * Медиа (комната LiveKit), звонок-рингтон и разметка — `components/CallLayer.tsx`.
 */
import { CALL_BUSY_ERROR, CALL_PRIVACY_ERROR, type CallJoinResponse, type DmCall } from '@gusvoice/shared';
import type { LocalVideoTrack, RemoteTrack } from 'livekit-client';
import { create } from 'zustand';
import { api, apiFor } from './api';
import { callApiFor, clearCallSessions, currentCallHome } from './callFed';
import { acceptsCallSource, sameCallHome, type CallHome } from './callHomeRules';
import { callPrivacyNotice, callViewFor, serverCallVideo, serverFedCalls } from './callView';
import { alertDialog } from './confirm';
import { peerNameNow } from './peerName';
import { useStore } from './store';
import { toast, toastError } from './toast';

/** Id этой вкладки: ответ на одном устройстве гасит входящий на остальных (`DmCall.calleeDevice`). */
/** Окно «<Имя> ограничил(а) звонки» (`callView.callPrivacyNotice`): трубка при `canCall === false` и 403 `call_privacy`. */
export function explainCallPrivacy(name: string): void {
  const n = callPrivacyNotice(name);
  void alertDialog(n.title, n.body, { icon: n.icon });
}

export const CALL_DEVICE: string =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `d${Math.random().toString(36).slice(2)}`;

export interface CallPeer {
  id: string;
  name: string;
  avatarUrl: string | null;
}

export interface CallMicrophone {
  status: 'connecting' | 'off' | 'live' | 'denied' | 'unavailable' | 'disconnected';
  label: string;
  action?: string;
}

interface CallState {
  call: DmCall | null;
  home?: CallHome;
  homeVideo?: boolean;
  /** Пропуск в комнату — только у устройства, которое ведёт звонок. */
  join: Pick<CallJoinResponse, 'url' | 'token' | 'room'> | null;
  peer: CallPeer | null;
  muted: boolean;
  microphone: CallMicrophone | null;
  microphoneRevision: number;
  /** Медиа подключено и собеседник в комнате — с этого момента идёт счётчик. */
  connected: boolean;
  /** Телефон: экран звонка развёрнут (свёрнут — полоса над лентой). */
  expanded: boolean;
  /** Только что кончившийся звонок — экран показывает «звонок завершён» пару секунд. */
  ended: DmCall | null;
  /** Видео (`calls2`): хочу ли я камеру и показ экрана — комнату под это подгоняет `CallLayer.useCallMedia`. */
  camera: boolean;
  screen: boolean;
  /** Телефон: какая камера (фронт / тыл). */
  facing: 'user' | 'environment';
  /** Своя камера (превью в углу) и видео собеседника (показ экрана важнее камеры) — дорожки комнаты. */
  localVideo: LocalVideoTrack | null;
  remoteVideo: RemoteTrack | null;
  /** Видео собеседника — показ экрана (вписать целиком), а не камера (заполнить). */
  remoteScreen: boolean;
  start: (conversationId: string) => Promise<void>;
  answer: () => Promise<void>;
  decline: () => Promise<void>;
  hangup: () => Promise<void>;
  /** Знак жизни звонка этого устройства; у звонка с другого инстанса (`DmCall.host`) — туда же, по сессии у звонящего. */
  ping: (callId: string, video?: boolean) => Promise<void>;
  apply: (call: DmCall | null, sourceLocalId?: string) => void;
  reset: () => void;
  resync: () => Promise<void>;
  setMuted: (muted: boolean) => void;
  setMicrophone: (join: NonNullable<CallState['join']>, microphone: CallMicrophone) => void;
  toggleMicrophone: () => void;
  setConnected: (connected: boolean) => void;
  setExpanded: (expanded: boolean) => void;
  setCamera: (camera: boolean) => void;
  setScreen: (screen: boolean) => void;
  flipCamera: () => void;
  setVideoTracks: (v: { localVideo?: LocalVideoTrack | null; remoteVideo?: RemoteTrack | null; remoteScreen?: boolean }) => void;
}

/** Медиа звонка — в исходное (новый звонок, конец звонка). */
const NO_VIDEO = { microphone: null, camera: false, screen: false, facing: 'user' as const, localVideo: null, remoteVideo: null, remoteScreen: false };

function viewingHome(home?: CallHome): boolean {
  const s = useStore.getState();
  return !home || (home.here && !s.switching && s.user?.id === home.userId && !s.user.homeInstance);
}

/** Имя собеседника беседы для окон — подпись контакта, иначе имя (`peerName.ts`). */
function convPeerName(conversationId: string): string {
  const u = useStore.getState().dms.find((d) => d.id === conversationId)?.otherUser;
  return u ? peerNameNow(u.id, u.displayName) : '';
}

/** Как назвать инстанс собеседника-соседа в тексте отказа звонка: название от держателя или домен; свой человек — `null`. */
function peerHomeName(conversationId: string): string | null {
  const h = useStore.getState().dms.find((d) => d.id === conversationId)?.otherUser.homeInstance;
  return h?.name?.trim() || h?.domain || null;
}

/** Собеседник звонка — из списка бесед (сводка ЛС несёт имя и аватар). */
function peerOf(call: DmCall, home?: CallHome, known?: CallPeer | null): CallPeer {
  const s = useStore.getState();
  const other = call.callerId === (home?.userId ?? s.user?.id) ? call.calleeId : call.callerId;
  const u = viewingHome(home) && s.dms.find((d) => d.id === call.conversationId)?.otherUser;
  if (u && u.id === other) return { id: other, name: peerNameNow(u.id, u.displayName), avatarUrl: u.avatarUrl ?? null };
  return known?.id === other ? known : { id: other, name: 'Собеседник', avatarUrl: null };
}

let endedTimer: ReturnType<typeof setTimeout> | null = null;
let generation = 0;
let syncRevision = 0;
let starting: symbol | undefined;
let answering: symbol | undefined;

/** У apiFor нет отмены при навигации. Выход или смена владельца отменяют даже быстрый возврат в тот же аккаунт. */
function stillAt(home?: CallHome) {
  const stamp = generation;
  return () => stamp === generation && sameCallHome(home, currentCallHome());
}

const EMPTY_CALL = {
  call: null, home: undefined, homeVideo: undefined, join: null, peer: null, muted: false, microphoneRevision: 0,
  connected: false, expanded: true, ended: null, ...NO_VIDEO,
};

export const useCall = create<CallState>((set, get) => ({
  ...EMPTY_CALL,

  reset: () => {
    generation++;
    syncRevision++;
    starting = answering = undefined;
    if (endedTimer) clearTimeout(endedTimer);
    endedTimer = null;
    clearCallSessions();
    set(EMPTY_CALL);
  },

  start: async (conversationId) => {
    const home = currentCallHome();
    if (home === null || starting || get().call) return;
    const current = stillAt(home);
    const request = starting = Symbol();
    const here = home && viewingHome(home);
    const contact = here ? convPeerName(conversationId) : '';
    const peerHost = here ? peerHomeName(conversationId) : null;
    // Р-9: у Telegram одна линия — звоню из голосового канала, значит сперва выхожу из него.
    if (useStore.getState().voice) useStore.getState().leaveVoice();
    try {
      const res = await (home ? apiFor(home.id) : api).callStart(conversationId, CALL_DEVICE);
      const cur = get().call;
      if (!current() || request !== starting || (cur && cur.id !== res.call.id)) return;
      // Встречный вызов сервер принимает как ответ. В этом случае мы callee, а не caller.
      if (home) {
        const view = callViewFor(res.call, home.userId, CALL_DEVICE);
        if (view !== 'outgoing' && view !== 'active') return;
      }
      /* Развернуть — только НОВЫЙ звонок (`apply`: другой id → `expanded: true`). 🔴 callbar (08.10): событие шлюза `call.state`
         приходит раньше ответа на этот запрос и уже показывает экран вызова; человек успевал его свернуть («назад», шеврон),
         а поздний ответ разворачивал обратно поверх беседы или списка. */
      set({ join: { url: res.url, token: res.token, room: res.room }, muted: false, ...NO_VIDEO });
      get().apply(cur?.phase === 'active' ? cur : res.call, home?.id);
    } catch (e) {
      if (!current() || request !== starting) return;
      if ((e as Error).message === CALL_BUSY_ERROR) toast('info', 'Линия занята', 'Собеседник сейчас в другом звонке');
      // `presence4`: «Кто может звонить» собеседника (трубка была видна до смены его настройки). Текст — tdesktop
      // `lng_call_error_not_available`; то же окно, что на нажатие трубки при известном запрете (`explainCallPrivacy`).
      else if ((e as Error).message === CALL_PRIVACY_ERROR) explainCallPrivacy(home ? contact : convPeerName(conversationId));
      // Э6 (`fedcall1`): отказ дома/инстанса собеседника-соседа (`federation.unsupported`, `federation.peer_unreachable`) — про звонок.
      else toastError(Object.assign(e as object, { fedCall: true, fedWho: home ? peerHost : peerHomeName(conversationId) }), 'Не удалось позвонить');
    } finally {
      if (starting === request) starting = undefined;
    }
  },

  answer: async () => {
    const { call, home } = get();
    const current = stillAt(home);
    if (!call || call.phase !== 'ringing' || answering || !current()) return;
    if (home && home.userId !== call.calleeId) return;
    const request = answering = Symbol();
    // Р-9: «Выйти из канала и ответить».
    if (useStore.getState().voice) useStore.getState().leaveVoice();
    try {
      // Э6: звонок с другого инстанса (`call.host`) принимаем ТАМ (`callFed.callApiFor`): пропуск в его комнату, не в свой дом.
      const client = await callApiFor(call, home);
      if (!current() || get().call?.id !== call.id) return;
      const res = await client.callAnswer(call.id, CALL_DEVICE);
      if (!current()) return;
      // Пока шёл ответ, звонок кончился у меня (отклонил, отменили): не воскрешаем его — а на стороне звонящего ответ уже принят, кладём трубку.
      if (get().call?.id !== call.id || request !== answering) {
        if (res.call.calleeDevice === CALL_DEVICE) void client.callHangup(call.id).catch(() => {});
        return;
      }
      set({ join: { url: res.url, token: res.token, room: res.room }, muted: false, expanded: true, ...NO_VIDEO });
      // Ответ хозяина несёт ЕГО номера людей; наш дом пришлёт `active` со своими. Пока — своя запись звонка, ставшая «идёт».
      get().apply(
        call.host ? { ...call, phase: 'active', calleeDevice: CALL_DEVICE, answeredAt: res.call.answeredAt ?? new Date().toISOString() } : res.call, home?.id,
      );
    } catch (e) {
      if (!current() || request !== answering || get().call?.id !== call.id) return;
      toastError(Object.assign(e as object, { fedCall: true }), 'Не удалось ответить');
      if (!home || (e as Error).message === 'call ended') get().apply(null, home?.id);
    } finally {
      if (answering === request) answering = undefined;
    }
  },

  decline: async () => {
    const { call, home } = get();
    const current = stillAt(home);
    if (!call || !current()) return;
    get().apply({ ...call, phase: 'ended', reason: 'busy' }, home?.id);
    await callApiFor(call, home).then((a) => current() ? a.callDecline(call.id) : undefined).catch(() => {});
  },

  hangup: async () => {
    const { call, home } = get();
    const current = stillAt(home);
    if (!call || !current()) return;
    get().apply({ ...call, phase: 'ended', reason: call.phase === 'ringing' ? 'missed' : 'hangup' }, home?.id);
    await callApiFor(call, home).then((a) => current() ? a.callHangup(call.id) : undefined).catch(() => {});
  },

  ping: async (callId, video) => {
    const { call, home, join } = get();
    const current = stillAt(home);
    if (!call || call.id !== callId || !current()) return;
    // Отказ дома выдать сессию соседа не является ответом сервера звонка.
    const client = await callApiFor(call, home);
    if (!current() || get().call?.id !== callId || get().join !== join) return;
    try {
      await client.callPing(callId, video);
    } catch (e) {
      const cur = get().call;
      if (current() && cur?.id === callId && get().join === join && (e as { status?: number }).status === 404 &&
          (!home || (e as Error).message === 'call ended')) {
        get().apply({ ...cur, phase: 'ended', reason: 'disconnect' }, home?.id);
      }
      throw e;
    }
  },

  apply: (call, sourceLocalId) => {
    const home = currentCallHome();
    if (home === null || !acceptsCallSource(home, sourceLocalId)) return;
    if ((get().call || get().ended) && !sameCallHome(get().home, home)) get().reset();
    const me = home?.userId ?? useStore.getState().user?.id;
    const cur = get().call;
    if (call && home && call.callerId !== me && call.calleeId !== me) return;
    // Событие о чужом звонке, когда у меня свой, — не моё дело (сервер так не шлёт, но страховка дешёвая).
    if (call && cur && call.id !== cur.id && call.phase !== 'ended' && callViewFor(cur, me, CALL_DEVICE) !== 'none') return;
    if (cur?.phase === 'active' && call?.phase === 'ringing') return;
    const view = callViewFor(call, me, CALL_DEVICE);
    if (view === 'none' || view === 'elsewhere') {
      const wasMine = !!cur && (!call || call.id === cur.id);
      if (!wasMine) return;
      // Кончился у меня на глазах — пару секунд «звонок завершён»; ответили на другом устройстве — гаснет молча.
      const shown = call && call.phase === 'ended' && callViewFor(cur, me, CALL_DEVICE) !== 'incoming' ? call : null;
      syncRevision++;
      starting = answering = undefined;
      set({ call: null, join: null, connected: false, ended: shown, peer: shown ? get().peer : null, ...NO_VIDEO });
      if (endedTimer) clearTimeout(endedTimer);
      if (shown) endedTimer = setTimeout(() => set({ ended: null, peer: null }), 1800);
      return;
    }
    if (!call) return;
    syncRevision++;
    if (endedTimer) clearTimeout(endedTimer);
    const fresh = cur?.id !== call.id;
    const peer = peerOf(call, home, fresh ? null : get().peer);
    const haveHome = viewingHome(home);
    const homeVideo = home && haveHome ? serverCallVideo(useStore.getState().serverFeatures) : fresh ? undefined : get().homeVideo;
    set({ call, home, homeVideo, peer, ended: null, ...(fresh ? { expanded: true, connected: false } : {}) });
    if (fresh && home && !haveHome) {
      // Звонок застал человека на другом сервере. Сводка и возможности нужны от дома, историю не запрашиваем.
      const current = stillAt(home);
      const client = apiFor(home.id);
      void client.convList().then(({ conversations }) => {
        if (!current() || get().call?.id !== call.id || get().peer !== peer) return;
        const u = conversations.find((dm) => dm.id === call.conversationId)?.otherUser;
        if (u?.id === peer.id) set({ peer: { id: u.id, name: u.displayName, avatarUrl: u.avatarUrl ?? null } });
      }).catch(() => {});
      void client.me().then((profile) => {
        if (current() && get().call?.id === call.id && profile.id === home.userId)
          set({ homeVideo: serverCallVideo(profile.features) });
      }).catch(() => {});
    }
  },

  /** После (пере)подключения шлюза или загрузки страницы — мой текущий звонок у сервера. */
  resync: async () => {
    const home = currentCallHome();
    if (home === null) return;
    const current = stillAt(home);
    const revision = ++syncRevision;
    try {
      // `fed` (Э6): и входящий с другого инстанса; без признака у сервера его нет — и спрашивать нечего.
      const fed = !viewingHome(home) || !!get().call?.host || serverFedCalls(useStore.getState().serverFeatures);
      const { call } = await (home ? apiFor(home.id) : api).callActive(fed);
      if (!current() || revision !== syncRevision) return;
      const cur = get().call;
      if (!call) {
        // У хозяина комнаты может по-прежнему идти разговор. Проверку живого звонка выполняет ping.
        if (cur && !(home && (get().join || answering))) get().apply({ ...cur, phase: 'ended', reason: 'disconnect' }, home?.id);
        return;
      }
      // Разговор этого устройства после перезагрузки страницы не восстановить (пропуска нет) — кладём трубку.
      const view = callViewFor(call, home?.userId ?? useStore.getState().user?.id, CALL_DEVICE);
      get().apply(call, home?.id);
      if ((view === 'active' || view === 'outgoing') && get().call?.id === call.id && !get().join && !starting && !answering)
        void get().hangup();
    } catch {
      /* сервер без `calls1` или сеть — ничего */
    }
  },

  setMuted: (muted) => set({ muted }),
  setMicrophone: (join, microphone) => {
    if (get().join === join && get().microphone !== microphone) set({ microphone });
  },
  toggleMicrophone: () => {
    const { join, microphone, microphoneRevision } = get();
    if (!join || !microphone?.action) return;
    set({ muted: microphone.status === 'live', microphoneRevision: microphoneRevision + 1 });
  },
  setConnected: (connected) => set({ connected }),
  setExpanded: (expanded) => set({ expanded }),
  setCamera: (camera) => set({ camera }),
  setScreen: (screen) => set({ screen }),
  flipCamera: () => set({ facing: get().facing === 'user' ? 'environment' : 'user' }),
  setVideoTracks: (v) => set(v),
}));
