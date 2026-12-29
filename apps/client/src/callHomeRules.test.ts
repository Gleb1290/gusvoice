import assert from 'node:assert/strict';
import { it } from 'node:test';
import { acceptsCallSource, resolveCallHome, sameCallHome } from './callHomeRules';
import type { Instance } from './configRules';

const a: Instance = { id: 'a', userId: 'owner', token: null, name: 'A', apiUrl: 'https://a.invalid', presenceWs: '', order: 0 };
const b: Instance = { ...a, id: 'b', apiUrl: 'https://b.invalid', userId: 'guest', guestOf: 'a', guestHomeUserId: 'owner' };
const owner = resolveCallHome([a, b], 'a')!;
const away = resolveCallHome([a, b], 'b')!;

it('переход домой и в гости сохраняет владельца звонка даже во время восстановления токена дома', () => {
  assert.equal(away.userId, 'owner');
  assert.equal(away.id, 'a');
  assert.equal(away.here, false);
  assert.equal(sameCallHome(owner, away), true);
  assert.equal(sameCallHome(away, owner), true);
});

it('шлюз гостя не доставляет звонок своего тёзки на домашнюю линию', () => {
  assert.equal(acceptsCallSource(away, 'b'), false);
  assert.equal(acceptsCallSource(away), false);
  assert.equal(acceptsCallSource(away, 'a'), true);
  assert.equal(acceptsCallSource(owner), true);
});

it('повторная авторизация в той же записи и совпадающий id на другой площадке меняют владельца', () => {
  assert.equal(sameCallHome(owner, resolveCallHome([{ ...a, userId: 'new' }], 'a')), false);
  assert.equal(sameCallHome(owner, resolveCallHome([{ ...a, id: 'other' }], 'other')), false);
});

it('сиротский гость и гость прежнего владельца не получают доступ к линии', () => {
  assert.equal(resolveCallHome([a, { ...b, apiUrl: a.apiUrl }], 'b'), null);
  assert.equal(resolveCallHome([b], 'b'), null);
  assert.equal(resolveCallHome([{ ...a, userId: 'new' }, b], 'b'), null);
  assert.equal(acceptsCallSource(null, 'a'), false);
  assert.equal(sameCallHome(owner, null), false);
});

it('одиночный веб без реестра использует текущую сессию, пропавшая запись с id не подменяется ею', () => {
  assert.equal(resolveCallHome([], null), undefined);
  assert.equal(resolveCallHome([], 'lost'), null);
  assert.equal(sameCallHome(undefined, undefined), true);
  assert.equal(sameCallHome(undefined, null), false);
});
