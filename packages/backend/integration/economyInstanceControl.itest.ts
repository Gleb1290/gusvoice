import assert from 'node:assert/strict';
import { test } from 'node:test';
import { has, Permission } from '@gusvoice/shared';
import { createTestDb } from './harness.js';

test('держатель может закрыть управление монетами на одном сервере даже для владельца', async () => {
  const t = await createTestDb();
  const { setSuperAdminId } = await import('../src/auth.js');
  const { getMemberContext, getChannelPermissionsForServers } = await import('../src/permissions.js');
  try {
    setSuperAdminId('holder');
    await t.raw.exec(`
      INSERT INTO users (id, username, display_name, password_hash)
        VALUES ('owner', 'owner', 'Owner', 'fixture'), ('staff', 'staff', 'Staff', 'fixture');
      INSERT INTO servers (id, name, owner_id) VALUES ('one', 'One', 'owner'), ('two', 'Two', 'owner');
      INSERT INTO server_members (server_id, user_id)
        VALUES ('one','owner'), ('two','owner'), ('one','staff'), ('two','staff');
      INSERT INTO channels (id, name, server_id, type) VALUES ('one-chat','Chat','one','text'), ('two-chat','Chat','two','text');
    `);
    for (const server of ['one', 'two']) {
      const id = server + '-admin';
      await t.raw.query('INSERT INTO roles (id, server_id, name, permissions) VALUES ($1,$2,$3,$4)',
        [id, server, 'Staff', String(Permission.ADMINISTRATOR | Permission.MANAGE_ECONOMY)]);
      await t.raw.query('INSERT INTO member_roles (server_id, user_id, role_id) VALUES ($1,$2,$3)', [server,'staff',id]);
    }
    async function check(server: string, user: string, expected: boolean) {
      const ctx = await getMemberContext(server, user);
      assert.ok(ctx);
      assert.equal(has(ctx.serverPermissions, Permission.MANAGE_ECONOMY), expected);
      assert.ok(has(ctx.serverPermissions, Permission.MANAGE_SERVER));
      const batch = (await getChannelPermissionsForServers(user, ['one','two'])).get(server);
      assert.ok(batch);
      assert.equal(has(batch.ctx.serverPermissions, Permission.MANAGE_ECONOMY), expected);
      assert.equal(has(batch.perms.get(server + '-chat')!, Permission.MANAGE_ECONOMY), expected);
    }
    await check('one', 'owner', true);
    await t.raw.exec("UPDATE servers SET economy_instance_only=true WHERE id='one'");
    for (const user of ['owner', 'staff']) {
      await check('one', user, false);
      await check('two', user, true);
    }
    await check('one', 'holder', true);
    await t.raw.exec("UPDATE servers SET economy_instance_only=false WHERE id='one'");
    await check('one', 'owner', true);
    await check('one', 'staff', true);
  } finally {
    setSuperAdminId(null);
    await t.close();
  }
});
