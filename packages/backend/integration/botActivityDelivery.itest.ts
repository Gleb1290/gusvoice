import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Permission } from '@gusvoice/shared';
import { eq } from 'drizzle-orm';
import Fastify, { type FastifyRequest } from 'fastify';
import type { BotActivityTarget } from '../src/bots/botActivityDeliveryRules.js';
import * as schema from '../src/db/schema.js';
import { participant, voiceFixture } from './botVoice.harness.js';
import { serverFixture } from './botsServers.harness.js';
import { createTestDb, type TestDb } from './harness.js';

const global: BotActivityTarget & { name: string } = { name: 'Общий' };
const local = { name: 'Первый сервер', server_id: 'server' };
const other = { name: 'Второй сервер', server_id: 'other' };
const voice = { name: 'Голос', server_id: 'server', chat_id: 'voice' };
const mismatched = { name: 'Чужой канал', server_id: 'other', chat_id: 'voice' };
type TestActivity = typeof global | typeof local | typeof voice;

let db: TestDb;
before(async () => { db = await createTestDb(); });
after(async () => { await db?.close(); await (await import('../src/db/index.js')).pool.end(); });

async function fixture() {
  let publicationError: Error | undefined;
  const sent: { to: string; event: unknown }[] = [];
  const serverEvents: { to: string; event: unknown }[] = [];
  const clearedInstallations: string[][] = [];
  const activities: TestActivity[] = [global, local, other, voice];
  const storage = {
    listBotActivities: async (id: string) => id === 'bot' ? activities : [],
  };
  const f = await serverFixture(db, undefined, {
    real: ['bots/botActivityDeliveryRules', 'bots/botActivityNotify', 'bots/botActivityVisibility', 'routes/botActivities'],
    values: {
      'bots/botActivity': storage,
      'bots/botActivityCleanup': { clearActivityForServer: async (...ids: string[]) => { clearedInstallations.push(ids); } },
      conversations: {
        findDirect: async (viewer: string, bot: string) => viewer === 'dm-viewer' && bot === 'bot' ? { id: 'dm' } : null,
        conversationShownTo: async () => true,
      },
      realtime: {
        redisPub: { publish: async () => 1 },
        publishToUser: async (to: string, event: unknown) => {
          if (publicationError) throw publicationError;
          sent.push({ to, event });
        },
        publishToServer: async (to: string, event: unknown) => { serverEvents.push({ to, event }); },
      },
    },
  });
  await f.bot();
  assert.equal((await f.add('bot')).statusCode, 201);
  await db.db.insert(schema.users).values({
    id: 'dm-viewer', username: 'dm-viewer', displayName: 'dm-viewer', passwordHash: 'synthetic-unused', verified: true,
  });
  await db.db.insert(schema.servers).values({ id: 'other', name: 'Второй сервер', ownerId: 'outsider' });
  await db.db.insert(schema.serverMembers).values([
    { serverId: 'other', userId: 'outsider' }, { serverId: 'other', userId: 'bot' },
  ]);
  await db.db.insert(schema.serverBots).values({ serverId: 'other', botId: 'bot' });
  await db.db.insert(schema.conversations).values({ id: 'dm', kind: 'direct', directKey: 'bot:dm-viewer' });
  await db.db.insert(schema.conversationMembers).values([
    { conversationId: 'dm', userId: 'bot' }, { conversationId: 'dm', userId: 'dm-viewer' },
  ]);

  const app = Fastify();
  const read = f.load('routes/botActivities').readBotActivityList;
  app.get('/bot-activities', {
    preHandler: async (req: FastifyRequest) => {
      req.user = { sub: String(req.headers['x-user']) } as NonNullable<FastifyRequest['user']>;
    },
  }, read);
  const notify: typeof import('../src/bots/botActivityNotify.js').notifyBotActivity = f.load('bots/botActivityNotify').notifyBotActivity;
  return {
    ...f, activities, sent, serverEvents, clearedInstallations, notify,
    refusePublish(err?: Error) { publicationError = err; },
    get: (query: string, viewer: string) => app.inject({ url: '/bot-activities?' + query, headers: { 'x-user': viewer } }),
    clean: async () => { await app.close(); await f.clean(); },
  };
}

