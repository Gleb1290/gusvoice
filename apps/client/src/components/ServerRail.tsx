import { useEffect, useRef, useState } from 'react';
import { useAnimatedAvatarsEnabled } from '../avatarAnimation';
import { toastError } from '../toast';
import { takeInviteLink, usePendingInviteLink } from '../deepLinkInvite';
import { useStore } from '../store';
import { unreadOutsideArchive } from '../dmArchiveRules';
import { useHomeBadge } from '../homeBadge';
import { activeInstanceId, instances, multiInstanceEnabled } from '../config';
import { adminTarget, homeEntry } from '../configRules';
import { unifiedClientEnabled } from '../unifiedClient';
import { openOwnAdmin } from '../instanceSwitch';
import { Avatar } from './Avatar';
import { Goose } from './Goose';
import { Icon } from './Icon';
import { ProfileModal } from './ProfileModal';
import { RailGroups } from './RailGroups';
import { UnifiedRail } from './railList';
import { AddServerButton } from './AddServerButton';
import { railEdges, railScrollClass, RAIL_SCROLLBAR_LINGER_MS, type RailEdges } from '../railScroll';
import { hasUnseenSettings, seedSeenOnce, subscribeSeenGroups } from '../settingsSeen';
import { SECTIONS } from '../settingsNav';
import { useFederationEnabled } from '../federationClient';
import { isAndroid, isDesktop } from '../hotkeys';
import { usePhoneUi } from '../phoneLayout';
import { useFoldersOn } from './DmFolderBar';
import { CreateServerModal, JoinServerModal } from './ServerActionModals';
import { GuestGroupMenu, selectServer, ServerMenu, type GuestGroupMenuState, type ServerMenuState } from './ServerMenu';

export { AddServerButton };

/** Список один для двух раскладок. На телефоне показываем строки вместо скрытой колонки значков. */
export function ServerList(props: React.ComponentProps<typeof RailGroups>) {
  return unifiedClientEnabled() ? <UnifiedRail {...props} /> : <RailGroups {...props} />;
}

