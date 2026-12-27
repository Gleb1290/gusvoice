/** Спецификация в миллисекундах раздачи. Громкость относительная, 1 = исходная запись. */
export type Foley = 'slide' | 'chips' | 'chip' | 'shuffle' | 'flip' | 'fold' | 'check' | 'slot' | 'push';
export type Cue = Foley | 'turn' | 'warning';
export type Beat = { start: number; ms: number; type: string; who: number; j?: number; tag?: string; sum?: number };
export type Hit = { time: number; cue: Cue; rate: number; gain: number };

export const RELEASE = 0.478;
const slides = [1, 0.92, 1.07];
const clacks = [0.94, 1.04, 0.99];

export function soundtrack(beats: readonly Beat[]): Hit[] {
  const hits: Hit[] = [];
  for (const e of beats) {
    const play = (cue: Cue, phase: number, gain: number, rate = 1, attack = 0) => {
      hits.push({ time: e.start + Math.max(0, e.ms * phase - attack / rate), cue, gain, rate });
    };
    switch (e.type) {
      case 'shuffle':
        play('shuffle', 0.19, 0.42);
        break;
      case 'deal':
        play('slide', RELEASE, 0.29, slides[(e.who + (e.j ?? 0)) % 3], 90);
        break;
      case 'burn':
        play('fold', RELEASE, 0.2, 1.15, 60);
        break;
      case 'peek':
      case 'reveal':
        play('flip', 0.53, 0.4, 1.08, 190);
        break;
      case 'board':
        play('flip', 0.78, 0.47, 0.91, 190);
        break;
      case 'fold':
      case 'collect':
        play('fold', 0.15, 0.28);
        break;
      case 'check':
        play('check', 0.41, 0.55, 1, 53);
        break;
      case 'bet': {
        const n = e.sum ?? 0;
        if (e.tag === 'Олл-ин') play('push', 0.23, 0.51, 0.95);
        else if (e.tag?.startsWith('До ') || e.tag?.startsWith('Ставка')) {
          play('chips', 0.61, 0.46, n >= 60 ? 0.9 : 1.06, 47);
        } else play(n > 10 ? 'chips' : 'chip', 0.72, 0.39, clacks[(e.who + n) % 3], 40);
        break;
      }
      case 'think':
      case 'input':
        play('turn', 0, 0.36);
        break;
      case 'refund':
        play('chips', 0.56, 0.31, 0.88);
        break;
      case 'fee':
        play('slot', 0.79, 0.4);
        break;
      case 'award':
        play('push', 0.24, 0.52);
        break;
    }
  }
  return hits;
}

// Перемотка, скрытая вкладка и восстановление окна не догоняют пропущенные звуки.
export function crossed(hits: readonly Hit[], from: number, to: number) {
  if (to <= from || to - from > 275) return [];
  return hits.filter((h) => from < h.time && h.time <= to);
}

export function tableVolume(value: string | null) {
  if (!value?.trim() || !Number.isFinite(Number(value))) return 65;
  return Math.min(100, Math.max(0, Math.round(Number(value))));
}
