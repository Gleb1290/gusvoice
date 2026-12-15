import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Icon } from './Icon';
import { YearReviewDialog } from './YearReviewDialog';
import './yearReviewEntry.css';

export function YearReviewEntry({ serverId }: { serverId: string }) {
  const [access, setAccess] = useState<{ media: boolean } | null>(null);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    // MainLayout пересоздаёт панель при смене инстанса, ChannelSidebar — вход при смене
    // человека или сервера. Выбор канала не должен перезапускать проверку или просмотр.
    let serial = 0;
    let lastCheck = 0;
    const check = async () => {
      const current = ++serial;
      lastCheck = Date.now();
      try {
        const status = await api.yearReviewStatus(serverId);
        if (current !== serial) return;
        if (status?.enabled === true) {
          setAccess({ media: status.media === true });
          return;
        }
      } catch (error) {
        // Старый API (404) и потеря доступа скрывают вход. Краткий обрыв сети при
        // возврате фокуса не должен прерывать уже загруженную историю.
        const code = (error as { status?: number } | null)?.status;
        if (current !== serial || (code !== 401 && code !== 403 && code !== 404)) return;
      }
      setAccess(null);
      setOpen(false);
    };
    const onFocus = () => {
      if (Date.now() - lastCheck >= 60_000) void check();
    };
    void check();
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', check);
    window.addEventListener('gv-year-review-changed', check);
    return () => {
      serial++;
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', check);
      window.removeEventListener('gv-year-review-changed', check);
    };
  }, [serverId]);

  if (!access) return null;
  return (
    <>
      <button ref={trigger} type="button" className="year-review-entry" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <svg className="gv-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24"
          fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 1v4m0 14v4M1 12h4m14 0h4M17 7l-3 7-7 3 3-7Z" />
          <path d="M17 7l-3 7-4-4Z" fill="currentColor" stroke="none" />
        </svg>
        <span>Итоги года</span>
        <Icon name="chevron-right" size={16} />
      </button>
      {open && <YearReviewDialog serverId={serverId} media={access.media} onClose={close} />}
    </>
  );
}
