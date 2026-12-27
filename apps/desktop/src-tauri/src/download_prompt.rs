//! One native folder picker per WebView2 download. The callbacks own COM objects and
//! must stay on the webview thread. Only the title and selected path cross threads.
use super::{save_download, DownloadInfo};
use std::{cell::RefCell, collections::VecDeque, path::PathBuf};
use tauri::{Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2DownloadOperation, ICoreWebView2DownloadStartingEventArgs,
};

struct Request {
    name: String,
    resume: Box<dyn FnOnce(Option<PathBuf>)>,
}

#[derive(Default)]
struct Queue(VecDeque<Request>);

impl Queue {
    fn push(&mut self, request: Request) -> Option<String> {
        self.0.push_back(request);
        (self.0.len() == 1).then(|| self.0[0].name.clone())
    }

    fn take(&mut self) -> Option<(Request, Option<String>)> {
        let current = self.0.pop_front()?;
        Some((current, self.0.front().map(|r| r.name.clone())))
    }
}

thread_local! {
    static REQUESTS: RefCell<Queue> = RefCell::new(Queue::default());
}

fn choose(app: tauri::AppHandle, name: String, resume: impl FnOnce(Option<PathBuf>) + 'static) {
    let first = REQUESTS.with(|q| {
        q.borrow_mut().push(Request {
            name,
            resume: Box::new(resume),
        })
    });
    if let Some(name) = first {
        show(app, name);
    }
}

fn show(app: tauri::AppHandle, name: String) {
    // Leave DownloadStarting before opening the dialog. Never block WebView2's event loop.
    tauri::async_runtime::spawn_blocking(move || {
        let dir = app.get_webview_window("main").and_then(|window| {
            app.dialog()
                .file()
                .set_parent(&window)
                .set_title(format!("Куда сохранить «{name}»?"))
                .blocking_pick_folder()?
                .into_path()
                .ok()
        });
        let next_app = app.clone();
        let _ = app.run_on_main_thread(move || {
            // Completing a deferral can re-enter WebView2. Release the queue borrow first.
            if let Some((request, next)) = REQUESTS.with(|q| q.borrow_mut().take()) {
                (request.resume)(dir);
                if let Some(name) = next {
                    show(next_app, name);
                }
            }
        });
    });
}

pub(super) fn ask(
    app: &tauri::AppHandle,
    args: ICoreWebView2DownloadStartingEventArgs,
    op: ICoreWebView2DownloadOperation,
    name: String,
    url: String,
) -> windows::core::Result<()> {
    let info = DownloadInfo {
        name,
        url,
        path: String::new(),
        dir: String::new(),
    };
    // Keep the original operation, including blob URLs and authenticated responses.
    // Never fall back to the default Downloads folder on failure or cancellation.
    let Ok(deferral) = (unsafe { args.GetDeferral() }) else {
        unsafe { args.SetCancel(true)? };
        let _ = app.emit("gv-download-failed", info);
        return Ok(());
    };
    let _ = app.emit("gv-download-choosing", info.clone());
    let app = app.clone();
    choose(app.clone(), info.name.clone(), move |dir| {
        if let Some(dir) = dir {
            let _ = save_download(&app, &args, &op, info.name, info.url, dir);
        } else {
            let _ = unsafe { args.SetCancel(true) };
            let _ = app.emit("gv-download-cancelled", info);
        }
        let _ = unsafe { deferral.Complete() };
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::rc::Rc;

    #[test]
    fn separate_answers_even_for_identical_names_and_a_cancellation() {
        let mut queue = Queue::default();
        let answers = Rc::new(RefCell::new(Vec::new()));
        for (i, name) in ["a.zip", "a.zip", "b.txt"].into_iter().enumerate() {
            let result = answers.clone();
            let opened = queue.push(Request {
                name: name.into(),
                resume: Box::new(move |dir| result.borrow_mut().push((i, dir))),
            });
            assert_eq!(opened.as_deref(), (i == 0).then_some("a.zip"));
        }
        let expected = vec![
            (0, Some(PathBuf::from("C:/A"))),
            (1, None),
            (2, Some(PathBuf::from("D:/B"))),
        ];
        for (i, dir) in &expected {
            let (request, next) = queue.take().unwrap();
            (request.resume)(dir.clone());
            assert_eq!(next.as_deref(), [Some("a.zip"), Some("b.txt"), None][*i]);
        }
        assert_eq!(*answers.borrow(), expected);
        assert!(queue.take().is_none());
    }
}
