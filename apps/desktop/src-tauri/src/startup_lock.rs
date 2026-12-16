//! На Windows single-instance 2.4.3 создаёт mutex, затем окно для передачи аргументов.
//! Между этими шагами второй процесс видит mutex, не находит окно и продолжает запуск.
//! Сериализуем только инициализацию плагинов. После build() повторные вызовы ярлыка
//! и ссылки-приглашения обслуживает обычный single-instance.

use windows::core::HSTRING;
use windows::Win32::Foundation::{CloseHandle, HANDLE, WAIT_ABANDONED, WAIT_OBJECT_0};
use windows::Win32::System::Threading::{CreateMutexW, ReleaseMutex, WaitForSingleObject};

pub struct StartupLock(HANDLE);

impl StartupLock {
    pub fn acquire(identifier: &str) -> Option<Self> {
        let name = HSTRING::from(format!(r"Local\{identifier}-startup"));
        // Локальный для сеанса, без наследования дочерними процессами. Если первый
        // запуск завис, второй не должен бесконечно ждать или открыть ещё один клиент.
        unsafe {
            let handle = CreateMutexW(None, false, &name).ok()?;
            match WaitForSingleObject(handle, 15_000) {
                WAIT_OBJECT_0 | WAIT_ABANDONED => Some(Self(handle)),
                _ => {
                    let _ = CloseHandle(handle);
                    None
                }
            }
        }
    }
}

impl Drop for StartupLock {
    fn drop(&mut self) {
        // Захват и освобождение на главном потоке, до запуска цикла событий.
        unsafe {
            let _ = ReleaseMutex(self.0);
            let _ = CloseHandle(self.0);
        }
    }
}
