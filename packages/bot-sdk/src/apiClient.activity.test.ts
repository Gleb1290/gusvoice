import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { Api, Bot, type BotActivity } from './index.js';

type Request = { method: string; params: object };
const interval = 30_000;

function harness(t: TestContext, respond: (request: Request) => unknown | Promise<unknown>) {
  const calls: Request[] = [];
  let now = 1_800_000_000_000;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(Date, 'now', () => now);
  const bot = new Bot('test-token', {
    baseUrl: 'https://bot.example.test',
    discover: false,
    fetch: async (url, options) => {
      const request = { method: String(url).split('/').at(-1)!, params: JSON.parse(String(options?.body)) };
      calls.push(request);
      const result = await respond(request);
      return result instanceof Response ? result : Response.json({ ok: true, result });
    },
  });
  t.after(() => bot.api.close());
  return {
    api: bot.api, bot, calls,
    async tick(ms = interval) {
      now += ms;
      t.mock.timers.tick(ms);
      await setImmediate();
    },
  };
}

function status(expiresAt = Date.now() / 1000 + 300): BotActivity {
  return { text: 'Ищет в каталоге', kind: 'custom', expires_at: expiresAt, updated_at: Date.now() / 1000 };
}

it('проверяет объявленную возможность и сохраняет старое действие по умолчанию', async t => {
  let supported = true;
  const { api, calls } = harness(t, ({ method }) => method === 'getMe'
    ? supported ? { features: ['activity'] } : { api_version: 5 }
    : true);
  assert.equal(await api.supportsFeature('activity'), true);
  supported = false;
  assert.equal(await api.supportsFeature('activity'), false);
  await api.sendChatAction('dm');
  for (const action of ['record_voice', 'upload_audio', 'upload_document'] as const) {
    await api.sendChatAction('dm', action);
  }
  assert.deepEqual(calls.slice(2), ['typing', 'record_voice', 'upload_audio', 'upload_document'].map(action => ({
    method: 'sendChatAction', params: { chat_id: 'dm', action },
  })));
});

it('чтение, ручное продление и очистка передают параметры v6', async t => {
  const { api, calls, tick } = harness(t, ({ method }) => method === 'getMyActivity' ? [] : true);
  assert.deepEqual(await api.getMyActivity(), []);
  await tick();
  assert.equal(await api.heartbeatMyActivity(), true);
  await api.clearMyActivity({ all: true });
  assert.deepEqual(calls, [
    { method: 'getMyActivity', params: {} },
    { method: 'heartbeatMyActivity', params: {} },
    { method: 'clearMyActivity', params: { all: true } },
  ]);
});

it('продлевает несколько областей одним heartbeat, не переустанавливая статус', async t => {
  const { api, calls, tick } = harness(t, request => request.method === 'setMyActivity' ? status() : true);
  const params = { text: 'Ищет в каталоге', chat_id: 'voice', progress: 10, expires_in: 300 };
  assert.deepEqual(await api.setMyActivity(params), status());
  await api.setMyActivity({ text: 'Работает', server_id: 'server' });
  assert.deepEqual(calls[0], { method: 'setMyActivity', params });
  await tick(interval - 1);
  assert.equal(calls.length, 2);
  await tick(1);
  await api.clearMyActivity({ chat_id: 'voice' });
  await tick();
  await api.clearMyActivity({ server_id: 'server' });
  await tick();
  assert.deepEqual(calls.slice(2).map(request => request.method),
    ['heartbeatMyActivity', 'clearMyActivity', 'heartbeatMyActivity', 'clearMyActivity']);
});

it('не отправляет heartbeat после срока действия', async t => {
  const { api, calls, tick } = harness(t, () => status(Date.now() / 1000 + 29));
  await api.setMyActivity({ text: 'Скоро закончит' });
  await tick();
  assert.deepEqual(calls.map(request => request.method), ['setMyActivity']);
});

it('после рестарта сразу продлевает только живой статус, включая канальный ответ с двумя ID', async t => {
  const { api, calls, tick } = harness(t, request => request.method === 'getMyActivity'
    ? [status(Date.now() / 1000), { ...status(), server_id: 'server', chat_id: 'voice' }]
    : true);
  assert.equal((await api.getMyActivity()).length, 2);
  await tick(1);
  await api.clearMyActivity({ chat_id: 'voice' });
  await tick();
  assert.deepEqual(calls.map(request => request.method), ['getMyActivity', 'heartbeatMyActivity', 'clearMyActivity']);
});

it('закрытие отменяет восстановление даже при позднем ответе чтения', async t => {
  let finish!: (value: BotActivity) => void;
  const { api, calls, tick } = harness(t, () => new Promise<BotActivity[]>(resolve => {
    finish = value => resolve([value]);
  }));
  const pending = api.getMyActivity();
  await setImmediate();
  api.close();
  finish(status());
  await pending;
  await tick();
  await assert.rejects(api.setMyActivity({ text: 'Новый статус' }), /closed/);
  await assert.rejects(api.heartbeatMyActivity(), /closed/);
  assert.equal(calls.length, 1);
});

it('остановка бота с активным статусом отменяет запланированный heartbeat', async t => {
  const { api, bot, calls, tick } = harness(t, () => status());
  await api.setMyActivity({ text: 'Работает' });
  await bot.stop();
  await tick();
  assert.deepEqual(calls.map(request => request.method), ['setMyActivity']);
});

it('ограничение частоты не запускает отложенный heartbeat после истечения', async t => {
  const { api, calls, tick } = harness(t, request => request.method === 'setMyActivity'
    ? status(Date.now() / 1000 + 50)
    : Response.json({ ok: false, error_code: 429, retry_after: 40 }, { status: 429 }));
  await api.setMyActivity({ text: 'Работает' });
  await tick();
  await tick(40_000);
  assert.deepEqual(calls.map(request => request.method), ['setMyActivity', 'heartbeatMyActivity']);
});
