import type { RemoteUserHit } from '@gusvoice/shared';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { directoryLookup, directoryRecipients, dmBlockText, dmComposeCandidates, memberAddress } from './dmRules.js';
import { linkedSession, resolveMemberRecipient } from './memberDirectRules.js';

it('ручной статус и переписка доступны только паре с обеими своими сессиями', () => {
  const session = (sub: string, username: string) => 'fixture.' + Buffer.from(JSON.stringify({ sub, username })).toString('base64url') + '.fixture';
  const own = { id: 'a', apiUrl: 'https://a.test', presenceWs: 'wss://a.test', name: 'Дом', order: 0,
    token: session('member-id', 'test_user'), userId: 'member-id' };
  const guest = { ...own, id: 'b', apiUrl: 'https://b.test', userId: 'shadow', federationInstanceId: 'host',
    token: session('shadow', 'member-id@origin'), guestOf: 'a', guestHomeUserId: 'member-id' };
  assert.equal(linkedSession(own, guest, 'origin'), true);
  assert.equal(linkedSession(own, { ...guest, token: session('shadow', 'member-id@other') }, 'origin'), false);
  assert.equal(linkedSession(own, { ...guest, token: session('shadow', 'other@origin') }, 'origin'), false);
  assert.equal(linkedSession({ ...own, token: null }, guest, 'origin'), false);
  assert.equal(linkedSession({ ...own, federationInstanceId: 'other' }, guest, 'origin'), false);
  assert.equal(linkedSession(own, { ...guest, guestOf: 'c' }, 'origin'), false);
});

type Lookup = Parameters<typeof resolveMemberRecipient>[0];
const home = { instanceId: 'origin', homeUserId: 'own-id' };
const local = { id: 'target-id', username: 'test_user', displayName: 'Имя', avatarUrl: null };
const hostPair = { instanceId: 'host', homeUserId: local.id };
const origin = { instanceId: 'origin', domain: 'origin.test', name: null };
const other = { instanceId: 'third', domain: 'third.test', name: null };
const remote: RemoteUserHit = { ...local, instanceId: other.instanceId, homeUserId: 'third-id', instance: other };
const shadow = { ...local, id: 'shadow', homeInstance: origin };
const offsite = { ...shadow, homeInstance: other };
const membership = (p: Partial<Lookup> = {}): Lookup => ({
  host: 'host', home,
  target: local,
  current: () => true,
  memberAddress: async () => hostPair,
  accountAddress: async () => home,
  search: async () => ({ users: [local], remote: [remote] }),
  ...p,
});

it('между площадками передаются только два подтверждённых поля, даже при совпадении id с моим', async () => {
  const pair = { ...hostPair, homeUserId: home.homeUserId };
  const actual = await resolveMemberRecipient(membership({
    target: { ...local, id: home.homeUserId },
    memberAddress: async () => ({ ...pair, userId: 'unexpected' }),
    accountAddress: async (target) => { assert.deepEqual(target, pair); return home; },
  }));
  assert.deepEqual(actual, pair);
});

it('на чужом сервере узнаём местного собеседника по его домашней паре, теневой id не открывается', async () => {
  const address = { instanceId: origin.instanceId, homeUserId: local.id };
  const actual = await resolveMemberRecipient(membership({
    target: shadow, memberAddress: async () => address,
    search: async (q) => { assert.equal(q, local.username); return { users: [local] }; },
  }));
  assert.equal(actual, local.id);
});

it('открытие из домашнего голоса сохраняет местный id при просмотре чужого сервера', async () => {
  const actual = await resolveMemberRecipient(membership({
    host: home.instanceId, memberAddress: async () => ({ instanceId: home.instanceId, homeUserId: local.id }),
  }));
  assert.equal(actual, local.id);
});

it('собеседник с третьего дома открывается по паре из прямого каталога', async () => {
  const pair = { instanceId: other.instanceId, homeUserId: remote.homeUserId };
  const result = await resolveMemberRecipient(membership({
    target: offsite, memberAddress: async () => pair,
    search: async (q) => { assert.equal(q, '@test_user@third.test'); return { users: [], remote: [remote] }; },
  }));
  assert.deepEqual(result, pair);
});

it('общая площадка не открывает транзитный маршрут через себя или тёзку с другого дома', async () => {
  for (const hits of [[], [{ ...remote, instanceId: 'another' }], [{ ...remote, homeUserId: 'other-id' }],
      [{ ...remote, instance: { ...other, domain: 'another.test' } }]]) {
    await assert.rejects(resolveMemberRecipient(membership({
      target: offsite,
      memberAddress: async () => ({ instanceId: other.instanceId, homeUserId: remote.homeUserId }),
      search: async () => ({ users: [], remote: hits }),
    })), /не подтверждён/);
  }
});

