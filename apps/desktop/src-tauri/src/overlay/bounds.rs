//! Coordinates of the roster are signed physical pixels, just like GetWindowRect.
//! Corrections are temporary: the saved position belongs to the main WebView.
use windows::Win32::{
    Foundation::{HWND, RECT},
    Graphics::Gdi::{GetMonitorInfoW, MonitorFromRect, MONITORINFO, MONITOR_DEFAULTTOPRIMARY},
    UI::WindowsAndMessaging::{
        GetGUIThreadInfo, GetWindowRect, GetWindowThreadProcessId, SetWindowPos, GUITHREADINFO,
        GUI_INMOVESIZE, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOSIZE, SWP_NOZORDER,
    },
};

fn fit(r: RECT, work: RECT) -> (i32, i32) {
    let width = r.right.saturating_sub(r.left);
    let height = r.bottom.saturating_sub(r.top);
    let max_x = work.right.saturating_sub(width).max(work.left);
    let max_y = work.bottom.saturating_sub(height).max(work.top);
    if r.right <= work.left || r.left >= work.right || r.bottom <= work.top || r.top >= work.bottom
    {
        // The entire display is gone. Fall back to the default corner on the primary display.
        return (
            max_x.saturating_sub(24).max(work.left),
            work.top.saturating_add(24).min(max_y),
        );
    }
    (r.left.clamp(work.left, max_x), r.top.clamp(work.top, max_y))
}

fn visible_position(rect: RECT) -> Option<(i32, i32)> {
    if rect.left >= rect.right || rect.top >= rect.bottom {
        return None;
    }
    // Win32 chooses the monitor with the largest intersection, including negative origins.
    let monitor = unsafe { MonitorFromRect(&rect, MONITOR_DEFAULTTOPRIMARY) };
    let mut info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if monitor.is_invalid() || !unsafe { GetMonitorInfoW(monitor, &mut info) }.as_bool() {
        return None;
    }
    let area = info.rcWork;
    (area.right > area.left && area.bottom > area.top).then(|| fit(rect, area))
}

pub(super) fn restore(x: i32, y: i32, w: u32, h: u32) -> (i32, i32) {
    let rect = RECT {
        left: x,
        top: y,
        right: x.saturating_add_unsigned(w),
        bottom: y.saturating_add_unsigned(h),
    };
    visible_position(rect).unwrap_or((x, y))
}

/// Called by the existing Win32 watchdog. Never wait for the UI thread, steal focus or change Z order.
pub(super) fn repair(hwnd: HWND) {
    let mut r = RECT::default();
    if unsafe { GetWindowRect(hwnd, &mut r) }.is_err() {
        return;
    }
    let Some((x, y)) = visible_position(r) else {
        return;
    };
    if (x, y) == (r.left, r.top) {
        return;
    }
    let thread = unsafe { GetWindowThreadProcessId(hwnd, None) };
    let mut gui = GUITHREADINFO {
        cbSize: size_of::<GUITHREADINFO>() as u32,
        ..Default::default()
    };
    if thread == 0
        || unsafe { GetGUIThreadInfo(thread, &mut gui) }.is_err()
        || gui.flags.contains(GUI_INMOVESIZE)
    {
        return;
    }
    let flags = SWP_ASYNCWINDOWPOS | SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOSIZE;
    let _ = unsafe { SetWindowPos(hwnd, None, x, y, 0, 0, flags) };
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: i32, y: i32, width: i32, height: i32) -> RECT {
        RECT {
            left: x,
            top: y,
            right: x + width,
            bottom: y + height,
        }
    }

    #[test]
    fn exact_edges_and_negative_origins_are_valid() {
        let work = rect(-1920, -1040, 1920, 1040);
        for (x, y) in [(-1920, -1040), (-240, -140), (-710, -412)] {
            assert_eq!(fit(rect(x, y, 240, 140), work), (x, y));
        }
    }

    #[test]
    fn growing_card_and_taskbar_only_move_the_clipped_axis() {
        let work = rect(48, 36, 1872, 1044);
        assert_eq!(fit(rect(47, 150, 240, 140), work), (48, 150));
        assert_eq!(fit(rect(500, 35, 240, 140), work), (500, 36));
        assert_eq!(fit(rect(1680, 940, 360, 210), work), (1560, 870));
        assert_eq!(fit(rect(100, 100, 2000, 140), work), (48, 100));
    }

    #[test]
    fn removed_display_is_distinct_from_one_visible_pixel() {
        let work = rect(0, 0, 1280, 720);
        assert_eq!(fit(rect(-240, 100, 240, 140), work), (1016, 24));
        assert_eq!(fit(rect(-239, 100, 240, 140), work), (0, 100));
        assert_eq!(fit(rect(2000, 900, 2000, 950), work), (0, 0));
    }
}
