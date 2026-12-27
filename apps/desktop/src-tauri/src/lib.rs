// WebView2 denies getUserMedia (mic/camera) by default — it only prompts/denies unless the host
// grants the PermissionRequested. We add our own handler that allows microphone + camera for the
// app's own content. Without this, voice/video is dead in the Windows desktop build.
// Clipboard read is granted here too (30.10.2026, v0.9.55): wry auto-grants it only when the window's
// `clipboard` attribute is set, and after the Tauri 2.12 / wry 0.57 upgrade users got WebView2's
// «Сайт http://tauri.localhost хочет просматривать буфер обмена» prompt on paste.
#[cfg(target_os = "windows")]
fn grant_media_permissions(window: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_KIND_CAMERA,
        COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ, COREWEBVIEW2_PERMISSION_KIND_MICROPHONE,
        COREWEBVIEW2_PERMISSION_STATE_ALLOW,
    };
    use webview2_com::PermissionRequestedEventHandler;

    let _ = window.with_webview(|webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else {
            return;
        };
        let mut token = Default::default();
        let _ = core.add_PermissionRequested(
            &PermissionRequestedEventHandler::create(Box::new(|_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
                args.PermissionKind(&mut kind)?;
                if kind == COREWEBVIEW2_PERMISSION_KIND_MICROPHONE
                    || kind == COREWEBVIEW2_PERMISSION_KIND_CAMERA
                    || kind == COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ
                {
                    args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)?;
                }
                Ok(())
            })),
            &mut token,
        );
    });
}

// Suppress WebView2's default screen-capture UI (the "tauri.localhost is sharing your screen" bar +
// permission prompt). ScreenCaptureStarting is on ICoreWebView2_27; on older runtimes the cast fails and
// we just leave the default UI. SetHandled(true)+SetCancel(false) = allow capture without the default UI.
#[cfg(target_os = "windows")]
fn suppress_screen_capture_ui(window: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_27;
    use webview2_com::ScreenCaptureStartingEventHandler;
    use windows::core::Interface;

    let _ = window.with_webview(|webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else {
            return;
        };
        let Ok(core26) = core.cast::<ICoreWebView2_27>() else {
            return; // WebView2 runtime too old for ScreenCaptureStarting — keep the default UI
        };
        let mut token = 0i64;
        let _ = core26.add_ScreenCaptureStarting(
            &ScreenCaptureStartingEventHandler::create(Box::new(|_sender, args| {
                if let Some(args) = args {
                    args.SetCancel(false)?;
                    args.SetHandled(true)?;
                }
                Ok(())
            })),
            &mut token,
        );
    });
}

// Отключить БРАУЗЕРНЫЙ СЛОЙ WebView2: родное контекстное меню и горячие клавиши браузера.
//
// Мы гасили их из JS — по одному месту и по одному сочетанию: сначала «Печать» в меню, потом Ctrl+P,
// потом Ctrl+J (загрузки), потом меню на ползунке громкости. Это игра в догонялки: у Edge свои
// панели (коллекции, избранное, чтение вслух, «Отправить вкладку на устройства»), их список
// меняется с версией рантайма, и следующий тестер найдёт очередную дырку.
//
// Здесь канал закрывается целиком и один раз: `AreDefaultContextMenusEnabled(false)` убирает родное
// меню, `AreBrowserAcceleratorKeysEnabled(false)` — весь пакет Ctrl+P/S/O/J/H/D/F1/… . Наши
// собственные сочетания это НЕ трогает: `keydown` до страницы доходит как обычно, отключены только
// действия самого браузера. Ctrl+C/V/X/A и F12 (devtools) продолжают работать — они не браузерные
// акселераторы, а правка и отладка.
//
// Настройки живут на ICoreWebView2Settings (контекстное меню) и ...Settings3 (акселераторы) — на
// древнем рантайме каст не удастся, и мы просто остаёмся на JS-подстраховке, как и раньше.
#[cfg(target_os = "windows")]
fn disable_browser_chrome(window: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
    use windows::core::Interface;

    let _ = window.with_webview(|webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else {
            return;
        };
        let Ok(settings) = core.Settings() else {
            return;
        };
        // Родное меню по правому клику («Печать», «Сохранить как», «Отправить вкладку», «Проверить»).
        let _ = settings.SetAreDefaultContextMenusEnabled(false);
        // Горячие клавиши браузера целиком: печать, сохранение, загрузки, история, закладки, F1…
        if let Ok(s3) = settings.cast::<ICoreWebView2Settings3>() {
            let _ = s3.SetAreBrowserAcceleratorKeysEnabled(false);
        }
    });
}

/// What the client needs to toast a download: the file, and the folder it landed in.
#[cfg(target_os = "windows")]
#[derive(Clone, serde::Serialize)]
struct DownloadInfo {
    name: String,
    dir: String,
    path: String,
    /// Откуда качали (`blob:` страницы или ссылка выдачи) — по ней клиент находит свою запись в «Загрузках» и ведёт
    /// «Показать в папке». Добавлено позже остальных полей: старый клиент его игнорирует. Пусто, если WebView2 не отдал.
    url: String,
}

/// Файлы, которые это приложение само сохранило на диск (путь из `gv-download-done`). «Показать в папке»
/// (`gv_show_in_folder`) открывает ТОЛЬКО их: страница не может заставить оболочку показать произвольный путь.
/// Живёт до выхода из приложения, последние `SAVED_FILES_MAX`.
#[cfg(target_os = "windows")]
static SAVED_FILES: std::sync::Mutex<Vec<std::path::PathBuf>> = std::sync::Mutex::new(Vec::new());
#[cfg(target_os = "windows")]
const SAVED_FILES_MAX: usize = 500;

#[cfg(target_os = "windows")]
mod download_prompt;
#[cfg(target_os = "windows")]
mod downloaded_files;

#[cfg(target_os = "windows")]
fn remember_saved(path: &str) {
    if let Ok(mut g) = SAVED_FILES.lock() {
        let p = std::path::PathBuf::from(path);
        g.retain(|x| *x != p);
        g.push(p);
        let over = g.len().saturating_sub(SAVED_FILES_MAX);
        if over > 0 {
            g.drain(..over);
        }
    }
}

/// «Показать в папке» (tdesktop `File::ShowInFolder`, `core/file_utilities.cpp`): Проводник с выделенным файлом. Путь —
/// только из списка сохранённых этим приложением (`SAVED_FILES`). Файл уже убрали — открываем его папку, если она на месте.
#[tauri::command]
fn gv_show_in_folder(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let wanted = std::path::PathBuf::from(&path);
        let known = SAVED_FILES
            .lock()
            .map(|g| g.iter().any(|p| *p == wanted))
            .unwrap_or(false);
        if !known {
            return Err("файл не из сохранённых этим приложением".into());
        }
        // Проводник читает путь после запятой сам; кавычка в пути Windows невозможна, но не полагаемся на это.
        if path.contains('"') {
            return Err("недопустимый путь".into());
        }
        let win = path.replace('/', "\\");
        let mut cmd = std::process::Command::new("explorer.exe");
        if wanted.exists() {
            cmd.raw_arg(format!("/select,\"{win}\""));
        } else {
            match wanted.parent() {
                Some(dir) if dir.exists() => {
                    cmd.raw_arg(format!("\"{}\"", dir.to_string_lossy().replace('/', "\\")));
                }
                _ => return Err("файл и папка уже недоступны".into()),
            }
        }
        // Код возврата explorer.exe бывает 1 и при успехе — его не ждём.
        cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = path;
        Err("gv_show_in_folder is Windows-only".into())
    }
}

/// Emitted instead of downloading when we have nowhere to put the file. The client picks a folder and
/// re-issues the request by `url` (see downloads.ts).
#[cfg(target_os = "windows")]
#[derive(Clone, serde::Serialize)]
struct DownloadAsk {
    url: String,
    name: String,
    /// true = a folder WAS configured but is gone or unwritable now (USB pulled, network share down),
    /// so the client can say so instead of asking as if for the first time.
    lost: bool,
}

/// Mirrored from localStorage. A per-file answer never changes this preference.
#[cfg(target_os = "windows")]
#[derive(Clone)]
enum DownloadDestination {
    Automatic(Option<std::path::PathBuf>),
    AskEach,
}

