import assert from 'node:assert/strict';
import { generateKeyPairSync, webcrypto } from 'node:crypto';
import { after, afterEach, before, beforeEach, mock, test } from 'node:test';
import Fastify, { type FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { RoomServiceClient } from 'livekit-server-sdk';
import { FED_FEATURES, parseGuestSession } from '@gusvoice/shared';
import type { StoredLink } from '../src/federation/linkService.js';
import { createTestDb, type TestDb } from './harness.js';

type Register = typeof import('../src/routes/federationDevice.js').registerDeviceRoutes;
let t: TestDb, auth: typeof import('../src/auth.js');
let home: FastifyInstance, host: FastifyInstance;
let remembered: string, guest: string;
let now: number, banned: boolean, paused: boolean, unsupported: boolean, offline: boolean;
let blocked: 'ip' | 'user' | 'store' | undefined, state: StoredLink['state'] | null;
const day = 86_400_000;
const started = 1_800_000_000_000;
const signing = generateKeyPairSync('ed25519');
const generate = () => webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
let device: Awaited<ReturnType<typeof generate>>, publicKey: string;
const once = new Map<string, number>();

// Два плагина с разными instance_id. В общей тестовой БД живут домашняя и теневая записи.
function dependencies(self: string): Parameters<Register>[1] {
  const peer = self === 'host' ? 'home' : 'host';
  return {
    identity: () => self,
    signingKey: () => ({ kid: 'sample', privateKeyDer: signing.privateKey.export({ type: 'pkcs8', format: 'der' }) }),
    link: async (id) => !state || id !== peer ? null : ({
      instanceId: id, apiBase: 'https://test.invalid/api', clientOrigin: 'https://test.invalid',
      rootKey: 'fixture', domain: 'test.invalid', theirName: null, protocolVersion: 1, state,
      features: unsupported ? [FED_FEATURES.guests] : [FED_FEATURES.guests, FED_FEATURES.guestDevice1],
    }),
    paused: async () => paused,
    banned: async (id, user) => id === 'home' && user === 'owner' && banned,
    refresh: async (link) => { assert.equal(offline, false); return link.features; },
    key: async (_link, kid) => {
      assert.equal(offline, false);
      return kid === 'sample' ? signing.publicKey.export({ format: 'der', type: 'spki' }) : null;
    },
    limit: async (id) => blocked && id.startsWith('fed:device:' + blocked + ':') ? 42 : 0,
    putOnce: async (key, ttl) => {
      if (blocked === 'store') throw new Error('test unavailable');
      if ((once.get(key) ?? 0) > now) return false;
      once.set(key, now + ttl);
      return true;
    },
    take: async (key) => {
      if (blocked === 'store') throw new Error('test unavailable');
      const alive = (once.get(key) ?? 0) > now;
      once.delete(key);
      return alive;
    },
  };
}

before(async () => {
  t = await createTestDb();
  auth = await import('../src/auth.js');
  const { registerDeviceRoutes } = await import('../src/routes/federationDevice.js');
  async function app(id: string) {
    const api = Fastify();
    await api.register(async (scope) => registerDeviceRoutes(scope, dependencies(id)));
    api.get('/protected', { preHandler: auth.requireAuth }, async (req) => ({ id: req.user!.sub }));
    return api;
  }
  home = await app('home');
  host = await app('host');
  device = await generate();
  publicKey = Buffer.from(await webcrypto.subtle.exportKey('spki', device.publicKey)).toString('base64url');
  await t.raw.exec(`
    INSERT INTO users (id, username, display_name, password_hash, verified, approved_at,
      home_instance_id, home_user_id, home_gen, token_generation) VALUES
      ('owner', 'owner', 'Дом', 'fixture', true, now(), null, null, 0, 2),
      ('guest', 'owner@home', 'Гость', 'fixture', true, now(), 'home', 'owner', 2, 3);
    INSERT INTO federation_links (instance_id, domain, api_base, client_origin, root_key, state)
      VALUES ('home', 'home.example', 'https://home.example/api', 'https://home.example', 'fixture', 'active');
    INSERT INTO federation_guest_grants (user_id, instance_id) VALUES ('owner', 'host');
    INSERT INTO servers (id, name, owner_id, federated_access) VALUES ('server', 'Сервер', 'owner', true);
    INSERT INTO server_members (server_id, user_id) VALUES ('server', 'guest');
  `);
});
after(async () => { await home?.close(); await host?.close(); await t?.close(); });

beforeEach(async () => {
  await t.raw.exec('BEGIN');
  now = started;
  mock.method(Date, 'now', () => now);
  banned = paused = unsupported = offline = false;
  state = 'active';
  blocked = undefined;
  once.clear();
  for (const id of ['guest', 'owner']) auth.forgetTokenGeneration(id);
  remembered = auth.signToken({ sub: 'owner', username: 'owner', gen: 2, rememberMe: true });
  guest = auth.signToken({ sub: 'guest', username: 'owner@home', gen: 3 });
});
afterEach(async () => { mock.restoreAll(); await t.raw.exec('ROLLBACK'); });

const bearer = (token: string) => ({ authorization: 'Bearer ' + token });
const get = (token: string) => host.inject({ method: 'GET', url: '/protected', headers: bearer(token) });
const ask = (token = remembered, spki = publicKey) => home.inject({
  method: 'POST', url: '/fed/device-token', payload: { instance_id: 'host', public_key: spki }, headers: bearer(token),
});
const post = (part: string, payload: object, token?: string) => host.inject({
  method: 'POST', url: '/fed/v1/device/' + part, payload, headers: token ? bearer(token) : {},
});
const register = (token: string, session = guest) => post('register', { token }, session);

async function enroll() {
  const approval = await ask();
  assert.equal(approval.statusCode, 200);
  const result = await register(approval.json().token);
  assert.equal(result.statusCode, 200);
  assert.equal(result.headers['cache-control'], 'no-store');
  assert.equal(result.json().expires_at, started + 90 * day);
  return result.json().ticket as string;
}

async function proof(ticket: string, pair = device) {
  const response = await post('challenge', { ticket });
  assert.equal(response.statusCode, 200);
  const { challenge, expires_at } = response.json();
  assert.equal(expires_at, Math.min(now + 60_000, started + 90 * day));
  const data = Buffer.from(JSON.stringify(['gv-guest-device1', ticket, challenge]), 'utf8');
  const raw = await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, data);
  return { ticket, challenge, signature: Buffer.from(raw).toString('base64url') };
}
const recover = async (ticket: string) => post('recover', await proof(ticket));

