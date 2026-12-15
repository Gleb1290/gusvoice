import assert from 'node:assert/strict';
import { after, before, mock, test } from 'node:test';
import Fastify from 'fastify';
import Redis from 'ioredis';
import { createTestDb, type TestDb } from './harness.js';

let t: TestDb;
let cleanup: typeof import('../src/cleanup.js');

before(async () => {
  mock.method(Redis.prototype, 'connect', async () => {});
  mock.method(Redis.prototype, 'publish', async () => 0);
  t = await createTestDb();
  cleanup = await import('../src/cleanup.js');
  await t.raw.exec(`
    INSERT INTO users (id, username, display_name, password_hash) VALUES ('owner', 'owner', 'Owner', 'hash');
    INSERT INTO servers (id, name, owner_id) VALUES ('s', 'Server', 'owner');
    INSERT INTO server_members (server_id, user_id) VALUES ('s', 'owner');
    INSERT INTO server_economy (server_id, enabled, payout_minutes) VALUES ('s', true, 5);
  `);
});
after(async () => {
  await t.close();
  mock.restoreAll();
});

for (const [now, expected] of [
  ['2026-12-14', '2025-06-14'],
  ['2025-08-31', '2024-02-29'],
  ['2026-08-31', '2025-02-28'],
  ['2027-03-31', '2025-09-30'],
]) {
  test(`граница хранения за 18 месяцев от ${now} сохраняет время UTC и учитывает длину месяца`, async () => {
    const time = 'T23:59:58.123Z';
    const clock = new Date(now + time);
    const run = cleanup.createVoiceActivityPurger({
      now: () => clock,
      deleteOlderThan: async (cutoff) => {
        assert.equal(cutoff.toISOString(), expected + time);
        return 2;
      },
    });
    assert.equal(await run(), 2);
    assert.equal(clock.toISOString(), now + time);
    assert.equal(clock.getTime() - cleanup.diagCutoff(clock).getTime(), 7 * 86400_000);
  });
}

test('очистка удаляет только срезы строго старше 18 месяцев, повтор ничего не удаляет', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-08-31T12:00:00Z') });
  await t.raw.exec(`
    INSERT INTO voice_activity (id, server_id, user_id, channel_id, seconds, peers, created_at)
    SELECT id, 's', 'owner', 'v', 60, 0, at_time::timestamptz FROM (VALUES
      ('old', '2025-02-28T11:59:59.999Z'), ('boundary', '2025-02-28T12:00:00Z'),
      ('inside', '2025-02-28T12:00:00.001Z'), ('year', '2025-08-31T12:00:00Z')
    ) AS sample(id, at_time);
  `);
  assert.equal(await cleanup.purgeOldVoiceActivity(), 1);
  assert.equal(await cleanup.purgeOldVoiceActivity(), 0);
  const kept = await t.raw.query<{ id: string }>('SELECT id FROM voice_activity ORDER BY id');
  assert.deepEqual(kept.rows.map(row => row.id), ['boundary', 'inside', 'year']);
});

test('архив не увеличивает выплату, срез ровно за 90 суток попадает в предпросмотр и в начисление', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-01T12:00:00Z') });
  const { economyRoutes } = await import('../src/routes/economy.js');
  const { signToken } = await import('../src/auth.js');
  const app = Fastify();
  try {
    await app.register(economyRoutes);
    await t.raw.exec(`
      DELETE FROM voice_activity;
      UPDATE server_economy SET accrual_since = '2026-11-01T12:00:00Z' WHERE server_id = 's';
      INSERT INTO voice_activity (id, server_id, user_id, channel_id, seconds, peers, created_at)
      VALUES ('archive', 's', 'owner', 'v', 60, 1, '2026-09-02T11:59:59.999Z'),
             ('recent', 's', 'owner', 'v', 300, 1, '2026-09-02T12:00:00Z'),
             ('live', 's', 'owner', 'v', 120, 1, '2026-11-01T12:00:00Z');
    `);
    const token = signToken({ sub: 'owner', username: 'owner', gen: 0 });
    const preview = await app.inject({
      method: 'POST', url: '/servers/s/economy/retro/preview', payload: {},
      headers: { authorization: 'Bearer ' + token },
    });
    assert.equal(preview.statusCode, 200);
    assert.equal(preview.json().samples, 1);
    assert.ok(preview.json().granted > 0);
    const paid = await app.inject({
      method: 'POST', url: '/servers/s/economy/retro', payload: {},
      headers: { authorization: 'Bearer ' + token },
    });
    assert.equal(paid.statusCode, 200);
    assert.equal(paid.json().granted, preview.json().granted);
    const ledger = await t.raw.query("SELECT data->>'seconds' AS seconds FROM coin_ledger WHERE reason='retro'");
    assert.deepEqual(ledger.rows, [{ seconds: '300' }]);
  } finally {
    await app.close();
  }
});
