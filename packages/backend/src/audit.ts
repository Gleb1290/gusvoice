import type { AuditAction } from '@gusvoice/shared';
import { db } from './db/index.js';
import { auditLog } from './db/schema.js';
import { id } from './util.js';

export const BOT_LISTENING_AUDIT_ACTION = 'bot.listening.update';

export interface AuditOptions {
  targetType?: string;
  targetId?: string;
  data?: Record<string, unknown>;
}

/**
 * Append an entry to a server's audit trail. Audit writes are best-effort: a failure here
 * must never break the action that triggered it, so errors are swallowed (and logged).
 *
 * 🔴 `action` — закрытый союз, а не строка. Так новое действие невозможно завести, не написав
 * для него человеческую строку в журнале: клиент разбирает тот же союз исчерпывающе, и типы
 * падают. Ровно этой связи не было до 06.09, и пятнадцать действий печатались кодом.
 */
export async function writeAudit(
  serverId: string,
  actorId: string,
  action: AuditAction,
  opts: AuditOptions = {},
): Promise<void> {
  try {
    await insertAudit(db, serverId, actorId, action, opts);
  } catch (err) {
    console.error('[audit] failed to write entry', action, err);
  }
}

type AuditWriter = Pick<typeof db, 'insert'>;
type InstanceAuditAction = typeof BOT_LISTENING_AUDIT_ACTION;

/** Instance settings and their audit entry are written in the same transaction. */
export async function writeInstanceAudit(
  tx: AuditWriter, actorId: string, action: InstanceAuditAction, opts: AuditOptions,
): Promise<void> {
  await insertAudit(tx, null, actorId, action, opts);
}

async function insertAudit(
  writer: AuditWriter, serverId: string | null, actorId: string, action: AuditAction | InstanceAuditAction, opts: AuditOptions,
): Promise<void> {
  await writer.insert(auditLog).values({
    id: id(),
    serverId,
    actorId,
    action,
    targetType: opts.targetType ?? null,
    targetId: opts.targetId ?? null,
    data: opts.data ?? {},
  });
}
