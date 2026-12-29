import type { Attachment } from '@gusvoice/shared';
import { api } from './api';
import { newClientId } from './clientId';
import { toOutboxRef } from './convStore';
import { sharePlan, type SharePlan } from './longTextRules';
import { useStore } from './store';

/**
 * «Поделиться в…» — отправка сразу в несколько мест (09.10, мультивыбор как у Telegram: `ShareBox` / `DialogsActivity` в
 * режиме «поделиться» — отметили беседы, «Отправить (N)» шлёт всем, без захода в каждую). Принятое из чужого приложения
 * (текст и файлы, `ShareIncoming`) уходит в каждое место ОТДЕЛЬНЫМ сообщением: файлы + текст подписью (как одна отправка из
 * поля), «Комментарий» окна — отдельным сообщением ПЕРЕД ним (как у Telegram: комментарий первым). Места идут по очереди,
 * сбой одного не останавливает остальные.
 *
 * Оба пути — те же ручки, что у поля ввода: беседы (`convUpload` + `convSend`), каналы серверов (`uploadAttachment` +
 * `sendMessage`). Старого пути ЛС (`/api/dm*`) у клиента нет с 09.10.
 */

export type ShareTarget = { kind: 'conv' | 'channel'; id: string };

export interface SharePayload {
  /** Текст принятого (в подпись к файлам или отдельным сообщением, если файлов нет). */
  text: string;
  files: readonly File[];
  /** Поле «Комментарий» окна выбора, уже после `trim`. */
  comment: string;
}

/** Одно место: что вышло. `ok` — всё ушло. */
export interface ShareResult {
  target: ShareTarget;
  ok: boolean;
  error?: unknown;
}

/** Отправка в одно место по готовой раскладке (`sharePlan`); бросает при первом же сбое. */
async function sendOne(t: ShareTarget, files: readonly File[], plan: Extract<SharePlan, { ok: true }>, check: () => void): Promise<void> {
  const st = useStore.getState();
  // Одно сообщение: канал сервера / беседа; вложения грузятся перед отправкой.
  const sendText = async (content: string, upload: readonly File[]): Promise<void> => {
    check();
    if (t.kind === 'channel') {
      const atts: Attachment[] = [];
      for (const f of upload) {
        atts.push(await api.uploadAttachment(t.id, f));
        check();
      }
      const message = await api.sendMessage(t.id, content, atts);
      check();
      st.appendMessage(t.id, message);
    } else {
      const refs = [];
      for (const f of upload) {
        refs.push(toOutboxRef(await api.convUpload(t.id, f)));
        check();
      }
      const msg = await api.convSend(t.id, { clientId: newClientId(), content, attachments: refs });
      check();
      useStore.getState().convAfterSend(t.id, msg);
    }
  };
  // Порядок как у Telegram: комментарий (кусками) → файлы с подписью → остаток текста (кусками).
  for (const c of plan.comment) await sendText(c, []);
  if (files.length > 0) await sendText(plan.caption, files);
  for (const part of plan.tail) await sendText(part, []);
}

/** Всем по очереди; результат на каждое место (сбой одного не мешает остальным). */
export async function sendShareTo(targets: readonly ShareTarget[], p: SharePayload): Promise<ShareResult[]> {
  const out: ShareResult[] = [];
  const { instanceEpoch, user } = useStore.getState();
  const check = () => {
    const now = useStore.getState();
    if (instanceEpoch !== now.instanceEpoch || user?.id !== now.user?.id) {
      throw new Error('Подключение изменилось. Проверьте отправленные сообщения.');
    }
  };
  /* Длинный текст (09.10, как у Telegram): сверх предела сообщения режется на несколько (`splitLongText`), подпись не
     режется. Раскладка одна на все места; сверх 8 пределов — отказ каждому месту словами, ничего не уходит. */
  const plan = sharePlan(p.text, p.comment, p.files.length > 0);
  if (!plan.ok) return targets.map((target) => ({ target, ok: false, error: new Error(plan.error) }));
  for (const target of targets) {
    try {
      await sendOne(target, p.files, plan, check);
      out.push({ target, ok: true });
    } catch (error) {
      out.push({ target, ok: false, error });
    }
  }
  return out;
}
