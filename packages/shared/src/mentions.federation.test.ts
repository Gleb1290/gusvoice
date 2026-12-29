import assert from 'node:assert/strict';
import { it } from 'node:test';
import { fedDomain } from './federation/fieldRules.js';
import {
  broadcastSqlPattern, hasBroadcastMention, mentionedHandles, mentionedRoleIds, mentionsMe, mentionSqlPattern,
} from './mentions.js';

const domain = '127.0.0.1:4297';
const address = `@pilot@${domain}`;

/** Мгновенный пинг и перечитывание непрочитанных должны выбрать одного адресата. */
function check(text: string, host: string | null, expected: boolean): void {
  const username = host ? null : 'pilot';
  const home = host ? { username: 'pilot', domain: host } : null;
  const sql = new RegExp(mentionSqlPattern(username, home, false), 'i');
  assert.equal(mentionsMe(text, username, home, false), expected, `Пинг ${host} в ${text}`);
  assert.equal(sql.test(text), expected, `История ${host} в ${text}`);
}

it('адрес из визитки с портом зовёт ровно одного гостя среди тёзок', () => {
  assert.equal(fedDomain(domain), domain);
  for (const text of [address, `**${address}**`, `(${address}),`, `${address.toUpperCase()}.`, `${address}: в 10:30`]) {
    check(text, domain, true);
    for (const other of [null, '127.0.0.1', '127.0.0.1:429', '127.0.0.1:42970', '127.0.0.1:4298']) check(text, other, false);
  }
});

it('сканер пушей сохраняет разные порты, регистр и повторы не создают дубликатов', () => {
  assert.deepEqual(mentionedHandles('@pilot @Pilot@a.test:80 @pilot@a.test @pilot@A.TEST:80 @pilot@a.test:8080'), [
    { name: 'pilot', domain: null }, { name: 'pilot', domain: 'a.test:80' },
    { name: 'pilot', domain: 'a.test' }, { name: 'pilot', domain: 'a.test:8080' },
  ]);
});

it('обычный домен и местный ник перед временем остаются без порта', () => {
  check('@pilot@A-B.test: 10:30', 'a-b.test', true);
  check('@pilot@a-b.test: 10:30', 'a-b.test:10', false);
  check('@pilot: 10:30', null, true);
  check('@pilot@second', null, true);
  check('@pilot@localhost:8', 'localhost:8', true);
  check('@pilot@localhost:8', null, false);
  check('@pilot@localhost:65535', 'localhost:65535', true);
});

it('ошибка в порте или URL не превращаются в упоминание тёзки или хоста без порта', () => {
  for (const text of [`${address}00`, `${address}x`, `${address}:30`, `${address}/path`, `https://web.test/${address}`, `mail${address}`]) {
    assert.deepEqual(mentionedHandles(text), [], text);
    for (const host of [null, domain, '127.0.0.1']) check(text, host, false);
  }
});

it('доменное обращение не будит одноимённую роль или весь канал', () => {
  const roles = [{ name: 'pilot', id: 'crew' }];
  assert.deepEqual(mentionedRoleIds(address, roles), []);
  assert.deepEqual(mentionedRoleIds(`@pilot.dev@${domain} @pilot-1@${domain}`, roles), []);
  assert.deepEqual(mentionedRoleIds(`${address} @pilot`, roles), ['crew']);
  const text = `@everyone@${domain} @here@localhost:81`;
  assert.equal(hasBroadcastMention(text), false);
  assert.equal(new RegExp(broadcastSqlPattern(), 'i').test(text), false);
  assert.equal(hasBroadcastMention(`${text} @here`), true);
});
