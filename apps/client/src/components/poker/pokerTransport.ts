import { api } from '../../api';
import { newClientId } from '../../clientId';
import { useStore, voiceIsHere } from '../../store';
import type { LivePokerCommand, LivePokerPacket, LivePokerView } from './liveTable';

function seatedInVoice(serverId: string, channelId: string, userId: string | undefined) {
  const { user, voice, voiceState } = useStore.getState();
  return !!userId && user?.id === userId && voiceState === 'connected' && voiceIsHere(voice)
    && voice?.serverId === serverId && voice.channelId === channelId;
}

type Failure = { status?: number; switched?: boolean; reason?: string; userMessage?: string };

/** Ровно одна открытая сцена владеет этим соединением и персональной проекцией.
 * При действии отменяем устаревший GET. У потерянного POST остаётся тот же id и та же ревизия. */
export function pokerTransport(
  serverId: string,
  channelId: string,
  update: (view: LivePokerView) => void,
  disconnected: (reason: 'retrying' | 'voice' | 'session' | 'unavailable') => void,
) {
  const userId = useStore.getState().user?.id;
  let closed = false;
  let polling: AbortController | undefined;
  let sending: AbortController | undefined;
  let timer: number | undefined;
  let tableId = '';
  let rev = -1;
  let deadline = 0;
  let failures = 0;
  const available = () => seatedInVoice(serverId, channelId, userId);
  const close = () => {
    closed = true;
    window.clearTimeout(timer);
    polling?.abort();
    sending?.abort();
  };
  function revoke(error?: Failure) {
    if (closed) return;
    close();
    if (error?.reason === 'not_in_voice') disconnected('voice');
    else if (error?.switched || error?.status === 401) disconnected('session');
    else disconnected('unavailable');
  }
  function schedule(delay = 900) {
    if (closed) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(poll, delay);
  }
  function apply(next: LivePokerView) {
    if (closed) return;
    if (!available() || !next.tableId || (tableId && next.tableId !== tableId)) return revoke();
    if (next.rev < rev) return;
    failures = 0;
    tableId = next.tableId;
    rev = next.rev;
    const localDeadline = next.deadline == null ? null : Date.now() + next.deadline - next.serverNow;
    deadline = localDeadline ?? 0;
    update({ ...next, deadline: localDeadline });
  }
  function lostAccess(error: Failure) {
    return !available() || error.switched || error.status === 401 || error.status === 403 || error.status === 404
      || error.reason === 'not_in_voice' || error.reason === 'games-off';
  }
  function offline() {
    disconnected('retrying');
    schedule(Math.min(5000, 900 * ++failures));
  }
  async function poll() {
    if (closed || sending || polling) return;
    if (!available()) return revoke();
    const read = new AbortController();
    polling = read;
    const timeout = window.setTimeout(() => read.abort(), 4500);
    try {
      const view = await api.getPoker(serverId, channelId, read.signal);
      if (closed || polling !== read) return;
      apply(view);
      schedule();
    } catch (e) {
      if (closed || polling !== read) return;
      if (lostAccess(e as Failure)) return revoke(e as Failure);
      offline();
    } finally {
      if (polling === read) polling = undefined;
      window.clearTimeout(timeout);
    }
  }

  async function send(command: LivePokerCommand) {
    if (closed || !available()) return revoke();
    if (sending || command.rev !== rev || !tableId) throw new Error('Восстанавливаем состояние стола.');
    const packet: LivePokerPacket = { ...command, tableId, id: newClientId() };
    window.clearTimeout(timer);
    polling?.abort();
    polling = undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      const write = new AbortController();
      sending = write;
      const timeout = window.setTimeout(() => write.abort(), 4000);
      try {
        const view = await api.pokerCommand(serverId, channelId, packet, write.signal);
        if (closed) return;
        apply(view);
        schedule();
        return;
      } catch (e) {
        if (closed) return;
        const err = e as Failure;
        if (lostAccess(err)) return revoke(err);
        if (err.status && err.status < 500) {
          schedule(0);
          throw new Error(err.userMessage || 'Действие отклонено. Проверьте сумму и очередь хода.');
        }
        // Фактический результат определит сервер. Повтор после истечения хода не нужен.
        if (attempt || (command.action === 'move' && Date.now() >= deadline)) return offline();
      } finally {
        sending = undefined;
        window.clearTimeout(timeout);
      }
    }
  }
  void poll();
  return { send, close };
}
