import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { Instance } from './configRules';
import { bindSavedGuests, belongsToAccount, connectionKey, deviceBinding, pushDestination, accountHome, retryDelay, sessionInfo, unboundGuest } from './connectionRules';

function session(sub: string, username: string, gen = 1, exp = 100, rememberMe = false) {
  const body = Buffer.from(JSON.stringify({ sub, username, typ: 'auth', gen, exp, rememberMe })).toString('base64url');
  return 'test.' + body + '.fixture';
}
const home: Instance = {
  id: 'a', name: 'Дом', apiUrl: 'https://a.example', presenceWs: 'wss://a.example', order: 0,
  token: session('u', 'owner'), userId: 'u', federationInstanceId: 'alpha',
};
const guest: Instance = {
  id: 'b', guestOf: 'a', name: 'Хост', apiUrl: 'https://b.example', presenceWs: 'wss://b.example',
  order: 1, token: session('shadow', 'u@alpha'), userId: 'shadow', federationInstanceId: 'beta',
};

it('доверие требует запомненного входа, совпадения хозяина и двух разных инстансов', () => {
  const shadow = { ...guest, guestHomeUserId: home.userId };
  const trusted = { ...home, token: session('u', 'owner', 1, 200, true) };
  assert.equal(deviceBinding(home, shadow), null);
  assert.equal(deviceBinding(trusted, { ...shadow, token: null }), null);
  assert.equal(deviceBinding(trusted, { ...shadow, federationInstanceId: 'alpha' }), null);
  assert.equal(deviceBinding(trusted, { ...shadow, guestHomeUserId: 'other' }), null);
  const access = deviceBinding(trusted, shadow);
  assert.ok(access);
  assert.deepEqual([access.origin, access.host], ['alpha', 'beta']);
  assert.equal(deviceBinding(trusted, { ...shadow, token: session('shadow', 'u@alpha', 1, 300) })?.scope, access.scope);
  assert.notEqual(deviceBinding(trusted, { ...shadow, token: session('shadow', 'u@alpha', 2, 300) })?.scope, access.scope);
  assert.notEqual(deviceBinding(trusted, { ...shadow, apiUrl: 'https://other.example' })?.scope, access.scope);
});

it('при обновлении без сети сохраняет своего гостя, повторный запуск ничего не меняет', () => {
  const list = bindSavedGuests([home, guest]);
  assert.ok(belongsToAccount(list[1], home));
  assert.deepEqual(bindSavedGuests(list), list);
  assert.equal(guest.guestHomeUserId, undefined);
  assert.equal(list[1].token, guest.token);
});

it('пуш на сервер соседа выбирает гостя текущей учётки, сообщения и звонки всегда открываются дома', () => {
  const other = { ...home, id: 'other', federationInstanceId: 'beta' };
  const records = bindSavedGuests([other, home, guest]);
  assert.equal(accountHome(records, 'b'), home);
  assert.equal(pushDestination(records, 'a', 'fed:beta:s:c')?.id, 'b');
  for (const link of ['dm:c', 'call:ring:c', 'ch:s:c']) assert.equal(pushDestination(records, 'b', link)?.id, 'a');
  assert.equal(pushDestination(records, 'other', 'fed:beta:s:c'), null);
  assert.equal(pushDestination([home, guest], 'a', 'fed:beta:s:c'), null);
  assert.equal(pushDestination(records, 'a', 'fed:lost:s:c'), null);
});

it('после выхода в старом клиенте требуется подтверждение, даже при повторной миграции', () => {
  const ended = { ...guest, token: null, domain: 'host.example' };
  const list = bindSavedGuests(bindSavedGuests([home, ended]));
  assert.equal(unboundGuest(list, home, 'beta'), ended);
  assert.equal(unboundGuest(list, home, 'new', 'HOST.EXAMPLE'), ended);
  assert.equal(unboundGuest(list, { ...home, id: 'other' }, 'beta'), null);
  assert.equal(unboundGuest(list, home, 'other'), null);
  assert.equal(unboundGuest(bindSavedGuests([home, guest]), home, 'beta'), null);
  assert.equal(belongsToAccount(ended, home), false);
});

it('смена владельца записи дома не открывает ему сервер предыдущего владельца', () => {
  const other = { ...home, userId: 'other', token: session('other', 'owner') };
  assert.equal(belongsToAccount(bindSavedGuests([home, guest])[1], other), false);
  assert.equal(belongsToAccount(bindSavedGuests([other, guest])[1], other), false);
});

it('при конфликте идентификаторов клиента и токена не присваивает чужой вход', () => {
  for (const token of [null, 'bad', session('shadow', 'u@other'), session('shadow', 'name'), session('other', 'u@alpha')]) {
    assert.equal(belongsToAccount(bindSavedGuests([home, { ...guest, token }])[1], home), false);
  }
  assert.equal(sessionInfo('bad'), null);
});

it('ответ той же сессии после продления годится, после отзыва, перепривязки и выхода устаревает', () => {
  const k = connectionKey(guest);
  assert.equal(k, connectionKey({ ...guest, token: session('shadow', 'u@alpha', 1, 200) }));
  for (const patch of [{ token: null }, { token: session('shadow', 'u@alpha', 2) }, { federationInstanceId: 'x' },
    { apiUrl: 'https://other.example' }, { guestOf: 'other' }]) {
    assert.notEqual(k, connectionKey({ ...guest, ...patch }));
  }
});

it('после сбоев повторы замедляются и остаются ограниченными даже при долгой аварии', () => {
  assert.equal(retryDelay(1, 0), 800);
  assert.equal(retryDelay(2, 0), 1600);
  assert.equal(retryDelay(1500, 0.5), 60_000);
  assert.equal(retryDelay(1500, 1), 72_000);
});
