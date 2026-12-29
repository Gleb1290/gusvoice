import { useSyncExternalStore } from 'react';
import { bgUnread, onBgUnread } from './bgGateways';
import { accountHome, activeInstanceId, instances } from './config';
import { unifiedClientEnabled } from './unifiedClient';

/** У гостевого профиля своей вкладки ЛС нет. Не подмешиваем счётчики других аккаунтов. */
export function useHomeBadge(local: number): number {
  const snapshot = () => {
    if (!unifiedClientEnabled()) return local;
    const active = activeInstanceId();
    const owner = accountHome(instances(), active);
    if (!owner || owner.id === active) return local;
    return owner.token ? bgUnread()[owner.id]?.dms ?? 0 : 0;
  };
  return useSyncExternalStore(onBgUnread, snapshot, () => local);
}
