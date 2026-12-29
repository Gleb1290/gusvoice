import { sql } from 'drizzle-orm';
import { db } from '../db/index.js';

/**
 * Первое включение федерации связывает существующие серверы с площадкой.
 * Замена адреса, ключа или физического узла не переписывает пространство id.
 * Чтение и запись старого клиента продолжают идти через те же локальные id.
 */
export async function bindServerOrigin(instanceId: string, database = db) {
  if (!instanceId) throw new Error('Empty federation identity');
  await database.transaction(async (tx) => {
    // В том числе исключаем одновременную вставку без origin старой версией.
    await tx.execute(sql`LOCK TABLE servers IN SHARE ROW EXCLUSIVE MODE`);
    await tx.execute(sql`
      INSERT INTO federation_origin (instance_id) VALUES (${instanceId})
      ON CONFLICT (singleton) DO NOTHING
    `);
    await tx.execute(sql`
      UPDATE servers SET origin_instance_id = gv_server_origin()
      WHERE origin_instance_id IS NULL
    `);
    // Сравниваем старый признак внешнего участника с устойчивым адресом
    // до выдачи первого допуска. При расхождении откатываем всю привязку.
    const mismatch = await tx.execute(sql`
      SELECT 1 FROM federation_participants p
      JOIN users u ON u.id = p.local_user_id
      WHERE p.account_id IS NULL OR p.server_origin IS NULL
         OR (u.home_instance_id IS NOT NULL) IS DISTINCT FROM (p.account_origin <> p.server_origin)
      LIMIT 1
    `);
    if (mismatch.rows.length) throw new Error('Federation membership mapping is ambiguous');
  });
}
