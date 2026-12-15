import type { Message } from '@gusvoice/shared';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useNameResolver } from '../memberName';
import { useStore } from '../store';
import { Avatar } from './Avatar';
import { Icon } from './Icon';
import { openServerHit } from './DmServerSearch';

function highlight(text: string, q: string) {
  if (!q) return text;
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <mark className="search-hit">{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

type SearchResults = { context: string; query: string; hits: Message[] };
let lastResults: SearchResults | undefined;

export function SearchModal({ serverId, onClose }: { serverId: string; onClose: () => void }) {
  const bootstrap = useStore((s) => s.bootstrap);
  const instanceEpoch = useStore((s) => s.instanceEpoch);
  const userId = useStore((s) => s.user?.id);
  const context = JSON.stringify([instanceEpoch, userId, serverId]);
  const nameOf = useNameResolver();
  const restored = useRef(userId && lastResults?.context === context ? lastResults : null);
  const [q, setQ] = useState(() => restored.current?.query ?? '');
  const [results, setResults] = useState(() => restored.current);
  const [loading, setLoading] = useState(false);
  const [opening, setOpening] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const [error, setError] = useState<string | null>(null);
  const query = q.trim();

  const channelName = (id: string) => bootstrap?.channels.find((c) => c.id === id)?.name ?? 'канал';

  useEffect(() => {
    if (restored.current?.query === query && restored.current.context === context) return;
    restored.current = null;
    setError(null);
    setResults(null);
    setLoading(query.length >= 2);
    if (query.length < 2) return;

    let current = true;
    const timer = setTimeout(async () => {
      try {
        const hits = await api.searchMessages(serverId, query);
        if (current) setResults({ context, query, hits });
      } catch (e) {
        if (current) setError((e as Error).message);
      } finally {
        if (current) setLoading(false);
      }
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query, serverId, context]);

  const hits = results?.context === context && results.query === query ? results.hits : null;

  function close() {
    active.current = false;
    onClose();
  }

  async function go(m: Message) {
    if (!results || opening) return;
    setOpening(true);
    lastResults = results;
    const opened = await openServerHit({ id: m.id, channelId: m.channelId, serverId, createdAt: m.createdAt }, () => active.current);
    if (!active.current) return;
    if (opened) close();
    else setOpening(false);
  }

  return (
    <div className="modal-overlay" onClick={close}>
      <div className="modal admin search-modal" onClick={(e) => e.stopPropagation()}>
        <div className="search-bar">
          <Icon name="search" size={18} />
          <input
            autoFocus
            value={q}
            readOnly={opening}
            placeholder="Поиск по сообщениям сервера…"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && close()}
          />
          <button type="button" className="icon-close" title="Закрыть" onClick={close}>
            <Icon name="close" size={18} />
          </button>
        </div>

        <div className="search-results">
          {error && <div className="error">{error}</div>}
          {loading && <div className="muted center">Ищу…</div>}
          {!loading && hits && hits.length === 0 && <div className="muted center">Ничего не найдено</div>}
          {!loading && !hits && query.length < 2 && (
            <div className="muted center">Введите минимум 2 символа</div>
          )}
          {opening && <div className="muted center" role="status">Открываю сообщение…</div>}
          {hits?.map((m) => (
            <button type="button" className="search-row" key={m.id} disabled={opening} onClick={() => void go(m)}>
              <Avatar url={m.author.avatarUrl} name={nameOf(m.author.id, m.author.displayName)} size={32} />
              <div className="search-body">
                <div className="search-meta">
                  <strong>{nameOf(m.author.id, m.author.displayName)}</strong>
                  <span className="muted">
                    #{channelName(m.channelId)} · {new Date(m.createdAt).toLocaleString('ru-RU', { day: 'numeric', month: 'short' })}
                  </span>
                </div>
                <div className="search-text">{highlight(m.content, q.trim())}</div>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
