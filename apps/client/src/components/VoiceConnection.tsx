import { voiceMaxBitrate } from '@gusvoice/shared';
import { RoomContext } from '@livekit/components-react';
import { VoiceRoomAudio } from './VoiceRoomAudio';
import { VoiceBotListening } from './BotListening';
import {
  createLocalAudioTrack,
  DisconnectReason,
  type LocalTrackPublication,
  type Participant,
  Room,
  RoomEvent,
  Track,
  type TrackPublication,
  VideoQuality,
} from 'livekit-client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, apiFor } from '../api';
import { voiceProfileMetadata } from '../botListeningRules';
import { getAudioSettings, subscribeAudioSettings } from '../audioSettings';
import { startDiag, stopDiagAndUpload } from '../diag';
import { cameraCaptureOptions } from '../cameraSettings';
import { feedOwnsKey, isAndroid, isDesktop, isMobile, isTauri, pttKeyVk } from '../hotkeys';
import { createMicProcessor } from '../micProcessor';
import { micCaptureOptions, micChainNeeded, micChainSignature } from '../micProcessorRules';
import { applyUserAudio, subscribeUserAudio } from '../localUserAudio';
import { onBrowserShareEnded, stopNativeShareIfActive } from '../nativeShareSession';
import { onNativeKeyPtt, onNativePtt, setPttKey, setPttMouseButton } from '../nativeStreamAudio';
import { startNativeVoiceService, stopNativeVoiceService } from '../nativeVoiceService';
import { sharedAudioContext, startVoiceKeepAlive, stopVoiceKeepAlive } from '../voiceKeepAlive';
import { onMicPtt } from '../nativeMicActions';
import { pttCanOpen } from '../micActionRules';
import { createPttController, pttFeedbackOpen, pttMicTarget } from '../pttController';
import { onUiPtt, setPttMicOpen } from '../pttUi';
import { playSound } from '../sounds';
import { useStore, voiceApiOf, voiceIsHere, type LiveVoiceState, type VoiceState } from '../store';
import { creditScreenOwners, ownerOf, streamAudioVolume } from '../streamAudioRules';
import { toastError } from '../toast';
import { lostCueDelayMs } from '../voiceCueRules';
import { createStreamCue } from '../streamCue';
import { grabPreview } from '../streamPreviewGrab';
import { createPreviewPublisher } from '../streamPreviewPublisher';
import { getStreamSettings } from '../streamSettings';
import { getStreamQuality, needsLayerResend, onStreamQuality, wantedLayer, type StreamLayer } from '../streamQuality';
import { config } from '../config';
import { diagDecision, getDiagConsent } from '../diagConsent';
import { diagVisible } from '../diagVisible';
import { noteVadTick } from '../uiMeters';
import { isWindowCovered, onWindowCovered } from '../windowCovered';
import { isInPip, streamsInView } from '../streamPipRules';
import { StreamPipHost } from './StreamPipView';
import { DiagConsentDialog } from './DiagConsent';
import { setSelfMuted } from '../voiceSelf';
import { GRACE_MS, touchVoiceSession } from '../voiceSession';
import { createVoiceContinuity } from '../voiceContinuity';
import { getMicGateOpen, ownRingSpeaking } from '../micGateState';
import { vadFloor, vadInitial, vadOpenLevel, vadStep, type VadState } from '../speakingVad';
import { isBotMetadata } from '../voiceRules';

/** Слой показа → качество в терминах LiveKit (#191). */
const LAYER_QUALITY: Record<StreamLayer, VideoQuality> = {
  high: VideoQuality.HIGH,
  medium: VideoQuality.MEDIUM,
  low: VideoQuality.LOW,
};

/**
 * Тост отказа микрофона по ПРИЧИНЕ (приёмка 29.10, Chrome на телефоне): отказ разрешения браузером (`NotAllowedError`,
 * «Permission dismissed/denied») показывался как «возможно, вас заглушил модератор». Модератор — только когда отказал СЕРВЕР:
 * у токена нет права публиковать микрофон, и livekit-client бросает `PublishTrackError` (status 403, `hasPermissionsToPublish`).
 */
function micFailToast(e: unknown): void {
  const name = (e as { name?: string } | null)?.name ?? '';
  if (name === 'PublishTrackError' || (e as { status?: number } | null)?.status === 403) {
    toastError(e, 'Микрофон недоступен — нет права говорить в этом канале (возможно, вас заглушил модератор)');
    return;
  }
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    toastError(
      new Error(
        isTauri()
          ? 'Разрешите приложению доступ к микрофону в настройках системы.'
          : 'Разрешите микрофон для сайта: значок слева от адреса → «Микрофон».',
      ),
      'Нет доступа к микрофону',
    );
    return;
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    toastError(new Error('Подключите микрофон или выберите другой в настройках голоса.'), 'Микрофон не найден');
    return;
  }
  toastError(e, 'Микрофон недоступен');
}

/**
 * Owns a single LiveKit Room instance for the active voice connection. The Room is
 * created once per joined channel (useMemo keyed by channelId) and connected in an
 * effect, so React re-renders never tear down or reconnect the media session.
 * Children render inside the RoomContext so the voice stage / participant list can
 * use LiveKit hooks.
 */