#[cfg(target_os = "windows")]
static DOWNLOAD_DIR: std::sync::Mutex<DownloadDestination> =
    std::sync::Mutex::new(DownloadDestination::Automatic(None));

/// Mirror the client's downloads folder into the shell. Empty/absent clears it (back to "ask me").
#[tauri::command]
fn gv_set_download_dir(dir: Option<String>, ask_each: Option<bool>) {
    #[cfg(target_os = "windows")]
    {
        let next = dir
            .map(|d| d.trim().to_string())
            .filter(|d| !d.is_empty())
            .map(std::path::PathBuf::from);
        if let Ok(mut g) = DOWNLOAD_DIR.lock() {
            *g = if ask_each == Some(true) {
                DownloadDestination::AskEach
            } else {
                DownloadDestination::Automatic(next)
            };
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = (dir, ask_each);
}

/// `dir/name`, dodging collisions the way a browser does: `file.txt` → `file (1).txt`. WebView2 handles
/// this itself for the path it picked, but NOT for one we set — and silently overwriting a file the user
/// already has is the one outcome nobody wants.
#[cfg(target_os = "windows")]
fn unique_in(dir: &std::path::Path, name: &str) -> Option<downloaded_files::Reservation> {
    let p = std::path::Path::new(name);
    let stem = p
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| name.to_string());
    let ext = p
        .extension()
        .map(|s| format!(".{}", s.to_string_lossy()))
        .unwrap_or_default();
    let numbered = (1..1000).map(|n| dir.join(format!("{stem} ({n}){ext}")));
    downloaded_files::reserve(dir, std::iter::once(dir.join(name)).chain(numbered))
}

// Chat attachments download through WebView2, which gives NO feedback inside our window — no download
// shelf, no "saved" hint, and nothing at all when a download fails: the file just silently appears in
// Загрузки, or silently doesn't. Hook DownloadStarting, take over the default download dialog, and
// mirror each download's lifecycle into Tauri events so the web client can toast it in our own style.
// DownloadStarting lives on ICoreWebView2_4; on an older runtime the cast fails and we simply keep
// WebView2's default behaviour (same graceful-degrade shape as suppress_screen_capture_ui).
#[cfg(target_os = "windows")]
fn wire_download_notifications(window: &tauri::WebviewWindow) {
    use tauri::{Emitter, Manager};
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_4;
    use webview2_com::{take_pwstr, DownloadStartingEventHandler};
    use windows::core::Interface;

    let app = window.app_handle().clone();
    let _ = window.with_webview(move |webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else {
            return;
        };
        let Ok(core4) = core.cast::<ICoreWebView2_4>() else {
            return; // runtime predates DownloadStarting — keep the default behaviour
        };
        let mut token = 0i64;
        let _ = core4.add_DownloadStarting(
            &DownloadStartingEventHandler::create(Box::new(move |_sender, args| {
                let Some(args) = args else { return Ok(()) };
                // We render our own toast, so keep WebView2's default download dialog out of the way —
                // including on the cancel path below, where it would otherwise flash for a blink.
                args.SetHandled(true)?;
                let op = args.DownloadOperation()?;

                // The destination is decided up front. take_pwstr copies + CoTaskMemFree's the buffer —
                // do NOT hand-roll the free here (see the PROPVARIANT heap-corruption bug in audio_capture).
                // We reuse only the file NAME from WebView2's default path; the folder is the user's.
                let mut raw = windows::core::PWSTR::null();
                op.ResultFilePath(&mut raw)?;
                let default_path = take_pwstr(raw);
                let name = std::path::Path::new(&default_path)
                    .file_name()
                    .map(|s| s.to_string_lossy().into_owned())
                    .unwrap_or_else(|| "download".into());
                // Откуда качаем (для клиента — привязать файл к своей записи).
                let mut uri_raw = windows::core::PWSTR::null();
                let uri = if op.Uri(&mut uri_raw).is_ok() {
                    take_pwstr(uri_raw)
                } else {
                    String::new()
                };

                let destination = DOWNLOAD_DIR
                    .lock()
                    .map(|g| g.clone())
                    .unwrap_or(DownloadDestination::AskEach);
                let DownloadDestination::Automatic(configured) = destination else {
                    return download_prompt::ask(&app, args, op, name, uri);
                };
                // A missing drive or network share requires a new default folder.
                let usable = configured
                    .clone()
                    .filter(|d| std::fs::create_dir_all(d).is_ok());
                let Some(dir) = usable else {
                    // Nowhere to put it. Cancel THIS download and let the client ask for a folder; it
                    // re-issues the request by URL once one is picked. Asking from inside this handler is
                    // not an option — a modal dialog on the WebView2 event-loop thread is the very wedge
                    // that froze the app in v0.5.38.
                    args.SetCancel(true)?;
                    let _ = app.emit(
                        "gv-download-need-dir",
                        DownloadAsk {
                            url: uri,
                            name,
                            lost: configured.is_some(),
                        },
                    );
                    return Ok(());
                };

                save_download(&app, &args, &op, name, uri, dir)
            })),
            &mut token,
        );
    });
}

#[cfg(target_os = "windows")]
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2DownloadOperation, ICoreWebView2DownloadStartingEventArgs,
};

/// Both modes reserve and track the destination identically.
#[cfg(target_os = "windows")]
fn save_download(
    app: &tauri::AppHandle,
    args: &ICoreWebView2DownloadStartingEventArgs,
    op: &ICoreWebView2DownloadOperation,
    name: String,
    url: String,
    dir: std::path::PathBuf,
) -> windows::core::Result<()> {
    use tauri::Emitter;
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_DOWNLOAD_STATE, COREWEBVIEW2_DOWNLOAD_STATE_COMPLETED,
        COREWEBVIEW2_DOWNLOAD_STATE_INTERRUPTED,
    };
    use webview2_com::StateChangedEventHandler;

    // WebView2 can accept SetResultFilePath and then interrupt the write if the
    // folder contains forward slashes. Rebuild with Windows separators before reserving.
    let dir: std::path::PathBuf = dir.components().collect();
    let mut info = DownloadInfo {
        name,
        url,
        dir: dir.to_string_lossy().into_owned(),
        path: String::new(),
    };
    let mut start = || -> windows::core::Result<()> {
        let reservation = unique_in(&dir, &info.name).ok_or_else(windows::core::Error::empty)?;
        unsafe {
            let target = &reservation.path;
            {
                use std::os::windows::ffi::OsStrExt;
                let wide: Vec<u16> = target
                    .as_os_str()
                    .encode_wide()
                    .chain(std::iter::once(0))
                    .collect();
                args.SetResultFilePath(windows::core::PCWSTR(wide.as_ptr()))?;
            }
            info.path = target.to_string_lossy().into_owned();
            if let Some(name) = target.file_name() {
                info.name = name.to_string_lossy().into_owned();
            }
            let info = info.clone();

            // StateChanged fires on this same operation until it settles. One handler per download;
            // the token is dropped with the operation once it completes.
            let app_done = app.clone();
            let mut reservation = Some(reservation);
            let mut tok = 0i64;
            op.add_StateChanged(
                &StateChangedEventHandler::create(Box::new(move |op, _| {
                    let Some(op) = op else { return Ok(()) };
                    let mut st = COREWEBVIEW2_DOWNLOAD_STATE::default();
                    op.State(&mut st)?;
                    if st == COREWEBVIEW2_DOWNLOAD_STATE_COMPLETED {
                        remember_saved(&info.path);
                        downloaded_files::remember(&info.path, &info.url);
                        drop(reservation.take());
                        let _ = app_done.emit("gv-download-done", info.clone());
                    } else if st == COREWEBVIEW2_DOWNLOAD_STATE_INTERRUPTED {
                        drop(reservation.take());
                        let _ = app_done.emit("gv-download-failed", info.clone());
                    }
                    Ok(())
                })),
                &mut tok,
            )?;
        }
        Ok(())
    };
    if start().is_err() {
        unsafe { args.SetCancel(true)? };
        let _ = app.emit("gv-download-failed", info);
    } else {
        let _ = app.emit("gv-download-started", info);
    }
    Ok(())
}

