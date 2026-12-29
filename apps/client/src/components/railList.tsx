import { useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { bgUnread, onBgUnread } from '../bgGateways';
import { activeInstanceId, instances } from '../config';
import { guestEntryRebound, homeEntry } from '../configRules';
import { useGuestDirectory } from '../connectionDirectory';
import { belongsToAccount, unboundGuest } from '../connectionRules';
import { ensureGuestSession, GuestJoinError, onGuestEntriesChanged, openInstance } from '../guestJoin';
import { refusalText } from '../inviteCheckRules';
import { setPendingOpen } from '../pendingOpen';
import { buildRailList, moveRailItem, railOwner, readRailOrder, type RailItem } from '../railListRules';
import { beginServerNavigation, useStore } from '../store';
import { toast, toastError } from '../toast';
import { retryConnection, useConnectionStates } from '../unifiedClient';
import { Avatar } from './Avatar';
import { ContextMenu, MenuDivider, MenuHeader, MenuItem, type MenuPos } from './ContextMenu';
import { RailButton, type RailGroups } from './RailGroups';
import { dismissGuestGroupAsk, ServerMenu } from './ServerMenu';
import './railList.css';

type Props = React.ComponentProps<typeof RailGroups>;

/** Монтируем новое состояние меню и порядка только при смене учётки, а не при переходе к соседу. */
export function UnifiedRail(props: Props) {
  useStore((s) => s.instanceEpoch);
  useStore((s) => s.user?.id);
  const connections = useConnectionStates();
  const [, update] = useState(0);
  useEffect(() => onGuestEntriesChanged(() => update((n) => n + 1)), []);
  const registry = instances();
  const activeId = activeInstanceId();
  const owner = railOwner(registry, activeId);
  return owner ? (
    <AccountList {...props} key={owner} owner={owner} registry={registry} activeId={activeId} connections={connections} />
  ) : null;
}

function useServerOrder(owner: string) {
  const key = 'gv_server_order_v1:' + owner;
  const [order, setOrder] = useState(() => {
    try { return readRailOrder(localStorage.getItem(key)); } catch { return []; }
  });
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key === key || event.key == null) setOrder(readRailOrder(event.newValue));
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [key]);
  function move(items: RailItem[], from: string, to: string) {
    const next = moveRailItem(items.map((item) => item.key), from, to);
    if (!next) return;
    setOrder(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch {
      toast('warn', 'Порядок серверов изменён до закрытия приложения');
    }
  }
  return { order, move };
}

interface AccountProps extends Props {
  owner: string;
  registry: ReturnType<typeof instances>;
  activeId: string | null;
  connections: ReturnType<typeof useConnectionStates>;
}

