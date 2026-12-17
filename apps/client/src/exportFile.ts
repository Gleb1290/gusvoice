import { beginNativeSave, finishNativeSave } from './downloadList';
import { isAndroid, isDesktop } from './hotkeys';
import { canSaveFileNative, saveFileNative } from './nativeMedia';
import { downloadNotice, toast } from './toast';

type ExportResult =
  | { kind: 'browser' | 'cancelled' | 'timeout' | 'failed' }
  | { kind: 'saved'; path?: string };

/** У экспорта нет записи в истории вложений. На Windows URL нужен до ответа оболочки,
 * в том числе если пользователь надолго оставил диалог выбора папки открытым. */
export function sendExport(blob: Blob, name: string, windows: boolean, stage: (label: string) => void): Promise<ExportResult> {
  return new Promise((resolve, reject) => {
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = name;
    if (windows) {
      beginNativeSave(null, url, (phase, path) => {
        if (phase === 'folder') stage('Выберите папку для загрузок');
        else if (phase === 'writing') stage('Сохраняем файл…');
        else if (phase === 'saved') resolve({ kind: phase, path });
        else resolve({ kind: phase });
      });
    }
    try {
      document.body.append(link);
      link.click();
      if (!windows) resolve({ kind: 'browser' });
    } catch (error) {
      reject(error);
      if (windows) finishNativeSave(url);
    } finally {
      link.remove();
      if (!windows) setTimeout(() => URL.revokeObjectURL(url), 30_000);
    }
  });
}

export async function saveTextExport(blob: Blob, name: string) {
  const notice = downloadNotice?.(name, 'Сохраняем файл…');
  try {
    if (canSaveFileNative()) {
      await saveFileNative(blob, name, blob.type.split(';')[0]);
      toast('success', 'Сохранено в «Загрузки»', name);
      return;
    }
    if (isAndroid()) throw new Error('Android file bridge unavailable');
    const result = await sendExport(blob, name, isDesktop() && navigator.userAgent.includes('Windows'), (text) => notice?.stage(text));
    if (result.kind === 'browser') notice?.finish('Файл передан браузеру');
    if (result.kind === 'timeout') notice?.finish('Не удалось подтвердить сохранение', 'warn');
    // Остальные исходы сообщает обработчик системных событий Windows.
  } finally {
    notice?.dismiss();
  }
}
