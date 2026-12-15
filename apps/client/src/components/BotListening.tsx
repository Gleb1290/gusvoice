import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { RoomEvent, type Room } from 'livekit-client';
import { api, apiFor, type Api } from '../api';
import { listeningConfirmation, readBotListeners, type BotListener } from '../botListeningRules';
import { activeInstanceId } from '../config';
import { useStore } from '../store';
import { toast, toastError, useToasts } from '../toast';
import { MenuItem } from './ContextMenu';
import { Icon } from './Icon';
import './botListening.css';

const changes = new EventTarget();
const writes = new WeakMap<Api, Map<string, ReadonlyMap<string, ChoiceWrite>>>();
const revokeNotices = new WeakMap<Api, Map<string, number>>();
const noWrites: ReadonlyMap<string, ChoiceWrite> = new Map();
const REVOKE_DEADLINE_MS = 2500;

type ListeningAccount = { client: Api; accountId: string };
type Change = ListeningAccount & { botId: string; allowed?: boolean };
type ChoiceWrite = 'granting' | 'refusing' | 'revoking' | 'revoke-unconfirmed';
type ListeningSnapshot = { bots: BotListener[] | null; failed: boolean; showError: boolean; unsupported: boolean };
const loading: ListeningSnapshot = { bots: null, failed: false, showError: false, unsupported: false };

function useListeningChoices(client: Api | null, accountId: string, channelId?: string, room?: Room) {
  const [snapshot, setSnapshot] = useState(loading);
  const retry = useRef<() => void>(() => {});

  useEffect(() => {
    setSnapshot(loading);
    if (!client) return;
    let active = true;
    let inFlight = false;
    let refreshQueued = false;
    let revision = 0;
    let unsupported = false;
    let failures = 0;
    let timer: number | undefined;
    async function load() {
      if (!client || unsupported || (room && room.state !== 'connected')) return;
      if (inFlight) {
        refreshQueued = true;
        return;
      }
      inFlight = true;
      window.clearTimeout(timer);
      const requestedRevision = revision;
      try {
        const bots = readBotListeners(await (channelId ? client.channelBotListeners(channelId) : client.myBotListening()));
        if (active && requestedRevision === revision) {
          failures = 0;
          setSnapshot({ ...loading, bots });
        }
      } catch (error) {
        if (active && requestedRevision === revision) {
          const status = (error as { status?: number }).status;
          unsupported = (!room && status === 404) || status === 501;
          failures++;
          if (room && !unsupported && failures === 1) {
            const reason = status ? `HTTP ${status}` : (error as { timeout?: boolean }).timeout ? 'timeout' :
              error instanceof TypeError ? 'network' : 'response';
            console.warn('[bot-listeners] Не удалось обновить список в голосовом канале:', reason);
          }
          const showError = !unsupported && (!room || failures >= 3);
          setSnapshot((prev) => ({ bots: prev.bots, failed: !unsupported, showError, unsupported }));
        }
      } finally {
        inFlight = false;
        if (active && refreshQueued && !failures) {
          refreshQueued = false;
          void load();
        } else if (active && room && !unsupported) {
          refreshQueued = false;
          const delay = failures ? Math.min(60_000, 3000 * 2 ** Math.min(failures - 1, 5)) : 12_000;
          timer = window.setTimeout(refresh, delay);
        }
      }
    }

    const refresh = () => void load();
    const backgroundRefresh = () => {
      if (!room || !failures) refresh();
    };
    const onChange = (event: Event) => {
      const { client: origin, accountId: subject, botId, allowed } = (event as CustomEvent<Change>).detail;
      if (origin !== client || subject !== accountId) return;
      if (allowed !== undefined) {
        revision++;
        setSnapshot((prev) => ({
          ...prev,
          bots: prev.bots?.map((bot) => bot.id === botId ? { ...bot, allowed } : bot) ?? null,
        }));
      }
      refresh();
    };
    retry.current = refresh;
    changes.addEventListener('change', onChange);
    window.addEventListener('focus', backgroundRefresh);
    room?.on(RoomEvent.ParticipantConnected, backgroundRefresh)
      .on(RoomEvent.ParticipantDisconnected, backgroundRefresh)
      .on(RoomEvent.Reconnected, refresh);
    refresh();
    return () => {
      active = false;
      window.clearTimeout(timer);
      changes.removeEventListener('change', onChange);
      window.removeEventListener('focus', backgroundRefresh);
      room?.off(RoomEvent.ParticipantConnected, backgroundRefresh)
        .off(RoomEvent.ParticipantDisconnected, backgroundRefresh)
        .off(RoomEvent.Reconnected, refresh);
    };
  }, [client, accountId, channelId, room]);

  return { ...snapshot, retry: () => retry.current() };
}

