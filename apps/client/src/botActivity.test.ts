import assert from 'node:assert/strict';
import { it } from 'node:test';
import { botActivityTiming, parseBotActivitySnapshot, selectBotActivity, type BotActivityScope } from './botActivity';
import { createBotActivityCache } from './botActivityCache';

const server = { serverId: 's1' };
const otherServer = { serverId: 's2' };
const dm = { botId: 'b' };
const otherDm = { botId: 'other' };
const row = (text: string, fields: Record<string, unknown> = {}) => ({ botId: 'b', activity: { text, ...fields } });
const response = (text: string) => ({ activities: [row(text)], hiddenBotIds: [] });
const emptyResponse = { activities: [], hiddenBotIds: [] };
const snapshots = {
  activities: [
    row('канал 2', { server_id: 's1', chat_id: 'c2' }),
    row('соседний сервер', { server_id: 's2' }),
    row('общий', { expires_at: 300 }),
    row('сервер', { server_id: 's1', expires_at: 200 }),
    row('канал 1', { server_id: 's1', chat_id: 'c1', expires_at: 100 }),
  ],
  hiddenBotIds: [],
};

it('выбирает канал, сервер или общий статус по месту показа', () => {
  const parsed = parseBotActivitySnapshot(snapshots);
  assert.equal(selectBotActivity(parsed, 'b', { ...server, chatId: 'c1' }, 99)?.text, 'канал 1');
  assert.equal(selectBotActivity(parsed, 'b', server, 99)?.text, 'сервер');
  assert.equal(selectBotActivity(parsed, 'b', otherServer, 99)?.text, 'соседний сервер');
  assert.equal(selectBotActivity(parsed, 'b', {}, 99)?.text, 'общий');
  assert.equal(selectBotActivity(parsed, 'b', { ...otherServer, chatId: 'c1' }, 99)?.text, 'соседний сервер');
});

it('по истечении TTL сразу переходит к более широкой области и затем убирает строку', () => {
  const parsed = parseBotActivitySnapshot(snapshots);
  const context = { ...server, chatId: 'c1' };
  assert.equal(selectBotActivity(parsed, 'b', context, 100)?.text, 'сервер');
  assert.equal(selectBotActivity(parsed, 'b', context, 200)?.text, 'общий');
  assert.equal(selectBotActivity(parsed, 'b', context, 300), undefined);
});

it('скрытие действует на все области выбранного сервера, включая общий статус', () => {
  const parsed = parseBotActivitySnapshot({ ...snapshots, hiddenBotIds: ['b'] });
  assert.equal(selectBotActivity(parsed, 'b', { ...server, chatId: 'c1' }, 99), undefined);
  assert.equal(selectBotActivity(parsed, 'b', server, 99), undefined);
  assert.equal(selectBotActivity(parsed, 'b', {}, 99)?.text, 'общий');
});

it('принимает новый вид и простой текст, игнорирует статус канала без сервера', () => {
  const text = '<b>@user</b> https://example.test/';
  const parsed = parseBotActivitySnapshot({ activities: [row('неполная область', { chat_id: 'c1' }),
    row(text, { kind: 'new-kind', server_id: null, chat_id: null })], hiddenBotIds: [] });
  assert.equal(parsed?.byBot.get('b')?.length, 1);
  assert.equal(selectBotActivity(parsed, 'b', {}, 1)?.text, text);
});

it('позиция идёт до конца трека, с паузой фиксируется на обновлении и продолжает ход после возобновления', () => {
  const track = { text: 'Трек', started_at: 100, ends_at: 280, updated_at: 160 };
  assert.deepEqual(botActivityTiming({ ...track, kind: 'playing' }, 190), { label: '1:30 / 3:00', progress: 50, ticks: true });
  assert.deepEqual(botActivityTiming({ ...track, kind: 'paused' }, 190), { label: '1:00 / 3:00', progress: 33, ticks: false });
  assert.deepEqual(botActivityTiming({ ...track, kind: 'playing', started_at: 130, ends_at: 310 }, 191),
    { label: '1:01 / 3:00', progress: 34, ticks: true });
  assert.deepEqual(botActivityTiming({ ...track, kind: 'playing' }, 320), { label: '3:00 / 3:00', progress: 100, ticks: false });
});

it('обратный отсчёт и полоска доходят до нуля и 100 %, явный прогресс допускает 0 и 100', () => {
  const timer = { text: 'Таймер', ends_at: 160, updated_at: 100 };
  assert.deepEqual(botActivityTiming(timer, 100), { label: 'осталось 1:00', progress: 0, ticks: true });
  assert.deepEqual(botActivityTiming(timer, 160), { label: 'осталось 0:00', progress: 100, ticks: false });
  for (const progress of [0, 100]) {
    const parsed = parseBotActivitySnapshot({ activities: [row('Скачивание', { progress })], hiddenBotIds: [] });
    assert.equal(botActivityTiming(selectBotActivity(parsed, 'b', {}, 100)!, 100).progress, progress);
  }
});

