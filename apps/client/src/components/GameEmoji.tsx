import type { AnimationItem } from 'lottie-web';
import { useEffect, useMemo, useRef, useState } from 'react';
import { config } from '../config';
import { unpackTgs } from '../tgs';
import {
  GAME_EMOJI_FPS, gameEmojiClips, gameEmojiFramesAt, gameEmojiPlan, gameEmojiTimeline,
  type GameEmojiKind,
} from './gameEmojiRules';
import './GameEmoji.css';

type Props = { emoji: GameEmojiKind; value: number; play: boolean };
type Plan = NonNullable<ReturnType<typeof gameEmojiPlan>>;
type Display = 'loading' | 'playing' | 'settled' | 'fallback';
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

// Один набор на инстанс: 21 клип автомата и 6 баскетбола. Lottie меняет переданный JSON.
const clips = new Map<string, { data: Promise<object>; expires: number }>();
let clipsBase: string | undefined;

function loadClip(base: string, pack: Plan['pack'], index: number) {
  if (base !== clipsBase) {
    clips.clear();
    clipsBase = base;
  }
  const key = `${pack}/${index}`;
  let clip = clips.get(key);
  if (!clip || clip.expires <= Date.now()) {
    const data = (async () => {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 15_000);
      try {
        const response = await fetch(`${base}/api/game-emoji/${key}`, { credentials: 'omit', signal: controller.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await unpackTgs(await response.arrayBuffer()) as object;
      } finally {
        clearTimeout(timer);
      }
    })();
    clip = { data, expires: Date.now() + 86_400_000 };
    clips.set(key, clip);
    void data.catch(() => { if (clips.get(key) === clip) clips.delete(key); });
  }
  return clip.data;
}

export function prepareGameEmoji(emoji: GameEmojiKind) {
  const pack = emoji === '🎰' ? 'slot' : 'basketball';
  const intro = pack === 'slot' ? [0, 8, 14, 20, 2] : [0];
  void Promise.all([import('lottie-web'), ...intro.map(index => loadClip(config.apiUrl, pack, index))]).catch(() => {
    // Предзагрузка необязательна. При показе сообщения повторим неудачную загрузку.
  });
}

export function GameEmoji({ emoji, value, play }: Props) {
  const plan = useMemo(() => gameEmojiPlan(emoji, value), [emoji, value]);
  const apiBase = config.apiUrl;
  if (!plan) return <span className="game-emoji">{emoji}</span>;
  return <GameEmojiView key={JSON.stringify([apiBase, emoji, value, play])}
    emoji={emoji} plan={plan} apiBase={apiBase} play={play} />;
}

function GameEmojiView({ emoji, plan, apiBase, play }: Omit<Props, 'value'> & { plan: Plan; apiBase: string }) {
  const stage = useRef<HTMLSpanElement>(null);
  const [display, setDisplay] = useState<Display>(() =>
    play && !window.matchMedia(REDUCED_MOTION).matches ? 'loading' : 'fallback',
  );
  const ready = display === 'playing' || display === 'settled';
  const label = display === 'loading' || display === 'playing' ? emoji : plan.fallback;

  useEffect(() => {
    const container = stage.current;
    if (!container) return;

    const abort = new AbortController();
    const motion = window.matchMedia(REDUCED_MOTION);
    let shouldPlay = play && !motion.matches;
    let request = 0;
    let finish: (() => void) | undefined;
    const players = new Map<number, { element: HTMLSpanElement; anim: AnimationItem; frame: number }>();
    const dispose = () => {
      if (abort.signal.aborted) return;
      abort.abort();
      cancelAnimationFrame(request);
      clearTimeout(loadTimeout);
      motion.removeEventListener('change', reduceMotion);
      for (const { anim } of players.values()) anim.destroy();
      players.clear();
      container.replaceChildren();
    };
    const fail = () => {
      if (abort.signal.aborted) return;
      dispose();
      setDisplay('fallback');
    };
    const reduceMotion = () => {
      if (!motion.matches) return;
      shouldPlay = false;
      if (finish) finish();
      else setDisplay('fallback');
    };
    const loadTimeout = window.setTimeout(fail, 15_000);
    motion.addEventListener('change', reduceMotion);
    const indices = gameEmojiClips(plan, shouldPlay);

    const start = () => {
      clearTimeout(loadTimeout);
      const counts = new Map([...players].map(([index, { anim }]) => [index, anim.totalFrames]));
      const timeline = gameEmojiTimeline(plan, counts, shouldPlay);
      const draw = (elapsed: number) => {
        const frames = gameEmojiFramesAt(timeline, elapsed);
        const visible = new Set(frames.map(({ index }) => index));
        for (const [index, { element }] of players) {
          const hidden = !visible.has(index);
          if (element.hidden !== hidden) element.hidden = hidden;
        }
        for (const { index, frame } of frames) {
          const player = players.get(index)!;
          if (player.frame === frame) continue;
          player.anim.goToAndStop(frame, true);
          player.frame = frame;
        }
      };
      finish = () => {
        cancelAnimationFrame(request);
        draw(timeline.endFrame);
        setDisplay('settled');
      };
      draw(0);
      setDisplay(timeline.endFrame === 0 ? 'settled' : 'playing');
      if (timeline.endFrame === 0) return;

      const started = performance.now();
      const tick = (now: number) => {
        // Один отсчёт для всех слоёв. Пропущенный кадр не сдвигает фон относительно барабанов.
        const frame = Math.floor(Math.max(0, now - started) * GAME_EMOJI_FPS / 1000);
        draw(frame);
        if (frame < timeline.endFrame) request = requestAnimationFrame(tick);
        else setDisplay('settled');
      };
      request = requestAnimationFrame(tick);
    };

    void (async () => {
      try {
        const [{ default: lottie }, data] = await Promise.all([
          import('lottie-web'),
          Promise.all(indices.map(index => loadClip(apiBase, plan.pack, index))),
        ]);
        if (abort.signal.aborted) return;

        let pending = indices.length;
        indices.forEach((index, i) => {
          const element = document.createElement('span');
          element.className = 'game-emoji__layer';
          element.hidden = true;
          container.append(element);
          const anim = lottie.loadAnimation({
            container: element, renderer: 'svg', loop: false, autoplay: false, animationData: structuredClone(data[i]!),
          });
          players.set(index, { element, anim, frame: -1 });
          anim.addEventListener('data_failed', () => queueMicrotask(fail));
          anim.addEventListener('error', () => queueMicrotask(fail));
          anim.addEventListener('DOMLoaded', () => {
            if (abort.signal.aborted) return;
            if (anim.frameRate !== GAME_EMOJI_FPS || !Number.isInteger(anim.totalFrames) || anim.totalFrames < 1) {
              fail();
              return;
            }
            if (--pending === 0) start();
          });
        });
      } catch {
        fail();
      }
    })();

    return dispose;
  }, [plan, apiBase, play]);

  return (
    <span className="game-emoji" role="img" aria-label={label}>
      <span className="game-emoji__stage" ref={stage} hidden={!ready} aria-hidden="true" />
      {!ready && <span className={display === 'loading' ? 'game-emoji__preview' : 'game-emoji__fallback'} aria-hidden="true">{label}</span>}
    </span>
  );
}