test('изменение или удаление серверной области уведомляет только участников указанного сервера', async () => {
  const f = await fixture();
  try {
    f.activities.splice(f.activities.indexOf(local), 1);
    await f.notify('bot', [{ server_id: 'server' }]);
    assert.deepEqual(f.sent.map(({ to }) => to).sort(), ['manager', 'owner', 'person']);
    for (const { event } of f.sent) assert.equal(JSON.stringify(event), '{"t":"bot.activity","botId":"bot"}');

    const response = await f.get('serverId=other', 'outsider');
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(response.json(), { activities: [{ botId: 'bot', activity: global }, { botId: 'bot', activity: other }], hiddenBotIds: [] });
  } finally { await f.clean(); }
});

test('скрытый голос исчезает из нового снимка и следующих уведомлений после отзыва права', async () => {
  const f = await fixture();
  try {
    f.activities.push(mismatched);
    const before = await f.get('serverId=server', 'manager');
    assert.equal(before.statusCode, 200, before.body);
    assert.equal(before.headers['cache-control'], 'private, no-store');
    assert.deepEqual(before.json().activities.map(({ activity }: { activity: TestActivity }) => activity), [global, local, voice]);

    await f.notify('bot', [voice, mismatched]);
    assert.deepEqual(f.sent.map(({ to }) => to).sort(), ['manager', 'owner']);
    f.sent.length = 0;
    await db.db.insert(schema.channelOverwrites).values({
      channelId: 'voice', targetId: 'manager', targetType: 'member', deny: String(Permission.VIEW_CHANNEL),
    });

    await f.notify('bot', [voice]);
    assert.deepEqual(f.sent.map(({ to }) => to), ['owner']);
    assert.deepEqual((await f.get('serverId=server', 'manager')).json().activities.map(
      ({ activity }: { activity: TestActivity }) => activity), [global, local]);
    assert.equal((await f.get('serverId=server', 'outsider')).statusCode, 404);
  } finally { await f.clean(); }
});

test('собеседник получает общий статус до блокировки, запрос двух областей отклоняется', async () => {
  const f = await fixture();
  try {
    const reply = await f.get('botId=bot', 'dm-viewer');
    assert.equal(reply.statusCode, 200, reply.body);
    assert.deepEqual(reply.json(), { activities: [{ botId: 'bot', activity: global }], hiddenBotIds: [] });
    assert.equal((await f.get('serverId=server&botId=bot', 'owner')).statusCode, 400);
    await f.notify('bot', [global]);
    assert.ok(f.sent.some(({ to }) => to === 'dm-viewer'));
    await db.db.insert(schema.userBlocks).values({ blockerId: 'dm-viewer', blockedId: 'bot' });
    assert.equal((await f.get('botId=bot', 'dm-viewer')).statusCode, 404);
    f.sent.length = 0;
    await f.notify('bot', [global]);
    assert.ok(f.sent.length > 0);
    assert.ok(f.sent.every(({ to }) => to !== 'dm-viewer'));
  } finally { await f.clean(); }
});

test('управление сервером разрешает скрыть и вернуть бот-статусы только в этом сервере', async () => {
  const f = await fixture();
  try {
    const put = (viewer: string, hidden: boolean) => f.request({
      method: 'PUT', url: '/servers/server/bots/bot/activity', payload: { hidden },
    }, viewer);
    assert.equal((await put('person', true)).statusCode, 403);
    assert.equal((await put('outsider', true)).statusCode, 404);
    assert.deepEqual((await put('manager', true)).json(), { hidden: true });
    assert.deepEqual((await f.get('serverId=server', 'owner')).json(), { activities: [], hiddenBotIds: ['bot'] });
    assert.equal((await f.get('serverId=other', 'outsider')).json().activities.length, 2);
    assert.ok(f.serverEvents.some(({ to, event }) => to === 'server' && JSON.stringify(event) === '{"t":"server.invalidate","serverId":"server"}'));
    await f.notify('bot', [local]);
    assert.deepEqual(f.sent, []);
    assert.deepEqual((await put('manager', false)).json(), { hidden: false });
    assert.equal((await f.get('serverId=server', 'owner')).json().activities.length, 3);
    const [row] = await db.db.select({ hidden: schema.serverBots.activityHidden }).from(schema.serverBots)
      .where(eq(schema.serverBots.serverId, 'server'));
    assert.equal(row.hidden, false);
  } finally { await f.clean(); }
});