function publishChange(change: Change) {
  changes.dispatchEvent(new CustomEvent<Change>('change', { detail: change }));
}

function writeSnapshot({ client, accountId }: ListeningAccount) {
  return writes.get(client)?.get(accountId) ?? noWrites;
}

function useChoiceWrites(account: ListeningAccount) {
  return useSyncExternalStore(
    subscribeWrites,
    () => writeSnapshot(account),
  );
}

function subscribeWrites(listener: () => void) {
  changes.addEventListener('writes', listener);
  return () => changes.removeEventListener('writes', listener);
}

function updateWrite(account: ListeningAccount, botId: string, state?: ChoiceWrite) {
  const accounts = writes.get(account.client) ?? new Map();
  const next = new Map(writeSnapshot(account));
  if (state) next.set(botId, state);
  else next.delete(botId);
  if (next.size) accounts.set(account.accountId, next);
  else accounts.delete(account.accountId);
  writes.set(account.client, accounts);
  changes.dispatchEvent(new Event('writes'));
}

async function saveChoice(account: ListeningAccount, bot: BotListener, allowed: boolean) {
  const { client, accountId } = account;
  const previous = writeSnapshot(account).get(bot.id);
  if (previous && (previous !== 'revoke-unconfirmed' || allowed)) return;
  const revoking = !allowed && (bot.allowed === true || previous === 'revoke-unconfirmed');
  updateWrite(account, bot.id, revoking ? 'revoking' : allowed ? 'granting' : 'refusing');
  const noticeKey = JSON.stringify([accountId, bot.id]);
  const notices = revokeNotices.get(client) ?? new Map<string, number>();
  const oldNotice = notices.get(noticeKey);
  if (oldNotice !== undefined) {
    useToasts.getState().dismiss(oldNotice);
    notices.delete(noticeKey);
  }
  const controller = revoking ? new AbortController() : undefined;
  let timer: number | undefined;
  try {
    const request = client.setMyBotListening(bot.id, allowed, controller?.signal);
    const result = controller ? await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => {
          controller.abort();
          reject(new Error('Истёк срок подтверждения отзыва'));
        }, REVOKE_DEADLINE_MS);
      }),
    ]) : await request;
    if (result?.allowed !== allowed) throw new Error('Сервер не подтвердил выбор');
    publishChange({ client, accountId, botId: bot.id, allowed });
    updateWrite(account, bot.id);
  } catch (error) {
    if (revoking) {
      updateWrite(account, bot.id, 'revoke-unconfirmed');
      const { voice, leaveVoice } = useStore.getState();
      const sameVoice = voice?.botListeningProof && voice.selfId === accountId &&
        (voice.instanceId ? apiFor(voice.instanceId) : api) === client;
      if (sameVoice) leaveVoice();
      const notice = toast('error', `Не подтверждён отзыв доступа для «${bot.name}»`,
        sameVoice ? 'Голос отключён. Повторите отзыв, чтобы сохранить отказ на сервере.'
          : 'Повторите отзыв, чтобы сохранить отказ на сервере.',
        { sticky: true, action: { label: 'Повторить отзыв', onClick: () => {
          const instance = activeInstanceId();
          const active = instance ? apiFor(instance) : api;
          if (active === client && useStore.getState().user?.id === accountId) {
            void saveChoice(account, bot, false);
          } else {
            toast('warn', 'Откройте настройки той учётной записи, для которой нужно отозвать доступ');
          }
        } } });
      notices.set(noticeKey, notice);
      revokeNotices.set(client, notices);
    } else {
      updateWrite(account, bot.id);
      toastError(error, 'Не удалось сохранить доступ бота к микрофону');
    }
    publishChange({ client, accountId, botId: bot.id });
  } finally {
    window.clearTimeout(timer);
  }
}

function writingText(write?: ChoiceWrite) {
  if (write === 'revoking') return 'Отзыв доступа ожидает подтверждения';
  if (write === 'revoke-unconfirmed') return 'Сервер не подтвердил отзыв доступа';
  if (write === 'refusing') return 'Отказ ожидает подтверждения';
  if (write === 'granting') return 'Разрешение ожидает подтверждения';
  return undefined;
}

function choicesFor(allowed: BotListener['allowed'], write?: ChoiceWrite) {
  if (write === 'revoke-unconfirmed') return [{ label: 'Повторить отзыв доступа', allowed: false }];
  if (allowed === true) return [{ label: 'Отозвать доступ к микрофону', allowed: false }];
  const grant = { label: 'Да, разрешить доступ к микрофону', allowed: true };
  return allowed === false ? [grant] : [grant, { label: 'Не разрешать доступ к микрофону', allowed: false }];
}

