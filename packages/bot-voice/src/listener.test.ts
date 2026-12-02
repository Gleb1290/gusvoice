import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { ReadableStream } from 'node:stream/web';
import { setImmediate } from 'node:timers/promises';
import { ConnectionState, RoomEvent, type Room } from '@livekit/rtc-node';
import type { VoiceListenFrame, VoiceListenHost, VoiceListeningResult } from '@gusvoice/bot';
import { Listener } from './listener.js';
import { receivePcm, validListeningTicket } from './receivePcm.js';

const name = `botlisten_${'x'.repeat(43)}`;
const second = `botlisten_${'y'.repeat(43)}`;
function ticket(room = name, grants: Record<string, unknown> = {}): VoiceListeningResult {
  const video = { room, roomJoin: true, canSubscribe: true, canPublish: false, canPublishData: false, ...grants };
  const jwt = Buffer.from(JSON.stringify({ video, sub: 'synthetic-bot' })).toString('base64url');
  return { room, url: 'wss://rtc.invalid', token: `fake.${jwt}.signature`, expires_in: 30, renew_in: 15 };
}

class FakeRoom extends EventEmitter {
  isConnected = false;
  connectionState = ConnectionState.CONN_DISCONNECTED;
  name = name;
  remoteParticipants = new Map();
  disconnects = 0;

  async connect(_url: string, _token: string, options: { autoSubscribe: boolean }): Promise<void> {
    assert.equal(options.autoSubscribe, false);
    this.emit(RoomEvent.ConnectionStateChanged, 99); // Intermediate connection state emitted before the initial connection.
    await Promise.resolve();
    this.isConnected = true;
    this.connectionState = ConnectionState.CONN_CONNECTED;
    this.emit(RoomEvent.ConnectionStateChanged, this.connectionState);
  }

  async disconnect(): Promise<void> {
    ++this.disconnects;
    this.isConnected = false;
  }
}

function harness(onRenew: (signal?: AbortSignal) => Promise<VoiceListeningResult> = async () => ticket()) {
  const rtc = new FakeRoom();
  const calls: unknown[][] = [];
  const api: VoiceListenHost['api'] = {
    async listenVoice(chatId, room, signal) {
      calls.push(['listen', chatId, room]);
      return room ? onRenew(signal) : ticket();
    },
    async stopListeningVoice(chatId, room) { calls.push(['stop', chatId, room]); return true; },
  };
  return {
    rtc, calls,
    open: () => Listener.open({ api }, 'channel', { onFrame() {} }, () => rtc as unknown as Room),
  };
}

test('промежуточное состояние при первом подключении не отзывает аренду, потеря соединения после входа закрывает её', async () => {
  const h = harness();
  const listener = await h.open();
  assert.equal(listener.room, name);
  assert.deepEqual(h.calls, [['listen', 'channel', undefined]]);
  h.rtc.emit(RoomEvent.ConnectionStateChanged, ConnectionState.CONN_RECONNECTING);
  assert.deepEqual(await listener.closed, { reason: 'disconnected' });
  assert.equal(h.rtc.disconnects, 1);
  assert.deepEqual(h.calls.at(-1), ['stop', 'channel', name]);
});

test('закрытие отзывает своё поколение сразу и игнорирует запоздалый ответ продления', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let release!: (value: VoiceListeningResult) => void;
  let signal: AbortSignal | undefined;
  const h = harness((current) => new Promise((resolve) => { signal = current; release = resolve; }));
  const listener = await h.open();
  t.mock.timers.tick(15_000);
  assert.deepEqual(h.calls.at(-1), ['listen', 'channel', name]);
  await listener.close();
  assert.equal(signal?.aborted, true);
  assert.deepEqual(h.calls.at(-1), ['stop', 'channel', name]);
  release(ticket());
  await setImmediate();
  t.mock.timers.tick(60_000);
  assert.deepEqual(h.calls, [['listen', 'channel', undefined], ['listen', 'channel', name], ['stop', 'channel', name]]);
  assert.deepEqual(await listener.closed, { reason: 'closed' });
  assert.equal(h.rtc.disconnects, 1);
});

test('смена комнаты в ответе на продление закрывает только старое поколение', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(async () => ticket(second));
  const listener = await h.open();
  t.mock.timers.tick(15000);
  assert.equal((await listener.closed).reason, 'error');
  assert.deepEqual(h.calls.at(-1), ['stop', 'channel', name]);
});

test('билет приёма отклоняется для общего голосового канала, другого room scope или публикации', () => {
  assert.equal(validListeningTicket(ticket()), true);
  assert.equal(validListeningTicket(ticket('channel_normal')), false);
  assert.equal(validListeningTicket(ticket(name, { room: second })), false);
  assert.equal(validListeningTicket(ticket(name, { canPublish: true })), false);
  assert.equal(validListeningTicket(ticket(name, { canPublishData: true })), false);
});

test('приём отдаёт PCM по дорожке, пропускает кадры при backpressure и прекращает чтение при отзыве', async () => {
  const observed: VoiceListenFrame[] = [];
  const abort = new AbortController();
  let release!: () => void;
  let enqueue!: (value: Int16Array) => void;
  let cancelled = false;
  let current = true;
  const stream = new ReadableStream<{ data: Int16Array; channels: number; sampleRate: number }>({
    start(controller) { enqueue = (data) => controller.enqueue({ data, channels: 1, sampleRate: 48000 }); },
    cancel() { cancelled = true; },
  });
  const reading = receivePcm(stream, { trackId: 'TR_1', speakerId: 'speaker' }, (frame) => {
    observed.push(frame);
    return new Promise<void>((resolve) => { release = resolve; });
  }, abort.signal, () => current, (error) => { throw error; });
  const data = Int16Array.of(1, -2);
  enqueue(data);
  await setImmediate();
  data[0] = 9;
  enqueue(Int16Array.of(2));
  await setImmediate();
  assert.deepEqual(observed, [{ trackId: 'TR_1', speakerId: 'speaker', samples: Int16Array.of(1, -2), sampleRate: 48000 }]);
  release();
  current = false;
  enqueue(Int16Array.of(3));
  await setImmediate();
  abort.abort();
  await reading;
  assert.equal(cancelled, true);
  assert.equal(observed.length, 1);
});
