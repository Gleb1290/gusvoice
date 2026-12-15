/**
 * Вкладки областей и «Серверы» в поиске из списка ЛС (G35, #211, признак `srvsearch1`). Правила (какие области видны) —
 * `dmListSearchRules.scopeView`; ответ — `GET /search/servers` (`serverSearch.ts` на бэкенде: те же права читать каналы, что у поиска по
 * одному серверу, только локальные серверы). Строка результата — как у «Сообщений» личных бесед (`DmMessageHits`): имя — «#канал · Сервер»,
 * сверху справа время, в превью «Автор: фрагмент» с подсветкой. Нажатие — открыть канал на этом сообщении (`openServerHit`).
 *
 * Источник поведения — Telegram Desktop `dialogs/ui/chat_search_in.cpp` (полоса вкладок под полем) и tweb `appSearchSuper.ts`.
 */
import { SERVER_SEARCH_MIN_CHARS, type ServerSearchHit } from '@gusvoice/shared';
import { useEffect, useRef, useState } from 'react';
import { api, type HistoryCursor } from '../api';
import { dmRowTime } from '../dmRowRules';
import { hitSnippet, MESSAGE_SEARCH_DELAY_MS, MESSAGE_SEARCH_PAGE, SEARCH_SCOPES, SERVER_HITS_IN_ALL, type SearchScope } from '../dmListSearchRules';
import { requestFeedJump } from '../feedJump';
import { subscribeToServer } from '../sockets';
import { useStore } from '../store';
import { toast, toastError } from '../toast';
import { Avatar } from './Avatar';

/** Полоса вкладок под полем. Мышь по ней не уводит фокус из поля (иначе панель закрылась бы раньше щелчка). */
export function DmSearchScopes({ scope, onScope }: { scope: SearchScope; onScope: (s: SearchScope) => void }) {
  return (
    <div className="dms-scopes" role="tablist" aria-label="Где искать" onMouseDown={(e) => e.preventDefault()}>
      {SEARCH_SCOPES.map((s) => (
        <button
          key={s.id}
          type="button"
          role="tab"
          aria-selected={s.id === scope}
          data-scope={s.id}
          className={s.id === scope ? 'dms-scope on' : 'dms-scope'}
          onClick={() => onScope(s.id)}
        >
          {s.label}
        </button>
      ))}
    </div>
  );
}

/** Строка найденного сообщения канала сервера: «#канал · Сервер», время, «Автор: фрагмент» (общая для «Серверов» и «Все»). */
export function ServerHitRow({ h, text, onOpen }: { h: ServerSearchHit; text: string; onOpen: (hit: ServerSearchHit) => void }) {
  const snip = hitSnippet(h.content, text);
  const when = dmRowTime(h.createdAt);
  return (
    <button type="button" className="dm-row dm-msg-hit" data-channel={h.channelId} onClick={() => onOpen(h)}>
      <span className="dm-ava">
        <Avatar name={h.authorName} url={h.authorAvatarUrl} size={40} />
      </span>
      <span className="dm-name">
        <span className="dm-name-text">
          #{h.channelName} · {h.serverName}
        </span>
      </span>
      <span className="dm-when">
        {when && (
          <time className="dm-time" dateTime={when.dateTime}>
            {when.label}
          </time>
        )}
      </span>
      <span className="dm-preview">
        <span className="dm-from">{h.authorName}: </span>
        {snip.pre}
        {snip.hit && <mark className="dm-hit">{snip.hit}</mark>}
        {snip.post}
      </span>
    </button>
  );
}

/** Сервер ответил 429 на частый поиск (`api.ts` кладёт код в `status` ошибки). */
export function isTooManyRequests(e: unknown): boolean {
  return (e as { status?: number } | null)?.status === 429;
}

/** Мягкий текст на 429: слова сервера («Слишком много попыток. Попробуйте через 1 мин.»), нет их — свои. */
export function limitedText(e: unknown): string {
  const m = e instanceof Error ? e.message.trim() : '';
  return m && !/^HTTP \d+$/.test(m) ? m : 'Слишком часто — попробуйте через минуту';
}