#[cfg(target_os = "windows")]
mod autostart;
#[cfg(target_os = "windows")]
mod apps_enum;
#[cfg(target_os = "windows")]
mod audio_capture;
#[cfg(all(target_os = "windows", feature = "diag"))]
mod diag;
/// Что на самом деле с видеокартой: частоты, состояние производительности, ёмкость видеопамяти,
/// загрузка кодировщика. Без этого процент загрузки GPU нечитаем — см. шапку модуля.
#[cfg(target_os = "windows")]
mod gpu_mode;
#[cfg(windows)]
mod startup_lock;
#[cfg(target_os = "windows")]
mod gpu_nvml;
/// In-game voice overlay window (borderless/transparent/always-on-top). Desktop-only.
/// Видно ли окно человеку: под полноэкранной игрой рисовать незачем (#193). Только Windows —
/// геометрию окон спрашиваем у Win32.
#[cfg(target_os = "windows")]
mod occlusion;
/// Системный тост, клик по которому открывает беседу (#212, Б11) — плагин клик на десктопе не отдаёт.
#[cfg(desktop)]
mod os_notify;
/// Тост беседы с полем ответа и «Прочитано» (Р1, G17) — WinRT напрямую: у notify-rust поля ввода нет.
#[cfg(desktop)]
mod notify_conv;
/// Свои всплывающие уведомления на ПК, как у Telegram Desktop (G38, ND-07) — окно `overlay::NOTIFY`.
#[cfg(desktop)]
mod notify_popup;
/// Заставка при запуске (15.10): страховка «главное окно всё равно покажется» и команды окна `splash`.
#[cfg(desktop)]
mod splash;
/// Окно «картинка в картинке» для показа (#222): единственное новое окно, которое может открыть страница.
#[cfg(desktop)]
mod pip;
#[cfg(desktop)]
mod overlay;
/// Нативная тряска ОКНА для МЕГА пока (#117). Десктоп целиком — двигать окно умеет любая из
/// настольных платформ, а на Android окна как объекта нет вовсе.
#[cfg(desktop)]
mod shake;
#[cfg(target_os = "windows")]
mod ptt_mouse;
#[cfg(target_os = "windows")]
mod hotkey_key;
#[cfg(target_os = "windows")]
mod screenshare;
#[cfg(target_os = "windows")]
mod share_indicator;

/// Actual Windows Run registration, additionally respecting Explorer's startup approval.
#[tauri::command]
fn gv_autostart_enabled() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        autostart::enabled()
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("Автозапуск доступен только в Windows.".into())
    }
}

/// Only an explicit settings action writes to Run; application startup never calls this.
#[tauri::command]
fn gv_autostart_set(enabled: bool) -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        autostart::set(enabled)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = enabled;
        Err("Автозапуск доступен только в Windows.".into())
    }
}

/// Счётчик запросов на закрытие и последний подтверждённый клиентом (#125). Разбор — у обработчика.
static CLOSE_REQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
static CLOSE_ACK: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
/// Сколько ждём ответа клиента, прежде чем закрыться самим.
const CLOSE_ACK_MS: u64 = 1200;

/// «Я взялся за это закрытие» — от веб-клиента. Без него окно закроется само через `CLOSE_ACK_MS`.
#[tauri::command]
fn gv_close_ack() {
    let cur = CLOSE_REQ.load(std::sync::atomic::Ordering::SeqCst);
    CLOSE_ACK.store(cur, std::sync::atomic::Ordering::SeqCst);
}

/// Тряхнуть окно приложения — МЕГА пок (#117, этап 3).
///
/// ⚠️ Ничего не возвращает и не может провалиться для вызывающего: это украшение. Нет окна, идёт
/// другая тряска, платформа отказала — жест всё равно состоялся, и превращать это в ошибку у
/// покупателя было бы враньём о том, что покупка не прошла.
#[tauri::command]
fn gv_shake_window(app: tauri::AppHandle) {
    #[cfg(desktop)]
    shake::shake(&app);
    #[cfg(not(desktop))]
    let _ = app;
}

/// Hide/stop-hiding Chromium's "sharing your screen" indicator window while a desktop screen share runs.
#[tauri::command]
fn gv_hide_share_indicator(hide: bool) {
    #[cfg(target_os = "windows")]
    {
        if hide {
            share_indicator::start_hiding();
        } else {
            share_indicator::stop_hiding();
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = hide;
    }
}

/// PHASE-1 test command: record `seconds` of system-audio-minus-GusVoice to a WAV, return its path.
#[tauri::command]
async fn gv_audio_record_wav(seconds: u32) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        tauri::async_runtime::spawn_blocking(move || audio_capture::record_wav(seconds))
            .await
            .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = seconds;
        Err("native audio capture is Windows-only".into())
    }
}

/// Phase 2: start streaming stream-audio to the webview as raw f32 chunks (48 kHz stereo).
/// `is_window` + `source_id` (the HWND string) scope the capture: window share → ONLY that window's
/// process tree; full-screen → everything minus GusVoice's own voices.
#[tauri::command]
fn gv_stream_audio_start(
    on_audio: tauri::ipc::Channel<tauri::ipc::InvokeResponseBody>,
    is_window: bool,
    source_id: Option<String>,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let target = if is_window {
            let hwnd: u64 = source_id
                .as_deref()
                .and_then(|s| s.parse().ok())
                .ok_or_else(|| "bad window id".to_string())?;
            let pid = apps_enum::window_pid(hwnd).ok_or_else(|| "no process for window".to_string())?;
            audio_capture::AudioTarget::IncludeProcess(pid)
        } else {
            audio_capture::AudioTarget::ExcludeSelf
        };
        audio_capture::start_stream(target, move |bytes| {
            let _ = on_audio.send(tauri::ipc::InvokeResponseBody::Raw(bytes.to_vec()));
        });
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (on_audio, is_window, source_id);
        Err("native audio capture is Windows-only".into())
    }
}

#[tauri::command]
fn gv_stream_audio_stop() {
    #[cfg(target_os = "windows")]
    audio_capture::stop_stream();
}

/// Native screen-share (Plan B): enumerate capturable screens + windows for our own picker UI.
/// Returns `[{ id, kind: "screen"|"window", title }]`. Windows-only (libwebrtc desktop_capturer).
#[tauri::command]
async fn gv_screen_sources() -> Result<serde_json::Value, String> {
    #[cfg(target_os = "windows")]
    {
        let list = tauri::async_runtime::spawn_blocking(screenshare::enumerate)
            .await
            .map_err(|e| e.to_string())?;
        serde_json::to_value(list).map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("native screen share is Windows-only".into())
    }
}

/// Start a native screen share: connect the companion participant and publish the chosen source.
/// `config` = { url, token, sourceId, isWindow, fps, width, height, maxBitrate, codec }.
#[tauri::command]
async fn gv_screen_share_start(config: serde_json::Value, app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let cfg: screenshare::StartConfig = serde_json::from_value(config).map_err(|e| e.to_string())?;
        screenshare::start(cfg, app).await
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (config, app);
        Err("native screen share is Windows-only".into())
    }
}

/// Сменить источник идущего нативного показа, не останавливая его (#237, «Сменить окно или экран»).
/// Ответ: `"same"` — уже показывается, `"hot"` — сменили под тем же треком, `"republished"` — в
/// «Родном» размер вырос/упал больше чем вдвое, публикацию пересоздали (у зрителей ~1 с моргания).
/// Ошибка — строкой (`показ не идёт`, `источник не открылся: …`, `таймаут: …`); старый показ при
/// ошибке идёт дальше.
#[tauri::command]
async fn gv_screen_share_switch(source_id: String, is_window: bool, app: tauri::AppHandle) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        screenshare::switch_source(source_id, is_window, app).await.map(|o| o.as_str().to_string())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (source_id, is_window, app);
        Err("native screen share is Windows-only".into())
    }
}

/// Stop the active native screen share (disconnect the companion participant).
#[tauri::command]
async fn gv_screen_share_stop() {
    #[cfg(target_os = "windows")]
    screenshare::stop().await;
}

