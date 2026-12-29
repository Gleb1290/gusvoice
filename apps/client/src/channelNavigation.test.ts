import assert from 'node:assert/strict';
import { afterEach, it } from 'node:test';
import { channelNavigation, channelPlaceStep, clearChannelNavigation, pruneChannelNavigation } from './channelNavigation';
import { convCacheKey } from './convCacheRules';
import { HISTORY_PAGE } from './historyPage';

const home = convCacheKey(null, 'https://one.invalid', 'u');
const guest = convCacheKey({ federationInstanceId: 'two' }, '', 'u');
const second = convCacheKey({ federationInstanceId: 'two' }, '', 'v');
const open = (owner = home, serverId = 's', channelId = 'a') => channelNavigation(owner, serverId, channelId);
const row = { id: 'm', createdAt: '2026-03-15T12:00:00.000Z' };
const anchor = { messageId: row.id, offset: -13.5 };
const place = { ...anchor, createdAt: row.createdAt };
const page = Array.from({ length: HISTORY_PAGE }, (_, i) => ({ id: String(i), createdAt: '2026-03-16T12:00:00.000Z' }));

afterEach(() => {
  for (const owner of [home, guest, second]) clearChannelNavigation(owner);
});

it('текст с ответом и вложениями переживает переход через гостевой сервер без копирования файла', () => {
  const file = new File(['набросок'], 'draft.txt');
  open().saveDraft(' ответ ', 'm', [file]);
  open(guest).saveDraft('отдельно', null, []);
  assert.equal(open().draft?.files[0], file);
  assert.equal(open().draft?.replyToId, 'm');
  assert.equal(open().draft?.text, ' ответ ');
  assert.deepEqual(open(guest).draft, { text: 'отдельно', replyToId: null, files: [] });
});

it('при одинаковых id не смешиваются хосты, пользователи, серверы и каналы', () => {
  const rooms = [open(), open(guest), open(second), open(guest, 's2'), open(guest, 's', 'b')];
  for (const [i, room] of rooms.entries()) {
    room.saveDraft(String(i), null, []);
    room.remember({ ...anchor, offset: -i }, [row]);
  }
  for (const [i, room] of rooms.entries()) {
    assert.equal(room.draft?.text, String(i));
    assert.equal(room.place?.offset, -i);
  }
});

it('вложение и ответ без текста остаются черновиками до очистки поля', () => {
  open().saveDraft('', null, [new File([], 'empty')]);
  assert.equal(open().draft?.files.length, 1);
  open().saveDraft('', 'm', []);
  assert.equal(open().draft?.replyToId, 'm');
  open().saveDraft('', null, []);
  assert.equal(open().draft, undefined);
});

it('выход стирает всё у владельца, поздняя запись старой ленты не портит новый вход', () => {
  const old = open(guest);
  for (const room of [old, open(guest, 'another'), open(second)]) {
    room.saveDraft('до выхода', 'm', [new File([], 'note')]);
    room.remember(anchor, [row]);
  }
  clearChannelNavigation(guest);
  const fresh = open(guest);
  assert.equal(fresh.draft, undefined);
  assert.equal(open(guest, 'another').place, null);
  fresh.saveDraft('после входа', null, []);
  old.saveDraft('поздняя запись', null, []);
  old.remember(anchor, [row]);
  assert.equal(old.draft, undefined);
  assert.equal(old.place, null);
  assert.equal(open(guest).draft?.text, 'после входа');
  assert.equal(open(guest).place, null);
  assert.equal(open(second).draft?.text, 'до выхода');
});

it('обновление прав забывает только исчезнувшие из ответа хоста каналы', () => {
  const current = open();
  const hidden = open(home, 's', 'b');
  const other = open(home, 'other');
  for (const room of [current, hidden, other]) room.saveDraft('текст', null, []);
  pruneChannelNavigation(home, 's', new Set(['a']));
  assert.equal(hidden.draft, undefined);
  assert.equal(open(home, 's', 'b').draft, undefined);
  assert.equal(current.draft?.text, 'текст');
  assert.equal(other.draft?.text, 'текст');
  clearChannelNavigation(home, 's');
  assert.equal(current.draft, undefined);
  assert.equal(other.draft?.text, 'текст');
});

it('возврат к низу снимает якорь, временное отсутствие строки его сохраняет', () => {
  open().remember(anchor, [row]);
  open().remember({ messageId: 'missing', offset: 0 }, [row]);
  assert.deepEqual(open().place, place);
  open().remember(null, [row]);
  assert.equal(open().place, null);
});

it('конец истории или пройденное время удалённой строки прекращают догрузку', () => {
  assert.equal(channelPlaceStep(place, page.slice(1), 0), 'end');
  assert.equal(channelPlaceStep(place, page, 0), 'older');
  // Граница в одной миллисекунде не доказывает удаление, сервер хранит более точное время.
  assert.equal(channelPlaceStep(place, [{ ...row, id: 'other' }, ...page], 1), 'older');
  assert.equal(channelPlaceStep(place, [{ id: 'other', createdAt: '2026-03-15T11:59:59.999Z' }, ...page], 1), 'end');
});

it('последняя разрешённая страница ещё может содержать якорь', () => {
  assert.equal(channelPlaceStep(place, page, 39), 'older');
  assert.equal(channelPlaceStep(place, page, 40), 'end');
  assert.equal(channelPlaceStep(place, [row, ...page], 40), 'restore');
});
