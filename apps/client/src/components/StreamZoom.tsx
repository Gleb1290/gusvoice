import { useEffect, useRef, useState, type ReactNode } from 'react';
import { boundStream, FIT_STREAM, zoomStream } from '../streamZoom';
import { Icon } from './Icon';

function measure(box: HTMLElement) {
  const video = box.querySelector('video');
  if (!video) return null;
  return {
    viewport: { w: box.clientWidth, h: box.clientHeight },
    video: { w: video.videoWidth, h: video.videoHeight },
  };
}

/** Вне трансформации остаются кнопки, подсказки и сам контейнер полноэкранного режима. */
export function StreamZoom({ children, disabled }: { children: ReactNode; disabled?: boolean }) {
  return disabled ? <>{children}</> : <ZoomViewport>{children}</ZoomViewport>;
}

function ZoomViewport({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState(FIT_STREAM);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const moved = useRef(false);
  const enlarged = view.zoom > 1;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // У React onWheel пассивный. Ctrl+колесо даже на пределе не должно менять масштаб страницы.
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey || !e.deltaY) return;
      e.preventDefault();
      const frame = measure(el);
      const rect = el.getBoundingClientRect();
      if (!frame || !rect.width || !rect.height) return;
      const point = {
        x: (e.clientX - rect.left) * frame.viewport.w / rect.width,
        y: (e.clientY - rect.top) * frame.viewport.h / rect.height,
      };
      setView((prev) => zoomStream(prev, frame, point, e.deltaY));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  useEffect(() => {
    const el = box.current;
    if (!el || !enlarged) return;
    const resize = () => {
      const frame = measure(el);
      if (frame) setView((prev) => boundStream(prev, frame));
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    // У видеопотока может измениться соотношение сторон без изменения самой плитки.
    el.addEventListener('resize', resize, true);
    return () => {
      observer.disconnect();
      el.removeEventListener('resize', resize, true);
    };
  }, [enlarged]);

  return (
    <div
      ref={box}
      className={enlarged ? 'stream-zoom enlarged' : 'stream-zoom'}
      onPointerDown={(e) => {
        moved.current = false;
        if (!enlarged || e.button !== 0 || e.pointerType !== 'mouse') return;
        e.stopPropagation(); // Пока кадр увеличен, двигаем его, а не плитку сцены.
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
      }}
      onPointerMove={(e) => {
        const from = drag.current;
        if (!from || from.id !== e.pointerId) return;
        const el = e.currentTarget;
        const frame = measure(el);
        const rect = el.getBoundingClientRect();
        if (!frame || !rect.width || !rect.height) return;
        const dx = (e.clientX - from.x) * frame.viewport.w / rect.width;
        const dy = (e.clientY - from.y) * frame.viewport.h / rect.height;
        if (!moved.current && Math.hypot(dx, dy) < 3) return;
        moved.current = true;
        drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
        setView(({ zoom, pan }) => boundStream({ zoom, pan: { x: pan.x + dx, y: pan.y + dy } }, frame));
      }}
      onLostPointerCapture={() => { drag.current = null; }}
      onClick={(e) => {
        if (moved.current) e.stopPropagation(); // Перетаскивание не переключает крупную плитку в PiP.
      }}
    >
      <div className="stream-zoom-frame" style={enlarged ? {
        transform: `translate(${view.pan.x}px, ${view.pan.y}px) scale(${view.zoom})`,
      } : undefined}>
        {children}
      </div>
      {enlarged && (
        <button
          type="button"
          className="stream-zoom-reset"
          title="Сбросить масштаб"
          aria-label={`Сбросить масштаб показа до 100%, сейчас ${view.zoom * 100}%`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            setView(FIT_STREAM);
          }}
        >
          <Icon name="reset" size={15} />{view.zoom * 100}%
        </button>
      )}
    </div>
  );
}
