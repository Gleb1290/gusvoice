import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import { CAP_CONV1, FEATURE_PRESENCE5, type GatewayServerMessage, type PresenceServerMessage } from '@gusvoice/shared';
import { gatewayCaps, GatewayTransport, PresenceTransport } from './gatewayTransport';
import { onReady, onRetryDue, onSubRejected, wantSub } from './gatewaySubs';

class FakeSocket {
  readonly OPEN = 1;
  readonly CONNECTING = 0;
  readyState = this.CONNECTING;
  onopen?: () => void;
  onmessage?: (ev: { data: string }) => void;
  onclose?: () => void;
  sent: object[] = [];
  closed = 0;

  open() { this.readyState = this.OPEN; this.onopen?.(); }
  receive(frame: unknown) { this.onmessage?.({ data: JSON.stringify(frame) }); }
  send(data: string) { this.sent.push(JSON.parse(data)); }
  close() { ++this.closed; this.readyState = 3; this.onclose?.(); }
}

function log<T>() {
  const events: T[] = [];
  return {
    events, openedCount: 0, closedCount: 0,
    opened() { ++this.openedCount; },
    message(event: T) { events.push(event); },
    closed() { ++this.closedCount; },
  };
}

function fixture(t: TestContext, available = true) {
  const socket = new FakeSocket();
  const wire = new GatewayTransport(socket as unknown as WebSocket, 'home', 'session',
    () => available ? { t: 'identify', caps: gatewayCaps, hidden: true } : null, 'me');
  t.after(() => wire.close(true));
  const bg = log<GatewayServerMessage>(), fg = log<GatewayServerMessage>();
  wire.bind(bg);
  return { socket, wire, bg, fg };
}

const ready = { t: 'ready', userId: 'me' };
it('переход во время открытия сокета отправляет одно представление и принимает один ready', (t) => {
  const { socket, wire, bg, fg } = fixture(t);
  wire.bind(fg, true);
  assert.equal(fg.openedCount, 0);
  socket.open();
  socket.receive(ready);
  socket.receive(ready);
  assert.deepEqual(fg.events, [ready]);
  assert.equal(bg.openedCount, 0);
  assert.equal(fg.openedCount, 1);
  assert.equal(gatewayCaps.includes(CAP_CONV1), true);
  assert.equal(gatewayCaps.includes(FEATURE_PRESENCE5), true);
  assert.deepEqual(socket.sent, [{ t: 'identify', caps: gatewayCaps, hidden: true }]);
});

it('между identify и ready голосовое событие достаётся только новому получателю', (t) => {
  const { socket, wire, bg, fg } = fixture(t);
  socket.open();
  wire.bind(fg, true);
  socket.receive(ready);
  socket.receive({ t: 'voice.move', userId: 'me' });
  assert.deepEqual(bg.events, []);
  assert.deepEqual(fg.events.map((msg) => msg.t), ['ready', 'voice.move']);
  assert.equal(socket.sent.length, 1);
});

it('возврат из фона восстанавливает права и актуальный онлайн без старых сообщений', (t) => {
  const { socket, wire, bg, fg } = fixture(t);
  socket.open();
  socket.receive({ ...ready, canCreateServers: true });
  socket.receive({ t: 'online.snapshot', users: ['gone'], dmAway: ['me'], statuses: [['gone', 'dnd']] });
  socket.receive({ t: 'online.update', userId: 'gone', online: false });
  socket.receive({ t: 'online.update', userId: 'here', online: true });
  socket.receive({ t: 'user.status', userId: 'here', status: 'away' });
  socket.receive({ t: 'online.dm', userId: 'peer', online: true });
  socket.receive({ t: 'online.away', userId: 'me', away: false });
  socket.receive({ t: 'self.status', status: 'online', statusAuto: false });
  socket.receive({ t: 'self.serverCreation', userId: 'me', canCreateServers: false });
  socket.receive({ t: 'message.create', message: { content: 'только в фоне' } });
  wire.bind(fg, true);
  assert.deepEqual(fg.events, [
    { ...ready, canCreateServers: false },
    { t: 'self.status', status: 'online', statusAuto: false },
    { t: 'online.snapshot', users: ['here'], dmOnly: ['peer'], dmAway: [], statuses: [['here', 'away']] },
  ]);
  wire.bind(bg);
  socket.receive({ t: 'voice.move' });
  assert.equal(bg.events.at(-1)?.t, 'voice.move');
  assert.equal(fg.events.length, 3);
  assert.equal(socket.closed, 0);
  assert.equal(socket.sent.length, 1);
});

