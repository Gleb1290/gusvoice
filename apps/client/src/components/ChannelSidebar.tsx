import type { Channel } from '@gusvoice/shared';
import { has, Permission, permsFromString } from '@gusvoice/shared';
import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../focusTrap';
import { api } from '../api';
import { toggleCategoryCollapse, useCollapsedCategories, useMutedChannels } from '../channelPrefs';
import { channelForceMuted, isFeedOnScreen } from '../channelRules';
import { useParticipantDrag } from '../useParticipantDrag';
import { useNameResolver } from '../memberName';
import { useStore, voiceIsHere } from '../store';
import { toastError } from '../toast';
import { Avatar } from './Avatar';
import { BotActivityLine } from './BotActivityLine';
import { GuestMark, useGuestHome } from './GuestMark';
import { CrownMark, crownGlow, useCrownId } from './Crown';
import { hintsFor } from '../tipHints';
import { useAltHeld, useTip } from '../tipGesture';
import { canTipRow } from '../tipMode';
import { useAnimatedAvatarUrl } from '../avatarAnimation';
import { ChannelGlyph, Icon } from './Icon';
import { ChannelTimer } from './ChannelTimer';
import { ChannelSettingsModal } from './ChannelSettingsModal';
import { CoinChip } from './CoinChip';
import { YearReviewEntry } from './YearReviewEntry';
import { CreateChannelModal } from './CreateChannelModal';
import { SearchModal } from './SearchModal';
import { InviteCodeModal } from './ServerActionModals';
import { ServerSettingsModal } from './ServerSettingsModal';
import { config } from '../config';
import { canOpenServerSettings, serverSettingsHas, type ServerSettingsTab } from '../serverSettingsTabs';
import { SelfVoiceBar } from './SelfVoiceBar';
import { VoicePanel } from './VoicePanel';
import { useChannelContextMenu } from './ChannelContextMenu';
import { useStreamPreview } from './StreamPreviewTip';
import { useUserMenu } from './UserContextMenu';
import { BottomSheet, SheetRow } from './BottomSheet';
import { isMobile } from '../hotkeys';
import { usePhoneLayout } from '../phoneLayout';
import type { DropHint } from '../channelSidebarRules';
import { computeReorder, dropHintForRow, rowClickOpensCard } from '../channelSidebarRules';
import { economyVisible } from '../economyVisible';
import { botAcceptsSocial, botsAfterHumans, isVoiceGuest, showDeafened, showMicOff } from '../voiceRules';

