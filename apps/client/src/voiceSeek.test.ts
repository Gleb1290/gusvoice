import assert from 'node:assert/strict';
import { it } from 'node:test';
import { audioSeekMs } from './voicePlayback';
import { feedOwnsKey } from './hotkeys';

it('стрелки перематывают на пять секунд в обе стороны без округления позиции', () => {
  for (const key of ['ArrowRight', 'ArrowUp']) assert.equal(audioSeekMs(key, 5432, 20000), 10432);
  for (const key of ['ArrowLeft', 'ArrowDown']) assert.equal(audioSeekMs(key, 5432, 20000), 432);
});

it('короткое голосовое и крайние позиции не выходят за границы дорожки', () => {
  assert.equal(audioSeekMs('ArrowRight', 0, 620), 620);
  assert.equal(audioSeekMs('ArrowDown', 620, 620), 0);
  assert.equal(audioSeekMs('Home', 620, 620), 0);
  assert.equal(audioSeekMs('End', 0, 620), 620);
  assert.equal(audioSeekMs('ArrowUp', 5000, 10000), 10000);
  assert.equal(audioSeekMs('ArrowDown', 5000, 10000), 0);
});

it('без длительности и при посторонних клавишах перемотки нет', () => {
  for (const ms of [0, -1, Infinity, NaN]) assert.equal(audioSeekMs('End', 0, ms), null);
  for (const key of ['Escape', 'Enter', ' ', 'Tab']) assert.equal(audioSeekMs(key, 0, 8000), null);
});

it('навигация в ленте имеет приоритет перед рацией, обычная горячая клавиша остаётся доступной', () => {
  const focused = { matches: () => true } as unknown as Element;
  const outside = { matches: () => false } as unknown as Element;
  for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']) {
    assert.equal(feedOwnsKey(key, focused), true);
    assert.equal(feedOwnsKey(key, outside), false);
  }
  assert.equal(feedOwnsKey('KeyT', focused), false);
  assert.equal(feedOwnsKey(null, focused), false);
});
