import type { FeedPlace } from './feedWindowRules';
import { HISTORY_PAGE } from './historyPage';

type ChannelPlace = FeedPlace & { createdAt: string };
type Draft = { text: string; replyToId: string | null; files: File[] };
type Row = { id: string; createdAt: string };

// Только на время жизни клиента. Держим исходные File, без копий, ссылок на загрузку и содержимого чужих сообщений.
// После выхода старая лента может успеть выполнить cleanup. Она держит старый объект, а не ключ для записи в новый.
const channels = new Map<string, ChannelNavigation>();

export class ChannelNavigation {
  draft?: Draft;
  place: ChannelPlace | null = null;
  private closed = false;

  readonly owners = new Set<string>();

  constructor(readonly key: string, readonly owner: string, readonly serverId: string, readonly channelId: string) {
    this.owners.add(owner);
  }

  saveDraft(text: string, replyToId: string | null, files: File[]): void {
    if (this.closed) return;
    this.draft = text || replyToId || files.length ? { text, replyToId, files } : undefined;
  }

  remember(place: FeedPlace | null, messages: readonly Row[]): void {
    if (this.closed) return;
    if (!place) this.place = null;
    else {
      const row = messages.find((m) => m.id === place.messageId);
      if (row) this.place = { ...place, createdAt: row.createdAt };
    }
  }

  close(): void {
    this.closed = true;
    this.place = null;
    this.draft = undefined;
    if (channels.get(this.key) === this) channels.delete(this.key);
  }
}

/** Вызывать после подтверждения видимости текстового канала текущим хостом. owner = convCacheKey(хост, apiUrl, пользователь). */
export function channelNavigation(owner: string, serverId: string, channelId: string, participant?: string): ChannelNavigation {
  const key = JSON.stringify([participant ?? owner, serverId, channelId]);
  const known = channels.get(key);
  if (known) {
    known.owners.add(owner);
    return known;
  }
  const created = new ChannelNavigation(key, owner, serverId, channelId);
  channels.set(key, created);
  return created;
}

export function clearChannelNavigation(owner: string, serverId?: string, channelId?: string): void {
  for (const entry of channels.values()) {
    if (entry.owners.has(owner) && (serverId === undefined || entry.serverId === serverId) &&
        (channelId === undefined || entry.channelId === channelId)) entry.close();
  }
}

export function pruneChannelNavigation(owner: string, serverId: string, visibleTextIds: ReadonlySet<string>): void {
  for (const entry of channels.values()) {
    if (entry.owners.has(owner) && entry.serverId === serverId && !visibleTextIds.has(entry.channelId)) entry.close();
  }
}

/** После смены хоста приходит только последняя страница. За более старой идём до времени якоря,
 * с тем же пределом, что у поиска по серверам. Удалённая строка не должна раскручивать историю до самого начала. */
export function channelPlaceStep(place: ChannelPlace, messages: readonly Row[], pages: number): 'restore' | 'older' | 'end' {
  if (messages.some((m) => m.id === place.messageId)) return 'restore';
  return pages < 40 && messages.length >= HISTORY_PAGE && Date.parse(messages[0].createdAt) >= Date.parse(place.createdAt)
    ? 'older' : 'end';
}
