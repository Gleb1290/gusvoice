import assert from 'node:assert/strict';
import { it } from 'node:test';
import { GAME_EMOJI_FPS, gameEmojiClips, gameEmojiFramesAt, gameEmojiPlan, gameEmojiTimeline } from './gameEmojiRules';

it('все 64 исхода показывают правильные символы слева направо и собирают нужные клипы из 21 файла', () => {
  const symbols = ['BAR', '🍒 ягоды', '🍋 лимон', '7'];
  const leftClips = [5, 6, 7, 4];
  const middleClips = [11, 12, 13, 10];
  const rightClips = [17, 18, 19, 16];
  const used = new Set<number>();
  let value = 0;
  for (let right = 0; right < 4; right++) {
    for (let middle = 0; middle < 4; middle++) {
      for (let left = 0; left < 4; left++) {
        const plan = gameEmojiPlan('🎰', ++value);
        assert.ok(plan);
        assert.equal(plan.fallback, [symbols[left], symbols[middle], symbols[right]].join(' · '));
        const back = left === middle && middle === right ? 1 : 0;
        const reels = value === 64 ? [3, 9, 15] : [leftClips[left], middleClips[middle], rightClips[right]];
        const still = gameEmojiClips(plan, false);
        assert.deepEqual(still, [back, ...reels, 2]);
        const animated = gameEmojiClips(plan, true);
        animated.forEach((index) => used.add(index));
        const counts = new Map(animated.map((index) => [index, 120]));
        const timeline = gameEmojiTimeline(plan, counts, true);
        assert.deepEqual(gameEmojiFramesAt(timeline, 0).map(({ index }) => index), [0, 8, 14, 20, 2]);
        assert.deepEqual(gameEmojiFramesAt(timeline, timeline.endFrame).map(({ index }) => index), still);
      }
    }
  }
  assert.deepEqual([...used].sort((a, b) => a - b), Array.from({ length: 21 }, (_, index) => index));
});

it('выигрышный фон начинает свой цикл после 90 кадров результата у всех трёх барабанов', () => {
  assert.equal(GAME_EMOJI_FPS, 60);
  for (const value of [1, 22, 43, 64]) {
    const plan = gameEmojiPlan('🎰', value)!;
    const counts = new Map(gameEmojiClips(plan, true).map((index) => [index, 120]));
    counts.set(0, 20);
    counts.set(2, 40);
    counts.set(8, 20);
    counts.set(14, 21);
    counts.set(20, 22);
    const timeline = gameEmojiTimeline(plan, counts, true);
    const [, left, middle, right] = gameEmojiClips(plan, false);
    assert.deepEqual(gameEmojiFramesAt(timeline, 21), [
      { index: 0, frame: 1 }, { index: left, frame: 1 }, { index: middle, frame: 0 },
      { index: 20, frame: 21 }, { index: 2, frame: 21 },
    ]);
    assert.deepEqual(gameEmojiFramesAt(timeline, 111), [
      { index: 0, frame: 11 }, { index: left, frame: 91 }, { index: middle, frame: 90 },
      { index: right, frame: 89 }, { index: 2, frame: 39 },
    ]);
    assert.deepEqual(gameEmojiFramesAt(timeline, 112), [
      { index: 1, frame: 0 }, { index: left, frame: 92 }, { index: middle, frame: 91 },
      { index: right, frame: 90 }, { index: 2, frame: 39 },
    ]);
    assert.deepEqual(gameEmojiFramesAt(timeline, 232), gameEmojiFramesAt(timeline, timeline.endFrame));
    assert.deepEqual(gameEmojiFramesAt(timeline, 232)[0], { index: 1, frame: 119 });
  }
});

it('разные символы оставляют обычный фон, а остановившиеся слои сохраняют финальный кадр', () => {
  const plan = gameEmojiPlan('🎰', 2)!;
  const counts = new Map([[0, 20], [2, 40], [8, 20], [14, 20], [20, 20], [6, 100], [11, 120], [17, 110]]);
  const timeline = gameEmojiTimeline(plan, counts, true);
  assert.deepEqual(gameEmojiFramesAt(timeline, 131), [
    { index: 0, frame: 11 }, { index: 6, frame: 99 }, { index: 11, frame: 111 },
    { index: 17, frame: 109 }, { index: 2, frame: 39 },
  ]);
  assert.deepEqual(gameEmojiFramesAt(timeline, 10_000), [
    { index: 0, frame: 19 }, { index: 6, frame: 99 }, { index: 11, frame: 119 },
    { index: 17, frame: 109 }, { index: 2, frame: 39 },
  ]);
});

it('автомат в неподвижном режиме сразу собирает последние кадры результата', () => {
  const plan = gameEmojiPlan('🎰', 64)!;
  const timeline = gameEmojiTimeline(plan, new Map([[1, 70], [3, 100], [9, 101], [15, 102], [2, 40]]), false);
  assert.equal(timeline.endFrame, 0);
  assert.deepEqual(gameEmojiFramesAt(timeline, 0), [
    { index: 1, frame: 69 }, { index: 3, frame: 99 }, { index: 9, frame: 100 },
    { index: 15, frame: 101 }, { index: 2, frame: 39 },
  ]);
});

it('баскетбол показывает все пять исходов после одного отскока и сразу останавливается в статичном режиме', () => {
  for (const value of [1, 2, 3, 4, 5]) {
    const plan = gameEmojiPlan('🏀', value)!;
    assert.equal(plan.pack, 'basketball');
    assert.equal(plan.fallback, `🏀 ${value} · ${value < 4 ? 'промах' : 'попадание'}`);
    assert.deepEqual(gameEmojiClips(plan, true), [0, value]);
    assert.deepEqual(gameEmojiClips(plan, false), [value]);
    const timeline = gameEmojiTimeline(plan, new Map([[0, 100], [value, 81]]), true);
    assert.deepEqual(gameEmojiFramesAt(timeline, 99), [{ index: 0, frame: 99 }]);
    assert.deepEqual(gameEmojiFramesAt(timeline, 100), [{ index: value, frame: 0 }]);
    assert.deepEqual(gameEmojiFramesAt(timeline, 10_000), [{ index: value, frame: 80 }]);
    const still = gameEmojiTimeline(plan, new Map([[value, 81]]), false);
    assert.deepEqual(gameEmojiFramesAt(still, 0), [{ index: value, frame: 80 }]);
  }
});

it('пограничные результаты принимаются, а невозможные не превращаются в запрос клипа', () => {
  assert.ok(gameEmojiPlan('🎰', 1));
  assert.ok(gameEmojiPlan('🎰', 64));
  assert.ok(gameEmojiPlan('🏀', 1));
  assert.ok(gameEmojiPlan('🏀', 5));
  for (const value of [NaN, Infinity, -1, 0, 1.5, 65]) assert.equal(gameEmojiPlan('🎰', value), null);
  for (const value of [NaN, Infinity, -1, 0, 1.5, 6]) assert.equal(gameEmojiPlan('🏀', value), null);
});
