import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createScopedStorage } from './instanceScopeRules';
import { createUserAudioPreferences } from './userAudioPreferences';

function fixture() {
  let host: string | null = 'a';
  let blocked = false;
  const saved = new Map<string, string>();
  const activeInstanceId = () => host;
  const scoped = createScopedStorage({
    activeInstanceId,
    getItem: (key) => saved.get(key) ?? null,
    setItem(key, value) {
      if (blocked) throw new Error('Нет места');
      saved.set(key, value);
    },
  });
  const prefs = createUserAudioPreferences({ activeInstanceId, scopedGetItem: scoped.get, scopedSetItem: scoped.set });
  return { ...prefs, saved, visit: (id: string | null) => { host = id; }, block: () => { blocked = true; } };
}

it('ползунок и заглушение в голосе меняют только его хост при совпадающем id на открытом сервере', () => {
  const f = fixture();
  f.visit('b');
  f.bind('same').setVolume(0.3);
  const room = f.bind('same', 'a');
  room.setVolume(1.7);
  room.setMuted(true);
  f.reload();
  assert.equal(f.bind('same').gain, 0.3);
  assert.equal(f.bind('same', 'a').gain, 0);
  assert.equal(room.volume, 1.7);
  assert.equal(room.toggleMuted(), false);
  assert.equal(room.gain, 1.7);
  assert.equal(f.bind('same').gain, 0.3);
});

it('отложенный конец жеста после смены сервера записывает громкость исходного участника', () => {
  const f = fixture();
  const menu = f.bind('same');
  f.visit('b');
  f.reload();
  menu.setVolume(0.4);
  assert.equal(f.bind('same').volume, 1);
  assert.equal(f.bind('same', 'a').volume, 0.4);
  assert.equal(f.saved.has('gv_user_audio@b'), false);
});

it('открытая панель учитывает чужую запись для той же комнаты, включая восстановление после повреждённого значения', () => {
  const f = fixture();
  const guest = f.bind('u', 'b');
  f.bind('u').setMuted(true);
  f.saved.set('gv_user_audio@b', '{');
  assert.equal(guest.gain, 1);
  f.saved.set('gv_user_audio@b', '{"u":{"volume":1.2}}');
  assert.equal(guest.gain, 1.2);
  assert.equal(f.bind('u').gain, 0);
});

it('сброс громкости сохраняет локальный мьют и соседей, снятие последней настройки освобождает запись', () => {
  const f = fixture();
  const talker = f.bind('u');
  talker.setVolume(0);
  talker.setMuted(true);
  f.bind('other').setVolume(2);
  talker.reset();
  assert.equal(talker.gain, 0);
  talker.setMuted(false);
  assert.equal(talker.gain, 1);
  assert.deepEqual(Object.keys(JSON.parse(f.saved.get('gv_user_audio@a')!)), ['other']);
});

it('при переполненном хранилище локальный мьют остаётся только в нужной комнате', () => {
  const f = fixture();
  f.block();
  f.bind('u', 'b').setMuted(true);
  assert.equal(f.bind('u', 'b').gain, 0);
  assert.equal(f.bind('u', 'a').gain, 1);
  assert.equal(f.saved.size, 0);
});

it('уровень ограничен от тишины до двойного усиления, нечисловое значение игнорируется', () => {
  const f = fixture();
  const p = f.bind('u');
  for (const [value, expected] of [[-0.01, 0], [0, 0], [1.01, 1.01], [2, 2], [2.01, 2], [NaN, 2]]) {
    p.setVolume(value);
    assert.equal(p.gain, expected);
  }
});

it('без реестра настройки доступны обычному вебу, изменение и сброс кеша сообщаются виджетам', () => {
  const f = fixture();
  f.visit(null);
  const seen: string[] = [];
  const off = f.subscribe((id) => seen.push(id));
  f.bind('u').setVolume(0.5);
  f.reload();
  assert.equal(f.bind('u', null).gain, 0.5);
  off();
  f.bind('u').reset();
  assert.deepEqual(seen, ['u', '']);
});
