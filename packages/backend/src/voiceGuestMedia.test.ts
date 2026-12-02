import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it, type TestContext } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as shared from '@gusvoice/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import jwt from 'jsonwebtoken';
import * as livekit from 'livekit-server-sdk';
import ts from 'typescript';

const mediaSource = readFileSync(new URL('./voiceGuestMedia.ts', import.meta.url), 'utf8');
const mediaModule = ts.transpileModule(mediaSource, {
  fileName: 'voiceGuestMedia.ts',
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

const now = Date.UTC(2030, 0, 2, 3, 4, 5);
const issuer = 'voice-guest-test';
const signingMaterial = 'fixture-only-voice-guest-jwt-signing-material';
const externalUrl = 'wss://voice-test.invalid/livekit';
const internalUrl = 'http://internal-livekit-test.invalid:7880';
const sessionId = 'guest-session-a';
const channelId = 'private-voice-channel';
const nickname = 'Гость в голосе';
const bearer = Buffer.alloc(32, 0x67).toString('base64url');
const guestIdentity = 'voiceguest:' + sessionId;
const guestRoom = 'guestvoice_' + sessionId;
const sessionPath = '/api/voice-guest/session';
const voicePath = sessionPath + '/voice';

type Mode = 'listen' | 'speak';
type Roster = { id: string; name: string }[];
type Ticket = { room: string; url: string; token: string; participants: Roster };
type Claims = jwt.JwtPayload & { name?: string; video?: livekit.VideoGrant };

function fixture(t: TestContext, mode: Mode = 'listen', remainingMs = 4 * 60 * 60_000) {
  // Одни и те же часы для REST-обработчика и настоящего SDK, включая граничный TTL.
  t.mock.timers.enable({ apis: ['Date'], now });
  const session = {
    id: sessionId,
    channelId,
    serverName: 'Тестовый сервер',
    channelName: 'Тестовый канал',
    nickname,
    mode,
    expiresAt: new Date(now + remainingMs).toISOString(),
  };
  const sessions = new Map([[bearer, session]]);
  const redis = new Map<string, string>([
    ['voiceguest:relay:alive', '1'],
    ['voiceguest:ready:' + sessionId, '1'],
  ]);
  const demands: string[] = [];
  const redisPub = {
    exists: async (key: string) => Number(redis.has(key)),
    get: async (key: string) => redis.get(key) ?? null,
    // Подменяем атомарный запрос admission. Исполнение Lua и работа relay за пределами фикстуры.
    async eval(_script: string, keyCount: number, leasesKey: string, demandKey: string, id: string) {
      assert.equal(keyCount, 2);
      assert.equal(leasesKey, 'voiceguest:leases');
      assert.equal(demandKey, 'voiceguest:demand:' + id);
      demands.push(id);
      redis.set(demandKey, '1');
      return 1;
    },
  };
  const deps: Record<string, unknown> = {
    '@gusvoice/shared': shared,
    'livekit-server-sdk': livekit,
    './authGuard.js': { clientIp: () => '192.0.2.10', rateHit: async () => 0 },
    './env.js': { env: { livekit: { apiKey: issuer, apiSecret: signingMaterial, urlExternal: externalUrl, urlInternal: internalUrl } } },
    './realtime.js': { redisPub },
    './routes/voiceGuests.js': {
      loadVoiceGuestSession: async (token: string) => sessions.get(token) ?? null,
      loadVoiceGuestSessionById: async (id: string) => [...sessions.values()].find((row) => row.id === id) ?? null,
    },
  };

  const module = { exports: {} };
  runInNewContext(mediaModule, {
    module,
    exports: module.exports,
    Date,
    require(id: string) {
      assert.ok(Object.hasOwn(deps, id), 'Неожиданная зависимость медиамаршрутов: ' + id);
      return deps[id];
    },
    // HTTP-тест управляет heartbeat и ready напрямую и не запускает фоновый lease worker.
    setInterval: () => ({ unref() {} }),
    clearInterval: () => {},
  }, { filename: 'voiceGuestMedia.ts' });
  const { voiceGuestMediaRoutes } = module.exports as {
    voiceGuestMediaRoutes: (app: FastifyInstance) => Promise<void>;
  };
  const app = Fastify();
  t.after(() => app.close());
  app.register(voiceGuestMediaRoutes, { prefix: '/api' });

  return {
    session,
    redis,
    demands,
    revoke: () => sessions.delete(bearer),
    info: () => app.inject({ method: 'GET', url: sessionPath, headers: { authorization: 'Bearer ' + bearer } }),
    voice: () => app.inject({ method: 'POST', url: voicePath, headers: { authorization: 'Bearer ' + bearer } }),
  };
}

function verifyTicket(ticket: Ticket, seconds: number, mode: Mode) {
  const { token, ...publicInfo } = ticket;
  assert.deepEqual(publicInfo, { room: guestRoom, url: externalUrl, participants: [] });
  assert.notEqual(ticket.room, shared.roomForChannel(channelId));
  // Проверяем подпись настоящего JWT и claims, которые получит LiveKit.
  const claims = jwt.verify(token, signingMaterial, {
    algorithms: ['HS256'], issuer, subject: guestIdentity,
  }) as Claims;
  assert.equal(claims.name, nickname);
  assert.equal(claims.nbf, now / 1000);
  assert.equal(claims.exp, now / 1000 + seconds);
  assert.deepEqual(claims.video, {
    roomJoin: true,
    room: guestRoom,
    canSubscribe: true,
    canPublish: mode === 'speak',
    canPublishSources: mode === 'speak' ? ['microphone'] : [],
    canPublishData: false,
    canUpdateOwnMetadata: false,
  });
}

it('слушатель получает билет на 30 секунд для отдельной комнаты и может только подписываться на медиа', async (t) => {
  const f = fixture(t);
  const response = await f.voice();
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['cache-control'], 'no-store');
  verifyTicket(response.json<Ticket>(), 30, 'listen');
});

it('говорящий публикует только микрофон, билет заканчивается вместе с короткой сессией', async (t) => {
  const f = fixture(t, 'speak', 8_000);
  const response = await f.voice();
  assert.equal(response.statusCode, 200);
  const ticket = response.json<Ticket>();
  verifyTicket(ticket, 8, 'speak');
  const atExpiry = Date.parse(f.session.expiresAt) / 1000;
  assert.throws(() => jwt.verify(ticket.token, signingMaterial, {
    algorithms: ['HS256'], issuer, clockTimestamp: atExpiry,
  }), { name: 'TokenExpiredError' });
});

it('при остатке в одну секунду сессия ещё получает билет, при меньшем остатке выдача прекращается', async (t) => {
  const f = fixture(t, 'listen', 1_000);
  const valid = await f.voice();
  assert.equal(valid.statusCode, 200);
  verifyTicket(valid.json<Ticket>(), 1, 'listen');

  // Хранилище может вернуть ещё активную сессию, пока остаётся доля секунды.
  t.mock.timers.setTime(now + 1);
  const tooLate = await f.voice();
  assert.equal(tooLate.statusCode, 401);
  assert.equal(Object.hasOwn(tooLate.json(), 'token'), false);
});

it('после отзыва прежний Bearer получает 401 на чтение сессии и повторную выдачу билета', async (t) => {
  const f = fixture(t);
  assert.equal((await f.voice()).statusCode, 200);
  f.revoke();
  for (const request of [f.info, f.voice]) {
    const denied = await request();
    assert.equal(denied.statusCode, 401);
    assert.equal(denied.headers['cache-control'], 'no-store');
    assert.deepEqual(Object.keys(denied.json()), ['error']);
  }
  assert.deepEqual(f.demands, [sessionId], 'отозванная сессия не продлевает запрос relay');
});

it('без heartbeat relay билет недоступен даже при сохранённой отметке готовности', async (t) => {
  const f = fixture(t);
  f.redis.delete('voiceguest:relay:alive');
  const response = await f.voice();
  assert.equal(response.statusCode, 503);
  assert.equal(response.json().code, 'guest_voice_unavailable');
  assert.equal(response.headers['retry-after'], undefined);
  assert.equal(Object.hasOwn(response.json(), 'token'), false);
  assert.deepEqual(f.demands, []);
});

it('до готовности своего relay гость получает 503 с Retry-After, затем тот же запрос получает билет', async (t) => {
  const f = fixture(t);
  f.redis.delete('voiceguest:ready:' + sessionId);
  f.redis.set('voiceguest:ready:another-guest', '1');
  const starting = await f.voice();
  assert.equal(starting.statusCode, 503);
  assert.equal(starting.json().code, 'guest_voice_starting');
  assert.equal(starting.headers['retry-after'], '1');
  assert.equal(Object.hasOwn(starting.json(), 'token'), false);
  assert.deepEqual(f.demands, [sessionId]);

  f.redis.set('voiceguest:ready:' + sessionId, '1');
  const ticket = await f.voice();
  assert.equal(ticket.statusCode, 200);
  verifyTicket(ticket.json<Ticket>(), 30, 'listen');
});

it('сессия и билет отдают id и имена участников своего канала без самого гостя и служебного relay', async (t) => {
  const f = fixture(t);
  f.redis.set('presence:ch:' + channelId, JSON.stringify([
    { userId: 'member-a', displayName: 'Участник', avatarUrl: '/avatar', serverMuted: true, speaking: true },
    { userId: guestIdentity, displayName: nickname },
    { userId: 'voiceguest:other', displayName: 'Другой гость', camera: false },
    { userId: 'botlisten:lease', displayName: 'Служебная подписка' },
  ]));
  f.redis.set('presence:ch:another-channel', JSON.stringify([
    { userId: 'other-member', displayName: 'Из соседнего канала' },
  ]));
  const participants = [
    { id: 'member-a', name: 'Участник' },
    { id: 'voiceguest:other', name: 'Другой гость' },
  ];

  const info = await f.info();
  assert.equal(info.statusCode, 200);
  assert.equal(info.headers['cache-control'], 'no-store');
  assert.deepEqual(info.json(), {
    serverName: f.session.serverName,
    channelName: f.session.channelName,
    nickname,
    mode: 'listen',
    expiresAt: f.session.expiresAt,
    participants,
  });
  const ticket = await f.voice();
  assert.equal(ticket.statusCode, 200);
  assert.deepEqual(ticket.json<Ticket>().participants, participants);
});