/// Live encoder stats for the native screen-share — resolution, fps, bitrate, what's throttling it
/// (cpu vs bandwidth) and which encoder is actually running (NVENC vs a software fallback). Null when
/// nothing is being shared natively. Powers the stream debug panel.
#[tauri::command]
async fn gv_screen_share_stats() -> Option<serde_json::Value> {
    #[cfg(target_os = "windows")]
    {
        let s = screenshare::stats().await?;
        return serde_json::to_value(s).ok();
    }
    #[cfg(not(target_os = "windows"))]
    None
}

/// Свежий кадр идущего показа маленькой картинкой (data-URL) — его клиент раз в несколько секунд
/// отправляет на сервер, чтобы остальные видели превью по наведению мышкой (#115). `null`, когда
/// нативного показа нет.
#[tauri::command]
async fn gv_screen_share_preview() -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        return screenshare::preview();
    }
    #[cfg(not(target_os = "windows"))]
    None
}

/// The window currently in the foreground — for the "stream the focused window" hotkey. Returns
/// `{ id, exe, isSelf, title, isShell }` (`title`/`isShell` — #237, хоткей «показывать окно в фокусе») (id = HWND as a stringified u64, feeds screenshare's `source_id` with
/// `is_window: true`) or `null` when there's no foreground window. When `isSelf` (GusVoice's own
/// window is in front, so there's nothing else to stream) the caller opens the picker instead.
#[tauri::command]
fn gv_foreground_window() -> Result<Option<serde_json::Value>, String> {
    #[cfg(target_os = "windows")]
    {
        Ok(apps_enum::foreground_window().and_then(|w| serde_json::to_value(w).ok()))
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("native screen share is Windows-only".into())
    }
}

/// Простой ввода на уровне ОС в миллисекундах: сколько прошло с последнего нажатия клавиши или
/// движения мыши **во всей системе**, а не только в нашем окне.
///
/// Зачем: авто-«отошёл» живёт в вебе и видит только DOM-события своего окна. Человек, играющий в
/// полноэкранную игру с GusVoice в фоне, для веб-слоя выглядит мёртвым — и через десять минут
/// уезжает в «отошёл», сидя за компьютером (ровно тот осознанный остаток, что записан в `afk.ts`).
/// `GetLastInputInfo` закрывает этот случай, потому что считает ввод по всей сессии.
///
/// Вне Windows возвращает `None` — вызывающая сторона тогда работает как раньше, по DOM-событиям.
///
/// Границы, которые стоит знать:
///  * геймпад (XInput) мимо этого API — играющий джойстиком всё ещё уйдёт в «отошёл»;
///  * заблокированный экран (Win+L) простой НЕ сбрасывает — и это правильно, человек ушёл;
///  * счётчик тиков 32-битный и переполняется примерно раз в 49.7 суток, поэтому разница считается
///    `wrapping_sub`: обычное вычитание раз в полтора месяца давало бы «простаивает 49 суток».
#[tauri::command]
fn gv_os_idle_ms() -> Option<u64> {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::System::SystemInformation::GetTickCount;
        use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
        let mut info = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        // SAFETY: структура живёт до конца вызова, cbSize заполнен — этого API и требует.
        let ok = unsafe { GetLastInputInfo(&mut info) };
        if !ok.as_bool() {
            return None;
        }
        let now = unsafe { GetTickCount() };
        Some(now.wrapping_sub(info.dwTime) as u64)
    }
    #[cfg(not(target_os = "windows"))]
    {
        None
    }
}

/// Set the global push-to-talk mouse button (DOM `MouseEvent.button` index; < 0 disables). Lets a bound
/// mouse button drive PTT even when GusVoice isn't focused (Windows low-level mouse hook). No-op elsewhere.
#[tauri::command]
fn gv_ptt_set_mouse_button(button: i32) {
    #[cfg(target_os = "windows")]
    ptt_mouse::set_mouse_button(button);
    #[cfg(not(target_os = "windows"))]
    {
        let _ = button;
    }
}

/// Set the global push-to-talk KEYBOARD key (Windows virtual-key; 0 disables). A low-level keyboard hook
/// emits ptt-key-down/up while the key is held so PTT works when GusVoice isn't focused (in a game) and a
/// release is seen even if focus changed mid-hold — the keyboard twin of gv_ptt_set_mouse_button. No-op elsewhere.
#[tauri::command]
fn gv_ptt_set_key(vk: u32) {
    #[cfg(target_os = "windows")]
    hotkey_key::set_ptt_key(vk);
    #[cfg(not(target_os = "windows"))]
    {
        let _ = vk;
    }
}

/// Set the bitmask of mouse buttons bound to mute/deafen/screen-share hotkeys (bit i = DOM button i).
/// Lets a bound mouse button fire those toggles even when GusVoice isn't focused. No-op elsewhere.
#[tauri::command]
fn gv_hotkey_set_mouse_mask(mask: u32) {
    #[cfg(target_os = "windows")]
    ptt_mouse::set_hotkey_mask(mask);
    #[cfg(not(target_os = "windows"))]
    {
        let _ = mask;
    }
}

/// Set the keyboard hotkeys bound to mute/deafen/screen-share/overlay, each packed `(mods << 16) | vk`
/// (mods bits Ctrl=1/Alt=2/Shift=4/Meta=8). A low-level keyboard hook fires them even when GusVoice is
/// unfocused, WITHOUT stealing the key from other apps (unlike RegisterHotKey). Empty list disables. No-op elsewhere.
#[tauri::command]
fn gv_hotkey_set_keys(keys: Vec<u32>) {
    #[cfg(target_os = "windows")]
    hotkey_key::set_keys(keys);
    #[cfg(not(target_os = "windows"))]
    {
        let _ = keys;
    }
}

/// Hide the main window to the system tray (the "свернуть в трей" close behaviour). The tray icon
/// or its "Открыть" item restores it.
#[tauri::command]
fn gv_window_hide(window: tauri::WebviewWindow) {
    // Окно в трее не видно никому — отрисовку гасим, как при сворачивании (`set_main_webview_shown`).
    #[cfg(target_os = "windows")]
    {
        if window.label() == "main" {
            set_main_webview_shown(&window, false);
        }
    }
    let _ = window.hide();
}

/// Quit the whole app (the "выйти полностью" close behaviour / tray "Выйти").
#[tauri::command]
fn gv_app_quit(app: tauri::AppHandle) {
    app.exit(0);
}

/// Мигнуть окном в панели задач — «тебя ткнули», когда GusVoice не в фокусе (TeamSpeak-style).
///
/// ⚠️ Намеренно НЕ `set_focus`: выдёргивать фокус из полноэкранной игры — это уронить игру, а тык
/// зовёт, а не тащит. `Informational` мигает иконкой в панели задач и ждёт, пока человек сам
/// переключится; окно из трея при этом не разворачиваем по той же причине.
/// ⚠️ Windows гасит мигание сам, когда окно получает фокус, — снимать флаг вручную не нужно.
///
/// 🔴 **Тело обязано быть под `cfg(desktop)`.** На Android у `WebviewWindow` метода
/// `request_user_attention` нет вовсе, и эта безобидная с виду команда роняла сборку APK целиком
/// (`E0599`). Три тега — v0.6.16, v0.6.17, v0.6.18 — уехали в хоумлаб без Android: джоба `windows`
/// оставалась зелёной, а красную `apk` рядом с ней никто не читал, и F-Droid молча стоял на
/// v0.6.15. Мигать иконкой в панели задач на телефоне нечему — тык там и так приходит тостом со
/// звуком, так что поведение мобильной сборки не меняется.
#[tauri::command]
fn gv_flash_window(window: tauri::WebviewWindow) {
    #[cfg(desktop)]
    {
        if window.is_focused().unwrap_or(false) {
            return; // человек и так смотрит — мигать нечему
        }
        let _ = window.request_user_attention(Some(tauri::UserAttentionType::Informational));
    }
    // Параметр остаётся в сигнатуре и на мобиле: его форма — часть контракта команды.
    #[cfg(not(desktop))]
    let _ = window;
}

