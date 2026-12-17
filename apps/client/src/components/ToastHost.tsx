import { useEffect } from 'react';
import { attachDownloadNotices, type Toast, type ToastType, useToasts } from '../toast';
import { beginDownloadNotice } from '../downloadFeedback';
import { Icon, type IconName } from './Icon';

const TYPE_ICON: Record<ToastType, IconName> = {
  success: 'check',
  warn: 'bell',
  info: 'signal',
  error: 'close',
};

const DISMISS_MS = 3800;
/** Тост с кнопкой висит дольше: успеть нажать «Отмена» (Telegram Android `UndoView` — пять секунд). */
const DISMISS_ACTION_MS = 5000;

function ToastCard({ id, type, title, subtitle, sticky, action, durationMs, percent, download }: Toast) {
  const dismiss = useToasts((s) => s.dismiss);
  useEffect(() => {
    if (sticky) return; // sticky toasts persist until the user clicks ✕
    const t = setTimeout(() => dismiss(id), durationMs ?? (action ? DISMISS_ACTION_MS : DISMISS_MS));
    return () => clearTimeout(t);
  }, [id, dismiss, sticky, durationMs, action]);

  return (
    <div className={`toast ${type}${download ? ' toast-download' : ''}`} role="status">
      <span className="toast-bar" />
      <span className="toast-ic">
        <Icon name={download && type === 'info' ? 'download' : TYPE_ICON[type]} size={16} />
      </span>
      <div className="toast-text">
        <div className="toast-title">{title}{percent != null && <span className="toast-percent" aria-hidden="true">{percent}%</span>}</div>
        {subtitle ? <div className="toast-sub" title={subtitle}>{subtitle}</div> : null}
        {percent !== undefined && (
          <div className="toast-track" aria-hidden="true">
            <span className={percent === null ? 'moving' : undefined} style={percent === null ? undefined : { width: percent + '%' }} />
          </div>
        )}
      </div>
      {action && (
        <button
          type="button"
          className="toast-act"
          onClick={() => {
            dismiss(id);
            action.onClick();
          }}
        >
          {action.label}
        </button>
      )}
      <button type="button" className="toast-x" title="Закрыть" aria-label="Закрыть уведомление" onClick={() => dismiss(id)}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

/** Bottom-right toast stack. Mounted once near the app root. */
export function ToastHost() {
  useEffect(() => attachDownloadNotices(beginDownloadNotice), []);
  const toasts = useToasts((s) => s.toasts);
  if (toasts.length === 0) return null;
  return (
    <div className="toast-stack">
      {toasts.map((t) => (
        <ToastCard key={t.id} {...t} />
      ))}
    </div>
  );
}
