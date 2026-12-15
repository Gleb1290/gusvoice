use std::sync::{Mutex, PoisonError};

const SCHEME: &str = "gusvoice://";

pub(super) struct PendingDeepLink(Mutex<Option<String>>);

impl PendingDeepLink {
    pub(super) const fn new() -> Self {
        Self(Mutex::new(None))
    }

    /// Keep the latest activation until the main WebView takes it.
    pub(super) fn offer(&self, args: impl IntoIterator<Item = String>) -> bool {
        let Some(url) = args.into_iter().find(|arg| {
            arg.len() > SCHEME.len()
                && arg
                    .get(..SCHEME.len())
                    .is_some_and(|prefix| prefix.eq_ignore_ascii_case(SCHEME))
        }) else {
            return false;
        };

        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = Some(url);
        true
    }

    pub(super) fn take(&self) -> Option<String> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner).take()
    }
}

#[cfg(test)]
mod tests {
    use super::PendingDeepLink;

    #[test]
    fn repeat_activation_replaces_startup_and_is_taken_once() {
        let pending = PendingDeepLink::new();
        assert!(pending.take().is_none());
        assert!(pending.offer(["gusvoice://join?invite=FIRST".to_owned()]));
        let latest = "GusVoice://join?invite=SECOND";
        assert!(pending.offer([latest.to_owned()]));
        assert_eq!(pending.take().as_deref(), Some(latest));
        assert!(pending.take().is_none());
        assert!(pending.offer([latest.to_owned()]));
        assert_eq!(pending.take().as_deref(), Some(latest));
    }

    #[test]
    fn ordinary_arguments_leave_pending_activation_alone() {
        let pending = PendingDeepLink::new();
        let startup = "gusvoice://join?invite=FIRST";
        assert!(pending.offer(["1234567890Ж.exe".to_owned(), startup.to_owned()]));
        assert!(!pending.offer(["--flag".to_owned(), "gusvoice://".to_owned()]));
        assert_eq!(pending.take().as_deref(), Some(startup));
    }
}
