import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api';
import { useDialogChrome } from '../dialogChrome';
import { isDesktop } from '../hotkeys';
import { Icon } from './Icon';
import './yearReviewDialog.css';

interface Props {
  serverId: string;
  media: boolean;
  onClose: () => void;
}

export function YearReviewDialog({ serverId, media, onClose }: Props) {
  const dialog = useDialogChrome<HTMLDialogElement>(onClose);
  const frame = useRef<HTMLIFrameElement>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [cardStatus, setCardStatus] = useState('');

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, [dialog]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const failed = () => { if (!signal.aborted) setFailed(true); };
    const screen = frame.current!;
    setCardStatus('');
    void Promise.all([api.yearReview(serverId, signal), import('../yearReview/runtime')])
      .then(([{ report }, viewer]) => {
        if (signal.aborted) return;
        viewer.mountReview(screen, {
          report, media, signal, failed, close: onClose, cardStatus: setCardStatus,
          webview2: isDesktop() && navigator.userAgent.includes('Windows'),
          load: (pack, request) => api.yearReviewAsset(serverId, pack, request),
        });
      }).catch(failed);
    return () => {
      controller.abort();
      screen.onload = null;
    };
  }, [serverId, media, onClose, attempt]);

  return createPortal(
    <dialog ref={dialog} className="year-review-dialog" aria-label="Итоги года" aria-modal="true" tabIndex={-1}
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <div className="year-review-bar">
        <span>Итоги года</span>
        <span role="status">{cardStatus || 'По сохранённым данным · Время по Москве'}</span>
        <button type="button" onClick={onClose} aria-label="Закрыть итоги года" title="Закрыть итоги года">
          <Icon name="close" size={20} />
        </button>
      </div>
      <div className="year-review-wait" role="status">
        {failed ? <>
          <span>Не удалось открыть итоги года</span>
          <button type="button" onClick={() => { setFailed(false); setAttempt((n) => n + 1); }}>Попробовать снова</button>
        </> : <span>Собираем бортовой журнал…</span>}
      </div>
      {!failed && <iframe ref={frame} key={attempt} title="Итоги года · Карта и личная история" />}
    </dialog>,
    document.body,
  );
}