interface HitsState {
  status: 'idle' | 'loading' | 'done' | 'error' | 'limited';
  /** Текст при `limited` (ответ сервера на частый поиск, 429). */
  note?: string;
  hits: ServerSearchHit[];
  next: string | null;
  more: boolean;
}

export type ServerSearchSnapshot = HitsState;

const IDLE: HitsState = { status: 'idle', hits: [], next: null, more: false };

/** Фильтр ищет по выбранному серверу, включая совпадения вне общей страницы. */
async function searchOneServer(serverId: string, text: string): Promise<{ hits: ServerSearchHit[]; next: null }> {
  const [bootstrap, messages] = await Promise.all([api.getServer(serverId), api.searchMessages(serverId, text)]);
  const channels = new Map(bootstrap.channels.filter((c) => c.type === 'text' && c.serverId === serverId).map((c) => [c.id, c.name]));
  const hits = messages.flatMap((m) => {
    const channelName = channels.get(m.channelId);
    if (channelName === undefined) return [];
    return [{
      id: m.id,
      channelId: m.channelId,
      channelName,
      serverId,
      serverName: bootstrap.server.name,
      authorId: m.author.id,
      authorName: m.author.displayName,
      authorAvatarUrl: m.author.avatarUrl,
      content: m.content,
      createdAt: m.createdAt,
    }];
  });
  return { hits, next: null };
}

/**
 * «Сообщения серверов»: пауза набора, опоздавший ответ отбрасывается по номеру запроса. `full` — вкладка «Серверы» (страницы по
 * «Показать ещё»), иначе вкладка «Все»: несколько первых и «Показать все» (`onShowAll`). Пустой результат во вкладке «Все» ничего не рисует.
 */
