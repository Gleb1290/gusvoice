import type { Instance } from './configRules';
import { accountHome, belongsToAccount } from './connectionRules';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

/** Доверяем только однозначному адресу в уже открытой учётке. Ссылка не создаёт
 * новую запись, не восстанавливает завершённую сессию и не меняет владельца. */
export function channelDestination(
  raw: string, registry: readonly Instance[], active: string | null, origin: (entry: Instance) => string,
) {
  let link: URL;
  try { link = new URL(raw); } catch { return null; }
  if (!['http:', 'https:'].includes(link.protocol) || link.username || link.password || link.search || link.hash) return null;
  const path = link.pathname.split('/');
  if (path[1] !== 'channels' || (path.length !== 4 && path.length !== 5) || !path.slice(2).every((id) => uuid.test(id))) return null;
  const home = accountHome(registry, active);
  if (!home?.userId) return null;
  const matches = registry.filter((r) => r.token && r.userId && belongsToAccount(r, home) && origin(r) === link.origin);
  if (matches.length !== 1) return null;
  return { instanceId: matches[0].id, serverId: path[2], channelId: path[3], messageId: path[4] as string | undefined };
}
