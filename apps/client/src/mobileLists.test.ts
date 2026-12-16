import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as shared from '@gusvoice/shared';
import * as subs from './gatewaySubs';
import * as health from './socketHealth';
import { testVmImports } from './testVmImports';

const source = new URL('./sockets.ts', import.meta.url);
const code = ts.transpileModule(readFileSync(source, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function lab(mobile = true) {
  const sockets: Socket[] = [];
  const handlers: Record<string, () => void> = {};
  const timers = new Map<number, () => void>();
  const events: string[] = [];
  let time = 100, id = 0;
  const noop = () => {};
  class Socket {
    static OPEN = 1;
    static CONNECTING = 0;
    sent: { t: string; serverId?: string }[] = [];
    readyState = 0;
    onopen?: () => void;
    onclose?: () => void;
    onmessage?: (e: { data: string }) => void;
    constructor() { sockets.push(this); }
    send(json: string) { this.sent.push(JSON.parse(json)); }
    open() { this.readyState = 1; this.onopen!(); }
    receive(data: object) { time++; this.onmessage!({ data: JSON.stringify(data) }); }
    close() { this.readyState = 2; } // Android can stay in CLOSING without delivering onclose.
  }
  const state = {
    user: { id: 'me' }, servers: [{ id: 'one' }, { id: 'two' }], currentServerId: 'one',
    serverFeatures: [], setActivities: noop, resyncAfterReconnect: noop, rejoinVoiceAfterOutage: noop,
    loadMembers: (server: string) => events.push('members ' + server),
    setPresenceSnapshot: (map: object) => events.push(Object.keys(map).join()),
    mergePresence: (channel: string, rows: object[]) => events.push(channel + ' ' + rows.length),
    setOccupancy: noop,
  };
  const api = {
    listServers: async () => { throw Error('temporary outage'); },
    getActivities: async () => ({ activities: {} }),
  };
  const module = { exports: {} as typeof import('./sockets') };
  const addEventListener = (name: string, handler: () => void) => { handlers[name] = handler; };
  const document = { visibilityState: 'visible', addEventListener };
  runInNewContext(code, {
    module, exports: module.exports, document, window: { addEventListener }, WebSocket: Socket,
    Date: class extends Date { static override now() { return time; } },
    setTimeout: (callback: () => void) => { timers.set(++id, callback); return id; },
    clearTimeout: (key: number) => timers.delete(key), setInterval: () => ++id, clearInterval: noop,
    require: testVmImports(source, {
      '@gusvoice/shared': shared, './gatewaySubs': subs, './socketHealth': health,
      './store': { useStore: { getState: () => state, subscribe: noop } },
      './api': { getToken: () => 'test', api }, './hotkeys': { isMobile: () => mobile },
      './config': { config: { presenceWs: 'test' }, gatewayWsUrl: () => 'test' },
      './connState': { setGatewayLive: noop, resetGatewayLive: noop },
      './callView': { serverCalls: () => false },
      './presenceVisibility': { watchPresence: noop, presentNow: () => true },
      './bgGateways': { setBgPresent: noop }, './notifications': { setNotifyPrefs: noop, windowFocused: () => false },
    }),
  }, { timeout: 1000 });
  module.exports.connectGateway();
  module.exports.connectPresence();
  for (const socket of sockets) socket.open();
  function tick() {
    for (const [key, fn] of [...timers]) if (timers.delete(key)) fn();
  }
  return { sockets, document, handlers, events, tick, stop: module.exports.disconnectSockets };
}

it('при сбое повторного списка подписывается на загруженные серверы только после ready', async () => {
  const { sockets } = lab();
  await Promise.resolve();
  const gw = sockets[0];
  assert.deepEqual(gw.sent.map((m) => m.t), ['identify']);
  gw.receive({ t: 'ready', userId: 'me' });
  assert.deepEqual(gw.sent.filter((m) => m.t === 'subscribe').map((m) => m.serverId), ['one', 'two']);
});

it('телефон запрашивает свежий состав при возврате и игнорирует запоздалый кадр старого сокета', () => {
  const { sockets, document, handlers, events, tick } = lab();
  document.visibilityState = 'hidden';
  handlers.visibilitychange();
  assert.equal(sockets.length, 2);
  document.visibilityState = 'visible';
  handlers.visibilitychange();
  sockets[2].open();
  sockets[2].receive({ t: 'presence.snapshot', channels: { voice: [{}] }, occupied: {} });
  sockets[1].receive({ t: 'presence.snapshot', channels: {}, occupied: {} });
  sockets[1].onclose!();
  sockets[2].receive({ t: 'presence.channel', channelId: 'voice', participants: [] });
  sockets[0].receive({ t: 'pong' });
  tick();
  assert.deepEqual(events, ['members one', 'voice', 'voice 0']);
  assert.equal(sockets.length, 3);
});

it('после смены сети молчащий шлюз заменяется без ожидания события закрытия', () => {
  const { sockets, handlers, tick } = lab();
  handlers.online();
  sockets[2].open();
  tick();
  assert.equal(sockets[0].readyState, 2);
  assert.equal(sockets.length, 4);
  sockets[3].open();
  sockets[0].onclose!();
  tick();
  assert.equal(sockets.length, 4);
});

it('выход отменяет отложенное подключение от предыдущего аккаунта', () => {
  const { sockets, tick, stop } = lab();
  sockets[0].onclose!();
  sockets[1].onclose!();
  stop();
  tick();
  assert.equal(sockets.length, 2);
});

it('обычный возврат в свежую вкладку браузера не пересоздаёт соединения', () => {
  const { handlers, sockets, events, tick } = lab(false);
  handlers.visibilitychange();
  tick();
  assert.equal(sockets.length, 2);
  assert.deepEqual(events, []);
});
