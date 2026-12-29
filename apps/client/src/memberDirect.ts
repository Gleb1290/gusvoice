import { apiFor } from './api';
import { activeInstance, activeInstanceId, channelOrigin, instances } from './config';
import { accountHome, belongsToAccount, connectionKey } from './connectionRules';
import { memberAddress } from './dmRules';
import { ADDRESS_UNKNOWN, linkedSession, resolveMemberRecipient } from './memberDirectRules';
import { cancelPendingOpen } from './pendingOpen';
import { beginServerNavigation, useStore } from './store';
import { unifiedClientEnabled } from './unifiedClient';

/** Открытие ЛС из канала. До проверки собеседника интерфейс остаётся на сервере. */
export async function openMemberDirect(userId: string, epoch: number): Promise<void> {
  const state = useStore.getState();
  if (state.instanceEpoch !== epoch || state.switching) return;
  const host = activeInstance();
  const home = accountHome(instances(), activeInstanceId());
  const { user, currentServerId: serverId } = state;
  if (!unifiedClientEnabled() || !host?.token || !host.guestOf || !host.federationInstanceId ||
      !home?.token || !home.userId || !user?.homeInstance || host.userId !== user.id || !linkedSession(home, host, user.homeInstance.instanceId)) {
    throw new Error('Чтобы открыть ЛС, подтвердите вход в свою учётку.');
  }
  const target = state.members.find((m) => m.user.id === userId)?.user;
  if (!serverId || state.bootstrap?.server.id !== serverId || !target || userId === user.id) throw new Error(ADDRESS_UNKNOWN);
  if (target.bot) throw new Error('Написать боту можно только со своей площадки.');
  if (state.blockedUsers.some((u) => u.id === userId)) throw new Error('Сначала разблокируйте участника.');
  const hostKey = connectionKey(host);
  const homeKey = connectionKey(home);
  const pending = beginServerNavigation();
  cancelPendingOpen();
  const current = () => {
    const next = useStore.getState();
    const active = activeInstance();
    const owner = accountHome(instances(), activeInstanceId());
    const member = next.members.find((m) => m.user.id === userId)?.user;
    return pending() && !next.switching && next.currentServerId === serverId && next.bootstrap?.server.id === serverId &&
      next.user?.homeInstance?.instanceId === user.homeInstance?.instanceId && !!active && connectionKey(active) === hostKey &&
      !!owner && connectionKey(owner) === homeKey && member?.username === target.username && !member.bot &&
      member.homeInstance?.instanceId === target.homeInstance?.instanceId && member.homeInstance?.domain === target.homeInstance?.domain &&
      !next.blockedUsers.some((u) => u.id === userId);
  };
  const own = apiFor(home.id);
  try {
    const recipient = await resolveMemberRecipient({
      host: host.federationInstanceId, home: { instanceId: user.homeInstance.instanceId, homeUserId: home.userId },
      target, current, homeDomain: user.homeInstance.domain,
      memberAddress: () => apiFor(host.id).memberAddress(serverId, userId),
      accountAddress: (address) => own.accountAddress(address),
      search: (query) => own.searchUsers(query),
    });
    if (recipient && current()) useStore.setState({ inboxTarget: { instanceId: home.id, userId: home.userId, recipient } });
  } catch (e) {
    if (!current()) return;
    throw routeError(e);
  }
}

function routeError(e: unknown): Error {
  const err = e as Error & { status?: number; dmOpen?: boolean };
  if (err?.status === 404) return new Error('Не удалось проверить адрес. Участник недоступен или требуется обновление сервера.');
  if (err?.status === 401) return new Error('Чтобы открыть ЛС, подтвердите вход в свою учётку.');
  if (err?.status === 429) return new Error('Слишком много запросов. Попробуйте чуть позже.');
  if (err?.status === 403) return Object.assign(err, { dmOpen: true });
  if (!err?.status && e instanceof Error && !(e instanceof TypeError)) return e;
  return new Error('Нет связи с площадкой. ЛС можно будет открыть после восстановления связи.');
}

/** Комната осталась подключена при просмотре другой площадки. Даже если id совпал
 * с участником открытого сервера, берём только ростер и сессию самой комнаты. */
export async function voiceMember(userId: string, instanceId: string, channelId: string) {
  const { voice, instanceEpoch, user, switching } = useStore.getState();
  const registry = instances();
  const host = registry.find((i) => i.id === instanceId);
  const home = accountHome(registry, activeInstanceId());
  if (!user || switching || !voice || voice.temporary || !voice.serverId || voice.channelId !== channelId ||
      voice.instanceId !== instanceId || !host?.token || !home?.token || !home.userId || !belongsToAccount(host, home) ||
      !host.userId || host.userId !== voice.selfId || userId === voice.selfId) throw new Error(ADDRESS_UNKNOWN);
  const serverId = voice.serverId;
  const hostKey = connectionKey(host);
  const homeKey = connectionKey(home);
  const valid = () => {
    const now = useStore.getState();
    const list = instances();
    const record = list.find((i) => i.id === instanceId);
    const owner = accountHome(list, activeInstanceId());
    return !now.switching && now.instanceEpoch === instanceEpoch && now.user?.id === user.id &&
      now.voice?.token === voice.token && !!record && connectionKey(record) === hostKey &&
      !!owner && connectionKey(owner) === homeKey;
  };
  const room = apiFor(host.id);
  const own = apiFor(home.id);
  const roster = await room.listMembers(serverId);
  const target = roster.find((m) => m.user.id === userId)?.user;
  const self = roster.find((m) => m.user.id === voice.selfId)?.user;
  if (!valid() || !target || target.bot || !self) throw new Error(ADDRESS_UNKNOWN);
  const domain = new URL(channelOrigin(host)).host;
  const address = memberAddress(target, domain);
  if (!address.startsWith('@')) throw new Error(ADDRESS_UNKNOWN);
  return {
    address,
    name: target.displayName,
    async open() {
      if (!valid()) return;
      const pending = beginServerNavigation();
      cancelPendingOpen();
      const current = () => pending() && valid();
      try {
        const owner = await own.accountAddress();
        if (!current()) return;
        if (owner.homeUserId !== home.userId || (home.federationInstanceId && home.federationInstanceId !== owner.instanceId) ||
            (host.guestOf ? !linkedSession(home, host, owner.instanceId) || self.homeInstance?.instanceId !== owner.instanceId
              : !!self.homeInstance)) {
          throw new Error(ADDRESS_UNKNOWN);
        }
        const recipient = await resolveMemberRecipient({
          host: host.guestOf ? host.federationInstanceId! : owner.instanceId, home: owner, target,
          homeDomain: self.homeInstance?.domain,
          memberAddress: () => room.memberAddress(serverId, userId),
          accountAddress: (pair) => own.accountAddress(pair),
          search: (query) => own.searchUsers(query), current,
        });
        if (!recipient || !current()) return;
        if (activeInstanceId() !== home.id) {
          useStore.setState({ inboxTarget: { instanceId: home.id, userId: home.userId, recipient } });
          return;
        }
        const active = useStore.getState();
        return typeof recipient === 'string' ? active.openDmWith(recipient) : active.openDmRemote(recipient);
      } catch (e) {
        if (current()) throw routeError(e);
      }
    },
  };
}
