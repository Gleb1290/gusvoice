import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ReadableStream } from 'node:stream/web';
import { setImmediate } from 'node:timers/promises';
import { EarGate, earPublisherIdentity, earSubscriberIdentity, readEarLease, sameEarRoute } from './earLease.ts';
import type { EarInput, EarLease } from './earLease.ts';
import { pumpPcm } from './pcm.ts';
import { guestMicrophoneName } from './lease.ts';
import { Sessions } from './supervisor.ts';
import type { MediaCommand } from './supervisor.ts';

const id = '00000000-0000-4000-8000-000000000001';
const botId = '00000000-0000-4000-8000-000000000002';
const identity = '00000000-0000-4000-8000-000000000003';
const channelRoom = 'channel_00000000-0000-4000-8000-000000000004';
const listenerRoom = `botlisten_${id}`;
const human = { identity, participantSid: 'PA_human', trackSid: 'TR_mic' };
const guest = { identity: `voiceguest:${identity}`, participantSid: 'PA_guest', trackSid: 'TR_guest' };
const sample: EarInput = { ...human, audio: true, microphone: true, bot: false };

test('гостевой микрофон в канале несёт оба исходных SID и отличается после переподключения или перепубликации', () => {
  assert.equal(guestMicrophoneName('PA_browser', 'TR_browser'), 'guest-mic:PA_browser:TR_browser');
  assert.notEqual(guestMicrophoneName('PA_next', 'TR_browser'), guestMicrophoneName('PA_browser', 'TR_browser'));
  assert.notEqual(guestMicrophoneName('PA_browser', 'TR_next'), guestMicrophoneName('PA_browser', 'TR_browser'));
  assert.equal(guestMicrophoneName(undefined, 'TR_browser'), 'microphone');
});

function token(sub: string, room: string, publish: boolean, patch = {}) {
  const video = { room, roomJoin: true, canPublish: publish, canSubscribe: !publish, hidden: !publish,
    canPublishData: false, ...(publish ? { canPublishSources: ['microphone'] } : {}), ...patch };
  return `fake.${Buffer.from(JSON.stringify({ sub, video })).toString('base64url')}.signature`;
}

const lease: EarLease = {
  url: 'wss://rtc.invalid', channelRoom, listenerRoom,
  channelToken: token(earSubscriberIdentity(id), channelRoom, false),
  listenerToken: token(earPublisherIdentity(id), listenerRoom, true),
  botId, botSid: 'PA_bot', expiresAt: 50_000, sources: [human, guest],
};

function snapshot(value: EarLease = lease, ttl = 9_000, at = 0) {
  return readEarLease(id, JSON.stringify(value), ttl, at, at)!;
}

test('аренда принимает отдельную комнату, точные гранты и краткий срок, включая пустой список', () => {
  assert.equal(snapshot({ ...lease, sources: [] }, 10_000).deadline, 9_000);
  assert.equal(snapshot(lease, 600, 100).deadline, 700);
  assert.equal(snapshot({ ...lease, expiresAt: 500 }, 10_000, 100).deadline, 500);
  for (const change of [
    { listenerRoom: channelRoom },
    { channelRoom: `dm_${id}` },
    { channelToken: token(earSubscriberIdentity(id), channelRoom, false, { hidden: false }) },
    { listenerToken: token(earPublisherIdentity(id), listenerRoom, true, { canSubscribe: true }) },
    { listenerToken: token(earPublisherIdentity(id), listenerRoom, true, { canPublishSources: ['screen_share_audio'] }) },
    { sources: [{ ...human, identity: botId }] },
    { sources: [{ ...human, identity: earSubscriberIdentity(id) }] },
    { sources: [human, { ...guest, trackSid: human.trackSid }] },
  ]) assert.equal(snapshot({ ...lease, ...change }), undefined);
  assert.equal(snapshot(lease, -1), undefined);
});

test('только допущенные микрофоны человека и текущего гостя проходят по точным SID', () => {
  const gate = new EarGate(snapshot().lease, () => 0, () => 0);
  assert.equal(gate.allows(sample), true);
  assert.equal(gate.allows({ ...sample, ...guest }), true);
  for (const other of [
    { participantSid: 'PA_rejoined' },
    { trackSid: 'TR_republished' },
    { identity: guest.identity },
    { identity: earSubscriberIdentity(id) },
    { audio: false },
    { microphone: false },
    { bot: true },
  ]) assert.equal(gate.allows({ ...sample, ...other }), false);
  assert.equal(new EarGate(snapshot({ ...lease, sources: [] }).lease, () => 0, () => 0).allows(sample), false);
});

test('поток пропускает кадр до отзыва и отбрасывает уже прочитанное после отзыва, продление его не оживляет', async () => {
  const gate = new EarGate(snapshot().lease, () => 0, () => 0);
  const recorded: number[] = [];
  const abort = new AbortController();
  let enqueue!: (value: number) => void;
  const stream = new ReadableStream<number>({
    start(controller) { enqueue = (value) => controller.enqueue(value); },
  });
  const finished = pumpPcm(stream, async (frame) => {
    if (gate.allows(sample)) recorded.push(frame);
  }, abort.signal, assert.fail);
  enqueue(1);
  await setImmediate();
  enqueue(2);
  gate.refresh(5000, [guest]);
  assert.equal(gate.allows({ ...sample, ...guest }), true);
  await setImmediate();
  enqueue(3);
  gate.revoke();
  gate.refresh(5000, [human, guest]);
  await setImmediate();
  abort.abort();
  await finished;
  assert.deepEqual(recorded, [1]);
});

test('истечение по монотонным часам закрывает кадры даже при откате системного времени', () => {
  let mono = 0;
  let wall = 0;
  const gate = new EarGate(snapshot(lease, 100).lease, () => wall, () => mono);
  mono = 99;
  wall = -1000;
  assert.equal(gate.allows(sample), true);
  mono = 100;
  gate.refresh(3000, [human, guest]);
  assert.equal(gate.allows(sample), false);
});

test('отзыв дорожки обновляет активный relay; исчезновение аренды закрывает поколение', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const commands: MediaCommand<EarLease>[] = [];
  const refreshes: { deadline: number; sources: EarLease['sources'] }[] = [];
  const supervisor = new Sessions<EarLease>({
    send(cmd) { commands.push(cmd); return true; },
    refresh({ deadline, lease }) { refreshes.push({ deadline, sources: lease.sources }); return true; },
    clearReady() {}, reset: assert.fail,
  }, sameEarRoute, Date.now);
  supervisor.reconcile([snapshot()]);
  supervisor.reconcile([snapshot({ ...lease, expiresAt: 11_000 }, 9_000, 3_000)]);
  assert.equal(refreshes[0].deadline, 11_000);
  const revoked = snapshot({ ...lease, sources: [guest] }, 9000, 4000);
  supervisor.reconcile([revoked]);
  supervisor.reconcile([revoked]);
  assert.deepEqual(commands.map((c) => c.type), ['start']);
  assert.equal(refreshes.length, 2);
  assert.deepEqual(refreshes.at(-1)?.sources, [guest]);
  supervisor.reconcile([]);
  assert.equal(commands.at(-1)?.type, 'stop');
  supervisor.onMedia({ type: 'stopped', id, generation: 1 });
  assert.equal(supervisor.idle, true);
});