/// Open an external URL in the OS default browser via the shell. The Steam OpenID login (#40) needs
/// this: the main WebView must NEVER navigate off the embedded app — a full-page nav to another origin
/// drops the app's per-origin localStorage (token/settings), which reads as a logout + settings reset
/// (the v0.5.54 bug #43) — and `window.open` is a silent no-op in WebView2. So we shell the URL out to
/// the default browser; Steam returns to the web callback there, and the app refreshes the linked state
/// on window refocus. Only http(s) is honoured (guards against `file:`/custom-scheme abuse via ShellExecute).
#[tauri::command]
fn gv_open_external(url: String) -> Result<(), String> {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("refusing to open a non-http(s) URL".into());
    }
    #[cfg(target_os = "windows")]
    {
        use windows::core::PCWSTR;
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        // Wide, null-terminated. ShellExecuteW handles `&` in the query string correctly (unlike
        // `cmd /C start`, which would split the OpenID URL on its `&openid.*` params).
        let file: Vec<u16> = url.encode_utf16().chain(std::iter::once(0)).collect();
        let r = unsafe {
            ShellExecuteW(
                None,
                PCWSTR::null(), // default verb ("open")
                PCWSTR(file.as_ptr()),
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            )
        };
        // ShellExecuteW returns a value > 32 on success.
        if (r.0 as isize) <= 32 {
            return Err(format!("ShellExecuteW failed ({})", r.0 as isize));
        }
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = url;
        Err("gv_open_external is Windows-only".into())
    }
}

/// Reflect the user's live voice state on the system-tray icon + tooltip. Driven from the web client
/// (voiceTray.ts) — it calls this only when the DERIVED state flips (mute/deafen toggles + the same
/// local VAD "speaking" signal that lights the avatar ring, throttled). States → icon:
///   "idle"     → default GusVoice logo (not in a voice channel),
///   "silent"   → grey bubble  (mic live, not transmitting),
///   "speaking" → green bubble  (mic transmitting — matches the avatar speaking ring),
///   "muted"    → crossed-out microphone (red),
///   "deafened" → crossed-out headphones (red).
/// Icons are decoded at build time (`include_image!`, no runtime image feature). Desktop-only; the
/// tray doesn't exist on mobile, so this is a no-op there.
#[tauri::command]
fn gv_tray_set_state(app: tauri::AppHandle, state: String) {
    #[cfg(desktop)]
    {
        let Some(tray) = app.tray_by_id("main") else { return };
        let (icon, tip) = match state.as_str() {
            "speaking" => (Some(tauri::include_image!("tray-icons/speaking.png")), "GusVoice — говорите"),
            "silent" => (Some(tauri::include_image!("tray-icons/silent.png")), "GusVoice — микрофон включён"),
            "muted" => (Some(tauri::include_image!("tray-icons/muted.png")), "GusVoice — микрофон выключен"),
            "deafened" => (Some(tauri::include_image!("tray-icons/deafened.png")), "GusVoice — звук выключен"),
            _ => (app.default_window_icon().cloned(), "GusVoice"),
        };
        if let Some(icon) = icon {
            let _ = tray.set_icon(Some(icon));
        }
        let _ = tray.set_tooltip(Some(tip));
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, state);
    }
}

// ---- In-game voice overlay (see overlay.rs) — all desktop-only, no-op on mobile ----

/// Show the overlay window. **async** — window ops from a sync command can deadlock the Windows event
/// loop (see overlay.rs); async commands run off the main thread and are safe.
#[tauri::command]
async fn gv_overlay_show(app: tauri::AppHandle) {
    #[cfg(desktop)]
    let _ = overlay::show(&app, overlay::ROSTER);
    #[cfg(not(desktop))]
    let _ = app;
}

/// Hide the overlay window. async — see gv_overlay_show.
#[tauri::command]
async fn gv_overlay_hide(app: tauri::AppHandle) {
    #[cfg(desktop)]
    let _ = overlay::hide(&app, overlay::ROSTER);
    #[cfg(not(desktop))]
    let _ = app;
}

/// Toggle whether the overlay catches the mouse (true = positioning mode, drag; false = click-through).
/// async — see gv_overlay_show.
#[tauri::command]
async fn gv_overlay_set_interactive(app: tauri::AppHandle, interactive: bool) {
    #[cfg(desktop)]
    let _ = overlay::set_interactive(&app, overlay::ROSTER, interactive);
    #[cfg(not(desktop))]
    let _ = (app, interactive);
}

/// Anchor the overlay to a screen corner ("tl"|"tr"|"bl"|"br") with pixel margins. async — see gv_overlay_show.
#[tauri::command]
async fn gv_overlay_set_corner(app: tauri::AppHandle, corner: String, margin_x: i32, margin_y: i32) {
    #[cfg(desktop)]
    let _ = overlay::set_corner(&app, overlay::ROSTER, &corner, margin_x, margin_y);
    #[cfg(not(desktop))]
    let _ = (app, corner, margin_x, margin_y);
}

/// Push the voice roster + render settings from the MAIN window into the overlay window. The overlay
/// holds no connection of its own — it just renders this payload (see client overlay.ts ↔ VoiceOverlay).
#[tauri::command]
fn gv_overlay_push_state(app: tauri::AppHandle, payload: serde_json::Value) {
    #[cfg(desktop)]
    {
        use tauri::Emitter;
        let _ = app.emit_to("overlay", "gv-overlay-state", payload);
    }
    #[cfg(not(desktop))]
    let _ = (app, payload);
}

/// Read the overlay's current position (physical px) — the client persists it after a drag-reposition.
/// async — see gv_overlay_show.
#[tauri::command]
async fn gv_overlay_get_position(app: tauri::AppHandle) -> Option<(i32, i32)> {
    #[cfg(desktop)]
    {
        return overlay::position(&app, overlay::ROSTER).ok();
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        None
    }
}

/// Move the overlay to an absolute physical position (a persisted custom / dragged position).
/// async — see gv_overlay_show.
#[tauri::command]
async fn gv_overlay_set_position(app: tauri::AppHandle, x: i32, y: i32) {
    #[cfg(desktop)]
    let _ = overlay::set_position(&app, overlay::ROSTER, x, y);
    #[cfg(not(desktop))]
    let _ = (app, x, y);
}

/// Resize the overlay window to fit its content (logical px) — the overlay reports its own size so the
/// click-catching area (while positioning) stays tight to the card. async — see gv_overlay_show.
#[tauri::command]
async fn gv_overlay_set_size(app: tauri::AppHandle, w: f64, h: f64) {
    #[cfg(desktop)]
    let _ = overlay::set_size(&app, overlay::ROSTER, w, h);
    #[cfg(not(desktop))]
    let _ = (app, w, h);
}

// ---- Всплывающая плашка «кто кого типнул» (второе окно оверлея, см. overlay.rs) ----
//
// 🔴 Отдельное окно, а не режим ростера (решение 05.09): человек должен уметь держать ростер в
// углу и КРУПНУЮ плашку по центру одновременно, а у них разные позиция, размер и прозрачность.
// Команды повторяют набор ростера один в один и подчиняются тем же правилам: `async fn`, потому что
// оконная операция из синхронной команды дедлочит событийный цикл Windows.

/// Показать окно плашки. async — см. gv_overlay_show.
#[tauri::command]
async fn gv_toast_show(app: tauri::AppHandle) {
    #[cfg(desktop)]
    let _ = overlay::show(&app, overlay::TOAST);
    #[cfg(not(desktop))]
    let _ = app;
}

/// Скрыть окно плашки. async — см. gv_overlay_show.
#[tauri::command]
async fn gv_toast_hide(app: tauri::AppHandle) {
    #[cfg(desktop)]
    let _ = overlay::hide(&app, overlay::TOAST);
    #[cfg(not(desktop))]
    let _ = app;
}

/// Ловит ли плашка мышь (true — режим расстановки, можно таскать). async — см. gv_overlay_show.
#[tauri::command]
async fn gv_toast_set_interactive(app: tauri::AppHandle, interactive: bool) {
    #[cfg(desktop)]
    let _ = overlay::set_interactive(&app, overlay::TOAST, interactive);
    #[cfg(not(desktop))]
    let _ = (app, interactive);
}

/// Прижать плашку к углу экрана ("tl"|"tr"|"bl"|"br"|"c") с отступами. async — см. gv_overlay_show.
#[tauri::command]
async fn gv_toast_set_corner(app: tauri::AppHandle, corner: String, margin_x: i32, margin_y: i32) {
    #[cfg(desktop)]
    let _ = overlay::set_corner(&app, overlay::TOAST, &corner, margin_x, margin_y);
    #[cfg(not(desktop))]
    let _ = (app, corner, margin_x, margin_y);
}