test('после восьми суток без дома браузерный ключ возвращает ту же гостевую запись', async () => {
  const ticket = await enroll();
  assert.equal(device.privateKey.extractable, false);
  offline = true;
  now += 8 * day;
  assert.equal((await get(guest)).statusCode, 401);
  const result = await recover(ticket);
  assert.equal(result.statusCode, 200);
  const session = parseGuestSession(result.json());
  assert.equal(session?.userId, 'guest');
  assert.equal(session?.expiresAt, now + 8 * day);
  const claims = auth.verifyToken(session!.token);
  assert.equal(claims.deviceUntil, (started + 90 * day) / 1000);
  assert.equal(claims.rememberMe, undefined);
  assert.equal(claims.gen, 3);
  assert.equal((await get(session!.token)).statusCode, 200);
  assert.equal((await ask(session!.token)).statusCode, 403);
});

test('только запомненный вход на доме и уже подтверждённое гостевание допускают регистрацию', async () => {
  assert.equal((await ask(guest)).statusCode, 403);
  assert.equal((await ask(auth.signToken({ sub: 'owner', username: 'owner', gen: 2 }))).statusCode, 403);
  assert.equal((await ask(auth.signChallengeToken({ sub: 'owner', username: 'owner', rememberMe: true }))).statusCode, 401);
  assert.equal((await ask(remembered, 'invalid')).statusCode, 400);
  unsupported = true;
  assert.equal((await ask()).statusCode, 409);
  unsupported = false;
  assert.equal((await ask()).statusCode, 200);
  await t.raw.exec('DELETE FROM federation_guest_grants');
  assert.equal((await ask()).statusCode, 403);
});

