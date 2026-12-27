import { adoptStyles, armDesktopPip, documentPip } from '../../streamPip';
import { hands } from './handRanks';
import { suitNames } from './training';

// Только фиксированные учебные карты. Не подставляем в примеры карты игрока.
function exampleCard(card: string, muted: boolean) {
  const [symbol, suit, label] = suitNames[card.at(-1) as keyof typeof suitNames];
  const face = card.slice(0, -1);
  return `<span class="rankCard ${suit}${muted ? ' kicker' : ''}" role="img" aria-label="${face} ${label}">${face}<i aria-hidden="true">${symbol}</i></span>`;
}

export function mountHandGuide(root: ShadowRoot) {
  const frame = root.getElementById('frame')!;
  const button = root.getElementById('showHands')!;
  const panel = root.getElementById('handGuide') as HTMLDialogElement;
  const list = root.getElementById('rankRows')!;
  list.innerHTML = [...hands].reverse().map(({ name, detail, example, main }, i) => `
    <li>
      <span class="rankNo" aria-hidden="true">${i + 1}</span>
      <span class="rankLabel"><b>${name}</b><small>${detail}</small></span>
      <span class="rankSample">${example.map((card, j) => exampleCard(card, j >= main)).join('')}</span>
    </li>`).join('');

  const host = root.host as HTMLElement;
  const header = panel.querySelector<HTMLElement>('.rankHead')!;
  const label = root.getElementById('rankStatus')!;
  const close = root.getElementById('hideHands')!;
  close.title = 'Закрыть комбинации';
  const notice = root.ownerDocument.createElement('span');
  notice.id = 'rankNotice';
  notice.setAttribute('role', 'status');
  header.after(notice);
  const detach = root.ownerDocument.createElement('button');
  detach.id = 'detachHands';
  detach.type = 'button';
  detach.innerHTML = `<svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor"
    stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
    <path d="M8 4H3v13h13v-5"/><path class="rankArrow" d="M10 10l7-7m-6 0h6v6"/></svg>`;
  close.before(detach);
  // За пределами #scene окно можно сдвинуть и на поля стола. Клик по ставке его не закрывает.
  root.append(panel);
  const api = documentPip();
  let popup: Window | null = null;
  let releaseStyles: (() => void) | undefined;
  let disposed = false;
  let request = 0;
  let previous: Element | null = null;

  function centerHand() {
    if (!panel.open) return;
    const current = list.querySelector<HTMLElement>('[aria-current]');
    list.scrollTop = current ? current.offsetTop - list.offsetTop - (list.clientHeight - current.offsetHeight) / 2 : 0;
  }

  // Координаты в CSS-пикселях стола, включая масштаб интерфейса и прокрутку на телефоне.
  let position: { x: number; y: number } | null = null;
  function place() {
    if (!panel.open || popup || !host.clientWidth) return;
    const right = host.clientWidth - panel.offsetWidth - 8;
    const bottom = host.clientHeight - panel.offsetHeight - 8;
    const x = Math.max(8, Math.min(right, position?.x ?? right));
    const y = Math.max(8, Math.min(bottom, position?.y ?? 62));
    panel.style.left = x + host.scrollLeft + 'px';
    panel.style.top = y + host.scrollTop + 'px';
  }
  const resize = new ResizeObserver(place);
  resize.observe(host);
  host.addEventListener('scroll', place);
  let grip: { id: number; x: number; y: number } | null = null;
  header.onpointerdown = e => {
    if (popup || grip || e.button !== 0 || (e.target as Element).closest('button')) return;
    notice.textContent = '';
    const box = panel.getBoundingClientRect();
    grip = { id: e.pointerId, x: e.clientX - box.left, y: e.clientY - box.top };
    header.setPointerCapture(e.pointerId);
  };
  header.onlostpointercapture = () => { grip = null; };
  header.onpointermove = e => {
    if (!grip || grip.id !== e.pointerId || popup) return;
    const box = host.getBoundingClientRect();
    position = {
      x: (e.clientX - box.left - grip.x) * host.offsetWidth / box.width,
      y: (e.clientY - box.top - grip.y) * host.offsetHeight / box.height,
    };
    place();
  };
  header.onkeydown = e => {
    if (popup || e.target !== header) return;
    const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft');
    const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp');
    if (!dx && !dy) return;
    e.preventDefault();
    e.stopPropagation();
    position = { x: panel.offsetLeft - host.scrollLeft + dx * 20, y: panel.offsetTop - host.scrollTop + dy * 20 };
    place();
  };

  function moveTo(owner: Window) {
    grip = null;
    notice.textContent = '';
    header.tabIndex = popup ? -1 : 0;
    header.title = popup ? '' : 'Переместить за заголовок или стрелками';
    detach.hidden = !api || owner !== window;
    detach.title = popup ? 'Вернуть к столу' : 'Вынести в отдельное окно';
    detach.setAttribute('aria-label', detach.title);
    panel.classList.toggle('separate', !!popup);
    place();
  }
  moveTo(root.ownerDocument.defaultView!);

  function dock() {
    if (!popup) return;
    const old = popup;
    popup = null;
    old.removeEventListener('pagehide', dismiss);
    releaseStyles?.();
    releaseStyles = undefined;
    root.append(panel);
    moveTo(root.ownerDocument.defaultView!);
    if (!old.closed) old.close();
  }
  function dismiss() {
    ++request;
    notice.textContent = '';
    dock();
    panel.close();
    button.setAttribute('aria-expanded', 'false');
  }
  function hide() {
    dismiss();
    button.focus({ preventScroll: true });
  }
  function escape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !panel.open || root.querySelector('dialog[open]:not(#handGuide)')) return;
    event.preventDefault();
    event.stopPropagation();
    hide();
  }
  frame.addEventListener('keydown', escape);
  panel.onkeydown = escape;
  panel.onclose = () => { if (!panel.open) dismiss(); };
  close.onclick = hide;
  button.onclick = () => {
    if (panel.open) return dismiss();
    panel.show();
    place();
    centerHand();
    button.setAttribute('aria-expanded', 'true');
  };

  detach.onclick = async () => {
    if (popup) {
      dock();
      centerHand();
      return;
    }
    if (!api || detach.disabled) return;
    // У стрима и стола одно системное PiP на страницу. Не вытесняем уже открытое окно.
    const current = ++request;
    const size = { width: 364, height: 564 };
    const valid = () => !disposed && current === request && panel.open && host.isConnected && host.ownerDocument === document;
    const occupied = () => {
      if (!api.window && !document.pictureInPictureElement) return false;
      notice.textContent = 'Отдельное окно занято. Перемещайте справку за заголовок.';
      return true;
    };
    detach.disabled = true;
    try {
      if (occupied()) return;
      await armDesktopPip(size);
      if (!valid() || occupied()) return;
      const w = await api.requestWindow(size);
      if (!valid() || w.closed) { w.close(); return; }
      popup = w;
      releaseStyles = adoptStyles(w);
      w.document.title = 'Комбинации · GusVoice';
      w.document.documentElement.lang = 'ru';
      const box = w.document.createElement('div');
      box.style.cssText = 'position:fixed;inset:0;overflow:hidden';
      w.document.body.append(box);
      const shadow = box.attachShadow({ mode: 'open' });
      // В окно уезжает только сама таблица с учебными примерами. Стол остаётся в исходном документе.
      const definitions = root.getElementById('handsIcon')!.closest('svg')!;
      shadow.append(root.querySelector('style')!.cloneNode(true), definitions.cloneNode(true), panel);
      w.addEventListener('pagehide', dismiss);
      moveTo(window);
      centerHand();
    } catch {
      dock();
      if (valid()) {
        header.focus({ preventScroll: true });
        notice.textContent = 'Окно недоступно. Перемещайте справку за заголовок.';
      }
    } finally {
      detach.disabled = false;
    }
  };

  function mark(index: number | null) {
    panel.classList.toggle('four', frame.classList.contains('four'));
    const row = index == null ? null : list.children[hands.length - 1 - index];
    if (previous === row) return;
    previous?.removeAttribute('aria-current');
    row?.setAttribute('aria-current', 'true');
    previous = row;
    label.textContent = index == null ? 'От сильной к слабой' : 'У вас · ' + hands[index].name.toLowerCase();
    label.classList.toggle('hasHand', index != null);
    if (row) centerHand();
  }
  function dispose() {
    disposed = true;
    dismiss();
    resize.disconnect();
    host.removeEventListener('scroll', place);
    frame.removeEventListener('keydown', escape);
  }
  return Object.assign(mark, { moveTo, dispose });
}
