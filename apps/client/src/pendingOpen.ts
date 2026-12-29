import { instances } from './config';
import { connectionKey } from './connectionRules';
import { unifiedClientEnabled } from './unifiedClient';

/**
 * «Открыть вот этот сервер сразу после переключения инстанса» (#139, F4, §5.7).
 *
 * 🔴 Намерение переживает ПЕРЕЗАПУСК приложения — в этом весь смысл. Человек жмёт на сервер чужого
 * инстанса в рейле; пока шлюзы открываются по одному, переход туда это перезапуск (тот же путь, что
 * у переключателя инстансов), и без записанного намерения он попадал бы просто «куда-то в тот
 * инстанс» и искал нужный сервер заново.
 *
 * ⚠️ Хранится ВМЕСТЕ с локальным id записи реестра и проверяется при чтении: намерение, оставленное
 * для одного инстанса, не должно сработать в другом, если человек передумал и переключился руками.
 * ⚠️ Одноразовое: прочитали — стёрли. Иначе оно срабатывало бы при каждом следующем запуске.
 */

const KEY = 'gv_pending_open';
let transient: string | null = null;

/** Последний выбор ЛС отменяет ещё не начатый переход, в том числе во время смены площадки. */
export function cancelPendingOpen() {
  transient = null;
  try { sessionStorage.removeItem(KEY); } catch { /* Нет хранилища вкладки. */ }
}

function routeScope(id: string) {
  const record = instances().find((i) => i.id === id);
  return record && connectionKey(record);
}

export interface PendingOpen {
  /** Локальный `id` записи реестра, в которой ждут открытия. */
  instanceId: string;
  serverId: string;
  /**
   * Довести до конкретного канала (#139, F5) — так приходит тап по пушу об упоминании на чужом
   * инстансе. Пусто — открыть сервер и остановиться, как при клике в рейле.
   */
  channelId?: string;
  messageId?: string;
}

export function setPendingOpen(p: PendingOpen): void {
  try {
    if (unifiedClientEnabled()) {
      // Переход не должен сработать в другом окне или после входа другим аккаунтом.
      const scope = routeScope(p.instanceId);
      cancelPendingOpen();
      if (scope) {
        transient = JSON.stringify({ ...p, scope });
        sessionStorage.setItem(KEY, transient);
      }
    } else localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* приватный режим — просто откроется главный экран инстанса */
  }
}

/** Забрать намерение, если оно для ЭТОЙ записи реестра. Чужое и негодное — стираем молча. */
export function takePendingOpen(activeInstanceId: string | null): Omit<PendingOpen, 'instanceId'> | null {
  let raw: string | null = null;
  try {
    if (unifiedClientEnabled()) {
      raw = transient ?? sessionStorage.getItem(KEY);
      cancelPendingOpen();
    } else raw = localStorage.getItem(KEY);
    localStorage.removeItem(KEY);
  } catch {
    if (!raw) return null;
  }
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<PendingOpen> & { scope?: string };
    if (!p || typeof p.serverId !== 'string' || typeof p.instanceId !== 'string') return null;
    if (!activeInstanceId || p.instanceId !== activeInstanceId) return null;
    if (unifiedClientEnabled() && (!p.scope || p.scope !== routeScope(activeInstanceId))) return null;
    return {
      serverId: p.serverId, ...(typeof p.channelId === 'string' ? { channelId: p.channelId } : {}),
      ...(typeof p.messageId === 'string' ? { messageId: p.messageId } : {}),
    };
  } catch {
    return null;
  }
}
