import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { Permission as P } from '@gusvoice/shared';
import { eq } from 'drizzle-orm';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest, type InjectOptions } from 'fastify';
import * as schema from '../src/db/schema.js';
import { serverFixture } from './botsServers.harness.js';
import { createTestDb, type TestDb } from './harness.js';

const clientOrigin = 'https://voice.dev.invalid';
const adminPath = '/channels/voice/voice-guests';
const publicPath = '/voice-guest/invites';
const sessionPath = '/voice-guest/session';
const createRight = P.VIEW_CHANNEL | P.CONNECT | P.CREATE_INVITE;
const retryKey = () => randomBytes(32).toString('base64url');
const bearer = (token: string) => ({ authorization: 'Bearer ' + token });
let t: TestDb;
let app: FastifyInstance;
let fixture: Awaited<ReturnType<typeof serverFixture>>;
let routes: typeof import('../src/routes/voiceGuests.js');
let available: boolean;
let counters: Map<string, number>;
let limiterAvailable: boolean;

before(async () => { t = await createTestDb(); });
after(async () => { await t?.close(); });

beforeEach(async () => {
  available = true;
  limiterAvailable = true;
  counters = new Map();
  fixture = await serverFixture(t, undefined, {
    real: ['routes/voiceGuests', 'voiceGuestStore'],
    values: {
      env: { env: { clientOrigin, redisUrl: 'redis://unused.invalid', linkThreats: { enabled: false } } },
      voiceGuestMedia: { voiceGuestsAvailable: async () => available },
      auth: {
        isSuperAdmin: () => false,
        superAdminId: () => null,
        requireAuth: async (req: FastifyRequest, reply: FastifyReply) => {
          const id = req.headers['x-user'];
          if (typeof id !== 'string') return reply.code(401).send({ error: 'unauthorized' });
          req.user = { sub: id, username: id };
        },
      },
      authGuard: {
        clientIp: (req: FastifyRequest) => req.ip,
        rateHit: async (key: string, max: number) => {
          if (!limiterAvailable) throw new Error('limiter offline');
          const hits = (counters.get(key) ?? 0) + 1;
          counters.set(key, hits);
          return hits <= max ? 0 : 60;
        },
      },
    },
  });
  await t.db.insert(schema.channels).values({ id: 'other-voice', serverId: 'server', name: 'другой голос', type: 'voice' });
  routes = fixture.load('routes/voiceGuests');
  app = Fastify();
  await app.register(routes.voiceGuestRoutes);
});
afterEach(async () => {
  await app?.close();
  await fixture?.clean();
});

async function inject(method: InjectOptions['method'], url: string, payload?: InjectOptions['payload'], actor?: string) {
  return app.inject({ method, url, payload, headers: actor ? { 'x-user': actor } : {} });
}

function policy(enabled: boolean, mode: 'listen' | 'speak' = 'listen', actor = 'owner') {
  return inject('PATCH', adminPath, { enabled, mode }, actor);
}

async function issue(mode: 'listen' | 'speak' = 'listen', actor = 'owner') {
  const res = await inject('POST', adminPath + '/invites', { mode }, actor);
  assert.equal(res.statusCode, 200, res.body);
  return res.json<{ code: string; expiresAt: string; url: string }>();
}

function join(code: string, key: string, nickname = '  Гость  ') {
  return inject('POST', publicPath + '/' + code + '/join', { nickname, retryKey: key });
}

async function joined(code: string, key = retryKey()) {
  const res = await join(code, key);
  assert.equal(res.statusCode, 200, res.body);
  return res.json<{ sessionToken: string }>().sessionToken;
}

async function entries() {
  const res = await inject('GET', adminPath + '/invites', undefined, 'owner');
  assert.equal(res.statusCode, 200, res.body);
  return res.json<{ invites: Array<{
    id: string; mode: 'listen' | 'speak'; expiresAt: string; closed: boolean;
    guest: { id: string; nickname: string; revoked: boolean } | null;
  }> }>().invites;
}

async function grant(perms: bigint) {
  await t.db.update(schema.roles).set({ permissions: String(perms) }).where(eq(schema.roles.id, 'manager-role'));
}

