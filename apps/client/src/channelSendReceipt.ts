import type { Message } from '@gusvoice/shared';

type Receipt = Pick<Message, 'id' | 'channelId' | 'clientId'> & { author: { id: string } };
type Attempt = { channelId: string; authorId: string; clientId: string };

function uncertain(err: unknown): boolean {
  const failure = err as { status?: number; timeout?: boolean } | null;
  return err instanceof TypeError || !!failure?.timeout || failure?.status === 408 || (failure?.status ?? 0) >= 500;
}

/**
 * Ответ POST может потеряться после записи в БД. Никаких повторных отправок:
 * читаем только своё сообщение по ключу. Старый хост проигнорирует фильтр,
 * поэтому и у единственной строки из истории обязательно проверяем ключ.
 */
export async function sendChannelText<T extends Receipt>(
  attempt: Attempt,
  post: () => Promise<T>,
  lookup: () => Promise<T[]>,
  current: () => boolean,
  pause: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<T> {
  const mine = (m: T) => !!m?.id && m.channelId === attempt.channelId && m.author?.id === attempt.authorId;
  try {
    const sent = await post();
    // Потеря тела после получения заголовков тоже оставляет исход отправки неизвестным.
    if (!mine(sent)) throw new TypeError('Не удалось подтвердить отправку');
    return sent;
  } catch (failure) {
    if (!uncertain(failure)) throw failure;
    for (const delay of [250, 950]) {
      if (!current()) break;
      await pause(delay);
      if (!current()) break;
      try {
        const rows = await lookup();
        if (!current()) break;
        if (!rows.length) continue;
        const row = rows[0];
        if (rows.length === 1 && mine(row) && row.clientId === attempt.clientId) return row;
        break;
      } catch (e) {
        if (!uncertain(e)) break;
      }
    }
    throw failure;
  }
}