export function VoiceConnection({ children }: { children: React.ReactNode }) {
  const voice = useStore((s) => s.voice)!;
  const currentChannelId = useStore((s) => s.currentChannelId);
  const bootstrap = useStore((s) => s.bootstrap);
  const leaveVoice = useStore((s) => s.leaveVoice);
  const setLiveVoice = useStore((s) => s.setLiveVoice);
  const [state, setState] = useState<string>('connecting');
  const [listeningSid, setListeningSid] = useState<{ token: string; sid: string } | null>(null);
  // Спрашивать ли про диагностику. Ответ человека читаем ОДИН раз на монтирование: внутри сессии он
  // меняется только через это же окно, а перечитывать хранилище на каждый рендер незачем. А вот
  // разрешение ИНСТАНСА берём из профиля (`diagVisible`) и следим за ним: до 20.09 здесь стоял
  // запомненный флаг реестра, из-за чего вопрос не задавался вообще никому.
  const askDiagEnabled = useStore((s) => diagVisible(s.user?.diagPreview, config.diagEnabled));
  const [askDiag, setAskDiag] = useState(() => diagDecision(askDiagEnabled, getDiagConsent()) === 'ask');
  // Профиль мог приехать ПОЗЖЕ монтирования (перезаход, обновление токена). Пока признака нет,
  // спрашивать не о чем; сказал сервер «собираю» — вопрос должен появиться, а не ждать следующего
  // захода в голос.
  useEffect(() => {
    if (diagDecision(askDiagEnabled, getDiagConsent()) === 'ask') setAskDiag(true);
  }, [askDiagEnabled]);
  // Общая панель отражает состояние именно живой комнаты, в том числе при просмотре другого хоста.
  const selfMuted = useStore((s) => s.selfMuted);
  const selfDeafened = useStore((s) => s.selfDeafened);
  // Live profile — pushed onto our LiveKit participant so voice tiles refresh on a name/avatar edit.
  // Голос на другом инстансе (смотрим дом) — живой `user` уже учётка ТОГО инстанса; в комнату идёт профиль, с которым
  // зашли (`voice.self`), иначе собеседники увидели бы чужое имя, а на время перехода — пустой аватар.
  // До окончания перехода user может быть с предыдущего инстанса, даже если его id совпадает.
  const profile = useStore((s) =>
    !s.switching && s.user && voiceIsHere(s.voice) && (!s.voice?.selfId || s.voice.selfId === s.user.id) ? s.user : s.voice?.self,
  );
  const userDisplayName = profile?.displayName;
  const userAvatarUrl = profile?.avatarUrl ?? null;

  const room = useMemo(() => {
    // Apply the user's saved audio prefs (devices + browser DSP) to this session's capture.
    const a = getAudioSettings();
    // Качество берём у КАНАЛА, в который зашли (#101). Комната пересоздаётся на смену канала, так что
    // читать его здесь достаточно. ⚠️ `useStore.getState()`, а не подписка: подписка ре-рендерила бы
    // компонент, а `useMemo` всё равно не пересчитается — вышло бы «настройка вроде читается, а не
    // применяется». Меняется битрейт только перезаходом в канал, и это честно написано в настройках.
    const joinedChannel = voiceIsHere(voice) ? useStore.getState().bootstrap?.channels.find((c) => c.id === voice.channelId) : undefined;
    // Android (#209): микшер голосов — в ОБЩЕМ контексте приложения (`voiceKeepAlive.ts`: в его выход идёт неслышный шум,
    // HyperOS не гасит его как «молчащий»). null (не Android / признак снят) — LiveKit заводит свой, как раньше.
    // Свой контекст снаружи SDK при отключении не закрывает — общий живёт дальше.
    const mixCtx = sharedAudioContext();
    return new Room({
      disconnectOnPageLeave: false,
      adaptiveStream: false,
      // 🔴 Dynacast ВКЛЮЧЁН (#207, плейбук 25.09): сервер говорит, какие слои НАШЕЙ публикации кто-то
      // смотрит, и SDK выключает остальные. Касается только того, что шлём мы (показ из браузера,
      // камера): с тремя слоями (#191) без зрителей кодировались все три. Раньше стояло `false`
      // «для простоты» — причины не было. На приём и снимки превью (`adaptiveStream`) не влияет.
      dynacast: true,
      // Route remote audio through a shared AudioContext so per-user volume can exceed 100%
      // (a GainNode, not the [0,1]-capped HTMLMediaElement.volume). See localUserAudio.
      webAudioMix: mixCtx ? { audioContext: mixCtx } : true,
      // 🔴 #101 — ОБА параметра ниже развёрнуты обратно, и вот почему.
      //
      // Раньше здесь стояло `dtx: false` + потолок 128 кбит/с с комментарием «bandwidth cost is
      // negligible for a self-hosted SFU». Для СЕРВЕРА это правда, и считали именно его. Но платит за
      // битрейт каждый СЛУШАТЕЛЬ: SFU форвардит каждый поток каждому без перекодирования, поэтому
      // входящий трафик слушателя растёт линейно с числом говорящих. Вчетвером на мобильном интернете
      // это уже не пролезало — а `dtx: false` означал, что платим и за тех, кто молчит.
      //
      // DTX (Opus discontinuous transmission) подрезает начала и хвосты слов — из-за этого его когда-то
      // и выключили. Возвращаем осознанно: в канале обычно говорит один, и без DTX за остальных
      // платят все. Если подрезание окажется слышимым — это первое, что нужно откатить.
      publishDefaults: {
        dtx: true,
        // RED (избыточность) оставлен: на мобильном канале с потерями он как раз спасает разборчивость.
        // Стоит примерно вдвое по трафику — это учтено в оценке в настройках канала.
        red: true,
        // Качество — НАСТРОЙКА КАНАЛА (#101), не глобальная константа: у голосового «поболтать» и у
        // канала, где слушают музыку, разная цена. `voiceBitrateOf` подставит умолчание, если канала
        // ещё нет в bootstrap (восстановление сессии при старте) — тогда просто поедет умолчание.
        audioPreset: { maxBitrate: voiceMaxBitrate(joinedChannel?.voiceBitrate) },
      },
      audioCaptureDefaults: micCaptureOptions(a, isMobile()),
      // Camera resolution comes from the user's quality preset (#33; default 720p). The publish side
      // (simulcast off + maintain-resolution + bitrate) is applied per-preset in VoiceChannelView.
      videoCaptureDefaults: {
        ...cameraCaptureOptions(),
        ...(a.cameraDeviceId ? { deviceId: a.cameraDeviceId } : {}),
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voice.instanceId, voice.channelId, voice.selfId]);

  // Окно PiP остаётся зрителем и после ухода со сцены. Публикуем весь просмотр
  // из комнаты, чтобы закрытие последнего окна вне сцены тоже снимало отметку.
  const watchingKey = useStore((s) => streamsInView(s.watchedStreams, s.pipStreams).join(','));
  useEffect(() => {
    if (state !== 'connected' || room.state !== 'connected') return;
    void room.localParticipant.setAttributes({ watching: watchingKey }).catch(() => {});
  }, [room, state, watchingKey]);

  // Check elapsed wall time before the first heartbeat or SDK callback after suspend.
  // Otherwise a room left overnight would make its persisted session fresh again on resume.
  // Desktop only: mobile voice may stay live while Android pauses the page timers.
  const continuity = useMemo(() => createVoiceContinuity({
    enabled: isDesktop(),
    now: () => Date.now(),
    touch: () => touchVoiceSession(voice.instanceId),
    expire: () => {
      const current = useStore.getState().voice;
      if (current?.channelId === voice.channelId && current.instanceId === voice.instanceId) leaveVoice();
      void room.disconnect();
    },
  }), [room, voice.instanceId, voice.channelId, leaveVoice]);

  /* 🔴 Голос живёт, пока смонтирован главный экран (01.10: переход между инстансами его больше не снимает). Сняли
     его с голосом в сторе — переход в инстанс без входа, «инстанс не отвечает», 401 — комната уже отключается
     cleanup'ом ниже, и голос надо закончить по-настоящему: иначе стор считал бы человека в голосе (трей, оверлей),
     а при возврате главного экрана комната сама подключилась бы со старым токеном и открытым микрофоном. */
  useEffect(
    () => () => {
      if (useStore.getState().voice) useStore.getState().leaveVoice();
    },
    [],
  );

  // Android background voice (#89): hold a microphone foreground service for the whole in-voice lifetime
  // so locking the screen / backgrounding the app can't let the OS (Samsung especially) suspend mic
  // capture and silently drop the call. VoiceConnection stays mounted across channel switches AND the
  // reconnect-grace window, so this starts once on join and stops on leave. No-op off the Android build.
  // 🔴 Смонтировались при скрытой странице (свернул до ответа с токеном, авто-возврат после обрыва) — сама служба
  // стартует при возврате на экран: с Android 14 её микрофон из фона ронял приложение (#210, `nativeVoiceService.ts`).
  // #209 (Xiaomi/HyperOS): на время голоса ни один вывод звука не пишет чистые нули + важный приоритет рендерера.
  // Только Android, без таймеров; выключатель — `localStorage['gv.voiceKeepAlive']='0'` (`voiceKeepAlive.ts`).
  useEffect(() => {
    startNativeVoiceService();
    startVoiceKeepAlive();
    return () => {
      stopNativeVoiceService();
      stopVoiceKeepAlive();
    };
  }, []);

  // The Android WebView blocks video autoplay without a user gesture (mediaPlaybackRequiresUserGesture),
  // so remote screen-share / camera <video> elements freeze on the native play-button placeholder (#29).
  // Browsers + desktop WebView2 autoplay fine. On mobile, replay any paused <video> on ANY tap — the tap
  // IS the gesture, so play() is allowed; effectively "tap the placeholder (or anything) to start it".
  useEffect(() => {
    if (!isMobile()) return;
    const unlock = () => {
      for (const v of document.querySelectorAll('video')) {
        if (v.paused) void v.play().catch(() => {});
      }
    };
    document.addEventListener('pointerdown', unlock, true);
    return () => document.removeEventListener('pointerdown', unlock, true);
  }, []);

  /* Браузер (29.10): звук собеседников, заблокированный политикой автовоспроизведения, — снять первым же касанием или
     клавишей. Вход в голос нажатием — уже жест, но голос, восстановленный после перезагрузки вкладки (`restoreVoice`),
     заходит без жеста, и Chrome на телефоне держит его немым (`room.canPlaybackAudio === false`) до `startAudio()`
     из обработчика жеста (livekit-client). Оболочки Tauri автовоспроизведение не блокируют — там не нужно. */
  useEffect(() => {
    if (isTauri()) return;
    const unlock = (event: Event) => {
      if ((event.target as Element | null)?.closest?.('.voice-playback-unlock')) return;
      if (!room.canPlaybackAudio) void room.startAudio().catch(() => {});
    };
    document.addEventListener('pointerdown', unlock, true);
    document.addEventListener('keydown', unlock, true);
    return () => {
      document.removeEventListener('pointerdown', unlock, true);
      document.removeEventListener('keydown', unlock, true);
    };
  }, [room]);

  useEffect(() => {
    // Reconnect-grace (#11): if the connection drops and LiveKit can't restore it within GRACE_MS, we
    // visually leave the channel but KEEP the persisted session, so a restart within the window rejoins.
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    // Подсказка «связь потеряна» — на ПОЛОВИНЕ пути до грейса. Отдельный таймер, а не мгновенный
    // звук на `reconnecting`: тот возникает от любого чиха вайфая и почти всегда закрывается за
    // секунду, так что без задержки получилась бы трещотка (особенно у тех, у кого канал похуже).
    let lostTimer: ReturnType<typeof setTimeout> | null = null;
    // ⚠️ «Восстановлена» звучит ТОЛЬКО если звучало «потеряна» — иначе после каждого короткого блипа
    // прилетал бы одинокий бодрый звук на ровном месте, и непонятно, что вообще произошло.
    let lostPlayed = false;
    const clearGrace = () => {
      if (graceTimer) {
        clearTimeout(graceTimer);
        graceTimer = null;
      }
      if (lostTimer) {
        clearTimeout(lostTimer);
        lostTimer = null;
      }
    };
    const onState = (s: string) => {
      if (!continuity.check()) return;
      setState(s);
      if (voice.botListeningProof) {
        setListeningSid(s === 'connected' ? { token: voice.token, sid: room.localParticipant.sid } : null);
      }
      const vs: VoiceState =
        s === 'connected' ? 'connected' : s === 'connecting' ? 'connecting' : s === 'disconnected' ? 'disconnected' : 'reconnecting';
      useStore.getState().setVoiceState(vs);
      if (s === 'connected') {
        clearGrace();
        if (lostPlayed) {
          lostPlayed = false;
          playSound('connectionRestored', voice.channelId);
        }
      } else if ((s === 'reconnecting' || s === 'disconnected') && !graceTimer) {
        lostTimer = setTimeout(() => {
          lostTimer = null;
          lostPlayed = true;
          playSound('connectionLost', voice.channelId);
        }, lostCueDelayMs(GRACE_MS));
        graceTimer = setTimeout(() => {
          graceTimer = null;
          console.warn('[voice] reconnect grace expired — leaving (session kept for restore)');
          // Нас выкинуло из канала — картинка изменилась, и это надо озвучить тем же звуком, что и
          // обычный выход. Сессия сохраняется: по ней сработает авто-возврат, когда сеть вернётся.
          playSound('leave', voice.channelId);
          leaveVoice(true);
        }, GRACE_MS);
      }
    };
    const onDisconnected = (reason?: DisconnectReason) => {
      console.warn('[voice] disconnected; reason =', reason, DisconnectReason[reason ?? 0]);
      if (
        reason === DisconnectReason.CLIENT_INITIATED ||
        reason === DisconnectReason.DUPLICATE_IDENTITY ||
        reason === DisconnectReason.SERVER_SHUTDOWN ||
        reason === DisconnectReason.ROOM_DELETED
      ) {
        clearGrace();
        leaveVoice();
      }
    };

    room.on(RoomEvent.ConnectionStateChanged, onState);
    room.on(RoomEvent.Disconnected, onDisconnected);

    // Mic/deafen are applied by the "apply self voice" effect once the state reaches 'connected'
    // (so the persisted intent survives channel switches and reconnects).
    room.connect(voice.url, voice.token).catch((e) => console.error('[voice] connect failed:', e));

    // Диагностика (#100) живёт ровно столько же, сколько сидение в голосе. Начинать её со старта
    // ПОКАЗА было ошибкой: первый же замер снимался уже с включённым показом, и отделить «сколько
    // добавил показ» от «сколько машина ела и так» было не с чем. Пока показа нет — замеры редкие.
    void startDiag(room, voice.instanceId);

    return () => {
      clearGrace();
      room.off(RoomEvent.ConnectionStateChanged, onState);
      room.off(RoomEvent.Disconnected, onDisconnected);
      room.disconnect();
      // Уход из канала (или смена канала — `room` пересоздаётся) закрывает сессию и досылает хвост.
      void stopDiagAndUpload();
    };
  }, [room, voice.url, voice.token, leaveVoice, continuity]);

  // 🔴 #96: нативную трансляцию гасит уход из канала — и ТОЛЬКО он. Companion-участник привязан к
  // комнате канала, поэтому осиротеть он может ровно в двух случаях: сменили канал (`room`
  // пересоздаётся) или вышли из голоса (этот компонент размонтируется). Оба покрыты cleanup'ом ниже.
  // ⚠️ Раньше этот teardown стоял в `VoiceControls`, а тот живёт в САЙДБАРЕ — переход в личные
  // сообщения подменяет сайдбар целиком, React зовёт cleanup на размонтировании, и трансляция
  // обрывалась у всех зрителей. Здесь компонент живёт ровно столько же, сколько сам голос.
  useEffect(() => {
    return () => {
      void stopNativeShareIfActive();
    };
  }, [room]);

  // Sound cues for voice activity: our own join (once per connection), and other members
  // joining / leaving / starting a screen-share while we're in the channel.
  const joinedRef = useRef(false);
  useEffect(() => {
    // This effect re-runs only when `room` changes — i.e. on a channel SWITCH (the room is useMemo'd by
    // channelId), NOT on a reconnect (same room instance). So reset the guard here: a switch replays the
    // join cue, a reconnect (same room, effect doesn't re-run) keeps it suppressed.
    joinedRef.current = false;
    const onConnected = () => {
      if (joinedRef.current) return; // don't replay on reconnect
      joinedRef.current = true;
      playSound('join', voice.channelId);
    };
    // A native screen-share is a COMPANION participant `<userId>#screen` (separate LiveKit connection),
    // so it fires ParticipantConnected/Disconnected like a real member — but it's not someone joining the
    // channel, it's a stream starting/stopping (cued by 'stream'/'streamStop' on Track(Un)published). Skip
    // it here, else starting a stream plays a phantom join cue and stopping plays a phantom leave cue.
    const onJoin = (p: Participant) => {
      if (p.identity.endsWith('#screen')) return;
      playSound('join', voice.channelId);
    };
    const onLeft = (p: Participant) => {
      if (p.identity.endsWith('#screen')) return;
      playSound('leave', voice.channelId);
    };
    // Звуки показа идут ЧЕРЕЗ СКЛЕЙКУ (#111): при самолечении залипшего показа публикация
    // пересоздаётся, и для всех в канале это выглядит как снятие и публикация трека. Без склейки
    // канал пикал бы «конец стрима» и следом «начало» на каждое лечение. См. `streamCue.ts`.
    const cue = createStreamCue({
      play: (e) => playSound(e, voice.channelId),
      setTimer: (fn, ms) => window.setTimeout(fn, ms),
      clearTimer: (id) => window.clearTimeout(id),
    });
    const onTrack = (pub: TrackPublication, p: Participant) => {
      if (pub.source === Track.Source.ScreenShare) cue.back(p.identity);
    };
    // Mirror of onTrack for stream STOP — plays for EVERYONE, same as start. Gating strictly on the
    // ScreenShare VIDEO source means exactly one cue per stream ending (ScreenShareAudio unpublish is
    // ignored). TrackUnpublished (remote) covers viewers of both paths AND the native streamer's own
    // client (companion "#screen" is remote to them — on disconnect LiveKit unpublishes its tracks with
    // sendUnpublish, firing TrackUnpublished before ParticipantDisconnected). LocalTrackUnpublished
    // covers the WEB streamer's own client (their share is a local track, not remote).
    const onTrackGone = (pub: TrackPublication, p: Participant) => {
      if (pub.source !== Track.Source.ScreenShare) return;
      cue.gone(p.identity);
      // #277: только снятие собственного браузерного видео завершает смешанный показ с WASAPI.
      if (p === room.localParticipant) void onBrowserShareEnded(pub.track?.mediaStreamTrack.readyState);
    };
    if (room.state === 'connected') onConnected();
    room
      .on(RoomEvent.Connected, onConnected)
      .on(RoomEvent.ParticipantConnected, onJoin)
      .on(RoomEvent.ParticipantDisconnected, onLeft)
      .on(RoomEvent.TrackPublished, onTrack)
      .on(RoomEvent.TrackUnpublished, onTrackGone)
      .on(RoomEvent.LocalTrackUnpublished, onTrackGone);
    return () => {
      room
        .off(RoomEvent.Connected, onConnected)
        .off(RoomEvent.ParticipantConnected, onJoin)
        .off(RoomEvent.ParticipantDisconnected, onLeft)
        .off(RoomEvent.TrackPublished, onTrack)
        .off(RoomEvent.TrackUnpublished, onTrackGone)
        .off(RoomEvent.LocalTrackUnpublished, onTrackGone);
      cue.dispose(); // уходим из канала — отложенные звуки снимаем молча
    };
  }, [room]);

  // Превью показа (#115): пока сидим в канале, раз в несколько секунд отдаём серверу свой кадр,
  // чтобы остальные видели по наведению мышкой, что мы показываем, не заходя сюда.
  //
  // ⚠️ Цикл живёт на КАНАЛЕ, а не на показе. Причина в `streamPreviewPublisher.ts`: «показываю»
  // приходит из двух разных мест, и склейка их здесь была бы третьим местом, которое обязано с ними
  // совпадать. Нет кадра — источник отдаёт `null`, такт пропускается.
  useEffect(() => {
    const channelId = voice.channelId;
    if (!channelId) return;
    const publisher = createPreviewPublisher({
      grab: () => {
        // Веб-путь: локальный трек показа. На десктопе его нет — там кадр приходит из нативного
        // конвейера, и `grabPreview` спрашивает его первым.
        const track = room.localParticipant.getTrackPublication(Track.Source.ScreenShare)?.videoTrack?.mediaStreamTrack;
        return grabPreview(track ?? null);
      },
      // В инстанс ГОЛОСА: пока на экране другой, превью ушло бы туда с чужим id канала.
      send: (image) => voiceApiOf(useStore.getState().voice).putStreamPreview(channelId, image),
      enabled: () => getStreamSettings().streamPreview,
      setTimer: (fn, ms) => window.setTimeout(fn, ms),
      clearTimer: (id) => window.clearTimeout(id),
    });
    publisher.start();
    return () => publisher.stop();
  }, [room, voice.channelId]);

  // Push-to-talk: while the configured key (or mouse button) is held, open the mic; release
  // closes it. The binding is a keyboard code (e.g. "Space") OR "Mouse<button>" for a mouse
  // button — side buttons are "Mouse3"/"Mouse4". Settings are read LIVE in the handlers so
  // re-binding or toggling PTT takes effect immediately (no reconnect needed). Never overrides
  // deafen. Listeners always mount; they no-op unless PTT is on and the binding matches.
  useEffect(() => {
    let disposed = false;
    const lp = room.localParticipant;
    const canPublishMic = () => {
      const permissions = lp.permissions;
      return !permissions || (permissions.canPublish && (!permissions.canPublishSources.length ||
        permissions.canPublishSources.includes(Track.sourceToProto(Track.Source.Microphone))));
    };
    let feedbackTrack: MediaStreamTrack | null = null;
    const syncFeedback = () => {
      if (disposed) return;
      const publication = lp.getTrackPublication(Track.Source.Microphone);
      const track = publication?.track?.mediaStreamTrack ?? null;
      if (track !== feedbackTrack) {
        feedbackTrack?.removeEventListener('ended', syncFeedback);
        feedbackTrack = track;
        feedbackTrack?.addEventListener('ended', syncFeedback);
      }
      const s = useStore.getState();
      setPttMicOpen(pttFeedbackOpen({
        ptt: !disposed && getAudioSettings().pushToTalk,
        connected: room.state === 'connected', muted: s.selfMuted, deafened: s.selfDeafened,
        canPublish: canPublishMic(), micEnabled: lp.isMicrophoneEnabled,
        trackLive: !!publication && !publication.isMuted && !!track && track.readyState === 'live' && track.enabled,
      }));
    };
    const ptt = createPttController({
      canOpen: () => !disposed && getAudioSettings().pushToTalk && room.state === 'connected' &&
        pttCanOpen(useStore.getState().selfMuted, useStore.getState().selfDeafened) && canPublishMic(),
      apply: async (open) => {
        // A late capture/close from the old PTT mode must respect the current open-mic intent.
        const s = useStore.getState();
        const enabled = pttMicTarget(open, {
          disposed, ptt: getAudioSettings().pushToTalk, connected: room.state === 'connected',
          muted: s.selfMuted, deafened: s.selfDeafened, canPublish: canPublishMic(),
        });
        try { await lp.setMicrophoneEnabled(enabled); } finally { syncFeedback(); }
      },
      releaseMs: () => getAudioSettings().pttReleaseMs,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
      onError: (error) => console.warn('[voice] PTT microphone failed:', error),
    });
    const feedbackEvents = [RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.LocalTrackPublished,
      RoomEvent.LocalTrackUnpublished, RoomEvent.ConnectionStateChanged, RoomEvent.ParticipantPermissionsChanged];
    const changed = () => {
      if (room.state !== 'connected' || !canPublishMic()) ptt.reset();
      syncFeedback();
    };
    for (const event of feedbackEvents) room.on(event, changed);
    syncFeedback();
    let mode = getAudioSettings().pushToTalk;
    const unsubMode = subscribeAudioSettings(() => {
      const next = getAudioSettings().pushToTalk;
      if (mode !== next) { mode = next; ptt.reset(); }
      syncFeedback();
    });
    const unsubIntent = useStore.subscribe((next, previous) => {
      if (next.selfMuted !== previous.selfMuted || next.selfDeafened !== previous.selfDeafened) {
        ptt.reset();
        syncFeedback();
      }
    });
    const teardownUiPtt = onUiPtt((source, down, immediate) => {
      if (down) ptt.press(source);
      else ptt.release(source, immediate);
    });
    const startKey = () => {
      if (!feedOwnsKey(keyBinding())) ptt.press('key');
    };
    const endKey = () => ptt.release('key');
    const startMouse = () => ptt.press('mouse');
    const endMouse = () => ptt.release('mouse');
    const keyBinding = (): string | null => {
      const a = getAudioSettings();
      return a.pushToTalk && !a.pttKey.startsWith('Mouse') ? a.pttKey : null;
    };
    const mouseButton = (): number | null => {
      const a = getAudioSettings();
      if (!a.pushToTalk || !a.pttKey.startsWith('Mouse')) return null;
      const n = parseInt(a.pttKey.slice(5), 10);
      return Number.isNaN(n) ? null : n;
    };
    const downKey = (e: KeyboardEvent) => {
      if (e.code !== keyBinding()) return;
      const target = e.target as HTMLElement | null;
      if (feedOwnsKey(e.code, target) || (target && (/^(INPUT|TEXTAREA)$/.test(target.tagName) || target.closest('[data-ptt="true"]')))) return;
      startKey();
    };
    const upKey = (e: KeyboardEvent) => {
      if (e.code === keyBinding()) endKey();
    };
    const downMouse = (e: MouseEvent) => {
      if (e.button !== mouseButton()) return;
      if (e.button !== 0) e.preventDefault(); // suppress back/forward navigation while held
      if (!(e.target as HTMLElement | null)?.closest('[data-ptt="true"]')) startMouse();
    };
    const upMouse = (e: MouseEvent) => {
      if (e.button === mouseButton()) endMouse();
    };
    window.addEventListener('keydown', downKey, true);
    window.addEventListener('keyup', upKey, true);
    window.addEventListener('mousedown', downMouse, true);
    window.addEventListener('mouseup', upMouse, true);

    // Native GLOBAL mouse PTT (desktop): a low-level mouse hook in Rust fires even when GusVoice
    // isn't focused (the user is in a fullscreen game) — the window listeners above only fire when
    // focused. Tell Rust which button is bound (re-syncing on rebind) and route its press/release
    // through the same start/end. When focused both paths fire, but the source ID makes the 2nd a no-op.
    const syncNative = () => {
      if (!isDesktop()) return;
      const b = mouseButton();
      setPttMouseButton(b == null ? -1 : b);
      // Keyboard PTT: hand the native hook the bound key's Windows VK (0 = none / mouse binding /
      // unmapped key). Lets a keyboard PTT key open/close the mic even when GusVoice isn't focused.
      const kb = keyBinding();
      setPttKey(kb ? (pttKeyVk(kb) ?? 0) : 0);
    };
    syncNative();
    const unsubNative = isDesktop() ? subscribeAudioSettings(syncNative) : null;
    const teardownNative = isDesktop() ? onNativePtt(startMouse, endMouse) : null;
    const teardownNativeKey = isDesktop() ? onNativeKeyPtt(startKey, endKey) : null;

    // WEB (no native global hook): if a held PTT key/button is released while another window is focused,
    // that keyup/mouseup never reaches us → the mic would stick open. Force-release PTT on blur. NOT on
    // desktop — there the native hooks see the release globally, and blur-releasing would kill PTT the
    // instant you tab into a game (the whole point of unfocused PTT).
    //
    // Android (#156): рация с уведомления/пузыря — `window.__gvMicAction('ptt-down'|'ptt-up')` (`nativeMicActions.ts`). Пока её
    // держат оттуда, страница не в фокусе, и `blur` (шторка, чужое приложение поверх) не должен её отпускать — отпустит
    // только `ptt-up` натива.
    const teardownMicPtt = isAndroid()
      ? onMicPtt(
          () => ptt.press('android'),
          // The native bubble has already waited its release tail; WebView timers may be frozen.
          () => ptt.release('android', true),
        )
      : null;
    const onBlur = () => {
      if (!isDesktop()) {
        ptt.release('key', true);
        ptt.release('mouse', true);
      }
    };
    const onHidden = () => { if (document.hidden) onBlur(); };
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onHidden);

    return () => {
      window.removeEventListener('keydown', downKey, true);
      window.removeEventListener('keyup', upKey, true);
      window.removeEventListener('mousedown', downMouse, true);
      window.removeEventListener('mouseup', upMouse, true);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onHidden);
      unsubMode();
      unsubIntent();
      teardownUiPtt();
      for (const event of feedbackEvents) room.off(event, changed);
      unsubNative?.();
      teardownNative?.();
      teardownNativeKey?.();
      teardownMicPtt?.();
      disposed = true;
      feedbackTrack?.removeEventListener('ended', syncFeedback);
      setPttMicOpen(false);
      ptt.dispose(); // Also closes a getUserMedia that resolves after release/unmount.
      if (isDesktop()) {
        setPttMouseButton(-1); // stop the global hooks from firing PTT while out of voice
        setPttKey(0);
      }
    };
  }, [room]);

  // A delayed callback after sleep must validate continuity BEFORE refreshing localStorage.
  // Check even while reconnecting; foreground events cover a throttled background timer.
  useEffect(() => {
    const pulse = () => {
      if (room.state === 'connected') continuity.heartbeat();
      else continuity.check();
    };
    pulse();
    const id = setInterval(pulse, GRACE_MS / 3);
    window.addEventListener('focus', pulse);
    window.addEventListener('pageshow', pulse);
    document.addEventListener('visibilitychange', pulse);
    return () => {
      clearInterval(id);
      window.removeEventListener('focus', pulse);
      window.removeEventListener('pageshow', pulse);
      document.removeEventListener('visibilitychange', pulse);
    };
  }, [room, continuity]);

  // Apply our self mute/deafen INTENT to the live room whenever it changes or we (re)connect. Deafen
  // forces the mic off (the mute pref is preserved, so un-deafen restores it); PTT owns the mic while
  // enabled, so we don't force it on then. Also publishes the deafen attribute (a client-only concept
  // LiveKit doesn't track) so peers can show the indicator. If the SFU refuses the publish — a moderator
  // server-muted us — revert to muted and toast.
  //
  // 🔴 **Смену РЕЖИМА тоже надо применить, иначе микрофон остаётся в состоянии от прошлого режима.**
  // Эффект читает `pushToTalk` вживую, но пересчитывается только по своим зависимостям — а режим в них
  // не входит, и переключение в настройках до микрофона не доезжало: выключили PTT — микрофон так и
  // остаётся закрытым (его закрыла клавиша), включили — так и остаётся открытым, то есть рация не
  // работает. Помогал только перезаход в канал, потому что он менял `state` (#104).
  //
  // ⚠️ Реагируем ИМЕННО на смену режима, а не на любое изменение настроек: `subscribeAudioSettings`
  // дёргается на каждый тик ползунка усиления, и дёргать на них `setMicrophoneEnabled` значило бы
  // трогать живой трек десятки раз за перетаскивание.
  useEffect(() => {
    if (state !== 'connected') return;
    const lp = room.localParticipant;
    void lp.setAttributes({ deafened: selfDeafened ? '1' : '' }).catch(() => {});
    let revision = 0;
    const applyOpenMic = () => {
      const request = ++revision;
      const micOn = !selfMuted && !selfDeafened;
      lp.setMicrophoneEnabled(micOn).catch((e) => {
        // Запоздалый отказ предыдущей комнаты не должен заглушить микрофон в новой.
        if (!micOn || request !== revision) return;
        const live = useStore.getState().voice;
        if (!live || live.instanceId !== voice.instanceId || live.channelId !== voice.channelId || live.selfId !== voice.selfId) return;
        micFailToast(e);
        setSelfMuted(true);
      });
    };
    /**
     * 🔴 Android + рация: микрофон заводим СРАЗУ, но заглушённым (#156, приёмка на S20 17.10). Пузырь жмут из свёрнутого
     * приложения, а там `getUserMedia` WebView висит до возврата на экран — человек, вошедший в канал уже с рацией,
     * оставался немым: первое зажатие не могло создать микрофон. Заглушённый трек открывается зажатием без захвата
     * заново (`unmute`). Звук наружу не уходит: трек заглушён ДО публикации. Плата — значок микрофона Android в строке
     * состояния горит всё время в голосе, как и без рации.
     */
    const armMutedMic = async () => {
      if (lp.getTrackPublication(Track.Source.Microphone)) return;
      const t = await createLocalAudioTrack(room.options.audioCaptureDefaults);
      await t.mute();
      // Пока ждали захват, микрофон мог завести кто-то ещё (зажали рацию на экране) — второй трек не нужен.
      if (lp.getTrackPublication(Track.Source.Microphone)) {
        t.stop();
        return;
      }
      await lp.publishTrack(t, { source: Track.Source.Microphone });
    };
    let ptt = getAudioSettings().pushToTalk;
    if (!ptt) applyOpenMic(); // в режиме рации микрофоном распоряжается клавиша, а не мы
    else if (isAndroid()) void armMutedMic().catch((e) => console.warn('[voice] muted mic for PTT failed:', e));
    const unsubscribe = subscribeAudioSettings(() => {
      const next = getAudioSettings().pushToTalk;
      if (next === ptt) return;
      ptt = next;
      revision++;
      // Включили рацию — закрываем микрофон: дальше его открывает только клавиша. Клавишу в этот
      // момент никто не держит (человек в настройках), так что речь оборвать нечем.
      if (next) void lp.setMicrophoneEnabled(false).catch(() => {});
      else applyOpenMic();
    });
    return () => { revision++; unsubscribe(); };
  }, [room, state, selfMuted, selfDeafened, voice.instanceId, voice.channelId, voice.selfId]);

  // Broadcast whether we're in push-to-talk mode. A PTT user's mic is off most of the time (open only
  // while the key is held) — that is NOT a "muted" state, so peers must NOT show the mute badge for it.
  // The muted computations below (and VoiceParticipants) read this attribute. Re-applies on toggle.
  useEffect(() => {
    if (state !== 'connected') return;
    const lp = room.localParticipant;
    const apply = () => void lp.setAttributes({ ptt: getAudioSettings().pushToTalk ? '1' : '' }).catch(() => {});
    apply();
    return subscribeAudioSettings(apply);
  }, [room, state]);

  // Single source of truth for remote audio levels. Apply each user's saved per-user volume
  // (localUserAudio) to every remote participant from here — the one place that's always mounted
  // while in voice — so a volume tweak takes effect from ANY view, not only where a voice tile
  // happens to be rendered. VoiceRoomAudio attaches only audible tracks and leaves their gain alone.
  useEffect(() => {
    const reapply = () => {
      for (const p of room.remoteParticipants.values()) applyUserAudio(p, voice.instanceId);
    };
    reapply();
    const unsub = subscribeUserAudio(reapply);
    room
      .on(RoomEvent.TrackSubscribed, reapply)
      .on(RoomEvent.TrackPublished, reapply)
      .on(RoomEvent.ParticipantConnected, reapply);
    return () => {
      unsub();
      room
        .off(RoomEvent.TrackSubscribed, reapply)
        .off(RoomEvent.TrackPublished, reapply)
        .off(RoomEvent.ParticipantConnected, reapply);
    };
  }, [room, voice.instanceId]);

  // ЕДИНСТВЕННОЕ место, где звучит чужое стрим-аудио (#71).
  //
  // Раньше это правило жило в сцене голосового канала — и работало, только пока сцена на экране.
  // Стоило уйти читать текстовый канал (голос при этом остаётся), как сцена размонтировалась, а
  // `applyUserAudio` выше продолжал дёргаться на каждом TrackPublished и включал звук чужого
  // стрима на полную, хотя стрим никто не открывал. Здесь же — место, смонтированное всегда, пока
  // вы в голосе, ровно как для пользовательских громкостей выше.
  //
  // `clearWatchedStreams` при размонтировании сцены гарантирует дефолт: не смотрю — не слышу.
  useEffect(() => {
    const apply = () => {
      const { mutedStreams, streamVolumes, pipStreams } = useStore.getState();
      // Показы в окошке «картинка в картинке» (#222/#223) звучат и без сцены — как открытые на ней.
      const watchedStreams = streamsInView(useStore.getState().watchedStreams, pipStreams);
      for (const p of room.remoteParticipants.values()) {
        for (const pub of p.trackPublications.values()) {
          if (pub.source !== Track.Source.ScreenShareAudio) continue;
          // 🔴 На звук ЗАКРЫТОГО стрима не подписываемся вовсе. Раньше подписка была
          // автоматической, трек успевал заиграть — и только потом приходило событие, по которому
          // мы ставили громкость в ноль. Между этим слышался короткий всплеск чужого звука при
          // КАЖДОМ старте стрима (репорт с живого). Глушить после подписки поздно по определению:
          // громкость применяется к уже играющему треку. Заодно не тянем аудио, которое не слушаем.
          const watched = watchedStreams.some((w) => w === p.identity || ownerOf(w) === p.identity);
          const sub = pub as { setSubscribed?: (s: boolean) => void; isSubscribed?: boolean };
          if (typeof sub.setSubscribed === 'function' && sub.isSubscribed !== watched) {
            try {
              sub.setSubscribed(watched);
            } catch {
              /* подписка — best-effort, звук важнее падения дерева */
            }
          }
          // Открытый, но приглушённый стрим подписку СОХРАНЯЕТ: иначе снятие «мьюта» ждало бы
          // переподписку, и звук возвращался бы с заметной задержкой.
          if (!watched) continue;
          const t = pub.track as { setVolume?: (v: number) => void } | undefined;
          if (typeof t?.setVolume !== 'function') continue;
          const vol = streamAudioVolume(p.identity, watchedStreams, mutedStreams, (id) => streamVolumes[id] ?? 1);
          try {
            t.setVolume(vol);
          } catch {
            /* never crash the tree over a volume tweak */
          }
        }
      }
    };
    apply();
    // Подписка на стор целиком, без селектора: перебор десятка участников стоит гораздо меньше,
    // чем риск пропустить изменение из-за неточного селектора — а пропуск здесь слышен.
    const unsub = useStore.subscribe(apply);
    room
      .on(RoomEvent.TrackSubscribed, apply)
      .on(RoomEvent.TrackPublished, apply)
      .on(RoomEvent.TrackUnmuted, apply)
      .on(RoomEvent.ParticipantConnected, apply);
    return () => {
      unsub();
      room
        .off(RoomEvent.TrackSubscribed, apply)
        .off(RoomEvent.TrackPublished, apply)
        .off(RoomEvent.TrackUnmuted, apply)
        .off(RoomEvent.ParticipantConnected, apply);
    };
  }, [room]);

  // Слой чужого показа (#191): выбор зрителя, а пока окно не видно или показ не открыт — нижний
  // (`streamQuality.wantedLayer`). Здесь, а не в окне просмотра, по той же причине, что громкость
  // выше: окно просмотра размонтируется при уходе в текстовый канал, а поток продолжает идти.
  // ⚠️ `setVideoQuality` действует только на ПОДПИСАННОЙ публикации, поэтому повтор на каждой подписке:
  // превью подписывается раз в минуту заново, открытие показа — тоже новая подписка.
  // 🔴 Новая подписка = сервер забыл прошлую просьбу, а библиотека нет и на равный слой молчит —
  // тогда повторяем его сами (`needsLayerResend`). `sentFor` — для какого трека слой уже доведён.
  useEffect(() => {
    const sentFor = new WeakMap<object, unknown>();
    const apply = () => {
      const { pipStreams } = useStore.getState();
      const watchedStreams = streamsInView(useStore.getState().watchedStreams, pipStreams);
      const windowHidden = isWindowCovered() || document.visibilityState === 'hidden';
      const pref = getStreamQuality();
      for (const p of room.remoteParticipants.values()) {
        for (const pub of p.trackPublications.values()) {
          if (pub.source !== Track.Source.ScreenShare || !pub.isSubscribed) continue;
          const watched = watchedStreams.some((w) => w === p.identity || ownerOf(w) === p.identity);
          // Окошко висит поверх всего — слой не опускаем, даже когда главное окно свёрнуто (#222).
          const inPip = isInPip(p.identity, pipStreams) || pipStreams.some((x) => ownerOf(x) === p.identity);
          const layer = wantedLayer(pref, { windowHidden, watched, inPip });
          const fresh = sentFor.get(pub) !== pub.track;
          sentFor.set(pub, pub.track);
          try {
            if (needsLayerResend(pub.videoQuality, LAYER_QUALITY[layer], fresh)) {
              (pub as { emitTrackUpdate?: () => void }).emitTrackUpdate?.();
            } else {
              (pub as { setVideoQuality?: (q: VideoQuality) => void }).setVideoQuality?.(LAYER_QUALITY[layer]);
            }
          } catch {
            /* слой — пожелание серверу, не повод ронять дерево */
          }
        }
      }
    };
    apply();
    const unsubStore = useStore.subscribe(apply);
    const unCovered = onWindowCovered(apply);
    const unPref = onStreamQuality(apply);
    document.addEventListener('visibilitychange', apply);
    room.on(RoomEvent.TrackSubscribed, apply);
    return () => {
      unsubStore();
      unCovered();
      unPref();
      document.removeEventListener('visibilitychange', apply);
      room.off(RoomEvent.TrackSubscribed, apply);
    };
  }, [room]);

  // Apply the unified mic-processing chain (input gain → neural filter → noise gate) to the published
  // mic. The chain is only attached when the user changed something from the cheap defaults; input
  // gain + gate threshold update live in-chain, and only a change of "shape" (filter / needed)
  // rebuilds. Fail-safe: any error falls back to stopProcessor() → the raw mic, so the default voice
  // path can never regress.
  useEffect(() => {
    let appliedSig: string | null = null;
    const apply = async (pub: LocalTrackPublication) => {
      if (pub.source !== Track.Source.Microphone) return;
      const track = pub.audioTrack;
      if (!track) return;
      const s = getAudioSettings();
      appliedSig = micChainSignature(s);
      if (!micChainNeeded(s)) {
        await track.stopProcessor().catch(() => {}); // raw mic; no-op if none
        return;
      }
      try {
        await track.setProcessor(await createMicProcessor());
      } catch (e) {
        console.warn('[voice] mic chain failed; using raw mic:', e);
        await track.stopProcessor().catch(() => {});
      }
    };
    const reapply = () => {
      const pub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
      if (pub) void apply(pub);
    };
    const onPublished = (pub: LocalTrackPublication) => void apply(pub);
    room.on(RoomEvent.LocalTrackPublished, onPublished);
    reapply();
    // Rebuild only when the chain's shape changes; live gain/gate updates are handled inside the chain.
    const unsub = subscribeAudioSettings((s) => {
      if (micChainSignature(s) !== appliedSig) reapply();
    });
    return () => {
      room.off(RoomEvent.LocalTrackPublished, onPublished);
      unsub();
    };
  }, [room]);

  // Apply audio-DEVICE + capture changes to the LIVE room without a rejoin. The Room snapshots the
  // saved devices/DSP at creation (the useMemo above); when the user picks a different mic/speakers/
  // camera in Settings while connected, switch the active devices in place. switchActiveDevice
  // re-acquires the active track with the new device AND re-applies our DSP processor chain (LiveKit
  // restarts the processor on the fresh track — verified in livekit-client), so the unified mic chain
  // survives the swap with no extra work here. The browser-DSP getUserMedia constraints (echo / AGC)
  // aren't device ids, so re-capture the mic via restartTrack for those (passing the full current
  // constraint set, incl. system noise-suppression, so none is dropped). RNNoise/DeepFilter/gain/gate
  // are owned by the mic-chain effect above; here we compare only effective browser capture flags.
  useEffect(() => {
    if (state !== 'connected') return;
    let prev = getAudioSettings();
    const unsub = subscribeAudioSettings((s) => {
      if (s.inputDeviceId !== prev.inputDeviceId) {
        void room.switchActiveDevice('audioinput', s.inputDeviceId || 'default').catch((e) =>
          console.warn('[voice] mic device switch failed:', e),
        );
      }
      if (s.outputDeviceId !== prev.outputDeviceId) {
        void room.switchActiveDevice('audiooutput', s.outputDeviceId || 'default').catch(() => {});
      }
      if (s.cameraDeviceId !== prev.cameraDeviceId) {
        void room.switchActiveDevice('videoinput', s.cameraDeviceId || 'default').catch(() => {});
      }
      // Browser-DSP toggles (echo cancellation / auto gain) — re-capture the mic to apply them. Skip
      // when the device also changed this tick: switchActiveDevice already re-captured with current settings.
      const capture = micCaptureOptions(s, isMobile(), true);
      const previousCapture = micCaptureOptions(prev, isMobile(), true);
      const dspChanged = capture.echoCancellation !== previousCapture.echoCancellation
        || capture.autoGainControl !== previousCapture.autoGainControl
        || capture.noiseSuppression !== previousCapture.noiseSuppression;
      if (dspChanged && s.inputDeviceId === prev.inputDeviceId) {
        const track = room.localParticipant.getTrackPublication(Track.Source.Microphone)?.audioTrack;
        if (track) {
          void track
            .restartTrack(capture)
            .catch((e) => console.warn('[voice] mic re-capture failed:', e));
        }
      }
      prev = s;
    });
    return unsub;
  }, [room, state]);

  // Push the live profile (display name / avatar) onto our LiveKit participant so the voice tiles —
  // ours AND every peer's view of us — refresh the instant the user saves, with no rejoin. The token
  // only snapshots name/metadata at join; canUpdateOwnMetadata (granted server-side) lets us override
  // it live. Preserve the token's priority and bot-listening marker when we
  // rewrite avatarUrl, and only call the setters when something actually changed (avoids redundant
  // signaling on every reconnect).
  useEffect(() => {
    if (state !== 'connected') return;
    const lp = room.localParticipant;
    if (userDisplayName != null && lp.name !== userDisplayName) void lp.setName(userDisplayName).catch(() => {});
    const nextMeta = voiceProfileMetadata(lp.metadata, userAvatarUrl);
    if (lp.metadata !== nextMeta) void lp.setMetadata(nextMeta).catch(() => {});
  }, [room, state, userDisplayName, userAvatarUrl]);

  // Mirror the joined channel's LIVE voice state (speaking / mute / deafen / screen-share) into the
  // store so the channel sidebar — which lives outside the RoomContext — reflects it instantly,
  // instead of waiting for the presence service's periodic reconcile.
  useEffect(() => {
    // Speaking ring — LOCAL audio-level VAD, the way TS6/Discord do it.
    //
    // We deliberately do NOT use LiveKit's `participant.isSpeaking` / ActiveSpeakersChanged: that flag
    // is computed by the SFU over a smoothed percentile window and pushed back over signaling, so even
    // your OWN ring lags your voice by a round-trip and blinks in word gaps (no server tuning fixes that
    // — it's architectural). Instead we measure each track's level locally with a Web-Audio analyser:
    //   • own ring  = level of our PUBLISHED mic track (post gain/filter/gate — exactly what friends hear),
    //   • each peer = level of their received audio.
    // Detection is instant on attack; we shape the release ourselves (hysteresis + hold).
    //
    // Level = TIME-DOMAIN RMS (signal energy, 0..1): near-zero when idle, clearly higher on speech.
    // (A frequency-bin average — LiveKit's calculateVolume — inflated idle noise via its hot dB window,
    // so the ring stuck "on"; a raw time-domain PEAK was too twitchy. RMS over the whole ~21ms window
    // is both quiet-at-idle and smooth.) Idle ≈ 0.002–0.01, speech ≈ 0.03–0.15. Tune via gvVad debug.
    // 🔴 Порог — СВОЙ у каждой дорожки, от её же тишины (`speakingVad.ts`, 29.09). Был один на всех (0.015):
    // тихо говорящих и шепчущих было слышно, а обводка у них не загоралась. Правило, замеры и прогоны — там.
    const TICK = 50; // ms poll (20 Hz) — smooth and cheap; store only updates on actual change
    const COVERED_TICK = 300; // окно под игрой: обводку никто не видит, хватит редкого шага
    // Re-read each tick so `localStorage.gvVad='1'` takes effect live, without rejoining the call.
    const readDebug = () => {
      try {
        return localStorage.getItem('gvVad') === '1';
      } catch {
        return false;
      }
    };

    let ctx: AudioContext | null = null;
    // Android (#209): анализаторы — в общем контексте (`voiceKeepAlive.ts`), а не в своём: свой контекст без звука в
    // `destination` писал нули, и HyperOS гасил ещё один вывод. Общий не закрываем на выходе.
    let ownCtx = false;
    const getCtx = () => {
      if (!ctx) {
        ctx = sharedAudioContext();
        if (!ctx) {
          ctx = new AudioContext();
          ownCtx = true;
        }
      }
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
      return ctx;
    };

    type Mon = {
      track: MediaStreamTrack;
      analyser: AnalyserNode;
      src: MediaStreamAudioSourceNode;
      el: HTMLAudioElement | null; // remote-track keep-alive sink (see attach)
      buf: Uint8Array<ArrayBuffer>;
      vad: VadState;
      botAudio: boolean;
    };
    const mons = new Map<string, Mon>();

    const detach = (id: string) => {
      const m = mons.get(id);
      if (!m) return;
      try {
        m.src.disconnect();
        m.analyser.disconnect();
        if (m.el) {
          m.el.pause();
          m.el.srcObject = null;
        }
      } catch {
        /* node already torn down */
      }
      mons.delete(id);
    };

    const attach = (id: string, track: MediaStreamTrack | null, isLocal: boolean) => {
      if (!track) {
        detach(id);
        return;
      }
      const prev = mons.get(id);
      if (prev) {
        if (prev.track === track) return; // already monitoring this exact track
        detach(id);
      }
      try {
        const c = getCtx();
        const stream = new MediaStream([track]);
        // Some browsers starve a REMOTE WebRTC track that has no media-element sink, so its analyser
        // reads silence (peers' rings never lit). A muted <audio> sink keeps samples flowing. Local
        // getUserMedia tracks don't need it. (webAudioMix plays the audible copy; this one is silent.)
        let el: HTMLAudioElement | null = null;
        if (!isLocal) {
          el = new Audio();
          el.muted = true;
          el.autoplay = true;
          el.srcObject = stream;
          void el.play().catch(() => {});
        }
        const src = c.createMediaStreamSource(stream);
        const analyser = c.createAnalyser();
        analyser.fftSize = 1024; // ~21ms window @48kHz; we read its time-domain waveform for RMS
        src.connect(analyser);
        mons.set(id, {
          track,
          analyser,
          src,
          el,
          buf: new Uint8Array(analyser.fftSize),
          vad: vadInitial(),
          botAudio: !isLocal && isBotMetadata(room.remoteParticipants.get(id)?.metadata),
        });
      } catch (e) {
        console.warn('[voice] speaking-VAD analyser failed for', id, e);
      }
    };

    // (Re)point analysers at the current published/subscribed mic tracks.
    const sync = () => {
      const lp = room.localParticipant;
      const localTrack = lp.isMicrophoneEnabled
        ? (lp.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack ?? null)
        : null;
      attach(lp.identity, localTrack, true);
      const keep = new Set<string>([lp.identity]);
      for (const p of room.remoteParticipants.values()) {
        keep.add(p.identity);
        const pub = p.getTrackPublication(Track.Source.Microphone);
        const t = pub?.isSubscribed && !pub.isMuted ? (pub.track?.mediaStreamTrack ?? null) : null;
        attach(p.identity, t, false);
      }
      for (const id of [...mons.keys()]) if (!keep.has(id)) detach(id);
    };

    // Time-domain RMS in 0..1 — actual signal energy over the window (byte 128 = silence midpoint).
    const levelOf = (m: Mon) => {
      m.analyser.getByteTimeDomainData(m.buf);
      let sum = 0;
      for (let i = 0; i < m.buf.length; i++) {
        const v = (m.buf[i] - 128) / 128;
        sum += v * v;
      }
      return Math.sqrt(sum / m.buf.length);
    };

    let prev: Record<string, LiveVoiceState> = {};
    const sameState = (a: LiveVoiceState, b: LiveVoiceState) =>
      a.speaking === b.speaking && a.muted === b.muted && a.deafened === b.deafened && a.screensharing === b.screensharing;
    const changed = (next: Record<string, LiveVoiceState>) => {
      const ak = Object.keys(prev);
      const bk = Object.keys(next);
      if (ak.length !== bk.length) return true;
      for (const k of bk) {
        const p = prev[k];
        if (!p || !sameState(p, next[k])) return true;
      }
      return false;
    };

    let dbgN = 0;
    const tick = () => {
      const now = Date.now();
      const DEBUG = readDebug();
      const next: Record<string, LiveVoiceState> = {};
      const dbg: Record<string, string> = {};
      for (const p of [room.localParticipant, ...room.remoteParticipants.values()]) {
        const micOn = p.isMicrophoneEnabled;
        let speaking = false;
        const isSelf = p === room.localParticipant;
        // #215: у себя анализатор должен висеть на ПУБЛИКУЕМОМ (после цепи) треке. `sync()` по LocalTrackPublished
        // срабатывает раньше `setProcessor` — привязка шла к сырому микрофону, и обводка не знала о гейте.
        // `mediaStreamTrack` отдаёт processedTrack, как только процессор встал, — перепривязываем на лету.
        if (isSelf && micOn) {
          const cur = p.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack ?? null;
          if (cur && mons.get(p.identity)?.track !== cur) attach(p.identity, cur, true);
        }
        const m = mons.get(p.identity);
        if (micOn && m) {
          const lvl = levelOf(m);
          const step = vadStep(m.vad, lvl, now, m.botAudio);
          m.vad = step.state;
          // Своя обводка = VAD И гейт открыт (рация: гейт «открыт» всегда → по нажатию). Чужие — как были.
          speaking = isSelf ? ownRingSpeaking(step.speaking, getMicGateOpen()) : step.speaking;
          if (DEBUG) {
            const floor = vadFloor(m.vad) ?? 0;
            dbg[p.name || p.identity] = `${lvl.toFixed(3)} пол ${floor.toFixed(3)} порог ${vadOpenLevel(floor).toFixed(3)}${speaking ? ' ●' : ''}`;
          }
        } else if (micOn) {
          // No analyser yet (e.g. analyser-init failed) — degrade gracefully to the server flag.
          speaking = p.isSpeaking;
          if (DEBUG) dbg[p.name || p.identity] = `no-analyser isSpeaking=${p.isSpeaking}`;
        }
        const deafened = p.attributes?.deafened === '1';
        next[p.identity] = {
          // The ring must NEVER light for a muted or deafened member. `micOn` already covers open-mic
          // self-mute (muted ⇒ !micOn), but deafen doesn't force the mic off in PTT mode (the mic stays
          // key-gated) and the `deafened` attribute can also arrive a tick before the track reports muted
          // — so gate on !deafened too, else a deafened member briefly/keys up with a green ring.
          speaking: speaking && micOn && !deafened,
          // PTT users are mic-off between key-presses — that's idle, not muted. Only flag muted for a
          // deliberate mic-off (open-mic self-mute). Server-mute is a separate presence signal.
          muted: !micOn && p.attributes?.ptt !== '1',
          deafened,
          screensharing: p.isScreenShareEnabled,
        };
      }
      // Нативный показ публикует спутник «<id>#screen» — без переноса флага значок показа пропадал,
      // стоило зайти в канал к показывающему (и вместе с ним пропадала цель для превью, #115).
      // Правило и разбор — в `streamAudioRules.ts`.
      creditScreenOwners(next);
      if (DEBUG && ++dbgN % 6 === 0) console.log('[gvVad]', ctx?.state, dbg);
      if (changed(next)) {
        prev = next;
        setLiveVoice(next);
      }
    };

    sync();
    tick();
    // Меряем стоимость тика для диагностики (#193): 20 раз в секунду на каждого участника — главный
    // подозреваемый в том, что интерфейс съедает ядро, пока человек смотрит в игру.
    const timedTick = () => {
      const t0 = performance.now();
      tick();
      noteVadTick(performance.now() - t0, mons.size);
    };
    // 🔴 Пока окно накрыто игрой, частый тик не нужен: обводку говорящего никто не видит, а на
    // четырёх ядрах каждый процент на счету (#193). Возврат к обычному шагу — мгновенный, по
    // событию от оболочки, поэтому человек разницы не замечает.
    let timer = setInterval(timedTick, TICK);
    const retick = (covered: boolean) => {
      clearInterval(timer);
      timer = setInterval(timedTick, covered ? COVERED_TICK : TICK);
    };
    const unCovered = onWindowCovered(retick);
    if (isWindowCovered()) retick(true);
    const onChange = () => sync();
    room
      .on(RoomEvent.TrackSubscribed, onChange)
      .on(RoomEvent.TrackUnsubscribed, onChange)
      .on(RoomEvent.TrackMuted, onChange)
      .on(RoomEvent.TrackUnmuted, onChange)
      .on(RoomEvent.LocalTrackPublished, onChange)
      .on(RoomEvent.LocalTrackUnpublished, onChange)
      .on(RoomEvent.ParticipantConnected, onChange)
      .on(RoomEvent.ParticipantDisconnected, onChange)
      .on(RoomEvent.ConnectionStateChanged, onChange);
    return () => {
      clearInterval(timer);
      unCovered();
      room
        .off(RoomEvent.TrackSubscribed, onChange)
        .off(RoomEvent.TrackUnsubscribed, onChange)
        .off(RoomEvent.TrackMuted, onChange)
        .off(RoomEvent.TrackUnmuted, onChange)
        .off(RoomEvent.LocalTrackPublished, onChange)
        .off(RoomEvent.LocalTrackUnpublished, onChange)
        .off(RoomEvent.ParticipantConnected, onChange)
        .off(RoomEvent.ParticipantDisconnected, onChange)
        .off(RoomEvent.ConnectionStateChanged, onChange);
      for (const id of [...mons.keys()]) detach(id);
      if (ownCtx) ctx?.close().catch(() => {});
      setLiveVoice({});
    };
  }, [room, setLiveVoice]);

  void currentChannelId;

  // The in-voice UI (connection panel + screen-share/disconnect) now lives in the sidebar's VoicePanel,
  // above the SelfVoiceBar (Discord-style). This component just owns the Room + its RoomContext, which —
  // because MainLayout wraps the sidebar too — reaches that panel.
  return (
    <RoomContext.Provider value={room}>
      <VoiceRoomAudio deafened={selfDeafened} instanceId={voice.instanceId} />
      {voice.botListeningProof && voice.selfId && (
        <VoiceBotListening key={`${voice.instanceId}:${voice.channelId}:${voice.selfId}`}
          client={voice.instanceId ? apiFor(voice.instanceId) : api} accountId={voice.selfId} channelId={voice.channelId} room={room}
          participantSid={listeningSid?.token === voice.token ? listeningSid.sid : undefined}
          proof={voice.botListeningProof} voiceToken={voice.token} />
      )}
      {/* Согласие на диагностику (#113) — спрашиваем ровно здесь: человек только что вошёл в
          голосовой канал, то есть в тот момент, когда польза от сбора очевидна и объяснима одной
          фразой. Вопрос задаётся один раз; «нет» окончательно. */}
      {askDiag && (
        <DiagConsentDialog
          onDecide={() => {
            setAskDiag(false);
            // Согласился уже ПОСЛЕ входа в канал — сбор при входе не стартовал, потому что ответа
            // ещё не было. Заводим сейчас, иначе разрешение подействовало бы только со следующего
            // захода, и человек решил бы, что кнопка ничего не делает.
            void startDiag(room, voice.instanceId);
          }}
        />
      )}
      {children}
      {/* Окошко показа «картинка в картинке» (#222): здесь, а не на сцене — сцена размонтируется при уходе
          в текстовый канал, а окошко живёт, пока мы в голосе. */}
      <StreamPipHost />
    </RoomContext.Provider>
  );
}