it('ник или отображаемое имя не подменяют домашний id', async () => {
  await assert.rejects(resolveMemberRecipient(membership({
    target: shadow, homeDomain: 'other.test',
    memberAddress: async () => ({ instanceId: origin.instanceId, homeUserId: local.id }),
  })), /подтвердить адрес/);
  for (const user of [{ ...local, id: 'another' }, { ...local, username: 'another' }]) {
    await assert.rejects(resolveMemberRecipient(membership({
      target: shadow, memberAddress: async () => ({ instanceId: origin.instanceId, homeUserId: local.id }),
      search: async () => ({ users: [user] }),
    })), /подтвердить адрес/);
  }
});

it('подменённый сервером адрес, собственная тень или нераспознанная пара не уходят домой', async () => {
  let calls = 0;
  for (const item of [
    { target: local, pair: { ...hostPair, homeUserId: 'other' } },
    { target: local, pair: { ...hostPair, instanceId: 'another' } },
    { target: shadow, pair: home },
    { target: shadow, pair: { instanceId: origin.instanceId, homeUserId: '' } },
    { target: offsite, pair: { instanceId: origin.instanceId, homeUserId: local.id } },
  ]) {
    await assert.rejects(resolveMemberRecipient(membership({
      target: item.target, memberAddress: async () => item.pair, accountAddress: async () => { ++calls; return home; },
    })), /подтвердить адрес/);
  }
  assert.equal(calls, 0);
});

it('чужая учётка с тем же id на другом доме не получает диалог', async () => {
  for (const actual of [{ ...home, instanceId: 'another' }, { ...home, homeUserId: 'another' }]) {
    await assert.rejects(resolveMemberRecipient(membership({ accountAddress: async () => actual })), /Вход/);
  }
});

it('отказ площадки или домашняя блокировка не приводят к запасному поиску по имени', async () => {
  let calls = 0;
  for (const method of ['memberAddress', 'accountAddress']) {
    await assert.rejects(resolveMemberRecipient(membership({
      target: shadow, memberAddress: async () => ({ instanceId: origin.instanceId, homeUserId: local.id }),
      [method]: async () => { throw new Error('закрыто'); }, search: async () => { ++calls; return { users: [local] }; },
    })), /закрыто/);
  }
  assert.equal(calls, 0);
});

it('запоздавший ответ после смены сервера или аккаунта не запускает следующий шаг', async () => {
  for (const stopAt of [1, 2, 3]) {
    let count = 0;
    const value = await resolveMemberRecipient(membership({
      current: () => count < stopAt,
      target: shadow,
      memberAddress: async () => { ++count; return { instanceId: origin.instanceId, homeUserId: local.id }; },
      accountAddress: async () => { ++count; return home; },
      search: async () => { ++count; return { users: [local] }; },
    }));
    assert.equal(value, null);
    assert.equal(count, stopAt);
  }
});

it('ввод полного адреса исключает тёзок и старые ответы поиска', () => {
  assert.deepEqual(directoryLookup('@TEST_USER@origin.test', origin.domain, true), { username: 'test_user', remote: null, exact: true });
  assert.equal(directoryLookup('@test_user@third.test', origin.domain, true).remote, '@test_user@third.test');
  assert.equal(directoryLookup('@test_user@third.test', origin.domain, false).username, null);
  const hits = [remote, { ...remote, instanceId: 'another', instance: { name: null, domain: 'another.test' } }];
  assert.deepEqual(directoryRecipients(hits, 'test'), hits);
  assert.deepEqual(directoryRecipients(hits, '@TEST_USER@third.test'), [remote]);
  assert.deepEqual(directoryRecipients(hits, 'stale'), []);
  assert.deepEqual(directoryRecipients(hits, '@test_user@third.test', other.domain), []);
});

it('одинаковый адрес разных пар или подставной адрес в псевдониме не предлагается', () => {
  assert.deepEqual(directoryRecipients([remote, { ...remote, instanceId: 'another' }], 'test'), []);
  assert.deepEqual(directoryRecipients([remote, remote], 'test'), [remote]);
  const impostor = { ...local, displayName: '@test_user@third.test' };
  const matches = dmComposeCandidates({ query: impostor.displayName, meId: 'own', members: [{ user: impostor }], dms: [] });
  assert.deepEqual(matches, []);
});

it('на первом контакте адрес берётся из учётки, скрытый адрес нельзя выдать за местный', () => {
  assert.equal(memberAddress(local, origin.domain), '@test_user@origin.test');
  assert.equal(memberAddress(offsite, origin.domain), '@test_user@third.test');
  assert.equal(dmBlockText(origin, other, true, true), null);
  assert.equal(dmBlockText(origin, null, false, true), null);
  assert.match(dmBlockText(null, other, false, true)!, /недоступны/);
  for (const domain of ['', 'third.test\u202e', 'third.test@origin.test']) {
    const source = { ...other, domain };
    assert.match(memberAddress({ ...offsite, homeInstance: source }, origin.domain), /не подтверждён/);
    assert.match(dmBlockText(origin, source, true, true)!, /не подтверждён/);
  }
});