test('снятие выключенного бота очищает области установки и сохраняет второй сервер', async () => {
  const f = await fixture();
  try {
    await db.db.update(schema.bots).set({ disabledAt: new Date() }).where(eq(schema.bots.userId, 'bot'));
    const hooks: Promise<void>[] = [];
    f.memberEvents.configureMemberBots({
      changed(event) {
        const hook = f.channel.memberBotUpdates(event);
        hooks.push(hook);
        return hook;
      },
    });
    const removed = await f.request({ method: 'DELETE', url: '/servers/server/bots/bot' });
    assert.equal(removed.statusCode, 204, removed.body);
    await Promise.all(hooks);
    assert.deepEqual(f.clearedInstallations, [['bot', 'server']]);
    assert.deepEqual((await db.db.select({ id: schema.serverBots.serverId }).from(schema.serverBots)).map(({ id }) => id), ['other']);
  } finally { await f.clean(); }
});

test('выход, перенос и уход из presence очищают только прежний голосовой канал', async () => {
  const f = await voiceFixture(db);
  try {
    const ctx = await f.bot();
    await f.channel('destination');
    const [from] = await db.db.select().from(schema.channels).where(eq(schema.channels.id, 'voice'));
    const [to] = await db.db.select().from(schema.channels).where(eq(schema.channels.id, 'destination'));
    f.roster('voice', [participant('bot', true)]);
    assert.equal(await f.voice.moveBotVoice('bot', from, to), true);
    assert.deepEqual(f.calls.filter(({ kind }) => kind === 'clearActivityOnVoiceExit').map(({ args }) => args), [['bot', 'voice']]);

    await f.voice.voiceLeave(ctx, { chat_id: 'destination' });
    f.roster('destination', [participant('bot', true)]);
    await f.events.voiceStateChanged('destination');
    f.roster('destination', []);
    await f.events.voiceStateChanged('destination');
    assert.deepEqual(f.calls.filter(({ kind }) => kind === 'clearActivityOnVoiceExit').map(({ args }) => args),
      [['bot', 'voice'], ['bot', 'destination'], ['bot', 'destination', 'presence']]);
  } finally { await f.clean(); }
});

test('ошибка LiveKit оставляет статус до фактического выхода из канала', async () => {
  const f = await voiceFixture(db);
  try {
    const ctx = await f.bot();
    f.roster('voice', [participant('bot', true)]);
    await f.events.voiceStateChanged('voice');
    f.refuseDisconnect(new Error('LiveKit unavailable'));
    await f.voice.voiceLeave(ctx, { chat_id: 'voice' });
    assert.ok(f.calls.every(({ kind }) => kind !== 'clearActivityOnVoiceExit'));

    f.roster('voice', []);
    await f.events.voiceStateChanged('voice');
    assert.deepEqual(f.calls.filter(({ kind }) => kind === 'clearActivityOnVoiceExit').map(({ args }) => args), [['bot', 'voice', 'presence']]);
  } finally { await f.clean(); }
});

test('админская очистка передаёт бота хранилищу и возвращает 204, отсутствующий бот даёт 404', async () => {
  const f = await voiceFixture(db);
  try {
    await f.bot();
    const clear = (id: string) => f.app.inject({ method: 'DELETE', url: '/admin/bots/' + id + '/activity' });
    assert.equal((await clear('missing')).statusCode, 404);
    assert.equal((await clear('bot')).statusCode, 204);
    assert.deepEqual(f.calls.filter(({ kind }) => kind === 'clearActivityForBot').map(({ args }) => args), [['bot']]);
  } finally { await f.clean(); }
});

test('сбой публикации возвращается очереди, следующий вызов снова направляет инвалидирование', async () => {
  const f = await fixture();
  try {
    const err = new Error('Redis unavailable');
    f.refusePublish(err);
    await assert.rejects(f.notify('bot', [other]), err);
    f.refusePublish();
    await f.notify('bot', [other]);
    assert.deepEqual(f.sent.map(({ to }) => to), ['outsider']);
  } finally { await f.clean(); }
});
