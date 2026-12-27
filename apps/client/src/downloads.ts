/**
 * Desktop downloads: where files go, and what the user sees when they land.
 *
 * Chat attachments are plain links to the backend's force-download endpoint (Content-Disposition:
 * attachment). In the browser that's fine — the browser picks a folder, shows its own download UI and
 * lets you change the destination. Inside the Tauri desktop app WebView2 swallows all of it: the file
 * lands in Загрузки with NO shelf, NO "saved" hint, nothing at all on failure, and no way to choose
 * anywhere else, so a download is indistinguishable from a dead button.
 *
 * The shell (wire_download_notifications in lib.rs) mirrors WebView2's download lifecycle into events
 * and routes the destination:
 *   • ask each time  → one native picker per operation, without changing the saved folder
 *   • folder known   → the shell redirects the file there and we toast the result
 *   • folder unknown → the shell CANCELS the download and emits `gv-download-need-dir`; we open the OS
 *                      folder picker and re-issue the request once the user has chosen
 * The client owns the persisted folder (localStorage); the shell keeps a mirror of it only so its
 * DownloadStarting handler — which must answer synchronously — can read it without calling into JS.
 * Self-gates to desktop: on web every function here is a no-op and the browser keeps doing its thing.
 */
import { onDownloadEvents, pickFolder, setNativeDownloadDir, type DownloadAsk } from './desktopWindow';
import { finishNativeSave, nativeSaveAcknowledged, noteSavedFile, waitForNativeSave } from './downloadList';
import { showInFolder } from './pcDownloads';
import { toast } from './toast';

const DIR_KEY = 'gv_download_dir';
const ASK_EACH_KEY = 'gv_download_ask_each';

export function askEachDownload(): boolean {
  return localStorage.getItem(ASK_EACH_KEY) === '1';
}

/** Leave the automatic folder intact so turning the prompt off restores it. */
export async function setAskEachDownload(on: boolean): Promise<boolean> {
  const dir = getDownloadDir();
  if (!await setNativeDownloadDir(dir, on)) return false;
  try {
    if (on) localStorage.setItem(ASK_EACH_KEY, '1');
    else localStorage.removeItem(ASK_EACH_KEY);
    return true;
  } catch {
    await setNativeDownloadDir(dir, !on);
    return false;
  }
}

/** The chosen downloads folder, or null = not chosen yet (the next download will ask). */
export function getDownloadDir(): string | null {
  return localStorage.getItem(DIR_KEY) || null;
}

/** Persist the folder and mirror it into the shell. null clears it (back to "ask me"). */
export function setDownloadDir(dir: string | null): void {
  if (dir) localStorage.setItem(DIR_KEY, dir);
  else localStorage.removeItem(DIR_KEY);
  void setNativeDownloadDir(dir, askEachDownload());
}

/** Open the OS folder picker and remember the choice. Returns the folder, or null if cancelled. */
export async function chooseDownloadDir(): Promise<string | null> {
  const dir = await pickFolder('Куда сохранять файлы из GusVoice', getDownloadDir());
  if (dir) setDownloadDir(dir);
  return dir;
}

/**
 * Re-issue a download the shell cancelled for lack of a folder. A fresh <a> click is the same path the
 * attachment button takes, so WebView2 raises DownloadStarting again — this time with a folder to use.
 * (`download` is ignored cross-origin; the endpoint's Content-Disposition is what makes it a download.)
 */
function reissue(url: string, name: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

let asking = false;
const queued: DownloadAsk[] = [];

/** One picker for a burst of downloads: everything asked while the dialog is open replays after it. */
async function handleNeedDir(ask: DownloadAsk): Promise<void> {
  if (!ask.url) {
    toast('error', 'Не удалось скачать файл', ask.name);
    return;
  }
  nativeSaveAcknowledged(ask.url, 'folder');
  queued.push(ask);
  if (asking) return;
  asking = true;
  try {
    // Only explain when the folder USED to work — a picker appearing mid-download would be baffling
    // otherwise. The first-time case needs no toast: the dialog's own title says what it's for.
    if (ask.lost) {
      toast('warn', 'Папка для загрузок недоступна', `${getDownloadDir() ?? ''} — выберите другую`);
    }
    const dir = await chooseDownloadDir();
    const batch = queued.splice(0);
    if (!dir) {
      batch.forEach((q) => finishNativeSave(q.url, 'cancelled'));
      const what = batch.length > 1 ? `${batch.length} файл(ов)` : (batch[0]?.name ?? '');
      toast('info', 'Скачивание отменено', `${what} — папка для загрузок не выбрана`, { download: true });
      return;
    }
    toast('success', 'Папка для загрузок выбрана', `${dir} · изменить — Настройки → Приложения → Загрузки`);
    batch.forEach((q) => {
      waitForNativeSave(q.url);
      try {
        reissue(q.url, q.name);
      } catch {
        finishNativeSave(q.url);
        toast('error', 'Не удалось сохранить файл', q.name);
      }
    });
  } catch {
    queued.splice(0).forEach((q) => finishNativeSave(q.url));
    toast('error', 'Не удалось выбрать папку для загрузок');
  } finally {
    asking = false;
  }
}

let started = false;

/** Idempotent: safe to call on every mount (App.tsx boot effect). */
export function initDownloads(): void {
  if (started) return;
  started = true;
  // Hand the shell the folder we already know about — it starts every run with none.
  void setNativeDownloadDir(getDownloadDir(), askEachDownload());
  onDownloadEvents({
    // The shell holds this operation until its own picker completes. No replay or timeout.
    choosing: (d) => nativeSaveAcknowledged(d.url, 'folder'),
    cancelled: (d) => {
      finishNativeSave(d.url, 'cancelled');
      toast('info', 'Скачивание отменено', d.name, { download: true });
    },
    // Only the terminal states are toasted. A started save owns its blob until completion.
    started: (d) => nativeSaveAcknowledged(d.url),
    // «Показать в папке» (G59, tdesktop `_saveMsg` → `File::ShowInFolder`): оболочка сообщила путь — запоминаем (для пунктов меню и
    // «Загрузок») и даём ссылку в тосте.
    done: (d) => {
      if (d.path) noteSavedFile({ url: d.url, path: d.path });
      finishNativeSave(d.url, 'saved', d.path);
      toast('success', 'Файл скачан', d.dir ? `${d.name} → ${d.dir}` : d.name, d.path ? { download: true, action: { label: 'Показать в папке', onClick: () => showInFolder(d.path) } } : undefined);
    },
    failed: (d) => {
      finishNativeSave(d.url);
      toast('error', 'Не удалось скачать файл', `${d.name} — загрузка прервана`);
    },
    needDir: (a) => void handleNeedDir(a),
  });
}