function BotChoice({ bot, client, accountId, menu = false, requesting = false }: ListeningAccount & {
  bot: BotListener;
  menu?: boolean;
  requesting?: boolean;
}) {
  const account = { client, accountId };
  const write = useChoiceWrites(account).get(bot.id);
  const busy = !!write && write !== 'revoke-unconfirmed';
  const choices = choicesFor(bot.allowed, write);
  const status = writingText(write) ?? (bot.allowed === true ? 'Согласие сохранено'
    : bot.allowed === false ? 'Доступ к микрофону запрещён'
      : requesting ? 'Бот запрашивает доступ к микрофону' : 'Вы ещё не выбирали, разрешать ли доступ');
  if (menu) return choices.map(({ label, allowed }) => (
    <MenuItem key={label} icon="ear" label={label} sub={writingText(write)} disabled={busy}
      onClick={() => void saveChoice(account, bot, allowed)} />
  ));
  return (
    <div className="bot-listening-choice">
      <div className="bot-listening-bot">
        <Icon name="ear" size={16} />
        <strong>{bot.name}</strong>
      </div>
      <div className="muted" aria-live="polite">{status}</div>
      {bot.allowed === null && (
        <p>Если разрешить, бот сможет получать и записывать звук вашего микрофона в голосовых каналах, где ему выдан доступ.</p>
      )}
      <div className="bot-listening-actions">
        {choices.map(({ label, allowed }) => (
          <button key={label} type="button" disabled={busy} onClick={() => void saveChoice(account, bot, allowed)}>{label}</button>
        ))}
      </div>
    </div>
  );
}

export function BotListeningSettings() {
  const user = useStore((s) => s.user);
  const epoch = useStore((s) => s.instanceEpoch);
  if (!user || user.bot) return null;
  const instance = activeInstanceId();
  return <AccountListeningSettings key={`${epoch}:${user.id}`} accountId={user.id} client={instance ? apiFor(instance) : api} />;
}

function AccountListeningSettings({ client, accountId }: ListeningAccount) {
  const { bots, unsupported, failed, retry } = useListeningChoices(client, accountId);
  return (
    <section className="settings-pane">
      <div className="settings-group-label" id="set-g-bot-listening">Микрофон для ботов</div>
      {unsupported ? <p className="muted">Инстанс пока не поддерживает эти настройки.</p> : (
        <>
          <p className="muted">Выбор для каждого бота действует на всех серверах этого инстанса. Вы можете отозвать разрешение в любой момент.</p>
          {failed && <p role="status">Не удалось загрузить список. <button type="button" onClick={retry}>Повторить</button></p>}
          {!failed && bots === null && <p className="muted" role="status">Загрузка…</p>}
          {bots?.length === 0 && <p className="muted">Здесь появятся боты, для которых доступен выбор.</p>}
          {bots?.map((bot) => <BotChoice key={bot.id} bot={bot} client={client} accountId={accountId} />)}
        </>
      )}
    </section>
  );
}

export function BotListeningProfile({ botId, name, channelId, voiceParticipant, menu = false }: {
  botId: string;
  name: string;
  channelId?: string | null;
  voiceParticipant?: boolean;
  menu?: boolean;
}) {
  const user = useStore((s) => s.user);
  const epoch = useStore((s) => s.instanceEpoch);
  const voice = useStore((s) => s.voice);
  const active = activeInstanceId();
  const inVoiceRoom = voice && voiceParticipant && channelId === voice.channelId ? voice : null;
  const instance = inVoiceRoom ? inVoiceRoom.instanceId : active;
  const accountId = inVoiceRoom ? inVoiceRoom.selfId : user?.id;
  if (!user || user.bot || !accountId) return null;
  return (
    <ProfileListeningChoice key={`${epoch}:${instance}:${accountId}:${botId}:${channelId}`}
      botId={botId} name={name} channelId={channelId ?? undefined} accountId={accountId}
      client={instance ? apiFor(instance) : api} menu={menu} />
  );
}

function ProfileListeningChoice({ botId, name, channelId, client, accountId, menu }: ListeningAccount & {
  botId: string;
  name: string;
  channelId?: string;
  menu: boolean;
}) {
  const account = useListeningChoices(client, accountId);
  const requesting = useStore((s) => {
    const ears = s.voiceBotEars;
    return !!(ears && ears.channelId === channelId && ears.token === s.voice?.token &&
      s.voice.selfId === accountId && (s.voice.instanceId ? apiFor(s.voice.instanceId) : api) === client &&
      ears.labels.has(botId));
  });
  const bot = account.bots?.find((item) => item.id === botId) ??
    (account.bots ? { id: botId, name, allowed: null } : null);
  return bot ? <BotChoice bot={bot} client={client} accountId={accountId} menu={menu} requesting={requesting} /> : null;
}

