import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { adoptStyles, armDesktopPip, documentPip, focusMainWindow } from '../streamPip';
import { layerAbove, pushBackHandler } from '../androidBack';
import { Icon } from './Icon';
import './gameWindow.css';

interface GameHost {
  host: Window;
  floating: boolean;
  toggle: () => void;
  restore: () => void;
}
const Context = createContext<GameHost | null>(null);
export function useGameWindow() {
  return useContext(Context) ?? { host: window, floating: false, restore() {}, toggle() {} };
}

export function GameWindowButton({ label }: { label?: boolean }) {
  const { floating, toggle } = useGameWindow();
  const text = floating ? 'Вернуть в основное окно' : 'Картинка в картинке';
  return <button type="button" className="game-window-button" aria-label={text} title={text} aria-pressed={floating} onClick={toggle}>
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
      <rect x="2" y="4" width="20" height="16" rx="3" />
      {floating ? <path d="M6 12V8h4m-4 0 8 7" /> : <rect x="11" y="11" width="8" height="6" rx="1" fill="currentColor" stroke="none" />}
    </svg>{label && text}
  </button>;
}

type Panel = {
  title: string;
  onBack: () => void;
  onClose: () => void;
  size: { width: number; height: number };
};

function GamePanel({ panel, children }: { panel: Panel; children: ReactNode }) {
  const { host } = useGameWindow();
  const box = useRef<HTMLElement>(null);
  const { title, onBack, onClose } = panel;

  useLayoutEffect(() => {
    box.current?.focus({ preventScroll: true });
  }, [host]);

  useEffect(() => {
    // Клавиатурный Escape сначала отдаём вложенному диалогу, в том числе внутри Shadow DOM.
    const activeDialog = () => {
      let active = host.document.activeElement;
      while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
      return active?.closest<HTMLDialogElement>('dialog[open]');
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || activeDialog()) return;
      if (host === window && layerAbove(box.current)) return;
      onBack();
    };
    host.addEventListener('keydown', escape);
    const removeBack = host === window ? pushBackHandler(() => {
      const dialog = activeDialog();
      if (dialog) dialog.close();
      else onBack();
      return true;
    }) : undefined;
    return () => {
      host.removeEventListener('keydown', escape);
      removeBack?.();
    };
  }, [host, onBack]);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <section ref={box} className="game-panel" tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="game-panel-bar">
          <button type="button" className="game-panel-back" onClick={onBack}><Icon name="chevron-left" size={18} />К играм</button>
          <GameWindowButton />
          <button type="button" title="Закрыть" aria-label="Закрыть" onClick={onClose}><Icon name="close" size={18} /></button>
        </div>
        <div className="game-panel-body">{children}</div>
      </section>
    </div>
  );
}

// Переносим один и тот же DOM-узел. Если поменять контейнер у createPortal, React
// смонтирует сцену заново, и при переключении потеряются ввод, анимация и защита от двойной ставки.
export default function GameWindow({ children, panel }: { children: ReactNode; panel?: Panel }) {
  const [surface] = useState(() => document.createElement('div'));
  const [mode, setMode] = useState<'normal' | 'mini' | Window>('normal');
  const pending = useRef(false);
  const close = useRef<() => void>(() => {});
  const drag = useRef({ x: 0, y: 0 });
  const host = typeof mode === 'string' ? window : mode;
  const mini = mode === 'mini';

  useLayoutEffect(() => {
    document.body.appendChild(surface);
    return () => { close.current(); surface.remove(); };
  }, [surface]);

  function restore() {
    if (mode === 'normal') return;
    close.current();
    setMode('normal');
    if (host !== window) focusMainWindow();
  }

  async function toggle() {
    if (mode !== 'normal') return restore();
    if (pending.current) return;
    const api = documentPip();
    if (!api || api.window || document.pictureInPictureElement) return setMode('mini');
    pending.current = true;
    const size = panel?.size ?? { width: 720, height: 510 };
    let pip: Window | undefined;
    try {
      await armDesktopPip(size);
      if (!surface.isConnected) return;
      if (api.window || document.pictureInPictureElement) return setMode('mini');
      const w = pip = await api.requestWindow(size);
      if (!surface.isConnected || w.closed) { w.close(); return; }
      const stop = adoptStyles(w);
      w.document.title = 'Игры · GusVoice';
      const back = () => {
        w.removeEventListener('pagehide', back);
        stop();
        document.body.appendChild(surface);
        close.current = () => {};
        setMode('normal');
      };
      close.current = () => { back(); w.close(); };
      w.addEventListener('pagehide', back);
      w.document.body.appendChild(surface);
      setMode(w);
    } catch {
      pip?.close();
      if (surface.isConnected) setMode('mini');
    } finally { pending.current = false; }
  }

  function place(x: number, y: number) {
    const rect = surface.getBoundingClientRect();
    surface.style.left = Math.max(0, Math.min(innerWidth - rect.width, x)) + 'px';
    surface.style.top = Math.max(0, Math.min(innerHeight - rect.height, y)) + 'px';
  }
  useLayoutEffect(() => {
    surface.className = mode === 'normal' ? '' : 'game-floating' + (mini ? ' game-mini' : '');
    if (mode === 'normal') return;
    const resize = () => {
      if (mini) place(surface.offsetLeft, surface.offsetTop);
      const zoom = Math.min(1, surface.clientWidth / 860, (surface.clientHeight - (mini ? 30 : 0)) / 720);
      surface.style.setProperty('--game-scale', String(Math.max(.5, zoom)));
    };
    resize();
    host.addEventListener('resize', resize);
    return () => {
      host.removeEventListener('resize', resize);
      surface.removeAttribute('style');
    };
  }, [surface, mode, mini, host]);

  return createPortal(<Context.Provider value={{ host, floating: mode !== 'normal', toggle, restore }}>
    {mini && <div className="game-grip" title="Перетащить окно"
      onPointerDown={e => {
        drag.current = { x: e.clientX - surface.offsetLeft, y: e.clientY - surface.offsetTop };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={e => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) place(e.clientX - drag.current.x, e.clientY - drag.current.y);
      }} />}
    <div className="game-window-content">
      {panel ? <GamePanel panel={panel}>{children}</GamePanel> : children}
    </div>
  </Context.Provider>, surface);
}