test('при остановленном медиа сессии читаются, а их отзыв, выход и выключение продолжают работать', async () => {
  await policy(true);
  const { code } = await issue();
  const leaveToken = await joined(code);
  const revokeToken = await joined((await issue()).code);
  const deleteToken = await joined((await issue()).code);
  const disableToken = await joined((await issue()).code);
  const leaving = await routes.loadVoiceGuestSession(leaveToken);
  const revoking = await routes.loadVoiceGuestSession(revokeToken);
  const deleting = await routes.loadVoiceGuestSession(deleteToken);
  assert.ok(leaving && revoking && deleting);
  const toDelete = (await entries()).find(({ guest }) => guest?.id === deleting.id);
  assert.ok(toDelete);

  available = false;
  limiterAvailable = false;
  const preview = await inject('GET', publicPath + '/' + code);
  assert.equal(preview.statusCode, 503);
  assert.equal(preview.headers['cache-control'], 'no-store');
  assert.equal((await join(code, retryKey())).statusCode, 503);
  assert.equal((await inject('POST', adminPath + '/invites', { mode: 'listen' }, 'owner')).statusCode, 503);
  assert.equal((await policy(true, 'speak')).statusCode, 503);
  assert.deepEqual((await inject('GET', adminPath, undefined, 'owner')).json(), { enabled: true, mode: 'listen' });
  assert.ok(await routes.loadVoiceGuestSession(leaveToken));
  assert.ok(await routes.loadVoiceGuestSessionById(leaving.id));
  assert.equal(await routes.loadVoiceGuestSession(''), null);

  const invitePath = adminPath + '/invites/' + toDelete.id;
  assert.equal((await inject('POST', invitePath + '/close', undefined, 'owner')).statusCode, 204);
  assert.ok(await routes.loadVoiceGuestSession(deleteToken));
  assert.equal((await inject('DELETE', invitePath, undefined, 'owner')).statusCode, 204);
  assert.equal(await routes.loadVoiceGuestSession(deleteToken), null);
  assert.equal((await inject('DELETE', adminPath + '/sessions/' + revoking.id, undefined, 'owner')).statusCode, 204);
  assert.equal(await routes.loadVoiceGuestSessionById(revoking.id), null);
  assert.equal((await app.inject({ method: 'DELETE', url: sessionPath, headers: bearer(leaveToken) })).statusCode, 204);
  assert.equal(await routes.loadVoiceGuestSession(leaveToken), null);
  assert.equal((await policy(false)).statusCode, 200);
  assert.equal(await routes.loadVoiceGuestSession(disableToken), null);
});

test('настройки закрыты по умолчанию и доступны уполномоченному местному человеку в голосовом канале', async () => {
  assert.equal((await inject('GET', adminPath)).statusCode, 401);
  assert.deepEqual((await inject('GET', adminPath, undefined, 'owner')).json(), { enabled: false, mode: 'listen' });
  assert.equal((await policy(true, 'listen', 'manager')).statusCode, 403);
  assert.equal((await inject('PATCH', '/channels/channel/voice-guests', { enabled: true, mode: 'listen' }, 'owner')).statusCode, 404);
  await grant(P.VIEW_CHANNEL | P.MANAGE_CHANNELS);
  assert.deepEqual((await policy(true, 'speak', 'manager')).json(), { enabled: true, mode: 'speak' });
  await t.db.update(schema.users).set({ homeInstanceId: 'foreign' }).where(eq(schema.users.id, 'manager'));
  assert.equal((await policy(false, 'listen', 'manager')).statusCode, 404);
});

test('приглашать может локальный участник с CREATE_INVITE, VIEW_CHANNEL и CONNECT, для speak нужен SPEAK', async () => {
  await policy(true, 'speak');
  const mint = (mode: 'listen' | 'speak') => inject('POST', adminPath + '/invites', { mode }, 'manager');
  for (const permission of [P.CREATE_INVITE, P.VIEW_CHANNEL, P.CONNECT]) {
    await grant(createRight & ~permission);
    assert.equal((await mint('listen')).statusCode, permission === P.VIEW_CHANNEL ? 404 : 403);
  }
  await grant(createRight);
  assert.equal((await mint('listen')).statusCode, 200);
  assert.equal((await mint('speak')).statusCode, 403);
  await grant(createRight | P.SPEAK);
  assert.equal((await mint('speak')).statusCode, 200);
  await policy(true, 'listen');
  assert.equal((await mint('speak')).statusCode, 409);
  await t.db.update(schema.users).set({ bot: true }).where(eq(schema.users.id, 'manager'));
  assert.equal((await mint('listen')).statusCode, 404);
});

