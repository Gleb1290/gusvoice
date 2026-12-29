import { serverHost } from '../config';
import { confirmAction } from '../confirm';
import { useGuestPermissions, setGuestPermission } from '../guestPush';
import { GUEST_PUSH_MAX, type GuestTarget } from '../guestPushRules';
import { Toggle } from './Toggle';

async function enable(target: GuestTarget) {
  const host = serverHost(target.entry.apiUrl);
  const channel = target.path === 'embedded'
    ? 'Для этого хоста телефон создаст отдельный адрес и будет поддерживать фоновое соединение.'
    : 'Хост получит адрес доставки этого телефона. Его также использует домашний инстанс. Из соображений безопасности телефон будет принимать по этому адресу только зашифрованные уведомления. Для старого домашнего сервера может потребоваться обновление.';
  const ok = await confirmAction({
    title: 'Получать упоминания напрямую от ' + host + '?',
    body: channel + ' Хост сможет отправлять уведомления, даже когда дом недоступен. Текст сообщения и имя автора в них не показываются. Разрешение можно отключить в любой момент.',
    confirmLabel: 'Разрешить',
  });
  if (ok) setGuestPermission(target, true);
}

function detail(row: ReturnType<typeof useGuestPermissions>[number]) {
  if (row.status === 'storage') return 'Телефону не удалось сохранить ключи. Выключите прямую доставку и попробуйте снова.';
  if (!row.allowed) {
    if (row.full) return 'Можно включить до ' + GUEST_PUSH_MAX + ' прямых подключений.';
    return row.online ? 'Через домашний инстанс' : 'Включить можно после подключения к этому хосту.';
  }
  if (row.status === 'pending') return 'Проверяем доставку…';
  if (row.status === 'legacy') return 'Нужен хост с поддержкой прямых уведомлений по HTTPS.';
  if (row.status === 'endpoint') return 'Нет адреса доставки. Проверьте настройку уведомлений Android.';
  if (row.status === 'rejected') return 'Хост отклонил регистрацию. Проверьте вход и адрес доставки.';
  if (row.active) return 'Напрямую, пока действует вход на этом устройстве';
  return 'Доставка через дом. Повторим регистрацию при подключении.';
}

/** Список берём с устройства. Отключение должно работать и без домашнего каталога. */
export function GuestPushSettings() {
  const rows = useGuestPermissions();
  if (!rows.length) return null;
  return (
    <section aria-label="Прямые уведомления">
      <div className="settings-group-label" style={{ marginTop: 18 }}>Прямые уведомления</div>
      <p className="muted">
        По умолчанию упоминания приходят через домашнюю площадку. Для доставки при потере связи с ней
        разрешите уведомления отдельно для каждой площадки. Выбрано {rows.filter((row) => row.allowed).length} из {GUEST_PUSH_MAX}.
      </p>
      {rows.map((row) => {
        const { target, allowed, full, online } = row;
        const host = serverHost(target.entry.apiUrl);
        const hint = 'guest-push-' + target.id;
        return (
          <div className="settings-row" key={target.id}>
            <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              <span>{host}</span>
              <div id={hint} className="muted" role="status" style={{ fontSize: 13 }}>{detail(row)}</div>
            </div>
            <Toggle checked={allowed} label={'Упоминания напрямую от ' + host} describedBy={hint}
              disabled={!allowed && (!online || full)}
              onChange={(on) => on ? void enable(target) : setGuestPermission(target, false)} />
          </div>
        );
      })}
    </section>
  );
}
