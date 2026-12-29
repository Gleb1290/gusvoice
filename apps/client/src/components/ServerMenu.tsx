import { api } from '../api';
import { activeInstanceId } from '../config';
import type { ReactNode } from 'react';
import { noticeFromRefusal } from '../accessClosed';
import { confirmAction } from '../confirm';
import { dismissGuestGroup } from '../guestJoin';
import type { RailGroupView } from '../railRules';
import { subscribeToServer } from '../sockets';
import { useStore } from '../store';
import { toastError } from '../toast';
import { ContextMenu, MenuItem, type MenuPos } from './ContextMenu';

/**
 * Действия над сервером из списка — общие для рейла ПК (`ServerRail`) и списка серверов телефона (`PhoneServerList`):
 * открыть, покинуть, меню по ПКМ / долгому нажатию. Раньше жили внутри `ServerRail`; вынесены, чтобы две раскладки не
 * расходились в правилах (закрытый сервер, отказ с причиной, владельцу «Покинуть» не предлагаем).
 */

/** Открыть сервер ЖИВОГО инстанса. Закрытый держателем не открываем вовсе — показываем окно (§5.3.1). */
export async function selectServer(id: string): Promise<void> {
  const instance = activeInstanceId();
  const epoch = useStore.getState().instanceEpoch;
  const current = () => activeInstanceId() === instance && epoch === useStore.getState().instanceEpoch;
  const closed = useStore.getState().closedServers[id];
  if (closed) {
    useStore.getState().noteAccessClosed(closed);
    return;
  }
  try {
    await useStore.getState().openServer(id);
    if (current() && useStore.getState().currentServerId === id) subscribeToServer(id);
  } catch (err) {
    if (!current()) return;
    // Закрыли, пока нас не было: узнаём об этом только сейчас, отказом с причиной и контактами.
    const notice = noticeFromRefusal(err, { id, name: useStore.getState().servers.find((x) => x.id === id)?.name ?? 'сервер' });
    if (notice) useStore.getState().noteAccessClosed(notice);
    else toastError(err);
  }
}

/** Покинуть сервер (#92). Владельцу пункт не показываем — сервер остался бы без хозяина. */
export async function leaveServerAsk(serverId: string, name: string): Promise<void> {
  const instance = activeInstanceId();
  const { instanceEpoch, user } = useStore.getState();
  const current = () => {
    const now = useStore.getState();
    return activeInstanceId() === instance && instanceEpoch === now.instanceEpoch && user?.id === now.user?.id;
  };
  const ok = await confirmAction({
    title: `Покинуть сервер «${name}»?`,
    body: 'Ваши сообщения останутся, но вернуться можно будет только по новому приглашению.',
    confirmLabel: 'Покинуть',
  });
  if (!ok || !current()) return;
  try {
    await api.leaveServer(serverId);
    if (!current()) return;
    await useStore.getState().loadServers();
    // Уходим со страницы сервера, только если открыт ИМЕННО он: иначе выход из фонового
    // сервера через ПКМ выкидывал бы из того, что человек сейчас читает.
    if (current() && useStore.getState().currentServerId === serverId) {
      useStore.setState({ currentServerId: null, bootstrap: null, currentChannelId: null });
      useStore.getState().setView('dm');
    }
  } catch (err) {
    if (current()) toastError(err);
  }
}

export interface ServerMenuState {
  pos: MenuPos;
  id: string;
  name: string;
  /** Только для сервера, загруженного на текущей площадке. */
  ownerId: string | null;
}

/** Меню сервера (#75). Настройки сервера отсюда НЕ предлагаем: права известны только для ОТКРЫТОГО сервера (bootstrap). */
export function ServerMenu({ menu, onClose, children, open }: {
  menu: ServerMenuState;
  onClose: () => void;
  children?: ReactNode;
  open?: () => void;
}) {
  const currentServerId = useStore((s) => s.currentServerId);
  const user = useStore((s) => s.user);
  const pushMutedServers = useStore((s) => s.pushMutedServers);
  const setPushMuted = useStore((s) => s.setPushMuted);
  return (
    <ContextMenu pos={menu.pos} onClose={onClose} width={232}>
      {(open || menu.id !== currentServerId) && (
        <MenuItem
          icon="chevron-down"
          label="Открыть"
          onClick={() => {
            onClose();
            if (open) open();
            else void selectServer(menu.id);
          }}
        />
      )}
      {children}
      {menu.ownerId != null && (
        <MenuItem
          icon={pushMutedServers.includes(menu.id) ? 'bell' : 'bell-off'}
          label={pushMutedServers.includes(menu.id) ? 'Включить пуши сервера' : 'Отключить пуши сервера'}
          onClick={() => {
            const muted = pushMutedServers.includes(menu.id);
            onClose();
            setPushMuted('server', menu.id, !muted).catch(toastError);
          }}
        />
      )}
      {menu.ownerId != null && menu.ownerId !== user?.id && (
        <MenuItem
          icon="close"
          label="Покинуть сервер"
          danger
          onClick={() => {
            const { id, name } = menu;
            onClose();
            void leaveServerAsk(id, name);
          }}
        />
      )}
    </ContextMenu>
  );
}

/**
 * «Убрать из списка» у группы соседа (15.10) — правый клик / долгое нажатие по её заголовку в рейле или в списке серверов
 * телефона. Только на ЭТОМ устройстве и без ответа хоста: хост бывает мёртв навсегда, и выход, ждущий его ответа, — не
 * выход. Членства у соседа остаются; вернуться — по ссылке-приглашению. Подтверждение — `confirmAction` (не `window.confirm`).
 */
export async function dismissGuestGroupAsk(group: RailGroupView): Promise<void> {
  const { instanceEpoch, user } = useStore.getState();
  const ok = await confirmAction({
    title: `Забыть «${group.title}» на этом устройстве?`,
    body:
      'Из приложения исчезнут все серверы этой площадки и данные входа на неё. Вы останетесь участником. ' +
      'На других устройствах ничего не изменится.',
    items: group.servers.map((s) => s.name),
    tone: 'danger',
    confirmLabel: 'Забыть на этом устройстве',
  });
  const current = useStore.getState();
  if (!ok || current.instanceEpoch !== instanceEpoch || current.user?.id !== user?.id) return;
  try {
    await dismissGuestGroup({ instanceId: group.instanceId, place: group.place });
  } catch (err) {
    toastError(err);
  }
}

export interface GuestGroupMenuState {
  pos: MenuPos;
  group: RailGroupView;
}

/** Меню заголовка группы соседа (15.10): один пункт — «Убрать из списка». */
export function GuestGroupMenu({ menu, onClose }: { menu: GuestGroupMenuState; onClose: () => void }) {
  return (
    <ContextMenu pos={menu.pos} onClose={onClose} width={232}>
      <MenuItem
        icon="close"
        label="Убрать из списка"
        danger
        onClick={() => {
          const { group } = menu;
          onClose();
          void dismissGuestGroupAsk(group);
        }}
      />
    </ContextMenu>
  );
}
