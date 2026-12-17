import { toast, updateToast, useToasts, type ToastType } from './toast';

/** Одна карточка на запрос. Закрытие скрывает ход, но не отменяет запись. */
export function beginDownloadNotice(name: string, title = 'Скачиваем файл…') {
  const id = toast('info', title, name, { sticky: true, percent: null, download: true });
  let active = true;
  let percent: number | null = null;
  return {
    progress(loaded: number, total: number) {
      const next = total > 0 ? Math.max(0, Math.min(100, Math.floor(100 * loaded / total))) : null;
      if (!active || next === percent) return;
      percent = next;
      updateToast(id, { percent });
    },
    stage(label: string) {
      if (!active) return;
      percent = null;
      updateToast(id, { title: label, percent });
    },
    finish(label: string, type: ToastType = 'info') {
      if (!active) return;
      active = false;
      updateToast(id, { type, title: label, sticky: false, percent: undefined });
    },
    dismiss() {
      if (!active) return;
      active = false;
      useToasts.getState().dismiss(id);
    },
  };
}
