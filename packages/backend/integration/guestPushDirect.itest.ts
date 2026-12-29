import assert from 'node:assert/strict';
import { after, before, beforeEach, mock, test } from 'node:test';
import { FED_EVENTS, Permission } from '@gusvoice/shared';
import Fastify from 'fastify';
import Redis from 'ioredis';
import { ZodError } from 'zod';
import { createTestDb, truncateAll, type TestDb } from './harness.js';
import { testPushDevice } from './pushDevice.harness.js';

const endpoint = 'https://ntfy.example.test/isolated';
const relay = 'https://fcm.example.test/api/push/fcm/fixture_token';
const deviceId = 'a0'.repeat(16);
const phone = testPushDevice();
const valid = { endpoint, deviceId, caps: ['guest1'], platform: 'android', keys: phone.public };
const message = {
  type: 'mention' as const, serverId: 's', channelId: 'c', title: 'Отправитель', body: 'Личное',
  author: 'Содержимое', authorId: 'owner', mid: 'message-id', avatar: 'аватар', ts: 1,
};
const expected = { type: 'mention', deviceId, instanceId: 'host-b', serverId: 's', channelId: 'c' };
const sent: { url: string; init: RequestInit; bytes: Buffer }[] = [];
let t: TestDb, auth: typeof import('../src/auth.js'), push: typeof import('../src/push.js');
let status = 201, host = 'host-b';
const app = Fastify();

before(async () => {
  Object.assign(process.env, {
    FEDERATION_ENABLED: 'true', NTFY_BASE_URL: 'https://ntfy.example.test',
    NTFY_TOKEN: 'synthetic-only', PUSH_FCM_RELAY: 'https://fcm.example.test', FCM_SERVICE_ACCOUNT_B64: '',
  });
  mock.method(Redis.prototype, 'connect', async () => {});
  mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    sent.push({ url, init, bytes: Buffer.from(init.body as Uint8Array) });
    return new Response(null, { status });
  });
  t = await createTestDb();
  auth = await import('../src/auth.js');
  const { redisPub } = await import('../src/realtime.js');
  mock.method(redisPub, 'incr', async () => 1);
  mock.method(redisPub, 'expire', async () => 1);
  const { federation } = await import('../src/federation/instance.js');
  mock.method(federation, 'identity', () => ({ instanceId: host }));
  push = await import('../src/push.js');
  app.setErrorHandler((err, _req, reply) => reply.code(err instanceof ZodError ? 400 : 500).send());
  await app.register((await import('../src/routes/push.js')).pushRoutes);
  await app.ready();
});

beforeEach(async () => {
  await truncateAll(t.raw);
  sent.length = 0;
  status = 201;
  host = 'host-b';
  auth.forgetTokenGeneration('guest');
  await t.raw.exec(`
    INSERT INTO users (id, username, display_name, password_hash) VALUES ('owner', 'owner', 'Owner', 'fixture');
    INSERT INTO users (id, username, display_name, password_hash, home_instance_id, home_user_id, token_generation, home_gen)
    VALUES ('guest', 'local@home-a', 'Guest', 'fixture', 'home-a', 'local', 5, 6);
    INSERT INTO federation_links (instance_id,domain,api_base,client_origin,root_key,state)
    VALUES ('home-a','home.example.test','https://home.example.test/api','https://home.example.test','fixture','active');
    INSERT INTO servers (id, name, owner_id, federated_access) VALUES ('s','Harbor','owner',true);
    INSERT INTO server_members (server_id,user_id) VALUES ('s','owner'),('s','guest');
    INSERT INTO roles (id,server_id,name,permissions,is_guests)
    VALUES ('visitors','s','Guests','${Permission.VIEW_CHANNEL}',true);
    INSERT INTO channels (id,server_id,name,type) VALUES ('c','s','general','text'),('v','s','voice','voice');
  `);
});

after(async () => {
  await app.close();
  mock.restoreAll();
  await t.close();
});

async function request(payload: Record<string, unknown>, user = 'guest', route = 'register', until?: number) {
  const bearer = auth.signToken({ sub: user, username: user, gen: user === 'guest' ? 5 : 0, deviceUntil: until });
  const result = await app.inject({
    method: 'POST', url: '/push/' + route, payload, headers: { authorization: 'Bearer ' + bearer },
  });
  return result.statusCode;
}

async function mention() {
  sent.length = 0;
  await push.sendPushToUsers(['guest', 'guest'], message, { scope: 'server', targetId: 's' });
}