test('поручительство дома одноразовое, ни оно, ни билет хоста не являются токенами сессии', async () => {
  const approval = (await ask()).json().token;
  assert.equal((await get(approval)).statusCode, 401);
  assert.equal((await register(approval, remembered)).statusCode, 403);
  assert.equal((await register(guest)).statusCode, 403);
  assert.equal((await post('register', { token: approval })).statusCode, 401);
  const attempts = await Promise.all([register(approval), register(approval)]);
  assert.deepEqual(attempts.map(r => r.statusCode).sort(), [200, 403]);
  const ticket = attempts.find(r => r.statusCode === 200)!.json().ticket;
  assert.equal((await get(ticket)).statusCode, 401);
  assert.equal((await get(ticket.split('.').slice(2).join('.'))).statusCode, 401);
  assert.equal((await register(ticket)).statusCode, 403);
});

test('проверка подписи требует именно подтверждённый ключ и именно выданный одноразовый вызов', async () => {
  const ticket = await enroll();
  const wrong = await proof(ticket, await generate());
  assert.equal((await post('recover', wrong)).statusCode, 401);
  const signed = await proof(ticket);
  assert.equal((await post('recover', { ...signed, challenge: wrong.challenge })).statusCode, 401);
  assert.equal((await post('recover', { ticket, challenge: signed.challenge })).statusCode, 401);
  const race = await Promise.all([post('recover', signed), post('recover', signed)]);
  assert.deepEqual(race.map(r => r.statusCode).sort(), [200, 401]);
  assert.equal((await post('recover', signed)).statusCode, 401);
  assert.equal((await recover(ticket)).statusCode, 200);
});

test('вызов живёт минуту, а на границе 90 суток прекращается и последний вход', async () => {
  const ticket = await enroll();
  const proof1 = await proof(ticket), proof2 = await proof(ticket);
  now += 59_999;
  assert.equal((await post('recover', proof1)).statusCode, 200);
  now++;
  assert.equal((await post('recover', proof2)).statusCode, 401);
  now = started + 90 * day - 1;
  const last = await recover(ticket);
  assert.equal(last.statusCode, 200);
  assert.equal(last.json().expires_at, now + 1);
  const unused = await proof(ticket);
  now++;
  assert.equal((await get(last.json().token)).statusCode, 401);
  assert.equal((await post('recover', unused)).statusCode, 401);
  assert.equal((await post('challenge', { ticket })).statusCode, 401);
});

test('автопродление не сдвигает 90 суток, у обычных гостевых сессий прежний режим', async () => {
  const ticket = await enroll();
  now += day;
  const normal = (await get(guest)).headers['x-refresh-token'];
  assert.equal(auth.verifyToken(String(normal)).deviceUntil, undefined);
  now = started + 81 * day;
  const result = await recover(ticket);
  now += day;
  const refreshed = String((await get(result.json().token)).headers['x-refresh-token']);
  const claims = auth.verifyToken(refreshed);
  assert.equal(claims.deviceUntil, (started + 90 * day) / 1000);
  now += day;
  assert.equal((await get(refreshed)).headers['x-refresh-token'], undefined);
  now = started + 90 * day;
  assert.equal((await get(refreshed)).statusCode, 401);
});

test('выход на хосте отзывает текущую сессию и билет даже при наличии свежей подписи устройства', async () => {
  const ticket = await enroll();
  const signed = await proof(ticket);
  assert.equal((await get(guest)).statusCode, 200);
  await auth.bumpTokenGeneration('guest');
  assert.equal((await get(guest)).statusCode, 401);
  assert.equal((await post('recover', signed)).statusCode, 403);
  assert.equal((await recover(ticket)).statusCode, 403);
});

