import { parseInviteInput } from '@gusvoice/shared';
import { apiFor } from './api';
import { activeInstanceId, channelOrigin, instances } from './config';
import { accountHome, belongsToAccount, connectionKey } from './connectionRules';
import { unifiedClientEnabled } from './unifiedClient';

export type MemberInvite = {
  scope: string; entryId: string; serverId: string; serverName: string; hostName: string;
};

/** Не отправляем чужой код локальной ручке вступления при ошибке проверки. */
export function inviteDestination(raw: string) {
  const input = parseInviteInput(raw);
  if (!input?.origin || !unifiedClientEnabled()) return null;
  const url = new URL(raw);
  if (url.username || url.password) return { external: true, host: null };
  const registry = instances();
  const home = accountHome(registry, activeInstanceId());
  if (!home) return { external: input.origin !== channelOrigin(), host: null };
  const matches = registry.filter((r) => belongsToAccount(r, home) && channelOrigin(r) === input.origin);
  const external = input.origin !== channelOrigin(home);
  const entry = matches.length === 1 ? matches[0] : null;
  if (!external || !entry?.guestOf || !entry.userId || !entry.token || !entry.federationInstanceId) return { external, host: null };
  return { external, host: { id: entry.id, scope: connectionKey(entry), code: input.code, label: url.host } };
}

/** Существующее членство подтверждает Б. Если его нет, вступаем только обычным
 * путём с проверкой дома. Предпросмотр никогда не расходует приглашение. */
export async function previewMemberInvite(raw: string): Promise<MemberInvite | null> {
  const host = inviteDestination(raw)?.host;
  if (!host) return null;
  const client = apiFor(host.id);
  const invite = await client.lookupInvite(host.code);
  if (invite.code !== host.code || inviteDestination(raw)?.host?.scope !== host.scope) return null;
  const member = (await client.listServers()).find((s) => s.id === invite.server.id);
  if (!member || inviteDestination(raw)?.host?.scope !== host.scope) return null;
  return { entryId: host.id, scope: host.scope, hostName: host.label, serverId: member.id, serverName: member.name };
}