function ServerActions({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const phone = usePhoneLayout();
  useFocusTrap(panel, !phone);
  if (phone) return <BottomSheet title={title} onClose={onClose}>{children}</BottomSheet>;
  return createPortal(
    <div className="modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={panel} className="modal server-actions" role="dialog" aria-modal="true" aria-label={title}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
        <div className="server-actions-title">
          <strong>{title}</strong>
          <button type="button" className="head-icon" aria-label="Закрыть" onClick={onClose}><Icon name="close" size={18} /></button>
        </div>
        {children}
      </div>
    </div>, document.body,
  );
}

export function ChannelSidebar({ onCompactChange, roster, intro }: {
  intro?: ReactNode;
  onCompactChange?: (compact: boolean) => void;
  roster?: ReactNode;
} = {}) {
  const bootstrap = useStore((s) => s.bootstrap);
  const switching = useStore((s) => s.switching);
  // Корону берём ОДИН раз на компонент: хук нельзя звать внутри списка участников.
  const crownId = useCrownId(bootstrap?.server.id);
  // Подсказки «кто кого типнул» — живут в сторе и гаснут сами (#117).
  const tipHints = useStore((s) => s.tipHints);
  // Анимация аватара: одна подписка на компонент, годная внутри `map` (хук туда нельзя).
  const animatedOf = useAnimatedAvatarUrl();
  const guestHomeOf = useGuestHome();
  const currentChannelId = useStore((s) => s.currentChannelId);
  const mobilePane = useStore((s) => s.mobilePane);
  const setServerListOpen = useStore((s) => s.setServerListOpen);
  // Телефонная раскладка (≤ 760 px) — и в приложении, и в браузере: шапка из «+» и «⋯», а не ряд из шести значков ПК (#218).
  const phoneLayout = usePhoneLayout();
  /* Значок непрочитанного прячется у канала, который ВИДНО, а не у «текущего»: на телефоне список
     и лента — разные экраны (правило целиком — `channelRules.isFeedOnScreen`). Подсветка строки
     остаётся по `currentChannelId`: человеку полезно видеть, куда он вернётся. */
  const shownChannelId =
    currentChannelId &&
    isFeedOnScreen({ id: currentChannelId, currentId: currentChannelId, mobile: isMobile() || phoneLayout, mobilePane })
      ? currentChannelId
      : null;
  const openChannel = useStore((s) => s.openChannel);
  const enterVoiceChannel = useStore((s) => s.enterVoiceChannel);
  const voice = useStore((s) => s.voice);
  const voiceBotEars = useStore((s) => s.voiceBotEars);
  const presence = useStore((s) => s.presence);
  const nameOf = useNameResolver();
  const liveVoice = useStore((s) => s.liveVoice);
  const occupancy = useStore((s) => s.occupancy);
  const selfMuted = useStore((s) => s.selfMuted);
  const selfDeafened = useStore((s) => s.selfDeafened);
  const unreadCounts = useStore((s) => s.unreadCounts);
  const mentionCounts = useStore((s) => s.mentionCounts);
  const user = useStore((s) => s.user);
  const patchChannels = useStore((s) => s.patchChannels);
  const pushMutedServers = useStore((s) => s.pushMutedServers);
  const setPushMuted = useStore((s) => s.setPushMuted);
  const { open: openUserMenu, menu: userMenu } = useUserMenu();
  // Превью показа по наведению (#115) — работает и когда ты не в этом канале.
  const { enter: previewEnter, leave: previewLeave, open: previewOpen, node: previewTip } = useStreamPreview();
  const { openChannelMenu, openCategoryMenu, menus: channelMenus } = useChannelContextMenu();
  const collapsedCats = useCollapsedCategories();
  const mutedChannels = useMutedChannels();
  const refreshBootstrap = useStore((s) => s.refreshBootstrap);
  // Pointer-events drag-and-drop (more reliable than native HTML5 DnD in WebView, and
  // touch-ready). `drag` drives the visuals; the refs hold the live values the
  // pointer handlers read without waiting for a re-render.
  const [drag, setDrag] = useState<{ id: string; name: string; x: number; y: number } | null>(null);
  // Channel drag is LOCKED by default — a manager taps the lock to arm it, so channels never reorder by
  // accident. Resets to locked on unmount / server switch (state lives with the sidebar).
  const [dragUnlocked, setDragUnlocked] = useState(false);
  const [dropHint, setDropHint] = useState<DropHint | null>(null);
  const pending = useRef<{ id: string; name: string; x: number; y: number } | null>(null);
  const dragging = useRef(false);
  const dropHintRef = useRef<DropHint | null>(null);
  const suppressClick = useRef(false);
  // Separate pointer-DnD for dragging a voice participant from one voice channel to another
  // (MOVE_MEMBERS). Drop targets are voice-channel blocks tagged with data-vc.
  const { pdrag, pDrop, pClickAfterDrag, onPpDown, onPpMove, onPpUp, onPpCancel } = useParticipantDrag((from, userId, target) => {
    const state = useStore.getState();
    if (!state.presence[from]?.some((p) => p.userId === userId)) return;
    api.voiceMove(from, userId, target).catch((err) => toastError(err));
  });
  const [showCreate, setShowCreate] = useState(false);
  const [showServerSettings, setShowServerSettings] = useState(false);
  // С какого раздела открыть настройки: у кнопки 👥 «Роли и участники» — свой (23.09 окно слилось).
  const [serverSettingsTab, setServerSettingsTab] = useState<ServerSettingsTab | undefined>();
  const openServerSettings = (tab?: ServerSettingsTab) => {
    setServerSettingsTab(tab);
    setShowServerSettings(true);
  };
  const showSearch = useStore((s) => s.searchOpen);
  const setShowSearch = useStore((s) => s.setSearchOpen);
  const [showInvite, setShowInvite] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const drawer = useRef<HTMLDivElement>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  useFocusTrap(drawer, !!roster && drawerOpen);
  const hasDrawer = !!roster;
  useLayoutEffect(() => setDrawerOpen(false), [hasDrawer, bootstrap?.server.id]);
  // The sidebar and the grid have widths independent of the roster. Observing
  // the chat instead would oscillate as the fourth column opens and closes.
  useLayoutEffect(() => {
    const sidebar = root.current;
    const app = sidebar?.closest<HTMLElement>('.app');
    if (!sidebar || !app || !onCompactChange || phoneLayout || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const css = getComputedStyle(app);
      const width = app.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
      // 72 rail, 220 roster and 420 for the composer with its actions.
      onCompactChange(width - sidebar.offsetWidth < 72 + 220 + 420);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(app);
    observer.observe(sidebar);
    return () => observer.disconnect();
  }, [phoneLayout, bootstrap?.server.id, onCompactChange]);
  const [editingChannel, setEditingChannel] = useState<Channel | null>(null);
  // 🔴 Жест «тип» в САЙДБАРЕ (решение 03.09): зажатый Alt обводит ники рамкой, Alt+ЛКМ по нику
  // отправляет. Сцена остаётся как была — там кнопка на плитке. Состояние Alt и отправка общие
  // (`tipGesture.ts`): два независимых слушателя разъехались бы на Alt+Tab.
  const economyHere = useStore((s) => (s.bootstrap ? s.economy[s.bootstrap.server.id] : undefined));
  // ⚠️ Мобильная раскладка Alt не знает вовсе — там жест живёт удержанием плитки на сцене.
  const tipAlt = useAltHeld(economyHere?.enabled === true && !isMobile());
  const { tip: sendTip, busyId: tipBusyId } = useTip();

  if (!bootstrap) {
    return (
      <div className="channels">
        {/* Идёт переход в другой инстанс (01.10, экран больше не закрыт загрузкой) — пусто, а не «Выбери сервер». */}
        {switching ? <div className="center" /> : <div className="center muted">Выбери сервер</div>}
        {voice && <VoicePanel />}
        <SelfVoiceBar />
      </div>
    );
  }

  const perms = permsFromString(bootstrap.permissions);
  const canManage = has(perms, Permission.MANAGE_CHANNELS);
  const canManageSounds = has(perms, Permission.MANAGE_SOUNDS);
  // Назначать «генерала» канала — действие владельца/MANAGE_SERVER, и вкладка «Генерал» внутри
  // настроек канала открыта ему же. Без этого условия вход был УЖЕ содержимого: право есть,
  // а кнопки настроек канала нет.
  const canManageServer = has(perms, Permission.MANAGE_SERVER);
  // Оверрайды канала («Доступ») требуют MANAGE_ROLES — значит и вход в настройки канала.
  const canEditOverwrites = has(perms, Permission.MANAGE_ROLES);
  // Вебхуки (#24) — раздел настроек ТЕКСТОВОГО канала по своему праву: значит и вход в настройки.
  const canManageWebhooks = has(perms, Permission.MANAGE_WEBHOOKS);
  const canMoveMembers = has(perms, Permission.MOVE_MEMBERS);
  const canInvite = has(perms, Permission.CREATE_INVITE);
  // 🔴 Пункт «Настройки сервера» показываем, если доступна ХОТЬ ОДНА вкладка внутри, а не по
  // MANAGE_SERVER: иначе участник с правом только на эмодзи/стикеры/звуки/баны видит вкладку,
  // до которой не может добраться — пункта меню у него просто нет.
  // Флаги ИНСТАНСА, а не права: экономика выключена на инстансе — вкладки «Монеты» нет ни у кого,
  // и пункт меню не должен из-за неё открываться (#117).
  const serverSettingsFeatures = { economy: economyVisible(user?.economyPreview, config.economyEnabled === true) };
  const canServerSettings = canOpenServerSettings(perms, serverSettingsFeatures);
  // Кнопка 👥 — вторая дверь в то же окно; её условие считает тот же модуль, что и разделы.
  const canPeople = serverSettingsHas(perms, 'members', serverSettingsFeatures);
  const peopleTab: ServerSettingsTab = serverSettingsHas(perms, 'roles', serverSettingsFeatures) ? 'roles' : 'members';
  const canDeleteServer = !!user && (user.superAdmin || bootstrap.server.ownerId === user.id);
  // Personal push-mute for this server's @mentions (account-wide, any member) — see #117.
  const serverPushMuted = pushMutedServers.includes(bootstrap.server.id);
  const toggleServerPush = () =>
    setPushMuted('server', bootstrap.server.id, !serverPushMuted).catch(toastError);

  const channelsByCat = (catId: string | null): Channel[] =>
    bootstrap.channels.filter((c) => c.categoryId === catId).sort((a, b) => a.position - b.position);

  // --- drag-and-drop channel reorder / re-parent (MANAGE_CHANNELS only) ---
  const serverId = bootstrap.server.id;

  function setHint(next: DropHint | null) {
    const cur = dropHintRef.current;
    if (cur === next) return; // обе null
    if (cur && next && cur.cat === next.cat && cur.before === next.before) return; // no-op → no re-render
    dropHintRef.current = next;
    setDropHint(next);
  }

  function endDrag() {
    pending.current = null;
    dragging.current = false;
    dropHintRef.current = null;
    setDrag(null);
    setDropHint(null);
  }

  // Resolve the drop target under the pointer: a channel row (top/bottom half → before/
  // after it), a group's empty space (→ end of group), or a category header (→ its top).
  function resolveHint(x: number, y: number, draggedId: string) {
    const at = document.elementFromPoint(x, y);
    if (!at) return;
    const row = at.closest('[data-ch]') as HTMLElement | null;
    if (row) {
      const catId = row.dataset.cat === '' ? null : (row.dataset.cat ?? null);
      const rect = row.getBoundingClientRect();
      // Над собственной строкой `dropHintForRow` вернёт null — и подсказку надо ПОГАСИТЬ, а не
      // просто выйти: иначе отпускание применит цель от предыдущей строки (#94).
      setHint(
        dropHintForRow({
          draggedId,
          targetId: row.dataset.ch!,
          targetCat: catId,
          after: y > rect.top + rect.height / 2,
          orderedIds: channelsByCat(catId).map((c) => c.id),
        }),
      );
      return;
    }
    const header = at.closest('[data-catheader]') as HTMLElement | null;
    if (header) {
      const catId = header.dataset.catheader === '' ? null : (header.dataset.catheader ?? null);
      setHint({ cat: catId, before: channelsByCat(catId)[0]?.id ?? null });
      return;
    }
    const zone = at.closest('[data-catzone]') as HTMLElement | null;
    if (zone) {
      const catId = zone.dataset.catzone === '' ? null : (zone.dataset.catzone ?? null);
      setHint({ cat: catId, before: null });
    }
  }

  function onRowPointerDown(e: React.PointerEvent, c: Channel) {
    if (!canManage || !dragUnlocked || e.button !== 0) return;
    if (e.pointerType === 'touch') return; // touch = scroll/tap; touch-drag is a mobile (#26) follow-up
    if ((e.target as Element).closest('.ch-edit')) return; // let the settings button work
    pending.current = { id: c.id, name: c.name, x: e.clientX, y: e.clientY };
    dragging.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onRowPointerMove(e: React.PointerEvent) {
    const p = pending.current;
    if (!p) return;
    if (!dragging.current) {
      if (Math.abs(e.clientX - p.x) + Math.abs(e.clientY - p.y) < 6) return; // not a drag yet
      dragging.current = true;
    }
    setDrag({ id: p.id, name: p.name, x: e.clientX, y: e.clientY });
    resolveHint(e.clientX, e.clientY, p.id);
  }

  function onRowPointerUp(e: React.PointerEvent) {
    const p = pending.current;
    const wasDragging = dragging.current;
    const hint = dropHintRef.current;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    endDrag();
    if (!p || !wasDragging) return;
    suppressClick.current = true; // the trailing click must not open the channel
    if (!hint) return;
    const updates = computeReorder(bootstrap!.channels, p.id, hint.cat, hint.before);
    if (!updates.length) return;
    patchChannels(updates); // instant feedback; server.invalidate reconciles
    api
      .reorderChannels(
        serverId,
        updates.map((u) => ({ channelId: u.id, categoryId: u.categoryId, position: u.position })),
      )
      .catch((err) => {
        toastError(err);
        void refreshBootstrap(serverId);
      });
  }

  function clickChannel(c: Channel) {
    if (c.type !== 'voice') {
      openChannel(c.id);
      return;
    }
    // «Зайти, если ещё не там, и показать канал» живёт в сторе одной функцией: тем же путём ходит
    // клик «зайти и смотреть» в карточке наведения, и двум копиям тут разъезжаться незачем.
    enterVoiceChannel(c.id).catch((e: Error) => toastError(e));
  }

  const renderChannel = (c: Channel) => {
    // Боты (#232) — в общем списке ПОСЛЕ людей (решение владельца 27.10); сам presence порядка не меняет.
    const here = botsAfterHumans(presence[c.id] ?? [], (v) => v.bot === true);
    const isVoice = c.type === 'voice';
    const quiet = channelForceMuted(c);
    const muted = quiet || mutedChannels.has(c.id);
    const showBadge = !quiet && c.id !== shownChannelId;
    const unread = showBadge && !muted ? (unreadCounts[c.id] ?? 0) : 0;
    const mentions = showBadge ? (mentionCounts[c.id] ?? 0) : 0;
    return (
      <div
        key={c.id}
        className={`${isVoice ? 'vc-block' : ''}${isVoice && pDrop === c.id ? ' vc-droptarget' : ''}`.trim() || undefined}
        data-vc={isVoice ? c.id : undefined}
      >
        <div
          className={`channel ${c.id === currentChannelId ? 'active' : ''} ${
            unread > 0 ? 'unread' : ''
          } ${muted ? 'muted' : ''} ${canManage && dragUnlocked ? 'draggable' : ''} ${
            drag?.id === c.id ? 'dragging' : ''
          }`}
          data-ch={c.id}
          data-cat={c.categoryId ?? ''}
          /* 🔴 Строка канала — это `div` с обработчиком клика, и до 19.09 открыть канал можно было
             только мышью или пальцем: ни Tab сюда не попадал, ни Enter ничего не делал (WCAG 2.1.1,
             уровень A). Роль и обработчик клавиш это чинят, не меняя вёрстки. Пробел гасим
             отдельно: по умолчанию он листает страницу, а не нажимает. */
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            if (e.target !== e.currentTarget) return; // нажатие на вложенной кнопке — не наше дело
            e.preventDefault();
            clickChannel(c);
          }}
          onClick={() => {
            if (suppressClick.current) {
              suppressClick.current = false;
              return;
            }
            clickChannel(c);
          }}
          onContextMenu={(e) => openChannelMenu(e, c)}
          onPointerDown={(e) => onRowPointerDown(e, c)}
          onPointerMove={onRowPointerMove}
          onPointerUp={onRowPointerUp}
        >
          <span className="ch-icon">
            <ChannelGlyph c={c} size={18} />
          </span>
          <span className="ch-name">{c.name}</span>
          {/* 🔴 Показываем по ВСЕМ занятым каналам, а не только по своему (требование 02.09).
              Поэтому источник — присутствие: оно приходит по всем каналам, которые человеку видно,
              даже когда он не в голосе вовсе. Зелёные обводки для этого не годятся принципиально —
              `liveVoice` существует только для канала, в котором ты сидишь. */}
          {isVoice && occupancy[c.id] ? <ChannelTimer occupancy={occupancy[c.id]} /> : null}
          {/* Mobile (design-step8 A): an explicit honey "Войти" button on voice channels you're not in. */}
          {isVoice && (isMobile() || phoneLayout) && voice?.channelId !== c.id && (
            <button
              className="ch-join"
              title="Войти в голосовой канал"
              onClick={(e) => {
                e.stopPropagation();
                clickChannel(c);
              }}
            >
              Войти
            </button>
          )}
          {/* Приоритет за упоминаниями: красный бейдж с их числом. Иначе — число непрочитанных
              медовым (#78; сервер его и так присылает, раньше клиент схлопывал в точку).
              Заглушённый канал не показывает ничего — иначе «заглушить» теряет смысл. */}
          {mentions > 0 ? (
            <span className="ch-mention">{mentions > 99 ? '99+' : mentions}</span>
          ) : unread > 0 ? (
            <span className="ch-unread">{unread > 99 ? '99+' : unread}</span>
          ) : null}
          {(canManage ||
            canEditOverwrites ||
            (!isVoice && canManageWebhooks) ||
            (isVoice && (canManageServer || canManageSounds || c.generalUserId === user?.id))) && (
            <button
              className="ch-edit"
              title="Настройки канала"
              onClick={(e) => {
                e.stopPropagation();
                setEditingChannel(c);
              }}
            >
              <Icon name="edit" size={14} />
            </button>
          )}
        </div>
        {c.type === 'voice' && here.length > 0 && (
          <ul className="ch-presence">
            {here.map((p) => {
              // Live state (instant) for the channel you're in; else the presence snapshot.
              // For our OWN row use the stable store self-state — presence/live flicker to "muted"
              // for a moment while the room reconnects on a channel switch (the #5 flash).
              const live = liveVoice[p.userId];
              const isMe = p.userId === user?.id;
              // Presence приходит от отдельного сервиса и про ники не знает — подставляем из
              // ростера здесь же, иначе сайдбар остаётся с обычным именем (#73).
              const isGuest = isVoiceGuest(p.userId);
              const pname = isGuest ? p.displayName || 'Гость' : nameOf(p.userId, p.displayName);
              const isBot = !isGuest && p.bot === true;
              const ear = voiceBotEars?.channelId === c.id && voiceBotEars.token === voice?.token && voiceIsHere(voice)
                ? voiceBotEars.labels.get(p.userId)
                : undefined;
              const speaking = live?.speaking ?? false;
              const muted = isMe ? selfMuted : live ? live.muted : p.muted;
              const deafened = isMe ? selfDeafened : live ? live.deafened : p.deafened;
              const screensharing = live ? live.screensharing : p.screensharing;
              // 🔴 Рамку даём только тем, кого ДЕЙСТВИТЕЛЬНО можно типнуть: сервер требует, чтобы
              // оба сидели в ЭТОМ канале (`tipRules`), поэтому обводка на человеке из соседнего
              // канала или на себе была бы обещанием отказа. Рамка = «сюда попадёшь».
              const canTip = !isGuest && botAcceptsSocial(isBot) && canTipRow(tipAlt, isMe, voice?.channelId ?? null, c.id);
              return (
                <li
                  key={p.userId}
                  // Метка для карточки: по ней слушатель «нажали мимо» узнаёт строку того же
                  // человека и не гасит закреплённую карточку раньше её собственного onClick.
                  data-pp={p.userId}
                  className={`${canMoveMembers && !isGuest ? 'pp-draggable' : ''} ${pdrag?.userId === p.userId ? 'pp-dragging' : ''}`}
                  onContextMenu={isGuest ? undefined : (e) =>
                    openUserMenu(e, {
                      userId: p.userId,
                      name: pname,
                      avatarUrl: p.avatarUrl,
                      voiceChannelId: c.id,
                      activityServerId: serverId,
                      micMuted: muted,
                      serverMuted: p.serverMuted,
                      bot: isBot || undefined,
                    })
                  }
                  onPointerDown={(e) => !isGuest && canMoveMembers && onPpDown(e, p.userId, pname, c.id)}
                  onPointerMove={onPpMove}
                  onPointerUp={onPpUp}
                  onPointerCancel={onPpCancel}
                  onLostPointerCapture={onPpCancel}
                  // Превью показа (#115). Вешаем на ВСЮ строку, а не на иконку: попасть мышкой в
                  // значок 14 px труднее, чем навести на человека, а смысл наводки тот же.
                  onMouseEnter={
                    screensharing && !isGuest
                      ? (e) =>
                          previewEnter(e.currentTarget, {
                            channelId: c.id,
                            userId: p.userId,
                            name: pname,
                            avatarUrl: p.avatarUrl,
                            streaming: true,
                          })
                      : undefined
                  }
                  onMouseLeave={screensharing && !isGuest ? previewLeave : undefined}
                  // ЛКМ открывает ту же карточку закреплённой — и у показывающего, и у обычного
                  // человека (наведением она по-прежнему всплывает только у показывающих: иначе
                  // карточка выскакивала бы на каждого, мимо кого провели мышкой).
                  onClick={isGuest ? undefined : (e) => {
                    const afterDrag = pClickAfterDrag.current;
                    pClickAfterDrag.current = false;
                    if (!rowClickOpensCard({ altKey: e.altKey, afterDrag })) return;
                    previewOpen(e.currentTarget, {
                      channelId: c.id,
                      userId: p.userId,
                      name: pname,
                      avatarUrl: p.avatarUrl,
                      streaming: screensharing,
                    });
                  }}
                >
                  <span className={`pava ${speaking ? 'speaking' : ''}`}>
                    <Avatar url={isGuest ? null : p.avatarUrl} animatedUrl={isGuest ? undefined : animatedOf(p.userId)} name={pname} size={22} fallback="icon" />
                    {!isGuest && p.userId === crownId && <CrownMark size={12} />}
                  </span>
                  {/* 🔴 Рамка живёт на ВНУТРЕННЕМ спане, а не на `.pname`. Тот растянут (`flex: 1`)
                      до самых значков, и обводка по нему обвела бы половину пустой строки, а не
                      ник. Внутренний спан обнимает ровно текст — и рамка совпадает с тем, куда
                      можно попасть мышью. ⚠️ `outline`, а не `border`: рамка не занимает места,
                      поэтому нажатие Alt не дёргает строку. */}
                  {isBot && (
                    <span className="pname voice-bot-name">
                      <span className={`voice-participant-name${crownGlow(p.userId === crownId)}`}>
                        {pname}<GuestMark home={guestHomeOf(p.userId)} size={10} />
                        <span className="bot-tag" title="Это бот: им управляет программа его владельца">БОТ</span>
                      </span>
                      <BotActivityLine botId={p.userId} serverId={serverId} chatId={c.id} variant="voice" />
                    </span>
                  )}
                  {!isBot && (
                    <span className={`pname${crownGlow(!isGuest && p.userId === crownId)}`}>
                      {canTip ? (
                        <span
                          className={`pname-tip${tipBusyId === p.userId ? ' pname-tip-busy' : ''}`}
                          title={`Alt + клик — типнуть ${pname}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            // Alt мог отпуститься между отрисовкой и кликом — тогда это обычный клик.
                            if (!e.altKey) return;
                            void sendTip(c.id, p.userId, pname);
                          }}
                        >
                          {pname}
                        </span>
                      ) : pname}
                      {!isGuest && <GuestMark home={guestHomeOf(p.userId)} size={10} />}
                    </span>
                  )}
                  {/* 🔴 Слот нулевой ширины СРАЗУ после ника: `.pname` растягивается, поэтому слот
                      всегда стоит там, где ник кончается и начинаются значки — «справа от ника, до
                      генерала канала». Нулевая ширина обязательна: подсказка приходит и уходит, а
                      строка от этого дёргаться не должна. */}
                  {isGuest && <span className="voice-guest-badge">Гость</span>}
                  <span className="tip-hint-slot">
                    {hintsFor(tipHints, p.userId).map((h, i) => (
                      <span
                        key={h.id}
                        className="tip-hint"
                        style={{ ['--i' as string]: i } as React.CSSProperties}
                        title={`${nameOf(h.fromUserId, h.fromName)} типнул ${pname}`}
                      >
                        +{h.amount} {nameOf(h.fromUserId, h.fromName)}
                      </span>
                    ))}
                  </span>
                  {/* 🔴 СЛОВО, а не значок (решение 02.09 после четырёх забракованных листов
                      контуров у Codex). Причина не в качестве рисунков: «генерал» — наше локальное
                      название назначенной роли, и общепринятого знака для него нет. Ресёрч Codex по
                      чужим продуктам показал то же самое — Telegram пишет Owner/Admin текстом,
                      Discourse и Reddit отдали щит модератору, корону Discord держит за владельцем.
                      ⚠️ И корона у нас УЖЕ занята победителем сезона, на этих же строках. */}
                  {!isGuest && c.generalUserId === p.userId ? <span className="vp-general">Генерал</span> : null}
                  {screensharing ? (
                    <span className="vp-flag" title="Показывает экран">
                      <Icon name="screen-share" size={14} />
                    </span>
                  ) : null}
                  {showDeafened(isBot, deafened) ? (
                    <span className="vp-flag off" title="Звук выключен (деафен)">
                      <Icon name="headphones-off" size={14} />
                    </span>
                  ) : showMicOff(isBot, muted, p.serverMuted) ? (
                    <span className="vp-flag off" title="Микрофон выключен">
                      <Icon name="mic-off" size={14} />
                    </span>
                  ) : isBot && speaking && !muted && voice?.channelId === c.id && voiceIsHere(voice) ? (
                    <span className="vp-flag music-playing" role="img" aria-label="Бот воспроизводит аудио" title="Бот воспроизводит аудио">
                      <Icon name="music" size={14} />
                    </span>
                  ) : null}
                  {ear && <span className="vp-flag bot-ear" role="img" aria-label={ear} title={ear}><Icon name="ear" size={14} /></span>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    );
  };

  // Render a group's channels with drop-line indicators (and an empty drop placeholder
  // while dragging, so a channel can be pulled out into an empty group / "no category").
  const renderList = (catId: string | null) => {
    const list = channelsByCat(catId);
    const line = (beforeId: string | null) =>
      drag && dropHint && dropHint.cat === catId && dropHint.before === beforeId ? <div className="drop-line" /> : null;
    return (
      <>
        {list.map((c) => (
          <Fragment key={c.id}>
            {line(c.id)}
            {renderChannel(c)}
          </Fragment>
        ))}
        {line(null)}
        {drag && list.length === 0 ? <div className="drop-empty">Перетащите канал сюда</div> : null}
      </>
    );
  };

  return (
    <div className="channels" ref={root}>
      <div className="server-head">
        {/* Телефон (#218): «Назад» к списку серверов — как стрелка в шапке беседы; системная «назад» делает то же (`androidBack.stepBack`). */}
        {phoneLayout && (
          <button type="button" className="head-icon srv-back" title="К списку серверов" aria-label="К списку серверов" onClick={() => setServerListOpen(true)}>
            <Icon name="chevron-left" size={24} />
          </button>
        )}
        <strong title={bootstrap.server.name}>{bootstrap.server.name}</strong>
        <div className="server-shortcuts">
          <CoinChip serverId={bootstrap.server.id} />
          {isMobile() || phoneLayout ? (
            <div className="mobile-create">
              {canManage && (
                <button className="head-icon" title="Новый канал" aria-label="Новый канал" onClick={() => setShowCreate(true)}>
                  <Icon name="plus" size={22} />
                </button>
              )}
            </div>
          ) : (
            <button type="button" className="head-icon" title="Поиск сообщений" aria-label="Поиск сообщений" onClick={() => setShowSearch(true)}>
              <Icon name="search" size={18} />
            </button>
          )}
          {roster && (
            <button type="button" className="head-icon" title="Участники" aria-label="Участники" aria-haspopup="dialog" onClick={() => setDrawerOpen(true)}>
              <Icon name="users" size={18} />
            </button>
          )}
          {canManage && dragUnlocked && (
            <button type="button" className="head-icon armed" title="Заблокировать перемещение каналов" onClick={() => setDragUnlocked(false)}>
              <Icon name="lock-open" size={18} />
            </button>
          )}
          <button type="button" className="head-icon" aria-label={`Действия сервера ${bootstrap.server.name}`} title="Действия сервера"
            aria-haspopup="dialog" aria-expanded={showMore} onClick={() => setShowMore(true)}>
            <Icon name="more" size={22} />
          </button>
        </div>
      </div>
      <div className="channel-list">
        {!switching && user && !user.bot && !user.homeInstance && bootstrap.member.userId === user.id && (
          <YearReviewEntry key={JSON.stringify([serverId, user.id])} serverId={serverId} />
        )}
        {intro}
        <div className="cat-zone" data-catzone="">
          {renderList(null)}
        </div>
        {bootstrap.categories
          .slice()
          .sort((a, b) => a.position - b.position)
          .map((cat) => (
            <div
              key={cat.id}
              data-catzone={cat.id}
              className={`category ${drag && dropHint?.cat === cat.id ? 'drag-over' : ''} ${
                collapsedCats.has(cat.id) && !drag ? 'collapsed' : ''
              }`}
            >
              <div
                className="cat-name"
                data-catheader={cat.id}
                onClick={() => toggleCategoryCollapse(cat.id)}
                onContextMenu={(e) => openCategoryMenu(e, cat)}
              >
                <Icon
                  name={collapsedCats.has(cat.id) ? 'chevron-right' : 'chevron-down'}
                  size={13}
                  className="cat-caret"
                />
                {cat.name}
              </div>
              {(!collapsedCats.has(cat.id) || !!drag) && renderList(cat.id)}
            </div>
          ))}
      </div>
      {voice && <VoicePanel />}
      <SelfVoiceBar />
      {drag && (
        <div className="drag-chip" style={{ left: drag.x + 14, top: drag.y + 8 }}>
          {drag.name}
        </div>
      )}
      {pdrag && (
        <div className="drag-chip pp-chip" style={{ left: pdrag.x + 14, top: pdrag.y + 8 }}>
          <Icon name="leave" size={13} /> {pdrag.name}
        </div>
      )}

      {showCreate && (
        <CreateChannelModal
          serverId={bootstrap.server.id}
          categories={bootstrap.categories}
          onClose={() => setShowCreate(false)}
        />
      )}
      {showServerSettings && (
        <ServerSettingsModal
          server={bootstrap.server}
          categories={bootstrap.categories}
          canDelete={canDeleteServer}
          initialTab={serverSettingsTab}
          onClose={() => setShowServerSettings(false)}
        />
      )}
      {editingChannel && (
        <ChannelSettingsModal
          channel={editingChannel}
          categories={bootstrap.categories}
          onClose={() => setEditingChannel(null)}
        />
      )}
      {showSearch && <SearchModal serverId={bootstrap.server.id} onClose={() => setShowSearch(false)} />}
      {showInvite && <InviteCodeModal serverId={bootstrap.server.id} onClose={() => setShowInvite(false)} />}
      {roster && drawerOpen && createPortal(
        <div className="roster-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) setDrawerOpen(false); }}>
          <div className="roster-drawer" ref={drawer} role="dialog" aria-modal="true" aria-label="Участники"
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !e.defaultPrevented && e.currentTarget.contains(e.target as Node)) {
                e.stopPropagation();
                setDrawerOpen(false);
              }
            }}>
            <div className="server-actions-title">
              <strong>Участники</strong>
              <button type="button" className="head-icon" aria-label="Закрыть" onClick={() => setDrawerOpen(false)}>
                <Icon name="close" size={18} />
              </button>
            </div>
            {roster}
          </div>
        </div>,
        document.body,
      )}
      {showMore && (
        <ServerActions title={bootstrap.server.name} onClose={() => setShowMore(false)}>
          {(isMobile() || phoneLayout) && <SheetRow icon="search" label="Поиск сообщений" onClick={() => { setShowMore(false); setShowSearch(true); }} />}
          {canManage && <SheetRow icon="plus" label="Новый канал" onClick={() => { setShowMore(false); setShowCreate(true); }} />}
          <SheetRow
            icon={serverPushMuted ? 'bell-off' : 'bell'}
            label={serverPushMuted ? 'Включить пуши сервера' : 'Отключить пуши сервера'}
            onClick={() => { setShowMore(false); toggleServerPush(); }}
          />
          {canInvite && (
            <SheetRow icon="user-plus" label="Пригласить друзей" onClick={() => { setShowMore(false); setShowInvite(true); }} />
          )}
          {canPeople && (
            <SheetRow icon="users" label="Роли и участники" onClick={() => { setShowMore(false); openServerSettings(peopleTab); }} />
          )}
          {canManage && (
            <SheetRow
              icon={dragUnlocked ? 'lock-open' : 'lock'}
              label={dragUnlocked ? 'Заблокировать перемещение каналов' : 'Разблокировать перемещение каналов'}
              onClick={() => { setShowMore(false); setDragUnlocked((v) => !v); }}
            />
          )}
          {canServerSettings && (
            <SheetRow icon="settings" label="Настройки сервера" onClick={() => { setShowMore(false); openServerSettings(); }} />
          )}
        </ServerActions>
      )}
      {userMenu}
      {previewTip}
      {channelMenus}
    </div>
  );
}