async function registered() {
  assert.equal(await request(valid), 204);
  await mention();
  assert.equal(sent.length, 1);
}

function decode(index = 0, receiver = phone, id = deviceId) {
  const { bytes, init } = sent[index];
  assert.equal(init.redirect, 'manual');
  assert.equal(init.method, 'POST');
  const headers = new Headers(init.headers);
  assert.equal(headers.get('content-type'), 'application/octet-stream');
  assert.equal(headers.get('x-unifiedpush'), '1');
  assert.equal(headers.get('content-encoding'), null);
  assert.equal(bytes.subarray(0, 36).toString('ascii'), 'GVG1' + id);
  return receiver.decode(bytes.subarray(36));
}

test('регистрация на хосте требует согласия гостя, Android, отдельного идентификатора и годных ключей', async () => {
  for (const patch of [
    { caps: ['guest1', 'read1'] }, { caps: ['guest1', 'reply1'] }, { platform: 'web' },
    { keys: null }, { keys: { ...valid.keys, auth: 'AA' } }, { deviceId: deviceId.toUpperCase() },
    { deviceId: deviceId.slice(1) }, { deviceId: deviceId + '0' }, { endpoint: 'https://elsewhere.example.test/topic' },
  ]) assert.equal(await request({ ...valid, ...patch }), 400);
  assert.equal(await request({ ...valid, caps: ['read1'] }), 403);
  assert.equal(await request({ ...valid, caps: undefined }), 403);
  assert.equal(await request(valid, 'owner'), 403);
  assert.equal((await t.raw.query('SELECT id FROM push_devices')).rows.length, 0);
  assert.equal(await request({ endpoint, deviceId: 'legacy' }, 'owner'), 204);
  await registered();
});

test('уведомление содержит только маршрут, а дом получает прежнее событие для остальных устройств', async () => {
  await registered();
  assert.deepEqual(decode(), expected);
  assert.equal(new Headers(sent[0].init.headers).get('authorization'), 'Bearer synthetic-only');
  const out = await t.raw.query('SELECT kind,payload FROM federation_outbox');
  assert.deepEqual(out.rows, [{ kind: FED_EVENTS.guestNotify, payload: {
    user_id: 'local', kind: 'mention', server_id: 's', channel_id: 'c', server_name: 'Harbor',
  } }]);
});

test('гостю без прямой подписки домой уходит только приглашение из видимого текстового канала', async () => {
  await t.raw.exec(`INSERT INTO channels (id,server_id,name,type) VALUES ('private','s','closed','text');
    INSERT INTO channel_overwrites (channel_id,target_id,target_type,deny) VALUES ('private','guest','member','${Permission.VIEW_CHANNEL}')`);
  await push.sendPushToUsers(['guest'], { ...message, channelId: 'private' });
  await mention();
  const out = await t.raw.query("SELECT payload->>'channel_id' AS channel FROM federation_outbox");
  assert.deepEqual(out.rows, [{ channel: 'c' }]);
  assert.equal(sent.length, 0);
});

test('перерегистрация меняет ключи, в FCM нет секрета ntfy, снятие регистрации действует только для владельца', async () => {
  await registered();
  const next = testPushDevice();
  assert.equal(await request({ ...valid, endpoint: relay, keys: next.public }), 204);
  assert.equal(await request({ deviceId }, 'owner', 'unregister'), 204);
  await mention();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, relay);
  assert.equal(new Headers(sent[0].init.headers).get('authorization'), null);
  assert.deepEqual(decode(0, next), expected);
  assert.equal(await request({ deviceId }, 'guest', 'unregister'), 204);
  await mention();
  assert.equal(sent.length, 0);
});

test('отключение звука, заглушка сервера, режим канала и закрытие доступа действуют на прямую доставку', async () => {
  await registered();
  await push.setPushMute('guest', 'server', 's', undefined, true);
  await mention();
  assert.deepEqual(decode(), { ...expected, silent: true });
  await push.setPushMute('guest', 'server', 's');
  await mention();
  assert.equal(sent.length, 0);
  await push.removePushMute('guest', 'server', 's');
  await t.raw.exec("UPDATE channels SET force_muted=true WHERE id='c'");
  await mention();
  assert.equal(sent.length, 0);
  await t.raw.exec(`UPDATE channels SET force_muted=false;
    INSERT INTO channel_overwrites (channel_id,target_id,target_type,deny) VALUES ('c','guest','member','${Permission.VIEW_CHANNEL}')`);
  await mention();
  assert.equal(sent.length, 0);
  await t.raw.exec('DELETE FROM channel_overwrites');
  await mention();
  assert.deepEqual(decode(), expected);
});

