import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { Instance } from './configRules';
import type { RailInput, RailPlace } from './railRules';
import { buildRailList, moveRailItem, railOwner, readRailOrder } from './railListRules';

function record(id: string, patch: Partial<Instance> = {}): Instance {
  return {
    id, name: id, order: 0, token: 'test', apiUrl: 'https://api.' + id + '.example',
    presenceWs: 'wss://ws.' + id + '.example', userId: 'account-' + id,
    servers: [{ id: 'same', name: id + ' server' }], ...patch,
  };
}
const a = record('home');
const b = record('peer', {
  order: 1, guestOf: a.id, guestHomeUserId: a.userId, federationInstanceId: 'peer-id', domain: 'peer.example',
});
const guestPlace: RailPlace = {
  instanceId: 'peer-id', domain: 'peer.example', name: 'Площадка', clientOrigin: 'https://peer.example',
  linkState: 'active', servers: [{ serverId: 'same', name: 'Спорт', state: 'active', reason: null }],
};
function list(input: Partial<RailInput> = {}, order: string[] = [], statuses = new Map<string, 'ready'|'offline'|'checking'|'denied'|'expired'>()) {
  return buildRailList({
    instances: [a, b], activeId: a.id, liveServers: a.servers!, liveUnread: { same: 4 }, liveMentions: { same: 1 },
    bgUnread: { peer: { servers: { same: { unread: 11, mentions: 2 } } } }, closedServerIds: [],
    places: [], placesLoaded: false, ...input,
  }, statuses, order);
}

it('гость видит только своё семейство, включая домашние серверы при недоступном доме', () => {
  const second = record('second');
  const otherGuest = record('third', { guestOf: second.id, guestHomeUserId: second.userId });
  const instances = [second, a, otherGuest, b];
  const items = list({ instances, activeId: b.id, liveServers: b.servers! }, [], new Map([[a.id, 'offline']]));
  assert.deepEqual(items.map(i => i.server.name), ['home server', 'peer server']);
  assert.equal(items[0].status, 'Временно недоступен');
  assert.equal(items[1].status, null);
  assert.equal(railOwner(instances, a.id), railOwner(instances, b.id));
  assert.notEqual(railOwner(instances, a.id), railOwner(instances, second.id));
});

it('снимок гостя прежнего владельца домашней записи не попадает в новый профиль', () => {
  const next = { ...a, userId: 'other' };
  assert.notEqual(railOwner([a], a.id), railOwner([next], a.id));
  assert.deepEqual(list({ instances: [next, b] }).map(i => i.server.name), ['home server']);
  assert.deepEqual(list({ instances: [next, b], activeId: b.id }), []);
  assert.deepEqual(list({ instances: [b], activeId: b.id }), []);
});

it('два сервера с одним id сохраняют свои метки, счётчики и состояние закрытия', () => {
  const items = list();
  assert.notEqual(items[0].key, items[1].key);
  assert.deepEqual(items.map(i => [i.title, i.server.unread, i.server.mentions]),
    [['home server', 4, 1], ['peer server', 11, 2]]);
  const [closed, open] = list({ closedServerIds: ['same'] });
  assert.equal(closed.server.closed, true);
  assert.equal(closed.server.unread, 0);
  assert.equal(open.server.closed, false);
  assert.equal(open.server.mentions, 2);
});

it('порядок сохраняется при переходе из дома к гостю и при переименовании', () => {
  const ids = list().map(i => i.key);
  const moved = moveRailItem(ids, ids[1], ids[0]);
  assert.deepEqual(moved, [ids[1], ids[0]]);
  const after = list({ activeId: b.id, liveServers: [{ id: 'same', name: 'Новое' }, { id: 'more', name: 'Другой' }] }, moved!);
  assert.deepEqual(after.map(i => i.server.name), ['Новое', 'home server', 'Другой']);
  assert.equal(moveRailItem(ids, 'missing', ids[0]), null);
  assert.equal(moveRailItem(ids, ids[0], ids[0]), null);
  assert.deepEqual(list().map(i => i.key), ids);
});

it('место без записи на устройстве получает тот же ключ после первого подключения', () => {
  const membership = { places: [guestPlace], placesLoaded: true };
  const pending = list({ ...membership, instances: [a] });
  const saved = list(membership);
  assert.equal(pending[1].group.instanceId, null);
  assert.equal(saved[1].group.instanceId, b.id);
  assert.equal(pending[1].key, saved[1].key);
  assert.equal(pending[1].domain, guestPlace.domain);
  const duplicate = { ...b, id: 'older', order: -1 };
  assert.equal(list({ ...membership, instances: [a, duplicate, b] }).length, 2);
});

it('скрытое место, удалённое членство и разрыв исключаются даже без сохранённого входа', () => {
  const onlyHome = (place: RailPlace, home = a) => {
    const items = list({ instances: [home], places: [place], placesLoaded: true });
    assert.deepEqual(items.map(item => item.server.name), ['home server']);
  };
  onlyHome({ ...guestPlace, servers: guestPlace.servers.map(s => ({ ...s, state: 'removed' })) });
  onlyHome({ ...guestPlace, linkState: 'blocked' });
  onlyHome(guestPlace, { ...a, hiddenGuests: { [guestPlace.instanceId]: ['same'] } });
  assert.equal(list({ instances: [a], places: [guestPlace], placesLoaded: true }).length, 2);
});

it('пауза и потеря доверия поясняют недоступность, не показывают чужие счётчики', () => {
  for (const linkState of ['paused', 'trust-lost']) {
    const guest = list({ places: [{ ...guestPlace, linkState }], placesLoaded: true })[1];
    assert.ok(guest.status);
    assert.equal(guest.group.reachable, false);
    assert.equal(guest.server.mentions, 0);
    assert.equal(guest.server.unread, 0);
  }
});

it('фоновый отказ не скрывает сервер, а свежая доступность имеет приоритет над старой отметкой', () => {
  const bgUnread = { peer: { servers: {}, down: true } };
  assert.equal(list({ bgUnread })[1].status, 'Временно недоступен');
  for (const state of ['checking', 'ready'] as const) {
    assert.equal(list({ bgUnread }, [], new Map([[b.id, state]]))[1].status, null);
  }
  for (const state of ['denied', 'expired'] as const) {
    const guest = list({}, [], new Map([[b.id, state]]))[1];
    assert.ok(guest.status);
    assert.equal(guest.server.unread, 0);
    assert.equal(guest.server.mentions, 0);
  }
});

it('повреждённая настройка не ломает список, повторный ключ остаётся один раз', () => {
  assert.deepEqual(readRailOrder(null), []);
  assert.deepEqual(readRailOrder('{'), []);
  assert.deepEqual(readRailOrder('{}'), []);
  assert.deepEqual(readRailOrder(JSON.stringify(['a', 1, null, 'b', 'a'])), ['a', 'b']);
});