function makeRequests() {
  const requests: { scope: BotActivityScope; signal: AbortSignal; resolve(value: unknown): void; reject(error: unknown): void }[] = [];
  const cache = createBotActivityCache((scope, signal) => new Promise((resolve, reject) => requests.push({ scope, signal, resolve, reject })));
  const open = (scope: BotActivityScope) => cache.subscribe(scope, () => {});
  const shown = (scope: BotActivityScope) => selectBotActivity(cache.get(scope), 'b', 'serverId' in scope ? scope : {}, 1)?.text;
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
  return { requests, cache, open, shown, settle };
}

it('один GET обслуживает все строки сервера, WS перечитывает только активные серверы и ЛС нужного бота', async () => {
  const f = makeRequests();
  f.open(server);
  f.open(server);
  f.open(dm);
  const closeOther = f.open(otherServer);
  f.open(otherDm);
  assert.deepEqual(f.requests.map((r) => r.scope), [server, dm, otherServer, otherDm]);
  for (const request of f.requests) request.resolve(emptyResponse);
  await f.settle();
  closeOther();
  f.cache.onBotChanged('b');
  assert.deepEqual(f.requests.slice(4).map((r) => r.scope), [server, dm]);
  f.requests[4].resolve(response('новый'));
  f.requests[5].resolve(response('общий'));
  await f.settle();
  assert.equal(f.shown(server), 'новый');
  assert.equal(f.shown(dm), 'общий');
});

it('поздний GET после события отбрасывается, burst схлопывается в один следующий запрос', async () => {
  const f = makeRequests();
  f.open(server);
  f.cache.onBotChanged('b');
  f.cache.onBotChanged('b');
  f.requests[0].resolve(response('старый'));
  await f.settle();
  assert.equal(f.shown(server), undefined);
  assert.equal(f.requests.length, 2);
  f.requests[1].resolve(response('новый'));
  await f.settle();
  assert.equal(f.shown(server), 'новый');
});

it('смена прав чистит только нужный сервер и не пропускает старый ответ даже после 403', async () => {
  const f = makeRequests();
  f.open(server);
  f.open(otherServer);
  for (const request of f.requests) request.resolve(response('доступен'));
  await f.settle();
  f.cache.onBotChanged('b');
  f.cache.onServerAccessChanged(server.serverId);
  assert.equal(f.requests[2].signal.aborted, true);
  assert.equal(f.shown(server), undefined);
  assert.equal(f.shown(otherServer), 'доступен');
  f.requests[4].reject({ status: 403 });
  f.requests[2].resolve(response('поздний приватный'));
  await f.settle();
  assert.equal(f.shown(server), undefined);
});

it('обрыв чистит снимки и отменяет запросы, ready восстанавливает только активный контекст', async () => {
  const f = makeRequests();
  f.open(server);
  const close = f.open(dm);
  f.requests[0].resolve(response('старый'));
  await f.settle();
  f.cache.onGatewayLost();
  assert.equal(f.shown(server), undefined);
  assert.equal(f.requests[1].signal.aborted, true);
  close();
  f.cache.onGatewayReady();
  assert.deepEqual(f.requests.slice(2).map((r) => r.scope), [server]);
  f.requests[2].resolve(response('новый'));
  await f.settle();
  assert.equal(f.shown(server), 'новый');
});

it('старый сервер без GET оставляет обычное представление, новый сервер с пустым ответом поддерживает настройку', async () => {
  const f = makeRequests();
  f.open(server);
  f.requests[0].reject({ status: 404 });
  await f.settle();
  assert.equal(f.cache.get(server), undefined);
  f.cache.onGatewayReady();
  f.requests[1].resolve(emptyResponse);
  await f.settle();
  assert.equal(f.cache.get(server)?.hiddenBotIds.size, 0);
});

it('успешная настройка мгновенно скрывает строку на сервере, отклонённая сохраняет прежний снимок', async () => {
  const f = makeRequests();
  f.open(server);
  f.open(dm);
  for (const request of f.requests) request.resolve(response('общий'));
  await f.settle();
  await assert.rejects(f.cache.setHidden('s1', 'b', true, async () => { throw new Error('403'); }), /403/);
  assert.equal(f.shown(server), 'общий');
  await f.cache.setHidden('s1', 'b', true, async () => {});
  assert.equal(f.shown(server), undefined);
  assert.equal(f.shown(dm), 'общий');
  assert.equal(f.cache.get(server)?.hiddenBotIds.has('b'), true);
  f.requests[2].resolve({ ...response('общий'), hiddenBotIds: ['b'] });
  await f.settle();
  await f.cache.setHidden('s1', 'b', false, async () => {});
  assert.equal(f.shown(server), undefined);
  f.requests[3].resolve(response('свежий'));
  await f.settle();
  assert.equal(f.shown(server), 'свежий');
});
