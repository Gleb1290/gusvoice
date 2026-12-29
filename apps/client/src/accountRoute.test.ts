import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { Instance } from './configRules';
import { connectionDenial, participantKey, routeChange, selectedAccount } from './connectionRules';
import { channelNavigation, clearChannelNavigation, pruneChannelNavigation } from './channelNavigation';

const a: Instance = {
  id: 'h', userId: 'u', apiUrl: 'https://a.example', federationInstanceId: 'a',
  order: 0, token: 'fixture', name: 'Имя', presenceWs: 'wss://a.example',
};
const b: Instance = { ...a, id: 'host', userId: 'local', apiUrl: 'https://b.example',
  federationInstanceId: 'b', guestOf: a.id, guestHomeUserId: a.userId };
const c: Instance = { ...a, id: 'other', apiUrl: 'https://c.example', federationInstanceId: 'c' };
const list = [a, b, c];
const account = selectedAccount(list, a.id)!;

it('переход к соседу и обратно сохраняет учётку, одноимённый самостоятельный вход меняет её', () => {
  assert.deepEqual(selectedAccount(list, b.id), account);
  assert.equal(routeChange(list, account, b), 'navigate');
  assert.equal(routeChange(list, selectedAccount(list, b.id), a), 'navigate');
  assert.equal(routeChange(list, account, c), 'account');
  assert.equal(routeChange(list, selectedAccount(list, c.id), b), 'deny');
});

it('перелогин дома и забытый вход отсекают прежнюю проекцию, недоступность дома сохраняет её', () => {
  const replacement = { ...a, userId: 'new' };
  assert.equal(routeChange([replacement, b], account, b), 'deny');
  assert.equal(routeChange([b], account, b), 'deny');
  assert.equal(routeChange([a, b], account, { ...b, token: null }), 'deny');
  assert.equal(routeChange([{ ...a, token: null }, b], account, b), 'navigate');
});

it('два адреса исходного сервера сохраняют черновик, другие сервер и учётка с такими же id изолированы', () => {
  const scope = participantKey(account, 'b', 's');
  const first = channelNavigation('route1', 's', 'ch', scope);
  first.saveDraft('сообщение', null, []);
  const second = channelNavigation('route2', 's', 'ch', participantKey(selectedAccount(list, b.id)!, 'b', 's'));
  assert.equal(second.draft?.text, 'сообщение');
  assert.equal(channelNavigation('route2', 's', 'ch', participantKey(account, 'c', 's')).draft, undefined);
  assert.equal(channelNavigation('route2', 's', 'ch', participantKey(selectedAccount(list, c.id)!, 'b', 's')).draft, undefined);
  pruneChannelNavigation('route2', 's', new Set());
  first.saveDraft('запоздавшая запись', null, []);
  assert.equal(first.draft, undefined);
  clearChannelNavigation('route1');
  clearChannelNavigation('route2');
});

it('бан, пауза и утрата доверия различаются, сбой сети не отзывает сессию', () => {
  assert.equal(connectionDenial('federation.banned'), 'banned');
  assert.equal(connectionDenial('federation.paused'), 'paused');
  assert.equal(connectionDenial('federation.trust_lost'), 'revoked');
  assert.equal(connectionDenial('federation.revoked'), 'revoked');
  assert.equal(connectionDenial(undefined), null);
});
