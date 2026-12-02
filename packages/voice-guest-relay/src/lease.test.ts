import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canRelayMicrophone, readLease } from './lease.ts';
import type { Lease } from './lease.ts';

const lease: Lease = {
  url: 'wss://livekit.example', channelToken: 'channel', guestRoomToken: 'guest',
  channelRoom: 'channel', guestRoom: 'isolated', guestIdentity: 'voiceguest:1',
  canSpeak: true, expiresAt: 20_000,
};

test('из изолированной комнаты проходит только микрофон занятого гостевого места', () => {
  assert.equal(canRelayMicrophone('guest', 'voiceguest:1', true, true, lease), true);
  assert.equal(canRelayMicrophone('guest', 'voiceguest:2', true, true, lease), false);
  assert.equal(canRelayMicrophone('guest', 'relay:1', true, true, lease), false);
  assert.equal(canRelayMicrophone('guest', 'voiceguest:1', true, true, { ...lease, canSpeak: false }), false);
});

test('из канала проходят микрофоны других участников, в том числе других гостей', () => {
  for (const identity of ['member', 'voiceguest:2']) {
    assert.equal(canRelayMicrophone('channel', identity, true, true, { ...lease, canSpeak: false }), true);
    assert.equal(canRelayMicrophone('channel', identity, true, false, lease), false);
    assert.equal(canRelayMicrophone('channel', identity, false, true, lease), false);
  }
  assert.equal(canRelayMicrophone('channel', 'voiceguest:1', true, true, lease), false);
});

test('срок ограничен Redis TTL, expiresAt и девятью секундами от начала запроса', () => {
  assert.equal(readLease('1', JSON.stringify(lease), 1, 100, 10_000)?.deadline, 101);
  assert.equal(readLease('1', JSON.stringify(lease), 9001, 100, 10_000)?.deadline, 9100);
  assert.equal(readLease('1', JSON.stringify(lease), 9000, 100, 19_999)?.deadline, 101);
  assert.equal(readLease('1', JSON.stringify(lease), 9000, 100, 20_000), undefined);
  assert.equal(readLease('1', JSON.stringify(lease), -1, 100, 10_000), undefined);
  assert.equal(readLease('1', JSON.stringify(lease), -2, 100, 10_000), undefined);
});

test('lease с чужим identity, совпадающими комнатами или неверным типом доступа отвергается', () => {
  for (const fields of [
    { guestIdentity: 'voiceguest:2' }, { guestRoom: lease.channelRoom }, { canSpeak: 'false' },
  ]) {
    assert.equal(readLease('1', JSON.stringify({ ...lease, ...fields }), 9000, 100, 10_000), undefined);
  }
  assert.equal(readLease('1', 'truncated{', 9000, 100, 10_000), undefined);
});