test('ссылка действует четыре часа и открывает только голосовую сессию, имена берутся из БД', async () => {
  const start = Date.now();
  await policy(true);
  const { code, expiresAt, url } = await issue();
  const end = Date.now();
  assert.equal(url, clientOrigin + '/g/' + code);
  assert.match(code, /^[A-Za-z0-9_-]{43}$/);
  const mintedAt = Date.parse(expiresAt) - 4 * 60 * 60 * 1000;
  assert.ok(mintedAt >= start && mintedAt <= end);
  const preview = await inject('GET', publicPath + '/' + code);
  assert.equal(preview.statusCode, 200, preview.body);
  assert.equal(preview.headers['referrer-policy'], 'no-referrer');
  assert.deepEqual(preview.json(), { serverName: 'Сервер', channelName: 'голос', mode: 'listen', expiresAt });
  const token = await joined(code);
  const [entry] = await entries();
  assert.equal(entry.guest?.nickname, 'Гость');
  const expected = {
    id: entry.guest?.id, channelId: 'voice', serverName: 'Сервер', channelName: 'голос',
    nickname: 'Гость', mode: 'listen', expiresAt: new Date(expiresAt),
  };
  const active = await routes.loadVoiceGuestSession(token);
  assert.ok(active?.expiresAt instanceof Date);
  assert.deepEqual({ ...active }, expected);
  const heartbeat = await routes.loadVoiceGuestSessionById(active.id);
  assert.ok(heartbeat?.expiresAt instanceof Date);
  assert.deepEqual({ ...heartbeat }, expected);
  assert.equal(await routes.loadVoiceGuestSession(expected.id!), null);
  assert.equal(await routes.loadVoiceGuestSessionById(token), null);
  assert.equal((await inject('GET', adminPath, undefined)).statusCode, 401);
  assert.equal((await t.db.select().from(schema.serverMembers)).length, 3);
  assert.equal((await t.db.select({ id: schema.users.id }).from(schema.users)).length, 4);
  assert.equal((await t.db.select().from(schema.voiceGuestInvites))[0].codeHash, createHash('sha256').update(code).digest('hex'));
  assert.equal((await t.db.select().from(schema.voiceGuestSessions))[0].tokenHash, createHash('sha256').update(token).digest('hex'));
});

test('одновременные входы занимают одно место, повтор с тем же ключом возвращает прежний токен', async () => {
  await policy(true);
  const { code } = await issue();
  const keys = [retryKey(), retryKey()];
  const responses = await Promise.all(keys.map((key) => join(code, key)));
  assert.deepEqual(responses.map((res) => res.statusCode).sort(), [200, 409]);
  const winner = responses.findIndex((res) => res.statusCode === 200);
  const same = await Promise.all([join(code, keys[winner]), join(code, keys[winner], 'Новый ник')]);
  for (const res of same) {
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(res.json(), responses[winner].json());
  }
  assert.equal((await t.db.select().from(schema.voiceGuestSessions)).length, 1);
  assert.equal((await entries())[0].guest?.nickname, 'Гость');
});

test('закрытие оставляет выданный доступ и retry, удаление приглашения отзывает доступ', async () => {
  await policy(true);
  const { code } = await issue();
  const key = retryKey();
  const token = await joined(code, key);
  const [{ id, guest }] = await entries();
  const invitePath = adminPath + '/invites/' + id;
  assert.equal((await inject('POST', invitePath + '/close', undefined, 'owner')).statusCode, 204);
  assert.equal((await inject('GET', publicPath + '/' + code)).statusCode, 404);
  assert.ok(await routes.loadVoiceGuestSession(token));
  assert.equal(await joined(code, key), token);
  assert.equal((await join(code, retryKey())).statusCode, 409);
  assert.equal((await entries())[0].closed, true);
  assert.equal((await inject('DELETE', invitePath, undefined, 'owner')).statusCode, 204);
  assert.equal(await routes.loadVoiceGuestSession(token), null);
  assert.equal(await routes.loadVoiceGuestSessionById(guest!.id), null);
  assert.equal((await join(code, key)).statusCode, 404);
  const unused = await issue();
  const [next] = await entries();
  await inject('POST', adminPath + '/invites/' + next.id + '/close', undefined, 'owner');
  assert.equal((await join(unused.code, retryKey())).statusCode, 404);
});

test('выход навсегда требует bearer; администратор отзывает гостя только в нужном канале', async () => {
  await policy(true);
  const first = await issue();
  const key = retryKey();
  const token = await joined(first.code, key);
  assert.equal((await inject('DELETE', sessionPath + '?token=' + token)).statusCode, 401);
  assert.ok(await routes.loadVoiceGuestSession(token));
  assert.equal((await app.inject({ method: 'DELETE', url: sessionPath, headers: bearer(token) })).statusCode, 204);
  assert.equal((await app.inject({ method: 'DELETE', url: sessionPath, headers: bearer(token) })).statusCode, 204);
  assert.equal((await join(first.code, key)).statusCode, 404);
  assert.equal(await routes.loadVoiceGuestSession(token), null);
  const second = await issue();
  const secondToken = await joined(second.code);
  const [{ guest }] = (await entries()).filter(({ guest: current }) => current?.revoked === false);
  const suffix = '/voice-guests/sessions/' + guest!.id;
  assert.equal((await inject('DELETE', '/channels/other-voice' + suffix, undefined, 'owner')).statusCode, 404);
  assert.ok(await routes.loadVoiceGuestSession(secondToken));
  assert.equal((await inject('DELETE', '/channels/voice' + suffix, undefined, 'owner')).statusCode, 204);
  assert.equal(await routes.loadVoiceGuestSessionById(guest!.id), null);
  assert.ok((await entries()).every(({ guest: current }) => current?.revoked));
});