export function ServerRail() {
  const servers = useStore((s) => s.servers);
  const loadServers = useStore((s) => s.loadServers);
  const user = useStore((s) => s.user);
  const animatedOn = useAnimatedAvatarsEnabled();
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  // Беседы архива в общий счётчик не входят (07.10, G41, `dmArchiveRules.unreadOutsideArchive`).
  const unreadDmsN = useHomeBadge(useStore((s) => unreadOutsideArchive(s.dms, s.unreadDms).length));
  const setSettingsOpen = useStore((s) => s.setSettingsOpen);
  /**
   * Прокрутка списка серверов (19.09). Серверов бывает больше, чем влезает, и список давил на
   * нижние кнопки — настройки, админка, профиль уезжали за край. Теперь серверы живут в своей
   * полосе: колесо прокручивает её, содержимое у краёв тает (уплывает под кнопки), а полоска
   * прокрутки показывается только во время движения и сама гаснет.
   */
  const scrollRef = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState<RailEdges>({ top: false, bottom: false });
  const [scrolling, setScrolling] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function onRailScroll(): void {
    const el = scrollRef.current;
    if (!el) return;
    setEdges(railEdges(el));
    setScrolling(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setScrolling(false), RAIL_SCROLLBAR_LINGER_MS);
  }

  /**
   * Пересчитать края, когда список поменялся (вступили в сервер, ушли, пришла группа соседа).
   * ⚠️ Таймером, а не `requestAnimationFrame`: в скрытой вкладке кадры не идут вовсе, и затухание
   * осталось бы в состоянии «как было при прошлом показе».
   */
  useEffect(() => {
    const t = setTimeout(() => {
      if (scrollRef.current) setEdges(railEdges(scrollRef.current));
    }, 0);
    return () => clearTimeout(t);
  }, [servers.length]);

  useEffect(() => () => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
  }, []);

  const federation = useFederationEnabled();
  const desktop = isDesktop();
  const mobile = usePhoneUi();
  const multi = multiInstanceEnabled();
  const superAdmin = !!user?.superAdmin;
  const folders = useFoldersOn();
  const androidApp = isAndroid();
  const [unseenSettings, setUnseenSettings] = useState(false);
  useEffect(() => {
    seedSeenOnce(SECTIONS.flatMap((section) => section.groups.map((group) => group.id)));
    const refresh = () => setUnseenSettings(hasUnseenSettings({ federation, desktop, mobile, multi, superAdmin, folders }, androidApp));
    refresh();
    return subscribeSeenGroups(refresh);
  }, [federation, desktop, mobile, multi, superAdmin, folders, androidApp]);

  const [showProfile, setShowProfile] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [showJoin, setShowJoin] = useState(false);
  /**
   * Пришли по ссылке снаружи (мессенджер → `gusvoice://` → мы). Окно открываем САМИ: человек уже
   * сделал жест «хочу сюда», и заставлять его искать кнопку «Войти по приглашению» после этого —
   * значит потерять его на полпути.
   */
  const pendingLink = usePendingInviteLink();
  const [linkToCheck, setLinkToCheck] = useState<string | null>(null);
  useEffect(() => {
    if (!pendingLink) return;
    setLinkToCheck(takeInviteLink());
    setShowJoin(true);
  }, [pendingLink]);
  // Своё меню по ПКМ (#75). Настройки сервера отсюда НЕ предлагаем: права мы знаем только для
  // ОТКРЫТОГО сервера (они в bootstrap), а показать пункт, который у половины серверов приведёт
  // в отказ, хуже, чем не показать его вовсе.
  const [menu, setMenu] = useState<ServerMenuState | null>(null);
  const [groupMenu, setGroupMenu] = useState<GuestGroupMenuState | null>(null);

  const unified = unifiedClientEnabled();
  // Во время перехода `user` ещё учётка прежнего инстанса (01.10) — права берём из снимка активной записи.
  const switching = useStore((s) => s.switching);
  const registry = instances();
  const active = activeInstanceId();
  const home = unified ? homeEntry(registry, active) : null;
  const useSavedProfile = home && (home.id !== active || !user || switching);
  const displayName = useSavedProfile ? home.displayName : user?.displayName;
  const avatar = useSavedProfile ? home.avatarUrl : user?.avatarUrl;
  const liveSuper = switching ? !!registry.find((i) => i.id === active)?.superAdmin : !!user?.superAdmin;
  const admin = adminTarget(registry, active, liveSuper);
  const canCreate = (!unified || !switching) && !!(user?.superAdmin || user?.canCreateServers);

  const select = selectServer;

  async function afterJoinOrCreate(serverId: string) {
    await loadServers();
    await select(serverId);
  }

  return (
    <div className="rail">
      <button
        className={`rail-icon home ${view === 'dm' ? 'active' : ''}`}
        title="Личные сообщения"
        onClick={() => setView('dm')}
      >
        <Goose pose="head" size={30} />
        {unreadDmsN > 0 && <span className="rail-badge">{unreadDmsN}</span>}
      </button>
      <div className="rail-sep" />
      <div className={railScrollClass(edges, scrolling)} ref={scrollRef} onScroll={onRailScroll}>
      {(!unified || !mobile) && (
        <ServerList
          onOpenLive={select}
          onMenu={(e, s) => setMenu({ pos: { x: e.clientX, y: e.clientY }, id: s.id, name: s.name, ownerId: s.ownerId })}
          onGroupMenu={(e, group) => setGroupMenu({ pos: { x: e.clientX, y: e.clientY }, group })}
        />
      )}
      {unified ? !mobile && <AddServerButton /> : (
        <>
          {canCreate && (
            <button className="rail-icon add" title="Создать сервер" onClick={() => setShowCreate(true)}>
              <Icon name="plus" size={22} />
            </button>
          )}
          <button className="rail-icon add" title="Войти по приглашению" onClick={() => setShowJoin(true)}>
            <Icon name="chevron-down" size={22} />
          </button>
        </>
      )}
      </div>
      <div className="rail-spacer" />
      {/* Переключателя инстансов здесь больше нет (23.09): переход — группами рейла, добавить/убрать —
          «Настройки › Федерация › Мои инстансы» (`InstancesPanel`). */}
      {menu && <ServerMenu menu={menu} onClose={() => setMenu(null)} />}
      {groupMenu && <GuestGroupMenu menu={groupMenu} onClose={() => setGroupMenu(null)} />}
      {/* 🔴 Кружок «загляни»: в настройках есть то, чего человек ещё не видел (новая настройка из
          обновления). Отметка про ПРОСМОТР, а не про значение, — поэтому отдельная от точки
          «изменено» внутри окна. Гаснет, когда человек до этих групп доберётся. */}
      <button className="rail-icon settings-btn" title="Настройки" onClick={() => setSettingsOpen(true)}>
        <Icon name="settings" size={20} />
        {unseenSettings && <span className="rail-new" role="img" aria-label="в настройках есть новое" />}
      </button>
      {/* 🔴 Решает не живой профиль, а `adminTarget` (23.09): стоя гостем у соседа, человек там без прав,
          но администрирует по-прежнему свой инстанс — и кнопка пропадать не должна. Тогда клик ведёт
          админку дома поверх текущего экрана, без перехода (`adminApi.ts`). */}
      {admin && (
        <button
          className="rail-icon admin"
          title={admin.homeId ? 'Админ-панель вашего инстанса' : 'Админ-панель'}
          onClick={() => void openOwnAdmin(admin.homeId).catch(toastError)}
        >
          <Icon name="lock" size={20} />
        </button>
      )}
      <button className="rail-icon profile" title={displayName ? `${displayName} · профиль` : 'Мой профиль'}
        disabled={!home && (!user || switching)}
        onClick={() => user?.homeInstance || !user || switching ? setSettingsOpen(true, 'profile') : setShowProfile(true)}>
        {/* 🔴 Своя анимация показывается и ЗДЕСЬ (фикс 05.09): это кнопка «мой профиль», и человек,
            купивший движущийся аватар, смотрит на неё чаще, чем на любую другую свою аватарку.
            Без `animatedUrl` тут оставалась прежняя картинка — а у купившего анимацию обычный и
            анимированный аватар это РАЗНЫЕ файлы. Не путать с «Загрузить аватар» в настройках: там
            статичный намеренно, потому что кнопка правит именно его. */}
        <Avatar
          url={avatar}
          animatedUrl={animatedOn && !useSavedProfile ? user?.animatedAvatarUrl : undefined}
          name={displayName ?? '?'}
          size={48}
        />
      </button>

      {showProfile && user && !user.homeInstance && !switching && <ProfileModal onClose={() => setShowProfile(false)} />}
      {showCreate && <CreateServerModal onClose={() => setShowCreate(false)} onCreated={afterJoinOrCreate} />}
      {showJoin && (
        <JoinServerModal
          // Ключ по ссылке: пришла ВТОРАЯ ссылка, пока окно открыто, — окно пересоберётся с ней,
          // а не останется с первой (человек кликнул ещё раз, значит передумал).
          key={linkToCheck ?? 'manual'}
          initial={linkToCheck ?? undefined}
          onClose={() => {
            setShowJoin(false);
            setLinkToCheck(null);
          }}
          onJoined={afterJoinOrCreate}
        />
      )}
    </div>
  );
}
