import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useConfirmDialog } from '../confirm';
import { currentCallHome } from '../callFed';
import { sameCallHome } from '../callHomeRules';
import { useCall } from '../callStore';
import { useFocusTrap } from '../focusTrap';
import { useStore } from '../store';
import { CallLayer, type CallOverlayProps } from './CallLayer';
import './voiceControls.css';

function CallOverlay({ phone, focus, incomingBanner, routePicker, children }: CallOverlayProps) {
  const confirming = useConfirmDialog((s) => !!s.pending);
  const overlay = useRef<HTMLDivElement>(null);
  const focusCall = focus && !confirming;
  useLayoutEffect(() => {
    if (!focusCall) return;
    const previous = document.activeElement;
    const node = overlay.current;
    return () => {
      if (!(previous instanceof HTMLElement)) return;
      requestAnimationFrame(() => {
        const active = document.activeElement;
        if (previous.isConnected && (active === document.body || node?.contains(active))) {
          previous.focus({ preventScroll: true });
        }
      });
    };
  }, [focusCall]);
  useFocusTrap(overlay, focusCall && !routePicker);

  if (confirming) {
    if (!incomingBanner) return null;
    return createPortal(
      <div className="incoming-call-banner" role="region" aria-label="Входящий звонок">{incomingBanner}</div>,
      document.body,
    );
  }

  return createPortal(
    <div ref={overlay} className={`call-scrim call-scrim-top${phone ? ' phone' : ''}`}>
      {children}
      {routePicker}
    </div>,
    document.body,
  );
}

export function CallLayerContainer() {
  // При смене аккаунта не выводим предыдущий звонок даже в кадре до очистки родительского компонента.
  const home = useCall((s) => s.home);
  useStore((s) => s.instanceEpoch);
  if (home && !sameCallHome(home, currentCallHome())) return null;
  return <CallLayer overlay={CallOverlay} />;
}
