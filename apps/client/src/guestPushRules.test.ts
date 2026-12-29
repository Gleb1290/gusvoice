import { it } from 'node:test';
import assert from 'node:assert/strict';
import type { Instance } from './configRules';
import { guestRoutes, guestTargets, readGuestPermissions } from './guestPushRules';

function token(sub: string, username: string, gen = 1, exp = 100, deviceUntil = 0) {
  return 'test.' + Buffer.from(JSON.stringify({ sub, username, gen, exp, deviceUntil })).toString('base64url') + '.fixture';
}
const a: Instance = {
  id: 'a', name: 'Дом', apiUrl: 'https://a.example', presenceWs: '', order: 0,
  token: token('u', 'owner'), userId: 'u', federationInstanceId: 'alpha',
};
const b: Instance = {
  ...a, id: 'b', guestOf: 'a', guestHomeUserId: 'u', name: 'Гость', apiUrl: 'https://b.example',
  token: token('g', 'u@alpha'), userId: 'g', federationInstanceId: 'beta',
};
const targets = guestTargets([a, b], 'a', () => 'store');
const row = { id: 'b', scope: targets.get('b')!.scope, until: 100_000, deviceId: 'a0'.repeat(16) };
const saved = JSON.stringify([row]);

it('переход к гостю оставляет уведомления домашней учётки и один маршрут на хост', () => {
  assert.deepEqual(guestTargets([a, b, { ...b, id: 'b2' }], 'b', () => 'store'), targets);
  assert.deepEqual(readGuestPermissions(saved, targets), [row]);
  assert.deepEqual(guestRoutes([row], targets, 99999), [{ deviceId: row.deviceId, instanceId: 'beta', until: 100_000 }]);
  assert.deepEqual(guestRoutes([row], targets, 100000), []);
});

it('до согласия и подтверждения от сервера ни одного маршрута нет', () => {
  for (const raw of [null, '{}', 'oops', JSON.stringify([{ ...row, deviceId: 'bogus' }])]) {
    assert.deepEqual(readGuestPermissions(raw, targets), []);
  }
  assert.deepEqual(guestRoutes([{ ...row, until: 0 }], targets, 1), []);
  assert.equal(readGuestPermissions(JSON.stringify([row, row]), targets).length, 1);
});

it('смена владельца, ключа инстанса, адреса или поколения отзывает старое согласие', () => {
  for (const records of [
    [{ ...a, token: null }, b], [a, { ...b, token: null }], [a, { ...b, guestHomeUserId: 'other' }],
    [a, { ...b, token: token('g', 'u@other') }], [a, { ...b, token: token('g', 'u@alpha', 2) }],
    [a, { ...b, apiUrl: 'https://new.example' }], [a, { ...b, federationInstanceId: 'gamma' }],
    [{ ...a, token: token('u', 'owner', 2) }, b], [{ ...a, userId: 'z' }, b],
  ]) assert.deepEqual(readGuestPermissions(saved, guestTargets(records, 'a', () => 'store')), []);
});

it('согласие не переносится с индивидуального адреса на общий или на другой шлюз', () => {
  assert.deepEqual(readGuestPermissions(saved, guestTargets([a, b], 'a', () => 'external')), []);
  const next = guestTargets([a, { ...b, pushGateway: 'https://topic.example' }], 'a', () => 'embedded');
  assert.deepEqual(guestRoutes([row], next, 10), []);
});

it('продление не продлевает доставку без подтверждения, короткий допуск сразу ограничивает срок', () => {
  const renewal = guestTargets([a, { ...b, token: token('g', 'u@alpha', 1, 200) }], 'a', () => 'store');
  assert.deepEqual(readGuestPermissions(saved, renewal), [row]);
  const short = guestTargets([a, { ...b, token: token('g', 'u@alpha', 1, 200, 80) }], 'a', () => 'store');
  assert.equal(readGuestPermissions(saved, short)[0].until, 80000);
  assert.deepEqual(guestRoutes([row], short, 80000), []);
});

it('восстанавливаются не более восьми разрешений, повторный идентификатор устройства игнорируется', () => {
  const entries = Array.from({ length: 10 }, (_, n) => ({ ...b, id: 'b' + n, federationInstanceId: 'beta' + n }));
  const known = guestTargets([a, ...entries], 'a', () => 'store');
  const rows = [...known.values()].map(({ id, scope }, i) => ({ ...row, id, scope, deviceId: String(i).repeat(32) }));
  rows[1].deviceId = rows[0].deviceId;
  assert.deepEqual(readGuestPermissions(JSON.stringify(rows), known).map((g) => g.id),
    ['b0', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8']);
});