it('десять переходов оставляют один сокет и одну подписку, новый сервер подписывается отдельно', (t) => {
  const { socket, wire, bg, fg } = fixture(t);
  const subscriptions: string[] = [];
  const handler = {
    ...fg,
    message(msg: GatewayServerMessage) {
      if (msg.t !== 'ready') return;
      subscriptions.push(...wantSub(wire.subs, 'shared'));
      if (!wire.subs.ready) subscriptions.push(...onReady(wire.subs));
    },
  };
  wire.bind(handler);
  socket.open();
  socket.receive(ready);
  for (let i = 0; i < 10; ++i) {
    wire.bind(bg);
    wire.bind(handler, true);
  }
  subscriptions.push(...wantSub(wire.subs, 'another'));
  assert.deepEqual(subscriptions, ['shared', 'another']);
  assert.equal(socket.sent.length, 1);
  assert.equal(socket.closed, 0);
});

it('запоздалая попытка подписки не переживает отзыв членства, после возврата доступна новая', (t) => {
  const { socket, wire } = fixture(t);
  socket.open();
  socket.receive(ready);
  onReady(wire.subs);
  assert.deepEqual(wantSub(wire.subs, 'server'), ['server']);
  const retry = onSubRejected(wire.subs, 'server', 'temporary');
  assert.ok(retry);
  socket.receive({ t: 'server.access_closed', serverId: 'server' });
  assert.deepEqual(onRetryDue(wire.subs, 'server', retry.gen), []);
  socket.receive({ t: 'server.access_restored', serverId: 'server' });
  assert.deepEqual(wantSub(wire.subs, 'server'), ['server']);
});

it('отозванная до открытия сессия не отправляет токен и не получает событий', (t) => {
  const { socket, wire, bg } = fixture(t, false);
  assert.equal(wire.usable('session'), true);
  assert.equal(wire.usable('different'), false);
  socket.open();
  socket.receive(ready);
  assert.equal(socket.closed, 1);
  assert.equal(wire.usable('session'), false);
  assert.deepEqual(socket.sent, []);
  assert.deepEqual(bg.events, []);
  assert.equal(bg.closedCount, 1);
});

it('чужой ready завершает сокет, следующий кадр игнорируется', (t) => {
  const { socket, bg } = fixture(t);
  socket.open();
  socket.receive({ ...ready, userId: 'different' });
  socket.receive(ready);
  assert.equal(socket.closed, 1);
  assert.deepEqual(bg.events, []);
});

it('обрыв вызывает только действующего владельца и обезвреживает повтор подписки', (t) => {
  const { socket, wire, bg, fg } = fixture(t);
  socket.open();
  socket.receive(ready);
  onReady(wire.subs);
  wantSub(wire.subs, 'server');
  const retry = onSubRejected(wire.subs, 'server');
  assert.ok(retry);
  wire.bind(fg, true);
  socket.close();
  socket.onclose?.();
  assert.equal(fg.closedCount, 1);
  assert.equal(bg.closedCount, 0);
  assert.deepEqual(onRetryDue(wire.subs, 'server', retry.gen), []);
});

it('тихий выход не назначает восстановление, даже если close поступает сразу', (t) => {
  const { socket, wire, bg } = fixture(t);
  socket.open();
  socket.receive(ready);
  wire.close(true);
  wire.close(true);
  assert.equal(socket.closed, 1);
  assert.equal(bg.closedCount, 0);
});

it('голосовой список принимает изменения в фоне, учитывает опустевшие каналы и не сбрасывает длительность', (t) => {
  const socket = new FakeSocket();
  const wire = new PresenceTransport(socket as unknown as WebSocket, 'a', 'session', () => ({ t: 'identify' }));
  t.after(() => wire.close(true));
  const first = log<PresenceServerMessage>(), bg = log<PresenceServerMessage>(), next = log<PresenceServerMessage>();
  wire.bind(first);
  socket.open();
  socket.receive({ t: 'presence.snapshot', channels: { one: [{}] }, occupied: { one: 100 } });
  wire.bind(bg);
  socket.receive({ t: 'presence.channel', channelId: 'one', participants: [], occupiedMs: null });
  socket.receive({ t: 'presence.channel', channelId: 'two', participants: [{ id: 'guest' }], occupiedMs: 200 });
  wire.bind(next, true);
  assert.equal(next.events.length, 1);
  const event = next.events[0];
  assert.ok(event.t === 'presence.snapshot');
  assert.deepEqual(event.channels, { two: [{ id: 'guest' }] });
  assert.ok(event.occupied.two >= 200);
  assert.equal(event.occupied.one, undefined);
  assert.deepEqual(first.events[0], { t: 'presence.snapshot', channels: { one: [{}] }, occupied: { one: 100 } });
  assert.equal(socket.sent.length, 1);
});
