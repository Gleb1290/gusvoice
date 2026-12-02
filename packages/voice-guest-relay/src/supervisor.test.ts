import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CLEANUP_MS, Sessions } from './supervisor.ts';
import type { MediaCommand } from './supervisor.ts';
import type { LeaseSnapshot } from './lease.ts';
import { sameRoute } from './lease.ts';

const base: LeaseSnapshot = {
  id: '1', raw: 'original', deadline: 9000,
  lease: {
    url: 'wss://livekit.example', channelToken: 'channel', guestRoomToken: 'guest',
    channelRoom: 'channel', guestRoom: 'isolated', guestIdentity: 'voiceguest:1',
    canSpeak: true, expiresAt: 20_000,
  },
};

function harness() {
  const commands: MediaCommand[] = [];
  const cleared: string[] = [];
  let resets = 0;
  const sessions = new Sessions({
    send: (command) => { commands.push(command); return true; },
    clearReady: (id) => { cleared.push(id); },
    reset: () => { ++resets; },
  }, sameRoute, Date.now);
  return { sessions, commands, cleared, get resets() { return resets; } };
}

test('готовность зависит от обеих ног, продление demand — от присутствия гостя', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const { sessions, cleared } = harness();
  sessions.reconcile([base]);
  assert.equal([...sessions.readySessions()].length, 0);
  sessions.onMedia({ type: 'online', id: '1', generation: 1, hasGuest: false });
  assert.deepEqual([...sessions.readySessions()].map((job) => job.hasGuest), [false]);
  sessions.onMedia({ type: 'presence', id: '1', generation: 1, hasGuest: true });
  assert.deepEqual([...sessions.readySessions()].map((job) => job.hasGuest), [true]);
  sessions.onMedia({ type: 'presence', id: '1', generation: 1, hasGuest: false });
  assert.deepEqual([...sessions.readySessions()].map((job) => job.hasGuest), [false]);
  sessions.onMedia({ type: 'stopping', id: '1', generation: 1 });
  assert.deepEqual([...sessions.readySessions()], []);
  assert.deepEqual(cleared, ['1']);
  sessions.onMedia({ type: 'stopped', id: '1', generation: 1 });
  assert.equal(sessions.idle, true);
});

test('lease сгорает без ответов Redis и зависший RTC-процесс останавливается', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const relay = harness();
  relay.sessions.reconcile([base]);
  relay.sessions.onMedia({ type: 'online', id: '1', generation: 1, hasGuest: true });
  t.mock.timers.tick(8999);
  assert.deepEqual(relay.commands.map(({ type }) => type), ['start']);
  t.mock.timers.tick(1);
  assert.deepEqual(relay.commands.map(({ type }) => type), ['start', 'stop']);
  assert.deepEqual(relay.cleared, ['1']);
  assert.deepEqual([...relay.sessions.readySessions()], []);
  t.mock.timers.tick(CLEANUP_MS);
  assert.equal(relay.resets, 1);
  relay.sessions.mediaExited();
  assert.equal(relay.sessions.idle, true);
});

test('удаление lease закрывает текущую сессию и игнорирует запоздалую готовность', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const relay = harness();
  relay.sessions.reconcile([base]);
  relay.sessions.reconcile([]);
  relay.sessions.reconcile([base]);
  relay.sessions.onMedia({ type: 'online', id: '1', generation: 1, hasGuest: true });
  assert.deepEqual([...relay.sessions.readySessions()], []);
  assert.deepEqual(relay.commands.map(({ type }) => type), ['start', 'stop']);
  relay.sessions.onMedia({ type: 'stopped', id: '1', generation: 1 });
  t.mock.timers.tick(CLEANUP_MS);
  assert.equal(relay.resets, 0);
  relay.sessions.reconcile([base]);
  assert.equal(relay.commands.at(-1)?.generation, 2);
});

test('ротация токенов продлевает deadline, смена права закрывает старый микрофон', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const relay = harness();
  const { sessions, commands } = relay;
  sessions.reconcile([base]);
  sessions.onMedia({ type: 'online', id: '1', generation: 1, hasGuest: true });
  t.mock.timers.tick(3000);
  const rotated = {
    ...base, raw: 'rotated', deadline: 12_000, lease: { ...base.lease, channelToken: 'rotated' },
  };
  sessions.reconcile([rotated]);
  t.mock.timers.tick(6000);
  assert.deepEqual(commands.map(({ type }) => type), ['start']);
  const listenOnly = { ...rotated, lease: { ...rotated.lease, canSpeak: false } };
  sessions.reconcile([listenOnly]);
  assert.deepEqual(commands.map(({ type }) => type), ['start', 'stop']);
  sessions.onMedia({ type: 'stopped', id: '1', generation: 1 });
  sessions.reconcile([listenOnly]);
  const last = commands.at(-1);
  assert.equal(last?.type === 'start' && last.lease.canSpeak, false);
});

test('потеря Redis инициирует очистку даже до истечения срока lease', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const relay = harness();
  relay.sessions.reconcile([base]);
  relay.sessions.onMedia({ type: 'online', id: '1', generation: 1, hasGuest: true });
  relay.sessions.closeAll();
  assert.equal(relay.commands.at(-1)?.type, 'stop');
  assert.deepEqual(relay.cleared, ['1']);
});
