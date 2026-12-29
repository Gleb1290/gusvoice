import { it } from 'node:test';
import assert from 'node:assert/strict';
import { channelDestination } from './channelLinkRules';
import type { Instance } from './configRules';

const home: Instance = {
  id: 'a', userId: 'owner', token: 'local', name: 'Дом', order: 0,
  presenceWs: '', apiUrl: 'https://api.home.example', clientOrigin: 'https://home.example',
};
const guest: Instance = {
  ...home, id: 'b', guestOf: 'a', guestHomeUserId: 'owner', userId: 'shadow',
  apiUrl: 'https://api.host.example', clientOrigin: 'https://host.example:444',
};
const ids = ['1', '2', '3'].map((n) => '12345678-1234-1234-1234-' + n.repeat(12));
const channel = '/channels/' + ids.slice(0, 2).join('/');
const message = channel + '/' + ids[2];
function resolve(url: string, registry = [home, guest], active = 'a') {
  return channelDestination(url, registry, active, (r) => r.clientOrigin!);
}

it('ссылка указывает точный хост даже при равных локальных идентификаторах канала', () => {
  assert.deepEqual(resolve(guest.clientOrigin + message), {
    instanceId: 'b', serverId: ids[0], channelId: ids[1], messageId: ids[2],
  });
  assert.equal(resolve(home.clientOrigin + channel, [home, guest], 'b')?.instanceId, 'a');
});

it('другое устройство, завершённый вход и неоднозначный адрес не выбираются', () => {
  const url = guest.clientOrigin + message;
  assert.equal(resolve(url, [home, { ...guest, token: null }]), null);
  assert.equal(resolve(url, [home, { ...guest, guestHomeUserId: 'previous' }]), null);
  assert.equal(resolve(url, [home, guest, { ...guest, id: 'extra' }]), null);
  assert.equal(resolve(url, [home, guest, { ...guest, guestOf: 'other', id: 'extra' }])?.instanceId, 'b');
});

it('подмена порта, схемы, учётных данных и попытка передать адрес через параметры отклоняются', () => {
  for (const address of ['https://host.example', 'http://host.example:444', 'https://name@host.example:444', 'https://host.example.evil:444']) {
    assert.equal(resolve(address + message), null);
  }
  for (const tail of ['?server=other', '/more', '#open', '/..%2fother']) {
    assert.equal(resolve(guest.clientOrigin + message + tail), null);
  }
  assert.equal(resolve(guest.clientOrigin + channel)?.channelId, ids[1]);
});
