import { useEffect, useLayoutEffect, useRef } from 'react';
import { WHEEL_SPIN_MS } from '@gusvoice/shared';
import { useGameWindow } from '../components/GameWindow';
import { scheduleWheelRoll } from '../sounds';
import { pathFor, spins } from './motion';
import { shotTime, type Frame } from './presentation';
import type { Draw } from './art';

interface Props {
  loadCast: () => Promise<Record<string, string>>;
  frame: Frame;
  paused: boolean;
  silent: boolean;
  onFail: (failed: boolean) => void;
}

export function Cabin({ frame, paused, silent, onFail, loadCast }: Props) {
  const { host } = useGameWindow();
  const ref = useRef<HTMLCanvasElement>(null);
  const latest = useRef(frame);
  const refresh = useRef<() => void>(() => {});
  useLayoutEffect(() => { latest.current = frame; refresh.current(); }, [frame]);
  const { phase, deadline, skew, from, target } = frame;
  useEffect(() => {
    if (paused || silent || phase.kind !== 'spinning' || !Number.isFinite(deadline)) return;
    const start = performance.now() + deadline - Date.now() - skew - WHEEL_SPIN_MS;
    return scheduleWheelRoll(spins[pathFor(from, target)].hits.map(t => t * 1000), start);
  }, [paused, silent, phase.kind, deadline, skew, from, target]);

  const held = useRef(paused);
  useLayoutEffect(() => { held.current = paused; refresh.current(); }, [paused]);
  useEffect(() => {
    const canvas = ref.current!;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    let draw: Draw | undefined, raf = 0, dead = false;
    let last = -Infinity;
    function fail(reason: unknown) {
      if (dead) return;
      console.warn('[wheel] switching to compact renderer', reason);
      dead = true;
      onFail(true);
    }
    function render(ts: number) {
      raf = 0;
      if (dead || !draw || held.current || canvas.ownerDocument.hidden) return;
      const frame = latest.current;
      const calm = reduce.matches;
      const t = shotTime(frame, Date.now(), calm);
      const hz = t === .08 ? 30 : canvas.clientWidth < 600 ? 60 : 120;
      if (ts - last >= 1000 / hz - 1 || calm) {
        try { draw(frame, t, calm ? 0 : ts / 1000, calm); } catch (e) { fail(e); return; }
        last = ts;
      }
      if (!calm) raf = host.requestAnimationFrame(render);
    }
    function restart() {
      host.cancelAnimationFrame(raf);
      last = -Infinity;
      render(host.performance.now());
    }
    function resize() {
      const { width, height } = canvas.getBoundingClientRect();
      if (!width || !height) return;
      const scale = Math.min(2.5, Math.max(host.devicePixelRatio, 1.35), 1520 / width, 1250 / height);
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      restart();
    }
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    reduce.addEventListener('change', restart);
    host.document.addEventListener('visibilitychange', restart);
    refresh.current = () => { if (!raf || held.current || reduce.matches) restart(); };
    void Promise.all([import('./art'), loadCast()]).then(async ([{ createWheel }, cast]) => {
      if (dead) return;
      draw = await createWheel(canvas, cast);
      if (!dead) resize();
    }).catch(fail);
    return () => {
      dead = true;
      host.cancelAnimationFrame(raf);
      observer.disconnect();
      host.document.removeEventListener('visibilitychange', restart);
      reduce.removeEventListener('change', restart);
      refresh.current = () => {};
    };
  }, [onFail, loadCast, host]);
  return <canvas ref={ref} aria-label="Колесо, капитан и казначей" />;
}
