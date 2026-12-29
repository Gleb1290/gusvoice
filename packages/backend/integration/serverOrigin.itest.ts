import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { createTestDb, truncateAll, type TestDb } from './harness.js';

let t: TestDb;
let bind: typeof import('../src/federation/serverOrigin.js').bindServerOrigin;

before(async () => {
  t = await createTestDb();
  bind = (await import('../src/federation/serverOrigin.js')).bindServerOrigin;
});
after(async () => {
  await t?.close();
  await (await import('../src/db/index.js')).pool.end();
});
beforeEach(async () => {
  await truncateAll(t.raw);
  await t.raw.exec(`
    INSERT INTO users (id, username, display_name, password_hash, home_instance_id, home_user_id) VALUES
      ('u','owner','Same','fixture',NULL,NULL),
      ('shadow','u@b','Same','fixture','b','u'),
      ('no-membership','u@c','Same','fixture','c','u');
    INSERT INTO servers(id,name,owner_id) VALUES ('s','Test','u');
    INSERT INTO server_members(server_id,user_id,state) VALUES
      ('s','u','active'), ('s','shadow','closed_by_host');
  `);
});

test('старое членство, одинаковые id и закрытый доступ переживают смену адреса и повторное связывание', async () => {
  await bind('a');
  await t.raw.exec("UPDATE users SET display_name = 'Changed' WHERE id = 'shadow'");
  await bind('other-route');
  const { rows } = await t.raw.query(`SELECT server_origin, account_origin, account_id, local_user_id, state
    FROM federation_participants ORDER BY account_origin`);
  assert.deepEqual(rows, [
    { server_origin: 'a', account_origin: 'a', account_id: 'u', local_user_id: 'u', state: 'active' },
    { server_origin: 'a', account_origin: 'b', account_id: 'u', local_user_id: 'shadow', state: 'closed_by_host' },
  ]);
});

test('старый писатель создаёт сервер с тем же происхождением при откате приложения', async () => {
  await bind('a');
  await t.raw.exec("INSERT INTO servers(id,name,owner_id) VALUES ('second','Second','u')");
  const { rows } = await t.raw.query('SELECT DISTINCT origin_instance_id FROM servers');
  assert.deepEqual(rows, [{ origin_instance_id: 'a' }]);
});

test('конфликт своей и чужой личности полностью откатывает привязку, права и членство остаются', async () => {
  await assert.rejects(bind('b'), /ambiguous/);
  const { rows } = await t.raw.query('SELECT origin_instance_id FROM servers');
  assert.deepEqual(rows, [{ origin_instance_id: null }]);
  await bind('a');
  assert.equal((await t.raw.query('SELECT * FROM federation_participants')).rows.length, 2);
});
