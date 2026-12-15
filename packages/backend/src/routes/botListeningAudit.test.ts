import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { runInNewContext } from 'node:vm';
import { PGlite } from '@electric-sql/pglite';
import * as shared from '@gusvoice/shared';
import * as orm from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import ts from 'typescript';
import { z } from 'zod';
import * as schema from '../db/schema.js';

function load<T>(file: URL, dependencies: Record<string, unknown>): T {
  const source = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} as T };
  runInNewContext(source, {
    module, exports: module.exports,
    require(name: string) {
      assert.ok(Object.hasOwn(dependencies, name), 'Зависимость тестового маршрута: ' + name);
      return dependencies[name];
    },
  });
  return module.exports;
}

it('опрос вызывает LiveKit только для канала со включённым слушателем', async (t) => {
  const raw = new PGlite();
  t.after(() => raw.close());
  await raw.exec(`
    CREATE TABLE bots (user_id text PRIMARY KEY, listening_allowed boolean, disabled_at timestamptz);
    CREATE TABLE bot_listening_channels (bot_id text, channel_id text);
    INSERT INTO bots VALUES ('listener', false, null);
    INSERT INTO bot_listening_channels VALUES ('listener', 'one');
  `);
  let calls = 0;
  const store = load<typeof import('../bots/listeningStore.js')>(new URL('../bots/listeningStore.ts', import.meta.url), {
    '@gusvoice/shared': shared, 'drizzle-orm': orm, '../db/index.js': { db: drizzle(raw, { schema }) },
    '../db/schema.js': schema, '../livekit.js': { listVoiceParticipants: async () => { calls++; return []; } },
    '../permissions.js': {}, '../realtime.js': {}, '../voiceGuestStore.js': {}, './botRules.js': {},
    './botStore.js': {}, './listeningPolicy.js': { BOT_LISTENING_MAX_PARTICIPANTS: 100, activeListeningParticipant: () => true },
  });
  assert.equal((await store.listeningBotsForUser('one', 'viewer')).length, 0);
  await raw.exec('UPDATE bots SET listening_allowed = true');
  assert.equal((await store.listeningBotsForUser('two', 'viewer')).length, 0);
  assert.equal(calls, 0);
  assert.equal((await store.listeningBotsForUser('one', 'viewer')).length, 0);
  assert.equal(calls, 1);
});

it('суперадмин фиксирует выдачу и отзыв, а владелец получает событие после коммита', async (t) => {
  const raw = new PGlite();
  const app = Fastify();
  t.after(async () => { await app.close(); await raw.close(); });
  await raw.exec(`
    CREATE TABLE users (id text PRIMARY KEY, deleted_at timestamptz);
    CREATE TABLE bots (
      user_id text PRIMARY KEY, owner_id text NOT NULL,
      listening_allowed boolean NOT NULL DEFAULT false, listening_generation text NOT NULL
    );
    CREATE TABLE audit_log (
      id text PRIMARY KEY, server_id text NOT NULL, actor_id text NOT NULL REFERENCES users(id),
      action text NOT NULL, target_type text, target_id text, data jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    INSERT INTO users (id) VALUES ('admin'), ('owner'), ('bot');
    INSERT INTO bots (user_id, owner_id, listening_generation) VALUES ('bot', 'owner', 'initial');
  `);
  await raw.exec(readFileSync(new URL('../../drizzle/0177_bot_listening_audit.sql', import.meta.url), 'utf8'));
  await raw.exec(`
    INSERT INTO audit_log (id, server_id, actor_id, action, target_type, target_id, data)
    VALUES ('server-row', 'some-server', 'admin', 'bot.listening.update', 'bot', 'bot', '{"allowed": true}');
  `);
  const db = drizzle(raw, { schema });
  const audit = load<typeof import('../audit.js')>(new URL('../audit.ts', import.meta.url), {
    './db/index.js': { db }, './db/schema.js': schema, './util.js': { id: crypto.randomUUID },
  });
  const notes: { recipient: string; event: shared.GatewayServerMessage }[] = [];
  const invalidated: string[] = [];
  async function requireSuperAdmin(req: FastifyRequest, reply: FastifyReply) {
    if (req.headers['x-test-role'] !== 'admin') {
      await reply.code(403).send();
      return;
    }
    req.user = { sub: 'admin' } as NonNullable<FastifyRequest['user']>;
  }
  const route = load<typeof import('./botListening.js')>(new URL('./botListening.ts', import.meta.url), {
    '@gusvoice/shared': shared, 'node:crypto': crypto, 'drizzle-orm': orm, zod: { z },
    '../audit.js': audit, '../auth.js': { requireAuth: requireSuperAdmin, requireSuperAdmin },
    '../authGuard.js': {}, '../bots/listeningPolicy.js': { BOT_LISTENING_MAX_CHANNELS: 100 },
    '../bots/listeningLease.js': {
      startBotListeningLeases: () => () => {},
      invalidateBotListening: async (id: string) => { invalidated.push(id); },
    },
    '../bots/listeningStore.js': {}, '../db/index.js': { db }, '../db/schema.js': schema,
    '../guestGuard.js': { requireLocalUser: requireSuperAdmin }, '../livekit.js': {}, '../permissions.js': {},
    '../realtime.js': {
      async publishToUser(recipient: string, event: shared.GatewayServerMessage) {
        assert.equal(event.t, 'self.botListening');
        const [current] = await db.select({ flag: schema.bots.listeningAllowed }).from(schema.bots);
        assert.equal(current.flag, event.allowed);
        const entries = await db.select().from(schema.auditLog).where(orm.isNull(schema.auditLog.serverId));
        assert.ok(entries.some(({ data }) => data.allowed === event.allowed));
        notes.push({ recipient, event });
      },
    },
    '../voiceGuestStore.js': {},
  });
  await app.register(route.botListeningRoutes);
  const url = '/admin/bots/bot/listening';
  const patch = (allowed: boolean, role = 'admin') =>
    app.inject({ method: 'PATCH', url, payload: { allowed }, headers: { 'x-test-role': role } });
  const history = (role: string) => app.inject({ url: url + '/audit', headers: { 'x-test-role': role } });

  assert.equal((await patch(true, 'owner')).statusCode, 403);
  assert.equal((await history('owner')).statusCode, 403);
  for (const allowed of [true, true, false, false]) {
    const response = await patch(allowed);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { allowed });
  }

  const response = await history('admin');
  assert.equal(response.statusCode, 200);
  const { entries } = response.json<{ entries: { actorId: string; allowed: boolean }[] }>();
  assert.deepEqual(entries.map(({ actorId, allowed }) => ({ actorId, allowed })).sort((a, b) => Number(a.allowed) - Number(b.allowed)),
    [{ actorId: 'admin', allowed: false }, { actorId: 'admin', allowed: true }]);
  assert.deepEqual(notes.map(({ recipient, event }) => ({ recipient, ...event })), [
    { recipient: 'owner', t: 'self.botListening', botId: 'bot', allowed: true },
    { recipient: 'owner', t: 'self.botListening', botId: 'bot', allowed: false },
  ]);
  assert.deepEqual(invalidated, ['bot']);
});
