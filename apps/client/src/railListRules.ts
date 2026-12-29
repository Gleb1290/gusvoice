import { belongsToAccount } from './connectionRules';
import { homeEntry, serverHost, type Instance } from './configRules';
import { buildRail, linkGone, placeHidden, serverTitle, type RailGroupView, type RailInput, type RailServerView } from './railRules';

type Connection = 'checking' | 'ready' | 'offline' | 'denied' | 'expired';

export interface RailItem {
  /** Пара хост + сервер внутри порядка этой учётки. */
  key: string;
  group: RailGroupView;
  server: RailServerView;
  domain: string;
  status: string | null;
  title: string;
}

/** У дома нет сетевой зависимости. Даже без связи с ним его запись остаётся в реестре. */
export function railOwner(list: readonly Instance[], active: string | null): string | null {
  const home = homeEntry(list, active);
  return home?.userId ? JSON.stringify([home.id, home.userId]) : null;
}

export function readRailOrder(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const saved: unknown = JSON.parse(raw);
    if (Array.isArray(saved)) return [...new Set(saved.filter((k): k is string => typeof k === 'string'))];
  } catch {
    // Потеря настройки порядка не должна помешать открыть сервер.
  }
  return [];
}

/** Перестановка работает с ключами, а не с индексами, которые могут устареть, пока меню открыто. */
export function moveRailItem(order: readonly string[], from: string, to: string): string[] | null {
  const start = order.indexOf(from);
  const end = order.indexOf(to);
  if (start < 0 || end < 0 || start === end) return null;
  const next = [...order];
  next.splice(start, 1);
  next.splice(end, 0, from);
  return next;
}

function statusOf(group: RailGroupView, connection: Connection | undefined): string | null {
  if (group.place?.linkState === 'trust-lost') return 'Требуется восстановить доверие';
  if (!group.reachable) return 'Связь приостановлена';
  if (connection === 'denied') return 'Доступ закрыт';
  if (connection === 'expired') return 'Сеанс истёк';
  if (connection === 'offline' || (!connection && group.silent)) return 'Временно недоступен';
  return null;
}

/**
 * Отбор до сведения членств со снимками обязателен. У двух разных профилей на одном
 * устройстве бывает общий хост, а у разных хостов могут совпасть локальные id серверов.
 * Закрытия из активного стора применяем только на его площадке.
 */
export function buildRailList(
  input: RailInput,
  connections: ReadonlyMap<string, Connection>,
  order: readonly string[],
): RailItem[] {
  const home = homeEntry(input.instances, input.activeId);
  if (!home?.userId) return [];
  const family = input.instances.filter((inst) => belongsToAccount(inst, home));
  const byId = new Map(family.map((i) => [i.id, i]));
  if (!input.activeId || !byId.has(input.activeId)) return [];
  const closed = new Set(input.closedServerIds);
  const { groups } = buildRail({ ...input, instances: family, closedServerIds: [] });
  const rank = new Map(order.map((key, index) => [key, index]));
  const items = new Map<string, RailItem>();
  for (const group of groups) {
    const place = group.place;
    if (place && (linkGone(place.linkState) || placeHidden(place, home.hiddenGuests))) continue;
    const entry = group.instanceId ? byId.get(group.instanceId) : undefined;
    const domain = place?.domain || entry?.domain || serverHost(entry?.apiUrl ?? '');
    // Запись до и после первого подключения к соседу получает один ключ.
    const origin = group.guest ? place?.instanceId || entry?.federationInstanceId || entry?.id : home.id;
    if (!origin) continue;
    const connection = entry && connections.get(entry.id);
    const status = statusOf(group, connection);
    const memberships = new Map(place?.servers.map((x) => [x.serverId, x.state]));
    for (const row of group.servers) {
      const membership = memberships.get(row.id);
      if (membership === 'removed') continue;
      const key = JSON.stringify([group.guest ? 'guest' : 'home', origin, row.id]);
      if (items.has(key)) continue;
      const isClosed = row.closed || (group.live && closed.has(row.id)) || (membership != null && membership !== 'active');
      const hideCounts = isClosed || !group.reachable || connection === 'denied' || connection === 'expired';
      const server = hideCounts ? { ...row, closed: isClosed, unread: 0, mentions: 0 } : row;
      const title = isClosed || !group.reachable ? serverTitle(group, server) : status ? server.name + ' — ' + status : server.name;
      items.set(key, { key, group, server, domain, status, title });
    }
  }
  // Сортировка стабильная, новые серверы идут в конце в прежнем порядке.
  return [...items.values()].sort((a, b) => (rank.get(a.key) ?? order.length) - (rank.get(b.key) ?? order.length));
}
