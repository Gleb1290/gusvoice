import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { api, apiFor } from '../api';
import { activeInstanceId, instances, rememberInstanceServers } from '../config';
import { accountHome, connectionKey } from '../connectionRules';
import { useDialogChrome } from '../dialogChrome';
import { openInstance } from '../guestJoin';
import { setPendingOpen } from '../pendingOpen';
import { useStore } from '../store';
import { toastError } from '../toast';
import { BottomSheet } from './BottomSheet';
import { Icon } from './Icon';
import { CreateServerModal, JoinServerModal } from './ServerActionModals';
import { selectServer } from './ServerMenu';

type Permission = 'checking' | 'allowed' | 'denied' | 'offline';

// Сосед не получает ни домашний токен, ни запрос на создание. Сверяем запись ещё раз
// при отправке и получении ответа, даже если локальный id записи не изменился.
function creationTarget() {
  const active = activeInstanceId();
  const home = accountHome(instances(), active);
  const { user, instanceEpoch } = useStore.getState();
  if (home === null || (home ? !home.userId || !home.token : !user || user.homeInstance)) return null;
  const scope = home && connectionKey(home);
  const client = home ? apiFor(home.id) : api;
  const current = () => {
    const state = useStore.getState();
    const now = accountHome(instances(), activeInstanceId());
    if (instanceEpoch !== state.instanceEpoch || active !== activeInstanceId()) return false;
    return home ? !!now && connectionKey(now) === scope : now === undefined && user?.id === state.user?.id;
  };
  return {
    label: home?.name,
    async permission(signal: AbortSignal): Promise<Permission> {
      if (!current()) return 'offline';
      const me = await client.me(signal);
      if (!current() || me.homeInstance || me.id !== (home?.userId ?? user?.id)) return 'offline';
      return me.superAdmin || me.canCreateServers ? 'allowed' : 'denied';
    },
    async create(name: string) {
      if (!current()) throw new Error('Вход изменился. Откройте создание сервера заново.');
      const { server } = await client.createServer(name);
      if (!current()) return null;
      if (!home || home.id === active) return server.id;
      // Тёплая копия списка при возврате домой могла ещё не знать об этом сервере.
      const saved = instances().find(i => i.id === home.id)?.servers ?? [];
      if (!saved.some(s => s.id === server.id)) {
        rememberInstanceServers(home.id, [...saved, { id: server.id, name: server.name, iconUrl: server.iconUrl ?? null }]);
      }
      setPendingOpen({ instanceId: home.id, serverId: server.id });
      await openInstance(home.id);
      return null;
    },
  };
}

function DesktopChoice({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const ref = useDialogChrome(onClose);
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal server-choice" ref={ref} role="dialog" aria-modal="true" tabIndex={-1}
        aria-labelledby="add-server-heading" onClick={e => e.stopPropagation()}>
        <div className="admin-head">
          <h2 id="add-server-heading">Добавить сервер</h2>
          <button type="button" className="icon-close" aria-label="Закрыть" onClick={onClose}><Icon name="close" size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Choice({ target, phone, onClose, onJoin, onCreate }: {
  phone: boolean;
  target: ReturnType<typeof creationTarget>; onClose: () => void; onJoin: () => void; onCreate: () => void;
}) {
  const [permission, setPermission] = useState<Permission>('checking');
  useEffect(() => {
    if (!target) { setPermission('offline'); return; }
    const controller = new AbortController();
    const timer = setTimeout(() => { controller.abort(); setPermission('offline'); }, 6000);
    void target.permission(controller.signal).catch(() => 'offline' as const).then(result => {
      clearTimeout(timer);
      if (!controller.signal.aborted) setPermission(result);
    });
    return () => { clearTimeout(timer); controller.abort(); };
  }, [target]);
  const hint = permission === 'checking' ? 'Проверяем права…'
    : permission === 'offline' ? 'Нет связи с домашней площадкой'
    : permission === 'denied' ? 'Нет права на создание сервера'
    : target?.label || 'Домашняя площадка';
  const actions = <>
    <button type="button" className="server-choice-item" onClick={onCreate} disabled={permission !== 'allowed'}>
      <Icon name="plus" size={22} />
      <span>Создать сервер<small aria-live="polite">{hint}</small></span>
      <Icon name="chevron-right" size={18} />
    </button>
    <button type="button" className="server-choice-item" onClick={onJoin}>
      <Icon name="user-plus" size={22} />
      <span>Войти по приглашению<small>По ссылке или коду</small></span>
      <Icon name="chevron-right" size={18} />
    </button>
  </>;
  return phone
    ? <BottomSheet inline title="Добавить сервер" onClose={onClose}><div className="server-choice">{actions}</div></BottomSheet>
    : <DesktopChoice onClose={onClose}>{actions}</DesktopChoice>;
}

export function AddServerButton({ phone = false }: { phone?: boolean }) {
  const epoch = useStore(s => s.instanceEpoch);
  const [dialog, setDialog] = useState<{ page: 'choice' | 'join' | 'create'; epoch: number; target: ReturnType<typeof creationTarget> }>();
  const close = () => setDialog(undefined);
  async function open(id: string) {
    try {
      if (epoch !== useStore.getState().instanceEpoch) return;
      await useStore.getState().loadServers();
      if (epoch === useStore.getState().instanceEpoch) await selectServer(id);
    } catch (error) {
      if (epoch === useStore.getState().instanceEpoch) toastError(error);
    }
  }
  return <>
    <button type="button" className={phone ? 'dm-fab' : 'rail-icon add'} title="Добавить сервер"
      aria-label="Добавить сервер" aria-haspopup="dialog"
      onClick={() => setDialog({ page: 'choice', epoch, target: creationTarget() })}>
      <Icon name="plus" size={phone ? 26 : 22} />
    </button>
    {dialog && dialog.epoch === epoch && createPortal(
      dialog.page === 'join' ? <JoinServerModal onJoined={open} onClose={close} />
        : dialog.page === 'create' && dialog.target
          ? <CreateServerModal destination={dialog.target} onCreated={open} onClose={close} />
          : <Choice target={dialog.target} phone={phone} onClose={close}
              onCreate={() => setDialog({ ...dialog, page: 'create' })} onJoin={() => setDialog({ ...dialog, page: 'join' })} />,
      document.body,
    )}
  </>;
}
