import type { User, UserSearchResponse } from '@gusvoice/shared';
import type { Instance } from './configRules';
import { belongsToAccount, sessionInfo } from './connectionRules';
import { memberAddress } from './dmRules';

type Address = { instanceId: string; homeUserId: string };
type Person = Pick<User, 'id' | 'username' | 'bot' | 'homeInstance'>;
export type Recipient = Address | string;
type MemberSource = {
  host: string;
  home: Address;
  homeDomain?: string;
  target: Person;
  memberAddress: () => Promise<Address>;
  accountAddress: (target: Address) => Promise<Address>;
  search: (handle: string) => Promise<UserSearchResponse>;
  current: () => boolean;
};

const validId = (id: string) => typeof id === 'string' && id.length > 0 && id.length <= 64 && !/[\s@/?#]/.test(id);
const same = (a: Address, b: Address) => a.instanceId === b.instanceId && a.homeUserId === b.homeUserId;
export const ADDRESS_UNKNOWN = 'Не удалось подтвердить адрес участника. Обновите список или откройте его профиль заново.';

/** Устройство могло сохранить строку другой учётки. Проверяем привязку
 * обеих сессий к паре, включая служебное имя тени. Допуск проверяют серверы. */
export function linkedSession(home: Instance, host: Instance, origin: string): boolean {
  const member = sessionInfo(host.token);
  return !!home.userId && !!origin && !!host.guestOf && !!host.federationInstanceId &&
    host.federationInstanceId !== origin && (!home.federationInstanceId || home.federationInstanceId === origin) &&
    belongsToAccount(host, home) && sessionInfo(home.token)?.sub === home.userId &&
    !!member && member.sub === host.userId && member.username === home.userId + '@' + origin;
}

/** Пользователь А в гостях на Б. У местного Б сверяем оба id с сервером.
 * У участника А или В на Б виден только id тени. Доверяем переходу, если
 * собственный дом подтвердил пару и её соответствие показанному адресу.
 * Ник сам по себе не связывает учётки. */
export async function resolveMemberRecipient(p: MemberSource): Promise<Recipient | null> {
  const { host, home, target, current } = p;
  const source = target.homeInstance;
  if (!current()) return null;
  if (!validId(host) || !validId(home.instanceId) || !validId(home.homeUserId) ||
      target.bot || !validId(target.id) || !target.username || !memberAddress(target).startsWith('@') ||
      (source && (!source.domain || source.instanceId === host ||
        (source.instanceId === home.instanceId && p.homeDomain && p.homeDomain.toLowerCase() !== source.domain.toLowerCase())))) {
    throw new Error(ADDRESS_UNKNOWN);
  }
  const targetPair = await p.memberAddress();
  if (!current()) return null;
  if (!targetPair || !validId(targetPair.homeUserId) || !validId(targetPair.instanceId) ||
      targetPair.instanceId !== (source?.instanceId ?? host) || (!source && targetPair.homeUserId !== target.id) ||
      same(targetPair, home)) throw new Error(ADDRESS_UNKNOWN);
  // Копируем только два поля. Сервис Б не управляет телом запроса на А.
  const pair = { instanceId: targetPair.instanceId, homeUserId: targetPair.homeUserId };
  const owner = await p.accountAddress(pair);
  if (!current()) return null;
  if (!owner || !same(owner, home)) throw new Error('Вход в учётку изменился. Откройте сервер заново.');
  const local = pair.instanceId === owner.instanceId;
  if (!source) return local ? pair.homeUserId : pair;
  const { username } = target;
  const result = await p.search(local ? username : '@' + username + '@' + source.domain);
  if (!current()) return null;
  if (local) {
    if (!result.users.some((u) => u.id === pair.homeUserId && u.username === username)) throw new Error(ADDRESS_UNKNOWN);
    return pair.homeUserId;
  }
  if (!result.remote?.some((u) => same(u, pair) && u.username === username &&
      u.instance.domain.toLowerCase() === source.domain.toLowerCase())) {
    throw new Error('Адрес участника не подтверждён в вашем каталоге. Для ЛС нужна прямая связь между площадками.');
  }
  return pair;
}