/// Толкнуть событие из ГЛАВНОГО окна в окно плашки. Плашка своего соединения не держит — рисует то,
/// что ей прислали (см. клиентские `tipToast.ts` ↔ `TipToast.tsx`).
#[tauri::command]
fn gv_toast_push_state(app: tauri::AppHandle, payload: serde_json::Value) {
    #[cfg(desktop)]
    {
        use tauri::Emitter;
        let _ = app.emit_to("toast", "gv-toast-state", payload);
    }
    #[cfg(not(desktop))]
    let _ = (app, payload);
}

/// Текущее положение плашки (физические px) — клиент сохраняет его после перетаскивания.
#[tauri::command]
async fn gv_toast_get_position(app: tauri::AppHandle) -> Option<(i32, i32)> {
    #[cfg(desktop)]
    {
        return overlay::position(&app, overlay::TOAST).ok();
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        None
    }
}

/// Поставить плашку в абсолютную позицию (сохранённую после перетаскивания).
#[tauri::command]
async fn gv_toast_set_position(app: tauri::AppHandle, x: i32, y: i32) {
    #[cfg(desktop)]
    let _ = overlay::set_position(&app, overlay::TOAST, x, y);
    #[cfg(not(desktop))]
    let _ = (app, x, y);
}

/// Задать размер окна плашки (логические px).
#[tauri::command]
async fn gv_toast_set_size(app: tauri::AppHandle, w: f64, h: f64) {
    #[cfg(desktop)]
    let _ = overlay::set_size(&app, overlay::TOAST, w, h);
    #[cfg(not(desktop))]
    let _ = (app, w, h);
}

/// Enumerate the user's currently-open apps (exe + name + icon) for the overlay "выбранные приложения"
/// picker. Windows-only; returns an empty list elsewhere. Icon extraction is slowish → off-thread.
///
/// `icons: false` — только имена (27.09). Сборщик «во что играет» зовёт это раз в 30 с ради одних имён
/// exe, а получал иконку КАЖДОГО открытого приложения PNG-строкой base64: извлечение иконок, сжатие и
/// сотни килобайт JSON через IPC дважды в минуту. Нет параметра — с иконками, как раньше (окно выбора).
#[tauri::command]
async fn gv_list_apps(icons: Option<bool>) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "windows")]
    {
        let with_icons = icons.unwrap_or(true);
        let apps = tauri::async_runtime::spawn_blocking(move || apps_enum::list_apps(with_icons))
            .await
            .map_err(|e| e.to_string())?;
        serde_json::to_value(apps).map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = icons;
        Ok(serde_json::Value::Array(vec![]))
    }
}

/// Enable/disable the overlay foreground watcher (for "выбранные приложения" mode). The client turns it
/// on only when that mode is active, so the thread stays idle otherwise. Windows-only; no-op elsewhere.
#[tauri::command]
fn gv_overlay_watch(on: bool) {
    #[cfg(target_os = "windows")]
    FG_WATCH_ON.store(on, std::sync::atomic::Ordering::Relaxed);
    #[cfg(not(target_os = "windows"))]
    let _ = on;
}

/// Opt-in flag for the foreground watcher — set via `gv_overlay_watch`. The watcher thread is always
/// alive but stays idle (only sleeps) unless this is true, so it polls/emits ONLY while the user has
/// the overlay "выбранные приложения" mode enabled (not always-on).
#[cfg(target_os = "windows")]
static FG_WATCH_ON: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Background watcher: while enabled, emit `gv-foreground-app` (exe basename) whenever the foreground
/// window changes, so the client shows/hides the overlay in "выбранные приложения" mode. Windows-only.
#[cfg(target_os = "windows")]
fn start_foreground_watch(app: tauri::AppHandle) {
    use std::sync::atomic::Ordering;
    use tauri::Emitter;
    std::thread::spawn(move || {
        let mut last = String::new();
        loop {
            std::thread::sleep(std::time::Duration::from_millis(700));
            if !FG_WATCH_ON.load(Ordering::Relaxed) {
                last.clear();
                continue;
            }
            let cur = apps_enum::foreground_exe().unwrap_or_default();
            if cur != last {
                last = cur.clone();
                let _ = app.emit("gv-foreground-app", cur);
            }
        }
    });
}

/// Build the system-tray icon + menu (Открыть / Выйти). Left-click restores the window.
#[cfg(desktop)]
fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    use tauri::Manager;

    fn show_main(app: &tauri::AppHandle) {
        if let Some(w) = app.get_webview_window("main") {
            #[cfg(target_os = "windows")]
            set_main_webview_shown(&w, true);
            let _ = w.show();
            let _ = w.unminimize();
            let _ = w.set_focus();
        }
    }

    let open_i = MenuItem::with_id(app, "open", "Открыть GusVoice", true, None::<&str>)?;
    let quit_i = MenuItem::with_id(app, "quit", "Выйти", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open_i, &quit_i])?;

    let _tray = TrayIconBuilder::with_id("main")
        .icon(app.default_window_icon().unwrap().clone())
        .tooltip("GusVoice")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

