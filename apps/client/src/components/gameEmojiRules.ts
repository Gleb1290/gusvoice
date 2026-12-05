export const GAME_EMOJI_FPS = 60;

export type GameEmojiKind = '🎰' | '🏀';

type Layer = { intro?: number; result: number };
type GameEmojiPlan = {
  pack: 'slot' | 'basketball';
  fallback: string;
  layers: Layer[];
};

const REEL_OFFSETS = [3, 9, 15];
const REEL_RESULT_OFFSETS = [2, 3, 4, 1]; // BAR, вишня, лимон, обычная семёрка
const REEL_SYMBOLS = ['BAR', '🍒 ягоды', '🍋 лимон', '7'];
const WIN_BACKGROUND_DELAY = 90;

export function gameEmojiPlan(emoji: GameEmojiKind, value: number): GameEmojiPlan | null {
  if (!Number.isInteger(value) || value < 1 || value > (emoji === '🎰' ? 64 : 5)) return null;
  if (emoji === '🏀') {
    return {
      pack: 'basketball',
      fallback: `🏀 ${value} · ${value >= 4 ? 'попадание' : 'промах'}`,
      layers: [{ intro: 0, result: value }],
    };
  }

  // Младшие два бита — левый барабан. 64 использует отдельные клипы тройной семёрки.
  const faces = REEL_OFFSETS.map((_, reel) => ((value - 1) >> (2 * reel)) & 3);
  const win = faces.every((face) => face === faces[0]);
  return {
    pack: 'slot',
    fallback: faces.map((face) => REEL_SYMBOLS[face]).join(' · '),
    layers: [
      win ? { intro: 0, result: 1 } : { result: 0 },
      ...REEL_OFFSETS.map((offset, reel) => ({
        intro: offset + 5,
        result: offset + (value === 64 ? 0 : REEL_RESULT_OFFSETS[faces[reel]!]),
      })),
      { result: 2 },
    ],
  };
}

export function gameEmojiClips(plan: GameEmojiPlan, play: boolean): number[] {
  return [...new Set(plan.layers.flatMap(({ intro, result }) =>
    play && intro !== undefined ? [intro, result] : [result],
  ))];
}

type Clip = { index: number; frames: number };
type Track = { intro?: Clip; result: Clip; resultAt: number; repeat: boolean };
type Timeline = { tracks: Track[]; endFrame: number };

export function gameEmojiTimeline(
  plan: GameEmojiPlan,
  frameCounts: ReadonlyMap<number, number>,
  play: boolean,
): Timeline {
  const clip = (index: number): Clip => {
    const frames = frameCounts.get(index);
    if (!frames || !Number.isInteger(frames) || frames < 1) throw new Error('Нет кадров анимации');
    return { index, frames };
  };
  const tracks = plan.layers.map(({ intro, result }, layer): Track => {
    const start = play && intro !== undefined ? clip(intro) : undefined;
    return { intro: start, result: clip(result), resultAt: start?.frames ?? 0, repeat: plan.pack === 'slot' && layer === 0 };
  });

  const background = tracks[0];
  if (play && plan.pack === 'slot' && background?.intro) {
    const lastReelStart = Math.max(...tracks.slice(1, 4).map(({ resultAt }) => resultAt));
    background.resultAt = Math.max(background.intro.frames, lastReelStart + WIN_BACKGROUND_DELAY);
  }

  const endFrame = play ? Math.max(...tracks.map(({ result, resultAt }) => resultAt + result.frames - 1)) : 0;
  return { tracks, endFrame };
}

export function gameEmojiFramesAt(timeline: Timeline, elapsedFrame: number) {
  return timeline.tracks.map(({ intro, result, resultAt, repeat }) => {
    if (elapsedFrame >= timeline.endFrame) return { index: result.index, frame: result.frames - 1 };
    const starting = intro !== undefined && elapsedFrame < resultAt;
    const clip = starting ? intro : result;
    const frame = starting ? elapsedFrame : elapsedFrame - resultAt;
    // Обычный фон повторяется только до завершения партии. Победный фон проигрывается один раз.
    const loop = repeat && (starting || !intro);
    return { index: clip.index, frame: loop ? frame % clip.frames : Math.min(frame, clip.frames - 1) };
  });
}