export function ServerMessageHits({
  q,
  full,
  serverId,
  resume,
  onOpen,
  onShowAll,
}: {
  q: string;
  full: boolean;
  serverId?: string;
  resume?: ServerSearchSnapshot;
  onOpen: (hit: ServerSearchHit, snapshot: ServerSearchSnapshot) => void;
  onShowAll: () => void;
}) {
  const [st, setSt] = useState<HitsState>(() => resume ?? IDLE);
  const seq = useRef(0);
  const text = q.trim();
  const limit = full ? MESSAGE_SEARCH_PAGE : SERVER_HITS_IN_ALL;

  // Сервер ищет от `SERVER_SEARCH_MIN_CHARS` (3) знаков (решение владельца 08.10): короче не спрашиваем — вкладка «Серверы»
  // подсказывает «Введите от 3 символов», «Все» молчит. Вкладки и личные беседы — по-прежнему от 2.
  const short = [...text].length < SERVER_SEARCH_MIN_CHARS;
  const restored = useRef(resume ? { text, limit, serverId } : null);

  useEffect(() => {
    const saved = restored.current;
    if (saved && saved.text === text && saved.limit === limit && saved.serverId === serverId) return;
    restored.current = null;
    if (short) {
      seq.current += 1;
      setSt(IDLE);
      return;
    }
    const mine = ++seq.current;
    setSt({ ...IDLE, status: 'loading' });
    const t = window.setTimeout(() => {
      const search = serverId ? searchOneServer(serverId, text) : api.searchServers({ q: text, limit });
      search
        .then((r) => {
          if (seq.current === mine) setSt({ status: 'done', hits: r.hits, next: r.next, more: false });
        })
        .catch((e) => {
          if (seq.current !== mine) return;
          // 429 — не поломка, а «слишком часто» (решение 21, 08.10): мягкая строка с текстом сервера, не «не удалось».
          if (isTooManyRequests(e)) setSt({ status: 'limited', note: limitedText(e), hits: [], next: null, more: false });
          else setSt({ status: 'error', hits: [], next: null, more: false });
        });
    }, MESSAGE_SEARCH_DELAY_MS);
    return () => {
      seq.current += 1;
      window.clearTimeout(t);
    };
  }, [text, limit, serverId, short]);

  const loadMore = () => {
    if (!st.next || st.more || short) return;
    const mine = seq.current;
    const before = st.next;
    setSt((s) => ({ ...s, more: true }));
    api
      .searchServers({ q: text, before, limit })
      .then((r) => {
        if (seq.current === mine) setSt((s) => ({ status: 'done', hits: [...s.hits, ...r.hits], next: r.next, more: false }));
      })
      .catch((e) => {
        if (seq.current !== mine) return;
        setSt((s) => ({ ...s, more: false }));
        toastError(e, 'Не удалось загрузить ещё');
      });
  };

  if (short) {
    if (!full || text.length === 0) return null;
    return (
      <section className="dms-hits" aria-label="Сообщения серверов" data-testid="srv-search-hits">
        <div className="dm-empty dm-nores">Введите от {SERVER_SEARCH_MIN_CHARS} символов</div>
      </section>
    );
  }
  // Во вкладке «Все» пустое и сбойное не шумит: личные результаты — главное, серверы — добавка.
  if (!full && st.hits.length === 0) return null;
  return (
    <section className="dms-hits" aria-label="Сообщения серверов" data-testid="srv-search-hits">
      <div className="dms-head">
        <span>Серверы</span>
      </div>
      {st.hits.map((h) => (
        <ServerHitRow key={h.id} h={h} text={text} onOpen={(hit) => onOpen(hit, { ...st, more: false })} />
      ))}
      {full && st.status === 'loading' && st.hits.length === 0 && <div className="dm-empty dm-nores">Ищем…</div>}
      {full && st.status === 'limited' && <div className="dm-empty dm-nores">{st.note}</div>}
      {full && st.status === 'error' && <div className="dm-empty dm-nores">Не удалось поискать по серверам</div>}
      {full && st.status === 'done' && st.hits.length === 0 && <div className="dm-empty dm-nores">На серверах ничего не найдено</div>}
      {serverId && st.hits.length >= 25 && (
        <div className="dm-empty dm-nores">Показаны 25 последних совпадений</div>
      )}
      {full && st.next && (
        <button type="button" className="dms-more link" disabled={st.more} onClick={loadMore}>
          {st.more ? 'Загрузка…' : 'Показать ещё'}
        </button>
      )}
      {!full && (st.next || st.hits.length >= SERVER_HITS_IN_ALL) && (
        <button type="button" className="dms-more link" onClick={onShowAll}>
          Показать все на серверах
        </button>
      )}
    </section>
  );
}

/** История каналов отдаётся страницами от хвоста. Ограничиваем число запросов на один переход. */
const MAX_BACK_PAGES = 40;

type SearchTarget = Pick<ServerSearchHit, 'serverId' | 'channelId' | 'id' | 'createdAt'>;
let jumpRequest = 0;

/** Проверяем наличие по id в истории, даже если на клиенте осталось старое совпадение. */
async function checkHit(h: SearchTarget, isCurrent: () => boolean): Promise<'found' | 'missing' | 'unknown' | 'cancelled'> {
  const at = Date.parse(h.createdAt);
  // Сервер берёт время из beforeId, если такая строка существует. Иначе используется before.
  // Начинаем сразу за миллисекундой сообщения, чтобы не потерять совпадения на её границе.
  let cursor: HistoryCursor = { before: new Date(at + 1).toISOString(), beforeId: '-' };
  for (let i = 0; i < MAX_BACK_PAGES; i += 1) {
    const page = await api.listMessages(h.channelId, cursor);
    if (!isCurrent()) return 'cancelled';
    if (page.some((m) => m.id === h.id)) return 'found';
    const oldest = page[0];
    if (!oldest || Date.parse(oldest.createdAt) < at) return 'missing';
    if (oldest.id === cursor.beforeId) break;
    cursor = { before: oldest.createdAt, beforeId: oldest.id };
  }
  return 'unknown';
}