export function VoiceBotListening({ client, accountId, channelId, room, participantSid, proof, voiceToken }: ListeningAccount & {
  channelId: string;
  room: Room;
  participantSid?: string;
  proof: string;
  voiceToken?: string;
}) {
  const { bots, failed, showError, retry } = useListeningChoices(participantSid ? client : null, accountId, channelId, room);
  const choiceWrites = useChoiceWrites({ client, accountId });
  const revokePending = [...choiceWrites.values()].some((write) => write === 'revoking' || write === 'revoke-unconfirmed');
  // Доказательство входа краткоживущее. Подтверждаем поддержку UI сразу после получения
  // списка, даже пустого. Личный выбор для каждого бота сервер проверяет отдельно.
  const canConfirm = !revokePending && !failed && bots !== null;
  const [confirmationError, setConfirmationError] = useState(false);
  const [confirmed, setConfirmed] = useState<{ participantSid: string; proof: string } | null>(null);
  const refreshedProof = useRef<string | null>(null);

  useEffect(() => {
    const body = listeningConfirmation(participantSid, proof);
    if (!body || !canConfirm || room.localParticipant.sid !== body.participantSid || room.state !== 'connected') return;
    if (confirmed?.proof === proof) {
      if (confirmed.participantSid === body.participantSid || refreshedProof.current === proof) return;
      // Сервер связывает доказательство с одним SID. Полное восстановление LiveKit требует нового билета.
      refreshedProof.current = proof;
      setConfirmationError(true);
      void useStore.getState().refreshVoiceToken();
      return;
    }

    const request = new AbortController();
    let retryTimer: number | undefined;
    const deadline = window.setTimeout(() => {
      setConfirmationError(true);
      request.abort();
    }, 5000);
    setConfirmationError(false);
    function confirm(retry: boolean) {
      if (!body || request.signal.aborted || room.localParticipant.sid !== body.participantSid || room.state !== 'connected') return;
      void client.confirmBotListening(channelId, body, request.signal).then(() => {
        window.clearTimeout(deadline);
        if (!request.signal.aborted) setConfirmed(body);
      }).catch((error: unknown) => {
        if (request.signal.aborted) return;
        if (retry && (error as { status?: number }).status === 409) {
          // Подключение уже видит клиент, но сервер LiveKit ещё может не считать его активным.
          retryTimer = window.setTimeout(() => confirm(false), 700);
          return;
        }
        window.clearTimeout(deadline);
        setConfirmationError(true);
      });
    }
    confirm(true);

    return () => {
      window.clearTimeout(deadline);
      window.clearTimeout(retryTimer);
      request.abort();
    };
  }, [canConfirm, channelId, client, confirmed, participantSid, proof, room]);

  const confirmedHere = confirmed?.proof === proof && confirmed.participantSid === participantSid;
  useEffect(() => {
    if (!voiceToken || !participantSid || failed || !bots?.length || useStore.getState().voice?.token !== voiceToken) return;
    const labels = new Map(bots.map((bot) => {
      const state = writingText(choiceWrites.get(bot.id)) ??
        (bot.allowed === null ? 'Ждёт согласия на доступ к моему микрофону'
          : bot.allowed === false ? 'В доступе к моему микрофону отказано'
            : confirmedHere ? 'Доступ к моему микрофону разрешён' : 'Доступ к моему микрофону для этого подключения не подтверждён');
      return [bot.id, `${bot.name}. ${state}`];
    }));
    const snapshot = { token: voiceToken, channelId, labels };
    useStore.setState({ voiceBotEars: snapshot });
    return () => {
      if (useStore.getState().voiceBotEars === snapshot) useStore.setState({ voiceBotEars: null });
    };
  }, [bots, channelId, choiceWrites, confirmedHere, failed, participantSid, voiceToken]);

  const requests = failed ? [] : bots?.filter((bot) => bot.allowed === null) ?? [];
  const needsReconnect = canConfirm && confirmationError && bots?.some((bot) => bot.allowed === true);
  if (!participantSid || (!requests.length && !showError && !needsReconnect)) return null;
  return createPortal(
    <section className="voice-bot-listening" aria-label="Доступ ботов к микрофону">
      {showError && <p role="status">Не удалось проверить доступ ботов к микрофону. <button type="button" onClick={retry}>Повторить</button></p>}
      {needsReconnect && (
        <p role="status">Сервер не подтвердил доступ ботов для этого подключения.{' '}
          <button type="button" onClick={() => void useStore.getState().refreshVoiceToken()}>Обновить голосовое подключение</button>
        </p>
      )}
      {requests.length > 0 && (
        <>
          <div className="bot-listening-bot" role="status">
            <Icon name="ear" size={18} />
            <strong>Боты запрашивают доступ к микрофону</strong>
          </div>
          {requests.map((bot) => <BotChoice key={bot.id} bot={bot} client={client} accountId={accountId} requesting />)}
        </>
      )}
    </section>,
    document.body,
  );
}