/// Tauri's updater downloads each installer into a fresh temp dir named
/// `GusVoice-<ver>-updater-<rand>` and never deletes it, so they accumulate in
/// %LOCALAPPDATA%\Temp (~3.9 MB each, one per update — 22 had piled up). Purge any
/// leftovers on launch; the running app is already installed, so none are needed.
/// Best-effort — ignore every error. The current update's dir (if any) is created
/// AFTER this runs, so it survives until the next launch.
#[cfg(desktop)]
fn purge_updater_leftovers() {
    let Ok(entries) = std::fs::read_dir(std::env::temp_dir()) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with("GusVoice-") && name.contains("-updater-") {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}


#[cfg(desktop)]
mod deep_link;

#[cfg(desktop)]
static PENDING_DEEP_LINK: deep_link::PendingDeepLink = deep_link::PendingDeepLink::new();

/// Забрать последнее приглашение из argv или single-instance. Повторное чтение вернёт пусто.
#[tauri::command]
fn gv_take_deep_link() -> Option<String> {
    #[cfg(desktop)]
    {
        PENDING_DEEP_LINK.take()
    }
    #[cfg(not(desktop))]
    {
        None
    }
}

/// Последнее, что сказали WebView2 про видимость: `Resized` сыплется десятками при перетаскивании
/// края окна, а звать контроллер нужно только на СМЕНУ «свёрнуто ↔ нет».
#[cfg(target_os = "windows")]
static WEBVIEW_SHOWN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(true);

/// Свёрнутое окно — `IsVisible = false` у контроллера WebView2, развёрнутое — обратно (#207,
/// плейбук `docs/streaming-playbook/`, тема 04, A1.2).
///
/// 🔴 Зачем. Microsoft прямо велит хосту делать это самому: WebView2 — дочернее окно, о сворачивании
/// родителя он НЕ узнаёт, и страница продолжает рисоваться (в том числе открытый чужой показ). wry
/// 0.55.1 при `SIZE_MINIMIZED` ничего не делает (`webview2/mod.rs:1225`). С `false` Chromium
/// перестаёт рисовать и считает страницу скрытой: `visibilityState` = `hidden`, и зритель сам
/// просит нижний слой показа (#191).
///
/// ⚠️ Голос не рвётся: звук и WebRTC живут не в отрисовке, а таймеры звучащей страницы Chromium
/// сильно не притормаживает. Проверять живьём после каждой правки здесь — свернуть в разговоре.
/// ⚠️ Только сворачивание. Окно под игрой (#193) гасить так НЕЛЬЗЯ: вернуть отрисовку можно лишь по
/// опросу раз в ~секунду, и человек, вернувшийся из игры, видел бы пустое окно.
#[cfg(target_os = "windows")]
fn sync_webview_visibility(window: &tauri::WebviewWindow) {
    use windows::Win32::UI::WindowsAndMessaging::IsIconic;
    let Ok(hwnd) = window.hwnd() else { return };
    let shown = unsafe { !IsIconic(hwnd).as_bool() };
    set_main_webview_shown(window, shown);
}

/// Сказать WebView2 главного окна «видно / не видно» — только на СМЕНУ.
///
/// 🔴 Кроме сворачивания (выше) это же нужно при уходе в трей (27.09): `hide()` прячет окно, а
/// `IsVisible` контроллера оставался `true`, и приложение в трее весь день рисовало интерфейс, крутило
/// анимации и аватарки. Показ обратно — `true` ДО `show()`, чтобы окно не всплыло пустым.
#[cfg(target_os = "windows")]
fn set_main_webview_shown(window: &tauri::WebviewWindow, shown: bool) {
    use std::sync::atomic::Ordering;
    // Пока открыто окно картинки в картинке (#222), страницу не гасим: окошко ведёт её же скрипт, а у
    // скрытой страницы `requestAnimationFrame` стоит и таймеры идут раз в секунду (замер 18.10, `pip.rs`).
    let shown = shown || pip::any_open();
    if WEBVIEW_SHOWN.swap(shown, Ordering::Relaxed) == shown {
        return;
    }
    let _ = window.with_webview(move |webview| unsafe {
        let _ = webview.controller().SetIsVisible(shown);
    });
}

/// Создать главное окно: в обоих конфигах у него `"create": false` (#222).
///
/// 🔴 Зачем. Окну из конфига не задать обработчик новых окон, а без него WebView2 отказывает
/// картинке в картинке (`pip.rs`). На десктопе окно строит `pip::build_main` с обработчиком; на
/// телефоне — ровно то же, что сделал бы сам Tauri (`tauri` `app.rs` `setup`: `from_config` +
/// `build` для каждого окна с `create`), только первой строкой нашего `setup`.
/// ⚠️ Тронуто — пробная APK запуском на телефоне (правило 6 CLAUDE.md): без этого окна Android-сборка
/// стартует в пустоту.
fn build_main_window(app: &tauri::AppHandle) -> tauri::Result<()> {
    #[cfg(desktop)]
    {
        pip::build_main(app)
    }
    #[cfg(mobile)]
    {
        use tauri::Manager;
        if app.get_webview_window("main").is_some() {
            return Ok(());
        }
        let Some(cfg) = app.config().app.windows.iter().find(|w| w.label == "main").cloned() else {
            return Ok(());
        };
        tauri::WebviewWindowBuilder::from_config(app, &cfg)?.build()?;
        Ok(())
    }
}

/// Идёт ли на переднем плане чужое окно на весь монитор, то есть игра (#207). Клиент по нему
/// ставит на паузу бесконечные анимации даже там, где окно видно на втором мониторе.
#[tauri::command]
fn gv_game_foreground() -> bool {
    #[cfg(target_os = "windows")]
    {
        occlusion::game_foreground_now()
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

/// Накрыто ли наше окно чужим прямо сейчас (#193). На платформах без Win32 — всегда «видно»:
/// замораживать интерфейс там не от чего.
#[tauri::command]
fn gv_window_covered() -> bool {
    #[cfg(target_os = "windows")]
    {
        occlusion::covered_now()
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

/// Насколько окно накрыто чужим, в процентах (#193) — для диагностики.
#[tauri::command]
fn gv_window_cover_pct() -> u8 {
    #[cfg(target_os = "windows")]
    {
        occlusion::cover_pct_now()
    }
    #[cfg(not(target_os = "windows"))]
    {
        0
    }
}

/// Рисует ли окно видеокарта (#193). Вне Windows настройка ни на что не влияет.
#[tauri::command]
fn gv_gpu_accel_get() -> bool {
    #[cfg(target_os = "windows")]
    {
        gpu_mode::enabled()
    }
    #[cfg(not(target_os = "windows"))]
    {
        true
    }
}

#[tauri::command]
fn gv_gpu_accel_set(on: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        gpu_mode::set(on)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = on;
        Ok(())
    }
}

/// Точка входа приложения.
///
/// 🔴 **Атрибут точки входа на телефоне стоит ВПЛОТНУЮ к этой функции** (починка 23.09). В v0.7.3
/// между ним и `run()` вставились команды #193 (`gv_window_covered` и соседи) — и точкой входа
/// Android стала `gv_window_covered`: она возвращала `false`, Tauri не запускался, окно веба не
/// создавалось, человек видел серый фон. Компилятор это не ловит (атрибут законен на любой
/// функции), гейт тоже — это проверяется только запуском APK на телефоне. Тот же класс ошибки, что
/// с перехваченными `#[cfg(target_os = "windows")]` у модулей выше: новые объявления ставить НЕ
/// между атрибутом и тем, к чему он относится.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 🔴 ПЕРВОЙ строкой: аргументы движку читаются один раз, при создании окна, и позже их не
    // применить. Рубильник — в файле рядом с настройками (`gpu_mode`), чтобы человек с чёрным
    // окном мог вернуть всё как было, не добираясь до настроек ВНУТРИ приложения.
    #[cfg(windows)]
    gpu_mode::apply_env();
    let mut builder = tauri::Builder::default();
    // Desktop-only plugins (driven from the web client via their JS APIs):
    //  * global-shortcut — mute/deafen/screen-share hotkeys fire even when GusVoice is unfocused.
    //  * updater + process — Discord-style auto-update: the client checks on launch, downloads the
    //    signed build and relaunch()es into it.
    //  * notification — OS toasts for mentions/DMs while the window is unfocused (notifications.ts).
    #[cfg(desktop)]
    {
        PENDING_DEEP_LINK.offer(std::env::args_os().filter_map(|arg| arg.into_string().ok()));

        // ⚠️ single-instance регистрируется ПЕРВЫМ — так требует сам плагин: он должен перехватить
        // запуск до того, как остальные плагины начнут занимать ресурсы второго процесса.
        //
        // 🔴 Зачем (#108): приложение закрывается В ТРЕЙ, а человек возвращается к нему кликом по
        // ярлыку на рабочем столе — это самый естественный жест, и именно он поднимал ВТОРОЙ
        // процесс. Дальше два экземпляра входили в LiveKit с ОДНОЙ identity (= userId), сервер
        // вышибал того, кто вошёл раньше, и со стороны это выглядело как «клиент сам замолчал».
        // Плюс каждый экземпляр тянет свой куст msgedgewebview2 — отсюда и лес процессов в
        // диспетчере задач.
        //
        // Колбэк вызывается в УЖЕ РАБОТАЮЩЕМ экземпляре, когда стартует второй; второй после этого
        // завершается сам. `unminimize` перед `show` обязателен: свёрнутое окно от одного `show`
        // остаётся свёрнутым, и клик по ярлыку выглядел бы как «ничего не произошло».
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            use tauri::{Emitter, Manager};
            let has_invite = PENDING_DEEP_LINK.offer(argv);
            if let Some(w) = app.get_webview_window("main") {
                if !splash::is_active() {
                    #[cfg(target_os = "windows")]
                    set_main_webview_shown(&w, true);
                    let _ = w.unminimize();
                    let _ = w.show();
                    let _ = w.set_focus();
                }
                if has_invite {
                    let _ = w.emit("gv://deep-link", ());
                }
            }
        }));
        builder = builder
            .plugin(tauri_plugin_global_shortcut::Builder::new().build())
            .plugin({
                // Пробный откат (`GV_UPDATE_TEST=downgrade`, `splash.rs`): с плагина 2.12 его разрешает
                // только Rust — сравнение «версия другая» вместо «версия новее». Без переменной — как было.
                let updater = tauri_plugin_updater::Builder::new();
                if splash::update_test_downgrade() {
                    updater.default_version_comparator(|current, remote| remote.version != current)
                } else {
                    updater
                }
                .build()
            })
            .plugin(tauri_plugin_process::init())
            .plugin(tauri_plugin_notification::init())
            .plugin(tauri_plugin_dialog::init());
    }
    let context = tauri::generate_context!();
    #[cfg(windows)]
    let Some(startup) = startup_lock::StartupLock::acquire(&context.config().identifier) else {
        eprintln!("GusVoice: could not acquire the startup lock");
        return;
    };
    let app = builder
        .invoke_handler(tauri::generate_handler![
            gv_autostart_enabled,
            gv_autostart_set,
            gv_take_deep_link,
            gv_audio_record_wav,
            gv_stream_audio_start,
            gv_stream_audio_stop,
            gv_screen_sources,
            gv_screen_share_start,
            gv_screen_share_switch,
            gv_screen_share_stop,
            gv_screen_share_stats,
            gv_screen_share_preview,
            gv_shake_window,
            // Диагностика #100 — только Windows: PDH-счётчики видеопамяти и дескрипторов.
            // ⚠️ Атрибут действует РОВНО на одну следующую строку, поэтому он нужен КАЖДОЙ команде
            // отдельно. Забытый на второй строке гейт уронил джобу `apk` целиком (E0433: модуль
            // `diag` на Android выключен) — и уронил молча, рядом с зелёной сборкой десктопа.
            #[cfg(all(target_os = "windows", feature = "diag"))]
            diag::gv_diag_snapshot,
            #[cfg(all(target_os = "windows", feature = "diag"))]
            diag::gv_os_info,
            #[cfg(all(target_os = "windows", feature = "diag"))]
            diag::gv_app_version,
            gv_foreground_window,
            gv_os_idle_ms,
            gv_hide_share_indicator,
            gv_ptt_set_mouse_button,
            gv_ptt_set_key,
            gv_hotkey_set_mouse_mask,
            gv_hotkey_set_keys,
            gv_window_hide,
            gv_app_quit,
            gv_flash_window,
            // Атрибут — на КАЖДУЮ строку (разбор выше, у `diag`): на Android модуля нет.
            #[cfg(desktop)]
            os_notify::gv_notify_clickable,
            #[cfg(desktop)]
            notify_conv::gv_notify_conversation,
            #[cfg(desktop)]
            notify_conv::gv_notify_remove,
            #[cfg(desktop)]
            notify_popup::gv_notify_popup_push,
            #[cfg(desktop)]
            notify_popup::gv_notify_popup_action,
            #[cfg(desktop)]
            notify_popup::gv_notify_popup_layout,
            #[cfg(desktop)]
            notify_popup::gv_notify_popup_monitors,
            #[cfg(desktop)]
            splash::gv_splash_ping,
            #[cfg(desktop)]
            splash::gv_splash_done,
            #[cfg(desktop)]
            splash::gv_launch_splash,
            #[cfg(desktop)]
            splash::gv_splash_active,
            #[cfg(desktop)]
            splash::gv_update_log,
            #[cfg(desktop)]
            pip::gv_pip_arm,
            #[cfg(desktop)]
            splash::gv_update_test_mode,
            gv_open_external,
            gv_tray_set_state,
            gv_overlay_show,
            gv_overlay_hide,
            gv_overlay_set_interactive,
            gv_overlay_set_corner,
            gv_overlay_push_state,
            gv_overlay_get_position,
            gv_overlay_set_position,
            gv_overlay_set_size,
            gv_toast_show,
            gv_toast_hide,
            gv_toast_set_interactive,
            gv_toast_set_corner,
            gv_toast_push_state,
            gv_toast_get_position,
            gv_toast_set_position,
            gv_toast_set_size,
            gv_list_apps,
            gv_overlay_watch,
            gv_set_download_dir,
            gv_show_in_folder,
            #[cfg(target_os = "windows")]
            downloaded_files::gv_downloaded_file,
            gv_close_ack,
            gv_window_covered,
            gv_window_cover_pct,
            gv_game_foreground,
            gv_gpu_accel_get,
            gv_gpu_accel_set
        ])
        .setup(|_app| {
            // Первым создаём main. На десктопе pip::build_main подготовит заставку до первого IPC.
            build_main_window(_app.handle())?;
            #[cfg(desktop)]
            splash::start(_app.handle());
            // System tray + close-to-tray: intercept the window's X, prevent the default close, and
            // let the web client decide (свернуть в трей / выйти / спросить) by handling `gv-close-requested`.
            #[cfg(desktop)]
            {
                use tauri::{Emitter, Manager};
                // Clean up installer temp dirs left behind by past auto-updates.
                purge_updater_leftovers();
                // Следим, накрыло ли наше окно чужим: под игрой рисовать незачем (#193).
                #[cfg(windows)]
                occlusion::watch(_app.handle());
                setup_tray(_app)?;
                // Create the overlay window ONCE, here — `setup` is the safe place to `build()`. Building
                // a WebviewWindow from a sync command/event-handler deadlocks the Windows event loop
                // (the v0.5.38 wedge). It's hidden + click-through; commands only ever show/position it.
                let _ = overlay::ensure(_app.handle(), overlay::ROSTER);
                // Второе окно — всплывающая плашка «кто кого типнул». Создаётся ЗДЕСЬ по той же
                // причине, что и первое: `build()` из команды дедлочит событийный цикл Windows.
                let _ = overlay::ensure(_app.handle(), overlay::TOAST);
                // Третье — свои всплывающие уведомления (G38, `notify_popup.rs`), по той же причине здесь.
                let _ = overlay::ensure(_app.handle(), overlay::NOTIFY);
                if let Some(window) = _app.get_webview_window("main") {
                    let emitter = window.clone();
                    let handle = _app.handle().clone();
                    window.on_window_event(move |event| {
                        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                            api.prevent_close();
                            let id = CLOSE_REQ.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
                            let _ = emitter.emit("gv-close-requested", ());
                            /*
                             * 🔴 **Страховка на случай мёртвого интерфейса (#125/#127, 05.09).**
                             * Решение о закрытии принимает веб-клиент — а если он умер (исключение
                             * при отрисовке сносило всё дерево React), слушать событие некому, и
                             * окно становилось НЕЗАКРЫВАЕМЫМ: крестик не работал, оставался только
                             * диспетчер задач. Снятие процесса Windows записывает как `AppHangB1`,
                             * поэтому два дня это выглядело зависанием — хотя дамп показал
                             * совершенно здоровый процесс в обычном ожидании сообщений.
                             * ⚠️ Ждём не «жив ли фронт», а ПОДТВЕРЖДЕНИЕ, что он взялся за это
                             * закрытие: живой клиент отвечает мгновенно, ещё до показа выбора, и
                             * дальше человек думает сколько угодно. Не ответил за секунду с
                             * небольшим — выходим сами, потому что окно без интерфейса всё равно
                             * бесполезно.
                             */
                            let h = handle.clone();
                            std::thread::spawn(move || {
                                std::thread::sleep(std::time::Duration::from_millis(CLOSE_ACK_MS));
                                if CLOSE_ACK.load(std::sync::atomic::Ordering::SeqCst) < id {
                                    h.exit(0);
                                }
                            });
                        }
                        // Свернули / развернули — погасить или вернуть отрисовку WebView2 (#207).
                        #[cfg(target_os = "windows")]
                        if let tauri::WindowEvent::Resized(_) = event {
                            sync_webview_visibility(&emitter);
                        }
                    });
                }
            }
            #[cfg(target_os = "windows")]
            {
                use tauri::Manager;
                ptt_mouse::init(_app.handle().clone());
                hotkey_key::init(_app.handle().clone());
                // Overlay "выбранные приложения" mode: watcher thread — stays idle until the client
                // calls gv_overlay_watch(true) (opt-in, not always-on).
                start_foreground_watch(_app.handle().clone());
                // Оверлей поверх игр: возвращать его в topmost-группу, когда игра оттуда выбрасывает
                // (бит в стилях при этом остаётся, теряется только позиция — см. overlay.rs).
                #[cfg(target_os = "windows")]
                overlay::start_topmost_guard();
                if let Some(window) = _app.get_webview_window("main") {
                    grant_media_permissions(&window);
                    suppress_screen_capture_ui(&window);
                    disable_browser_chrome(&window);
                    wire_download_notifications(&window);
                }
            }
            Ok(())
        })
        .build(context)
        .expect("error while running tauri application");
    #[cfg(windows)]
    drop(startup);
    app.run(|_app, _event| {
        // Уходим штатно — снимаем отметку «показ идёт», иначе закрытое с работающим показом
        // приложение неотличимо от упавшего и следующий показ теряет второй слой (#109).
        #[cfg(target_os = "windows")]
        if matches!(_event, tauri::RunEvent::Exit) {
            screenshare::clear_active_marker(_app);
        }
    });
}