/** Общий переход для поиска на сервере и поиска из списка ЛС. */
export async function openServerHit(h: SearchTarget, canContinue: () => boolean = () => true): Promise<boolean> {
  const origin = useStore.getState();
  const request = ++jumpRequest;
  const isCurrent = () => {
    const s = useStore.getState();
    return canContinue() && request === jumpRequest && s.instanceEpoch === origin.instanceEpoch && s.user?.id === origin.user?.id;
  };
  const stillAtOrigin = () => {
    const s = useStore.getState();
    return isCurrent() && s.view === origin.view && s.currentServerId === origin.currentServerId &&
      s.currentChannelId === origin.currentChannelId && s.currentDmId === origin.currentDmId && s.mobilePane === origin.mobilePane;
  };
  const hasChannel = () => useStore.getState().bootstrap?.channels.some(
    (c) => c.serverId === h.serverId && c.id === h.channelId && c.type === 'text',
  );
  const noAccess = () => {
    toast('info', 'Канал больше недоступен');
    return false;
  };
  const missing = () => {
    toast('info', 'Сообщение удалено');
    return false;
  };

  let stillNavigating = stillAtOrigin;
  try {
    const existence = await checkHit(h, stillAtOrigin);
    if (!stillAtOrigin() || existence === 'cancelled') return false;
    if (existence === 'missing') return missing();
    if (existence === 'unknown') {
      toast('info', 'Не удалось подтвердить, что сообщение есть в истории');
      return false;
    }

    const serverChanged = origin.currentServerId !== h.serverId;
    stillNavigating = isCurrent;
    if (serverChanged) {
      await origin.openServer(h.serverId, h.channelId);
    } else {
      if (!hasChannel()) return noAccess();
      await origin.openChannel(h.channelId);
    }
    if (!isCurrent()) return false;
    const opened = useStore.getState();
    if (opened.currentServerId !== h.serverId) return false;
    if (!hasChannel()) return noAccess();
    if (opened.currentChannelId !== h.channelId || opened.mobilePane !== 'content' ||
      (opened.view !== 'server' && (serverChanged || opened.view !== origin.view))) return false;
    if (serverChanged) subscribeToServer(h.serverId);
    opened.setView('server');

    stillNavigating = () => {
      const s = useStore.getState();
      return isCurrent() && s.view === 'server' && s.currentServerId === h.serverId &&
        s.currentChannelId === h.channelId && s.mobilePane === 'content';
    };
    let more = true;
    const at = Date.parse(h.createdAt);
    for (let i = 0; i <= MAX_BACK_PAGES; i += 1) {
      if (!isCurrent()) return false;
      if (useStore.getState().currentServerId === h.serverId && !hasChannel()) return noAccess();
      if (!stillNavigating()) return false;
      const s = useStore.getState();
      const messages = s.messagesByChannel[h.channelId];
      if (!messages) {
        toast('error', 'Не удалось загрузить историю канала');
        return false;
      }
      if (messages.some((m) => m.id === h.id)) {
        requestFeedJump(h.channelId, h.id);
        return true;
      }
      if (!more || i === MAX_BACK_PAGES || (messages[0] && Date.parse(messages[0].createdAt) < at)) break;
      more = await s.loadOlderMessages(h.channelId);
    }
    const existenceAfterLoad = await checkHit(h, stillNavigating);
    if (!stillNavigating()) return false;
    if (existenceAfterLoad === 'missing') return missing();
    toast('info', 'Сообщение слишком глубоко в истории — пролистайте вверх');
    return true;
  } catch (e) {
    if (!stillNavigating()) return false;
    const status = (e as { status?: number } | null)?.status;
    if (status === 403 || status === 404) return noAccess();
    toastError(e, 'Не удалось открыть сообщение');
  }
  return false;
}