test('личные сообщения, звонки, прочтения и входящие уведомления другого хоста не уходят гостевому устройству', async () => {
  await registered();
  sent.length = 0;
  for (const payload of [
    { ...message, type: 'dm' as const, dmId: 'dm' }, { ...message, type: 'call' as const, callId: 'call' },
    { ...message, instanceId: 'another' }, { ...message, serverId: 'another' }, { ...message, channelId: 'v' },
    { ...message, channelId: undefined }, { ...message, dmId: 'dm' },
  ]) await push.sendPushToUsers(['guest'], payload);
  await push.sendReadSyncPush('guest', 'dm', 4);
  assert.equal(sent.length, 0);
});

test('пауза, запрет, удаление и недоступное членство блокируют и отправку, и новую регистрацию', async () => {
  await registered();
  for (const [remove, restore] of [
    ["UPDATE federation_links SET state='paused'", "UPDATE federation_links SET state='active'"],
    [`INSERT INTO instance_settings (key,value) VALUES ('federation_meta','{"paused":true}')`, "DELETE FROM instance_settings"],
    ["UPDATE servers SET federated_access=false", "UPDATE servers SET federated_access=true"],
    ["INSERT INTO server_federation_exclusions (server_id,instance_id) VALUES ('s','home-a')", "DELETE FROM server_federation_exclusions"],
    ["INSERT INTO bans (server_id,user_id) VALUES ('s','guest')", "DELETE FROM bans"],
    ["INSERT INTO instance_bans (home_instance_id,home_user_id) VALUES ('home-a','local')", "DELETE FROM instance_bans"],
    ["UPDATE server_members SET state='removed' WHERE user_id='guest'", "UPDATE server_members SET state='active'"],
  ]) {
    await t.raw.exec(remove);
    await mention();
    assert.equal(sent.length, 0, remove);
    assert.equal(await request(valid), 403, remove);
    await t.raw.exec(restore);
    await mention();
    assert.equal(sent.length, 1, restore);
  }
  await t.raw.exec("UPDATE users SET deleted_at=now() WHERE id='guest'");
  await mention();
  assert.equal(sent.length, 0);
  assert.ok([401, 403].includes(await request(valid)));
});

test('поколения на обеих площадках и смена личности хоста сбрасывают допуск', async () => {
  await registered();
  host = 'new-host';
  await mention();
  assert.equal(sent.length, 0);
  host = 'host-b';
  await t.raw.exec("UPDATE users SET home_gen=home_gen+1 WHERE id='guest'");
  await mention();
  assert.equal(sent.length, 0);
  await registered();
  await t.raw.exec("UPDATE users SET token_generation=token_generation+1 WHERE id='guest'");
  await mention();
  assert.equal(sent.length, 0);
  assert.ok([401, 403].includes(await request(valid)));
});

test('срок прямой регистрации ограничен меньшим из сроков сессии и устройства, включая точную границу', async ctx => {
  const now = Math.floor(Date.now() / 1000);
  const clock = ctx.mock.method(Date, 'now', () => now * 1000);
  const { guestPushGrant } = await import('../src/pushGuest.js');
  assert.equal(await guestPushGrant('guest', { gen: 5 }), null);
  assert.equal(await guestPushGrant('guest', { gen: 5, exp: now + 60, deviceUntil: now }), null);
  assert.equal(await guestPushGrant('guest', { gen: 5, exp: now, deviceUntil: now + 60 }), null);
  assert.equal(await request({ ...valid, exp: now + 999, gen: 9, deviceUntil: now + 900 }, 'guest', 'register', now + 72), 204);
  clock.mock.mockImplementation(() => (now + 71) * 1000);
  await mention();
  assert.equal(new Headers(sent[0].init.headers).get('ttl'), '1');
  clock.mock.mockImplementation(() => (now + 72) * 1000);
  await mention();
  assert.equal(sent.length, 0);
});

test('при порче сохранённых ключей или адреса нет ни запасного открытого текста, ни запроса на чужой хост', async () => {
  await registered();
  for (const column of ["auth='AA'", "p256dh='AA'", "endpoint='https://invalid.example.test/'", "caps='guest1,broken'"]) {
    await t.raw.exec('UPDATE push_devices SET ' + column);
    await mention();
    assert.equal(sent.length, 0, column);
    await registered();
  }
  status = 410;
  await mention();
  assert.equal(sent.length, 1);
  await mention();
  assert.equal(sent.length, 0);
});