function AccountList({ owner, registry, activeId, connections, rows, emptyRows, onOpenLive }: AccountProps) {
  const entry = registry.find((i) => i.id === activeId);
  const home = homeEntry(registry, activeId);
  const places = useGuestDirectory(home);
  const bg = useSyncExternalStore(onBgUnread, bgUnread);

  const me = useStore((s) => s.user?.id);
  const switching = useStore((s) => s.switching);
  const servers = useStore((s) => s.servers);
  const closed = useStore((s) => s.closedServers);
  const current = useStore((s) => s.currentServerId);
  const view = useStore((s) => s.view);
  const unread = useStore((s) => s.unreadServers);
  const mentions = useStore((s) => s.mentionServers);
  const muted = useStore((s) => s.pushMutedServers);
  const connection = activeId ? connections.get(activeId) : undefined;
  const ready = !!me && !switching && (!connection || connection === 'ready') && me === entry?.userId;
  const { order, move } = useServerOrder(owner);
  const [menu, setMenu] = useState<{ pos: MenuPos; key: string; details?: boolean } | null>(null);
  const dragging = useRef<string | null>(null);
  const opening = useRef<{ key: string; epoch: number } | null>(null);
  const [target, setTarget] = useState<string | null>(null);

  // Из снимка разрешена только навигация. Превью и права берём строго у загруженного хоста.
  const items = buildRailList({
    instances: registry, activeId, places: places ?? [], placesLoaded: places !== null,
    liveServers: ready ? servers : (entry?.servers ?? []),
    closedServerIds: ready ? Object.keys(closed) : [],
    liveUnread: ready ? unread : {}, liveMentions: ready ? mentions : {}, bgUnread: bg,
  }, connections, order);
  const byId = new Map(servers.map((s) => [s.id, s]));
  const live = (item: RailItem) => ready && item.group.live && !item.status ? byId.get(item.server.id) : undefined;
  const selected = (item: RailItem) => item.group.live && !switching && view === 'server' && current === item.server.id;

  async function open(item: RailItem) {
    const { group, server } = item;
    if (activeId !== activeInstanceId() || railOwner(instances(), activeId) !== owner) return;
    if (!group.reachable || (server.closed && !live(item))) {
      toast('info', item.title);
      return;
    }
    if (group.guest && group.instanceId && connections.get(group.instanceId) === 'denied') {
      toast('info', 'Доступ закрыт. Проверьте раздел «Серверы и доступ».');
      return;
    }
    const state = useStore.getState();
    if (live(item)) {
      if (state.view === 'server' && state.currentServerId === server.id && state.bootstrap?.server.id === server.id) {
        // Если до этого нажали на другой сервер, его запоздалый ответ уже не нужен.
        // Явные обновления прав и переходы по ссылке по-прежнему идут через openServer.
        beginServerNavigation();
        opening.current = null;
        if (rows) {
          state.setMobilePane('list');
          state.setServerListOpen(false);
        }
        return;
      }
      if (opening.current?.key === item.key && opening.current.epoch === state.instanceEpoch) return;
      const target = { key: item.key, epoch: state.instanceEpoch };
      opening.current = target;
      try { await onOpenLive(server.id); }
      finally { if (opening.current === target) opening.current = null; }
      return;
    }
    if (state.switching && group.instanceId === activeId && opening.current?.key === item.key) return;
    opening.current = null;
    const request = beginServerNavigation();
    const stillCurrent = () => request() && railOwner(instances(), activeInstanceId()) === owner;
    try {
      let destination = registry.find((i) => i.id === group.instanceId);
      if (group.guest && group.place && (!destination || !destination.token || guestEntryRebound(destination, group.place.instanceId))) {
        if (home && (destination || unboundGuest(instances(), home, group.place.instanceId, group.place.domain))) {
          toast('info', 'Подтвердите вход в разделе «Серверы и доступ»');
          return;
        }
        destination = (await ensureGuestSession(group.place)).entry;
      }
      if (!stillCurrent()) return;
      const list = instances();
      const host = list.find((i) => i.id === destination?.id);
      const ownerEntry = homeEntry(list, activeInstanceId());
      if (!host || !ownerEntry || !belongsToAccount(host, ownerEntry)) {
        toast('info', 'Подтвердите вход в разделе «Серверы и доступ»');
        return;
      }
      setPendingOpen({ instanceId: host.id, serverId: server.id });
      if (host.id !== activeId) opening.current = { key: item.key, epoch: state.instanceEpoch };
      if (host.id === activeId) retryConnection(host.id);
      else await openInstance(host.id);
    } catch (e) {
      if (!stillCurrent()) return;
      if (e instanceof GuestJoinError) toast('error', refusalText(e.code, group.title));
      else toastError(e);
    }
  }

  const endDrag = () => {
    dragging.current = null;
    setTarget(null);
  };
  const closeMenu = () => setMenu(null);
  const menuIndex = menu ? items.findIndex((item) => item.key === menu.key) : -1;
  const chosen = items[menuIndex];
  const showMenu = (e: MouseEvent, key: string) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const pos = { x: e.clientX || rect.right, y: e.clientY || rect.top };
    setMenu({ key, pos });
  };
  if (rows && !items.length && ready) return <>{emptyRows}</>;
  return (
    <>
      {items.map((item, index) => {
        const { server, key, title, status } = item;
        const full = live(item);
        return (
          <RailButton
            key={key}
            rows={rows}
            server={server}
            full={{ lastMessage: full?.lastMessage }}
            title={title}
            selected={selected(item)}
            meId={me}
            muted={!!full && muted.includes(server.id)}
            status={status}
            dim={!!status}
            onOpen={() => void open(item)}
            onMenu={(e) => showMenu(e, key)}
            drag={items.length > 1 ? {
              draggable: true,
              onDragStart: (e) => {
                dragging.current = key;
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('application/x-gv-server', 'move');
              },
              onDragOver: (e) => {
                if (!dragging.current || dragging.current === key) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                setTarget(key);
              },
              onDragLeave: () => setTarget((prev) => prev === key ? null : prev),
              onDragEnd: endDrag,
              onDrop: (e) => {
                if (!dragging.current) return;
                e.preventDefault();
                move(items, dragging.current, key);
                endDrag();
              },
              onKeyDown: (e) => {
                if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
                e.preventDefault();
                e.stopPropagation();
                const next = items[index + (e.key === 'ArrowUp' ? -1 : 1)];
                if (next) move(items, key, next.key);
              },
            } : undefined}
            dropTarget={target === key}
          />
        );
      })}
      {menu && chosen && (
        menu.details ? (
          <ContextMenu pos={menu.pos} onClose={closeMenu} width={280}>
            <MenuItem icon="chevron-left" back label="О сервере" onClick={() => setMenu({ ...menu, details: false })} />
            <MenuHeader avatar={<Avatar url={chosen.server.iconUrl} name={chosen.server.name} size={38} />}
              name={chosen.server.name} sub={chosen.status ?? (chosen.server.closed ? 'Закрыт держателем' : undefined)} />
            <div className="rail-host-detail">
              <span>Размещение</span>
              <strong>{chosen.group.place?.name?.trim() || chosen.group.title}</strong>
              {chosen.domain !== (chosen.group.place?.name?.trim() || chosen.group.title) && <span>{chosen.domain}</span>}
            </div>
            {chosen.group.guest && (
              <>
                <MenuDivider />
                <MenuItem icon="eye" label="Забыть на этом устройстве" onClick={() => {
                  closeMenu();
                  void dismissGuestGroupAsk(chosen.group);
                }} />
              </>
            )}
          </ContextMenu>
        ) : (
          <ServerMenu
            menu={{ pos: menu.pos, id: chosen.server.id, name: chosen.server.name, ownerId: live(chosen)?.ownerId ?? null }}
            onClose={closeMenu}
            open={!selected(chosen) || !live(chosen) ? () => void open(chosen) : undefined}
          >
            <MenuItem icon="globe" label="О сервере" submenu onClick={() => setMenu({ ...menu, details: true })} />
            {items.length > 1 && (
              <>
                <MenuDivider />
                <MenuItem icon="chevron-up" label="Переместить выше" disabled={menuIndex === 0} onClick={() => {
                  move(items, chosen.key, items[menuIndex - 1].key);
                  closeMenu();
                }} />
                <MenuItem icon="chevron-down" label="Переместить ниже" disabled={menuIndex === items.length - 1} onClick={() => {
                  move(items, chosen.key, items[menuIndex + 1].key);
                  closeMenu();
                }} />
                {live(chosen) && <MenuDivider />}
              </>
            )}
          </ServerMenu>
        )
      )}
    </>
  );
}