test('отзыв во время отключения федерации хранится весь срок билета, доступен только хосту и гасит вход', async () => {
  const ticket = await enroll();
  mock.method(Redis.prototype, 'connect', async () => {});
  mock.method(Redis.prototype, 'publish', async () => 0);
  mock.method(RoomServiceClient.prototype, 'listRooms', async () => []);
  const { env } = await import('../src/env.js');
  const rev = await import('../src/federation/guestRevocation.js');
  const enabled = env.federation.enabled;
  try {
    env.federation.enabled = false;
    assert.deepEqual(await rev.revokeSessionsEverywhere({ userId: 'owner', gen: 3 }), []);
    env.federation.enabled = true;
    assert.equal(await rev.pruneRevocations(now + 90 * day), 0);
    assert.deepEqual(await rev.revocationsSince(null, null, 1, 'other'), []);
    const [row] = await rev.revocationsSince(null, null, 1, 'host');
    assert.equal(row.gen, 3);
    await rev.applyRevocation({ instanceId: 'home', homeUserId: row.userId, gen: row.gen, account: false });
    assert.equal((await get(guest)).statusCode, 401);
    assert.equal((await recover(ticket)).statusCode, 403);
  } finally { env.federation.enabled = enabled; }
});

test('подмена домашней пары, отзыв дома или удаление записи делают ранее выписанный билет недействительным', async () => {
  const ticket = await enroll();
  await t.raw.exec("UPDATE users SET home_gen = 3 WHERE id = 'guest'");
  assert.equal((await recover(ticket)).statusCode, 403);
  await t.raw.exec("UPDATE users SET home_gen = 2, home_instance_id = 'new' WHERE id = 'guest'");
  assert.equal((await recover(ticket)).statusCode, 403);
  await t.raw.exec("UPDATE users SET home_instance_id = 'home', home_user_id = 'another' WHERE id = 'guest'");
  assert.equal((await recover(ticket)).statusCode, 403);
  await t.raw.exec("UPDATE users SET home_user_id = 'owner', deleted_at = now() WHERE id = 'guest'");
  assert.equal((await recover(ticket)).statusCode, 403);
});

test('бан, потеря доверия, разрыв, пауза и утрата последнего доступного сервера закрывают вход', async () => {
  const ticket = await enroll();
  banned = true;
  assert.equal((await recover(ticket)).statusCode, 403);
  banned = false;
  paused = true;
  assert.equal((await recover(ticket)).statusCode, 409);
  paused = false;
  state = 'trust-lost';
  assert.equal((await recover(ticket)).statusCode, 409);
  state = null;
  assert.equal((await recover(ticket)).statusCode, 403);
  state = 'active';
  unsupported = true;
  offline = true;
  assert.equal((await recover(ticket)).statusCode, 409);
  unsupported = false;
  await t.raw.exec("UPDATE server_members SET state = 'closed_by_host'");
  assert.equal((await recover(ticket)).statusCode, 403);
  await t.raw.exec("UPDATE server_members SET state = 'active'; UPDATE servers SET federated_access = false");
  assert.equal((await recover(ticket)).statusCode, 403);
  await t.raw.exec("UPDATE servers SET federated_access = true; INSERT INTO server_federation_exclusions (server_id, instance_id) VALUES ('server','home')");
  assert.equal((await recover(ticket)).statusCode, 403);
  await t.raw.exec('DELETE FROM server_federation_exclusions');
  assert.equal((await recover(ticket)).statusCode, 200);
  await t.raw.exec('DELETE FROM server_members');
  assert.equal((await recover(ticket)).statusCode, 403);
});

test('лимиты адреса и аккаунта работают отдельно, сбой одноразового хранилища не разрешает вход', async () => {
  const ticket = await enroll();
  const signed = await proof(ticket);
  blocked = 'ip';
  assert.equal((await post('challenge', {})).statusCode, 429);
  blocked = 'user';
  const wait = await post('challenge', { ticket });
  assert.equal(wait.statusCode, 429);
  assert.equal(wait.headers['retry-after'], '42');
  blocked = 'store';
  assert.equal((await post('challenge', { ticket })).statusCode, 503);
  const result = await post('recover', signed);
  assert.equal(result.statusCode, 503);
  assert.deepEqual(result.json(), { error: 'unavailable' });
  assert.equal((await get(guest)).statusCode, 200);
});
