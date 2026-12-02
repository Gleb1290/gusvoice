import {
  getInvite, getSession, getVoice, guestApiOrigin, GuestApiError, joinInvite, leaveSession, sessionEnded,
  type GuestInvite, type GuestParticipant,
} from './guestApi';
import { admissionStore, type GuestAdmission } from './admission';
import { guestBotChoices } from '../botListeningRules';
import { guestListening } from './botListening';
import type { openVoiceRoom } from './room';

type Phase = 'loading' | 'ready' | 'connecting' | 'connected' | 'leaving' | 'leave-failed' | 'retry' | 'ended';

function mount() {
  const view = document.querySelector<HTMLElement>('#voice-guest')!;
  const title = view.querySelector<HTMLElement>('#guest-title')!;
  const server = view.querySelector<HTMLElement>('#guest-server')!;
  const details = view.querySelector<HTMLElement>('#guest-details')!;
  const form = view.querySelector<HTMLFormElement>('#guest-join')!;
  const nickname = view.querySelector<HTMLInputElement>('#guest-nickname')!;
  const nicknameField = view.querySelector<HTMLElement>('#guest-nickname-field')!;
  const submit = form.querySelector<HTMLButtonElement>('button')!;
  const status = view.querySelector<HTMLElement>('#guest-status')!;
  const controls = view.querySelector<HTMLElement>('#guest-controls')!;
  const audio = view.querySelector<HTMLButtonElement>('#guest-audio')!;
  const mic = view.querySelector<HTMLButtonElement>('#guest-mic')!;
  const leave = view.querySelector<HTMLButtonElement>('#guest-leave')!;
  const retry = view.querySelector<HTMLButtonElement>('#guest-retry')!;
  const tracks = view.querySelector<HTMLElement>('#guest-tracks')!;
  const people = view.querySelector<HTMLElement>('#guest-people')!;
  const botListening = view.querySelector<HTMLElement>('#guest-bot-listening');
  const roster = people.querySelector('ul')!;
  const match = /^\/g\/([A-Za-z0-9_-]{1,256})\/?$/.exec(location.pathname);
  if (!match) {
    status.textContent = 'Неверная ссылка на гостевой голос.';
    return;
  }
  const code = match[1];
  const store = admissionStore(code);
  const restored = store.read();
  let admission = restored === 'ended' ? null : restored;
  let preview = admission?.invite;
  let phase: Phase = 'loading';
  let run: AbortController | undefined;
  let room: ReturnType<typeof openVoiceRoom> | undefined;
  let audioContext: AudioContext | undefined;
  let pollTimer: number | undefined;
  let browserChoices: ReturnType<typeof guestBotChoices> | undefined;

  function show(next: Phase, message = '') {
    phase = next;
    status.textContent = message;
    status.hidden = !message;
    const returning = !!admission?.sessionToken;
    const pendingLeave = next === 'leave-failed';
    const joined = next === 'connected';
    form.hidden = next !== 'ready';
    nicknameField.hidden = returning;
    nickname.disabled = returning;
    submit.textContent = returning ? 'Подключиться снова' : 'Войти гостем';
    retry.hidden = next !== 'retry';
    controls.hidden = !joined && !pendingLeave && !(next === 'ready' && returning);
    leave.hidden = controls.hidden;
    leave.textContent = pendingLeave ? 'Завершить выход' : 'Выйти окончательно';
    audio.hidden = true;
    mic.hidden = !joined || preview?.mode !== 'speak';
    mic.disabled = false;
    mic.textContent = 'Включить микрофон';
    mic.setAttribute('aria-pressed', 'false');
    people.hidden = !joined;
    if (!joined && botListening) botListening.hidden = true;
  }

  function showPreview(info: GuestInvite) {
    preview = info;
    title.textContent = info.channelName;
    server.hidden = false;
    server.textContent = info.serverName;
    details.hidden = false;
    const time = new Intl.DateTimeFormat('ru', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(info.expiresAt));
    const mode = info.mode === 'listen' ? 'Только слушать' : 'Можно слушать и говорить';
    details.textContent = mode + ' · До ' + time;
  }

  function showPeople(participants: GuestParticipant[]) {
    const guest = document.createElement('li');
    guest.textContent = (admission?.nickname ?? '') + ' (ты, гость)';
    guest.className = 'guest-self';
    const members = participants.filter((person) => !person.id.startsWith('relay:')).map((person) => {
      const entry = document.createElement('li');
      entry.textContent = person.name;
      return entry;
    });
    roster.replaceChildren(guest, ...members);
  }

  function stopAudio() {
    window.clearTimeout(pollTimer);
    run?.abort();
    run = undefined;
    room?.close();
    room = undefined;
    if (audioContext) void audioContext.close().catch(() => {});
    audioContext = undefined;
  }

  function end(message: string) {
    stopAudio();
    store.save('ended');
    admission = null;
    roster.replaceChildren();
    show('ended', message);
  }

  function errorMessage(error: unknown): string {
    if (error instanceof GuestApiError) {
      if (error.code === 'guest_voice_starting') return 'Голос ещё подключается. Попробуй подключиться снова.';
      if (error.status === 503) return 'Голос временно недоступен на этом сервере. Попробуй позже.';
      if (error.status === 429) return 'Слишком много попыток. Подожди немного и попробуй снова.';
      if (error.status === 400 || error.status === 422) return 'Сервер не принял данные входа. Проверь имя и ссылку.';
    }
    return 'Не удалось подключиться. Проверь соединение и попробуй снова.';
  }

  async function loadPreview() {
    show('loading', 'Проверяем приглашение…');
    try {
      const info = admission?.sessionToken ? await getSession(admission.sessionToken) : await getInvite(code);
      showPreview(info);
      show('ready');
    } catch (error) {
      if (sessionEnded(error)) {
        if (admission?.sessionToken) {
          end('Гостевой доступ завершён или отозван.');
        } else if (admission && preview) {
          show('ready', 'Можно повторить предыдущую попытку входа.');
        } else {
          show('ended', 'Приглашение закрыто, истекло или его нет. Попроси новую ссылку.');
        }
      } else {
        show(admission?.sessionToken ? 'ready' : 'retry', errorMessage(error));
      }
    }
  }

  function watchSession(token: string, connection: AbortController) {
    pollTimer = window.setTimeout(async () => {
      try {
        const updated = await getSession(token);
        if (run !== connection) return;
        const modeChanged = preview?.mode !== updated.mode;
        showPreview(updated);
        if (modeChanged) {
          stopAudio();
          show('ready', 'Режим гостевого доступа изменился. Подключись снова.');
          return;
        }
        showPeople(updated.participants);
      } catch (error) {
        if (run !== connection) return;
        if (sessionEnded(error)) {
          end('Гостевой доступ завершён или отозван.');
          return;
        }
        if (error instanceof GuestApiError && error.status === 503) {
          stopAudio();
          show('ready', errorMessage(error));
          return;
        }
      }
      if (run === connection) watchSession(token, connection);
    }, 15_000);
  }

  async function connect(name: string) {
    const connection = new AbortController();
    run = connection;
    // iOS ties audio playback to the submit gesture, before the first network wait.
    try {
      audioContext = new AudioContext();
      void audioContext.resume().catch(() => {});
    } catch {
      // LiveKit's playback button also works when Web Audio is unavailable.
    }
    show('connecting', 'Подключаем гостевой голос…');
    try {
      const record = await store.begin(name, preview);
      if (run !== connection) return;
      if (record === 'ended') {
        end('Гостевой доступ уже завершён. Попроси новую ссылку.');
        return;
      }
      admission = record;
      if (record.leaving) {
        stopAudio();
        show('leave-failed', 'Подтверди завершение гостевого доступа.');
        return;
      }
      if (!record.sessionToken) {
        const sessionToken = await joinInvite(code, record.nickname, record.retryKey);
        const latest = store.read();
        if (latest === 'ended') {
          end('Гостевой доступ уже завершён.');
          return;
        }
        if (latest?.leaving) {
          if (run !== connection) return;
          admission = latest;
          stopAudio();
          show('leave-failed', 'Заверши выход из гостевого голоса.');
          return;
        }
        admission = latest?.sessionToken ? latest : { ...record, sessionToken };
        store.save(admission);
      }
      if (run !== connection) return;
      const token = admission.sessionToken!;
      const info = await getSession(token);
      if (run !== connection) return;
      showPreview(info);
      const latest = store.read();
      if (latest === 'ended') {
        end('Гостевой доступ уже завершён.');
        return;
      }
      if (latest?.leaving) {
        admission = latest;
        stopAudio();
        show('leave-failed', 'Заверши выход из гостевого голоса.');
        return;
      }
      const { serverName, channelName, mode, expiresAt } = info;
      admission = { ...admission, invite: { serverName, channelName, mode, expiresAt } };
      store.save(admission);
      const { openVoiceRoom } = await import('./room');
      const consentUi = info.mode === 'speak' && !!botListening;
      if (consentUi) {
        browserChoices ??= guestBotChoices(() => window.localStorage, await guestApiOrigin());
      }
      if (run !== connection) return;
      const voice = await getVoice(token, connection.signal, consentUi);
      if (run !== connection) return;
      let canPlay = true;
      room = openVoiceRoom({
        tracks, context: audioContext,
        onAudioStatus: (playing) => {
          canPlay = playing;
          if (run === connection && phase === 'connected') audio.hidden = playing;
        },
        onDisconnected: (duplicate) => {
          if (run !== connection) return;
          stopAudio();
          show('ready', duplicate ? 'Гостевой голос открыт в другой вкладке.' :
            'Связь прервалась. Нажми «Подключиться снова».');
        },
      });
      await room.connect(voice);
      if (run !== connection) return;
      show('connected', store.isPersistent() ? 'Ты в голосе.' : 'Ты в голосе. Браузер не сохранит вход после закрытия страницы.');
      showPeople(voice.participants);
      audio.hidden = canPlay;
      status.focus();
      if (consentUi && botListening && browserChoices) {
        const participantSid = room.participantSid();
        if (/^PA_[\w-]+$/.test(participantSid)) guestListening({
          view: botListening, session: token, participantSid, choices: browserChoices, signal: connection.signal,
          onUnconfirmedRevoke: () => {
            if (run !== connection) return;
            stopAudio();
            show('ready', 'Голос отключён. Сервер не подтвердил отзыв доступа к микрофону. Можно подключиться снова.');
          },
        });
      }
      watchSession(token, connection);
    } catch (error) {
      if (run !== connection) return;
      stopAudio();
      if (sessionEnded(error) && admission?.sessionToken) {
        end('Гостевой доступ завершён или отозван.');
      } else if (error instanceof GuestApiError && !admission?.sessionToken &&
        (sessionEnded(error) || error.status === 409)) {
        show('ended', 'Приглашение недоступно или место уже занято. Попроси новую ссылку.');
      } else {
        show('ready', errorMessage(error));
      }
    }
  }

  async function finish() {
    if (leave.hidden || !admission?.sessionToken) return;
    stopAudio();
    const token = admission.sessionToken;
    admission = { ...admission, leaving: true };
    store.save(admission);
    show('leaving', 'Завершаем гостевой доступ…');
    try {
      await leaveSession(token);
      end('Ты вышел из гостевого голоса.');
    } catch (error) {
      if (sessionEnded(error)) {
        end('Гостевой доступ уже завершён.');
      } else {
        show('leave-failed', 'Связь закрыта. Повтори выход, чтобы завершить доступ на сервере.');
      }
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (phase !== 'ready') return;
    const name = (admission?.sessionToken ? admission.nickname : nickname.value).trim();
    if (name) void connect(name);
    else {
      show('ready', 'Введи имя для голосового канала.');
      nickname.focus();
    }
  });
  audio.addEventListener('click', () => {
    const activeRoom = room;
    void activeRoom?.startAudio().catch(() => {
      if (activeRoom === room) audio.hidden = false;
    });
  });
  mic.addEventListener('click', async () => {
    if (!room || phase !== 'connected' || preview?.mode !== 'speak' || mic.disabled) return;
    const activeRoom = room;
    mic.disabled = true;
    try {
      const enabled = await activeRoom.toggleMic();
      if (activeRoom !== room) return;
      mic.setAttribute('aria-pressed', String(enabled));
      mic.textContent = enabled ? 'Выключить микрофон' : 'Включить микрофон';
      status.textContent = enabled ? 'Микрофон включён.' : 'Микрофон выключен.';
    } catch {
      if (activeRoom === room) status.textContent = 'Микрофон недоступен. Ты можешь продолжать слушать.';
    } finally {
      if (activeRoom === room) mic.disabled = false;
    }
  });
  leave.addEventListener('click', finish);
  retry.addEventListener('click', loadPreview);
  window.addEventListener('pagehide', () => {
    if (!run) return;
    stopAudio();
    show('ready', 'Подключись снова, чтобы вернуться в голос.');
  });

  if (restored === 'ended') {
    show('ended', 'Гостевой доступ завершён. Для нового входа нужна новая ссылка.');
  } else {
    if (admission) nickname.value = admission.nickname;
    if (preview) showPreview(preview);
    if (admission?.leaving) show('leave-failed', 'Заверши выход из гостевого голоса.');
    else void loadPreview();
  }
}

mount();