test('снятие прав выдающего отзывает допуск при предпросмотре, повторе и heartbeat', async () => {
  await policy(true, 'speak');
  await grant(createRight | P.SPEAK);
  const { code } = await issue('speak', 'manager');
  const key = retryKey();
  const token = await joined(code, key);
  const active = await routes.loadVoiceGuestSession(token);
  assert.ok(active);
  await t.db.insert(schema.channelOverwrites).values({
    channelId: 'voice', targetType: 'member', targetId: 'manager', deny: String(P.SPEAK),
  });
  assert.equal((await inject('GET', publicPath + '/' + code)).statusCode, 404);
  assert.equal((await join(code, key)).statusCode, 404);
  assert.equal(await routes.loadVoiceGuestSession(token), null);
  assert.equal(await routes.loadVoiceGuestSessionById(active.id), null);
});

test('понижение режима отзывает speak, выключение отзывает все сессии без восстановления', async () => {
  await policy(true, 'speak');
  const speak = await issue('speak');
  const listen = await issue('listen');
  const speakToken = await joined(speak.code);
  const listenToken = await joined(listen.code);
  await policy(true, 'listen');
  assert.equal(await routes.loadVoiceGuestSession(speakToken), null);
  assert.ok(await routes.loadVoiceGuestSession(listenToken));
  await policy(false);
  assert.equal(await routes.loadVoiceGuestSession(listenToken), null);
  await policy(true, 'speak');
  assert.equal(await routes.loadVoiceGuestSession(speakToken), null);
  assert.equal(await routes.loadVoiceGuestSession(listenToken), null);
  assert.ok((await entries()).every(({ closed, guest }) => closed && guest?.revoked));
});

test('истечение срока и удаление канала прекращают допуск', async () => {
  await policy(true);
  const first = await issue();
  const key = retryKey();
  const expired = await joined(first.code, key);
  await t.db.update(schema.voiceGuestInvites).set({ expiresAt: new Date(0) });
  assert.equal((await inject('GET', publicPath + '/' + first.code)).statusCode, 404);
  assert.equal((await join(first.code, key)).statusCode, 404);
  assert.equal(await routes.loadVoiceGuestSession(expired), null);
  const next = await issue();
  const token = await joined(next.code);
  assert.equal((await t.db.select().from(schema.voiceGuestInvites)).length, 1);
  await t.db.delete(schema.channels).where(eq(schema.channels.id, 'voice'));
  assert.equal((await t.db.select().from(schema.voiceGuestSessions)).length, 0);
  assert.equal(await routes.loadVoiceGuestSession(token), null);
});

test('канал принимает двадцать приглашений, освобождение места позволяет выпустить ещё одно', async () => {
  await policy(true);
  await grant(createRight);
  for (const actor of ['owner', 'manager']) {
    for (let i = 0; i < 10; i++) await issue('listen', actor);
  }
  assert.equal((await entries()).length, 20);
  counters.clear();
  assert.equal((await inject('POST', adminPath + '/invites', { mode: 'listen' }, 'owner')).statusCode, 409);
  const [{ id }] = await entries();
  await inject('DELETE', adminPath + '/invites/' + id, undefined, 'owner');
  await issue();
  assert.equal((await entries()).length, 20);
});

test('некорректный ник и слабый по длине ключ не занимают слот, частота запросов ограничена', async () => {
  await policy(true);
  const { code } = await issue();
  assert.equal((await join(code, 'a'.repeat(31))).statusCode, 400);
  assert.equal((await join(code, retryKey(), 'на\0')).statusCode, 400);
  assert.equal((await join(code, retryKey(), 'а'.repeat(65))).statusCode, 400);
  const accepted = await join(code, 'a'.repeat(32), 'а'.repeat(64));
  assert.equal(accepted.statusCode, 200, accepted.body);
  for (let i = 0; i < 11; i++) assert.equal((await join(code, retryKey())).statusCode, 409);
  const limited = await join(code, 'a'.repeat(32));
  assert.equal(limited.statusCode, 429);
  assert.equal(limited.headers['retry-after'], '60');
  limiterAvailable = false;
  assert.equal((await inject('GET', publicPath + '/' + code)).statusCode, 503);
});
