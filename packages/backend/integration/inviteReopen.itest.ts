import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { eq } from 'drizzle-orm';
import Fastify from 'fastify';
import * as schema from '../src/db/schema.js';
import * as inviteLookup from '../src/inviteLookup.js';
import * as inviteRules from '../src/inviteRules.js';
import * as guestRules from '../src/federation/guestRules.js';
import * as linkRules from '../src/federation/linkRules.js';
import { serverFixture } from './botsServers.harness.js';
import { createTestDb, type TestDb } from './harness.js';

let t: TestDb;
before(async () => { t = await createTestDb(); });
after(async () => { await t?.close(); const { pool } = await import('../src/db/index.js'); await pool.end(); });

async function fixture() {
  let paused = false;
  const f = await serverFixture(t, undefined, {
    real: ['routes/invites'],
    values: {
      inviteLookup, inviteRules, 'federation/guestRules': guestRules, 'federation/linkRules': linkRules,
      'federation/instanceMeta': { readInstanceMeta: async () => ({ paused }) },
      'federation/links': { listLinks: async () => assert.fail('внешний каталог здесь не используется') },
      env: { env: { federation: { enabled: true } } },
      authGuard: { clientIp: () => '192.0.2.2' },
      inviteGuard: { inviteLockRemaining: async () => 0, recordInviteFailure: async () => 0 },
      'routes/servers': { buildBootstrap: async (id: string) => ({ server: { id } }) },
    },
  });
  const app = Fastify();
  await app.register(f.load('routes/invites').inviteRoutes);
  await app.ready();
  const call = (userId: string, method: 'GET' | 'POST' = 'GET') =>
    app.inject({ method, url: '/invites/token', headers: { 'x-user': userId } });
  await t.db.insert(schema.invites).values({
    code: 'token', serverId: 'server', inviterId: 'owner', maxUses: 1, expiresAt: new Date(Date.now() + 120_000),
  });
  const uses = async () => (await t.db.select().from(schema.invites))[0]!.uses;
  const close = async () => { await app.close(); await f.clean(); };
  const link = async () => {
    await t.db.update(schema.servers).set({ federatedAccess: true });
    await t.db.insert(schema.federationLinks).values({
      instanceId: 'peer', domain: 'other.example', apiBase: 'https://other.example',
      clientOrigin: 'https://other.example', rootKey: 'fixture', state: 'active',
    });
    await t.db.update(schema.users).set({ homeInstanceId: 'peer', homeUserId: 'remote' })
      .where(eq(schema.users.id, 'outsider'));
  };
  return { call, close, uses, link, pause: (value: boolean) => { paused = value; } };
}

test('два одновременных входа оставляют одно членство и один расход, постороннему лимит не снимают', async () => {
  const f = await fixture();
  try {
    const join = () => f.call('outsider', 'POST');
    assert.equal((await f.call('outsider')).json().alreadyMember, false);
    assert.deepEqual((await Promise.all([join(), join()])).map((v) => v.statusCode), [200, 200]);
    assert.equal(await f.uses(), 1);
    const existing = await f.call('outsider');
    assert.equal(existing.json().server.id, 'server');
    assert.equal(existing.json().alreadyMember, true);
    assert.equal(existing.headers['cache-control'], 'no-store');
    await t.db.delete(schema.serverMembers).where(eq(schema.serverMembers.userId, 'outsider'));
    assert.equal((await f.call('outsider')).statusCode, 410);
    assert.equal((await join()).statusCode, 410);
    assert.equal(await f.uses(), 1);
  } finally { await f.close(); }
});

test('повторный вход через другую площадку соблюдает состояние связки, запреты и исключения сервера', async () => {
  const f = await fixture();
  try {
    await f.link();
    const check = async (allowed: boolean) => {
      const read = await f.call('outsider');
      assert.equal(read.statusCode, allowed ? 200 : 404, read.body);
      if (!allowed) assert.deepEqual(read.json(), { error: 'invalid invite' });
      assert.equal((await f.call('outsider', 'POST')).statusCode, allowed ? 200 : 403);
      assert.equal(await f.uses(), 1);
    };
    assert.equal((await f.call('outsider', 'POST')).statusCode, 200);
    await check(true);
    f.pause(true); await check(false); f.pause(false);
    await t.db.update(schema.federationLinks).set({ state: 'paused' }); await check(false);
    await t.db.update(schema.federationLinks).set({ state: 'active' });
    await t.db.insert(schema.serverFederationExclusions).values({ serverId: 'server', instanceId: 'peer' });
    await check(false);
    await t.db.delete(schema.serverFederationExclusions);
    await t.db.update(schema.servers).set({ federatedAccess: false }); await check(false);
    await t.db.update(schema.servers).set({ federatedAccess: true });
    await t.db.insert(schema.instanceBans).values({ homeInstanceId: 'peer', homeUserId: 'remote' }); await check(false);
    await t.db.update(schema.instanceBans).set({ removedAt: new Date() }); await check(true);
    await t.db.insert(schema.bans).values({ serverId: 'server', userId: 'outsider', bannedBy: 'owner' }); await check(false);
    await t.db.delete(schema.bans);
    await t.db.update(schema.serverMembers).set({ state: 'closed_by_host' }).where(eq(schema.serverMembers.userId, 'outsider'));
    await check(false);
  } finally { await f.close(); }
});

test('снятое членство не открывается использованным кодом, новое приглашение не возвращает роли', async () => {
  const f = await fixture();
  try {
    await f.link();
    const join = () => f.call('outsider', 'POST');
    assert.equal((await join()).statusCode, 200);
    await t.db.insert(schema.memberRoles).values({ serverId: 'server', userId: 'outsider', roleId: 'manager-role' });
    await t.db.update(schema.serverMembers).set({ state: 'removed' }).where(eq(schema.serverMembers.userId, 'outsider'));
    assert.equal((await f.call('outsider')).statusCode, 410);
    assert.equal((await join()).statusCode, 410);
    await t.db.update(schema.invites).set({ maxUses: 2 });
    assert.equal((await join()).statusCode, 200);
    assert.equal(await f.uses(), 2);
    assert.deepEqual(await t.db.select().from(schema.memberRoles).where(eq(schema.memberRoles.userId, 'outsider')), []);
  } finally { await f.close(); }
});

test('истечение срока и отзыв ссылки действуют даже для активного участника', async () => {
  const f = await fixture();
  try {
    await t.db.update(schema.invites).set({ uses: 1 });
    assert.equal((await f.call('person')).statusCode, 200);
    await t.db.update(schema.invites).set({ expiresAt: new Date(0) });
    for (const method of ['GET', 'POST'] as const) assert.equal((await f.call('person', method)).statusCode, 410);
    await t.db.delete(schema.invites);
    for (const method of ['GET', 'POST'] as const) assert.equal((await f.call('person', method)).statusCode, 404);
  } finally { await f.close(); }
});
