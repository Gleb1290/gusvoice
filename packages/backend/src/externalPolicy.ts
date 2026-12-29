import { createHash } from 'node:crypto';
import { type ExternalPolicyPreview, Permission, permsFromString } from '@gusvoice/shared';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { isExternalMember, resolveLayered, type OverwriteRow } from './audienceRules.js';
import { db } from './db/index.js';
import {
  categories, categoryOverwrites, channelOverwrites, channels, externalPolicyVersions,
  memberRoles, roles, serverMembers, servers, users,
} from './db/schema.js';
import { getMemberContext, lockServerRoleChanges, memberContextFrom } from './permissions.js';
import { id } from './util.js';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type RoleRow = typeof roles.$inferSelect;
type Snapshot = typeof externalPolicyVersions.$inferSelect;
type Rule = Snapshot['overrides'][number];
type PolicyChange = {
  ok: true;
  preview: ExternalPolicyPreview;
  saved?: { roles: RoleRow[]; roleId: string };
} | { ok: false; code: 403 | 404 | 409; error: string };

const conflict = (error: string): PolicyChange => ({ ok: false, code: 409, error });
const stale = 'Правила или состав сервера изменились. Сравните права ещё раз.';

function groupBy<T>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const group = groups.get(k);
    if (group) group.push(row);
    else groups.set(k, [row]);
  }
  return groups;
}

/**
 * Проверяем замкнутость для любых будущих сочетаний ролей, а не только для текущих людей.
 * Права из архива могут лишь сужать общую базу. Любое allow в исключениях, повышение
 * в иерархии или ослабление ограничения для ботов требует ручной настройки заново.
 */
function safeToRestore(snapshot: Snapshot, everyone: RoleRow, rules: Rule[]) {
  const { role } = snapshot;
  return role.isGuests && !role.isEveryone && !role.managedBotId && role.serverId === everyone.serverId
    && role.position <= everyone.position
    && (permsFromString(role.permissions) & ~permsFromString(everyone.permissions)) === 0n
    && (!everyone.economyForHumansOnly || role.economyForHumansOnly)
    && rules.every((rule) => permsFromString(rule.allow) === 0n);
}

async function changeInside(
  tx: Tx, serverId: string, actorId: string, separate: boolean, revision?: string,
): Promise<PolicyChange> {
  const writing = revision !== undefined;
  if (writing && !(await lockServerRoleChanges(tx, serverId))) return { ok: false, code: 404, error: 'Сервер не найден.' };
  const ctx = await getMemberContext(serverId, actorId, tx);
  if (!ctx?.isOwner) return { ok: false, code: 403, error: 'Менять базовые правила может только владелец сервера.' };
  const [server] = await tx.select({ id: servers.id, ownerId: servers.ownerId, economyInstanceOnly: servers.economyInstanceOnly })
    .from(servers).where(eq(servers.id, serverId));
  if (!server) return { ok: false, code: 404, error: 'Сервер не найден.' };
  const all = await tx.select().from(roles).where(eq(roles.serverId, serverId)).orderBy(roles.id);
  const everyone = all.find((r) => r.isEveryone);
  const current = all.find((r) => r.isGuests);
  if (!everyone || all.filter((r) => r.isEveryone).length !== 1 || current?.isEveryone || current?.managedBotId) {
    return conflict('Проверьте системные роли сервера.');
  }
  if (separate === !!current) return conflict(stale);
  const assignments = await tx.select({ userId: memberRoles.userId, roleId: memberRoles.roleId }).from(memberRoles)
    .where(eq(memberRoles.serverId, serverId)).orderBy(memberRoles.userId, memberRoles.roleId);
  if (assignments.some((a) => a.roleId === everyone.id || a.roleId === current?.id)) {
    return conflict('Найдено ручное назначение системной роли. Попросите держателя проверить назначения до смены правил.');
  }

  const members = (await tx.select({ userId: users.id, home: users.homeInstanceId, isBot: users.bot })
    .from(serverMembers).innerJoin(users, eq(users.id, serverMembers.userId))
    .where(and(eq(serverMembers.serverId, serverId), eq(serverMembers.state, 'active'))).orderBy(users.id))
    .filter((member) => isExternalMember(member.home, null));
  const rooms = await tx.select({ id: channels.id, categoryId: channels.categoryId, name: channels.name, type: channels.type })
    .from(channels).where(eq(channels.serverId, serverId)).orderBy(channels.id);
  const folders = await tx.select({ id: categories.id, name: categories.name })
    .from(categories).where(eq(categories.serverId, serverId)).orderBy(categories.id);
  const roomIds = rooms.map((c) => c.id);
  const folderIds = folders.map((c) => c.id);
  const roomOws = roomIds.length ? await tx.select().from(channelOverwrites)
    .where(inArray(channelOverwrites.channelId, roomIds)).orderBy(channelOverwrites.channelId, channelOverwrites.targetId) : [];
  const folderOws = folderIds.length ? await tx.select().from(categoryOverwrites)
    .where(inArray(categoryOverwrites.categoryId, folderIds)).orderBy(categoryOverwrites.categoryId, categoryOverwrites.targetId) : [];
  const [archive] = await tx.select().from(externalPolicyVersions).where(eq(externalPolicyVersions.serverId, serverId))
    .orderBy(desc(externalPolicyVersions.version)).limit(1);

  // Все входные данные сравнены в одной транзакции. Включая личные исключения, перенос канала
  // между категориями, смену состава и номер последнего снимка (повтор уже принятого запроса).
  const fingerprint = createHash('sha256').update(JSON.stringify([
    actorId, separate, server, all, assignments, members, rooms, folders, roomOws, folderOws, archive?.version.toString(),
  ])).digest('hex');
  if (writing && fingerprint !== revision) return conflict(stale);

  const names = { category: new Map(folders.map((f) => [f.id, f.name])), channel: new Map(rooms.map((c) => [c.id, c.name])) };
  const archivedRules = archive?.overrides.filter((r) => names[r.type].has(r.id)) ?? [];
  const restore = separate && archive && safeToRestore(archive, everyone, archivedRules);
  const base = restore ? archive.role : everyone;
  // Новый id при восстановлении исключает попадание устаревшего PUT в действующую роль.
  const next: RoleRow = {
    ...base, id: id(), name: 'Участники с других площадок', isEveryone: false, isGuests: true,
    managedBotId: null, membersCanAssign: false, mentionable: false, hoist: false,
  };
  if (!ctx.superAdmin && server.economyInstanceOnly
    && ((permsFromString(current?.permissions ?? everyone.permissions) ^ permsFromString(base.permissions)) & Permission.MANAGE_ECONOMY)) {
    return { ok: false, code: 403, error: 'Управление монетами ограничено на площадке. Попросите держателя изменить правило.' };
  }
  const oldRules: Rule[] = [];
  if (current) {
    for (const c of roomOws) if (c.targetType === 'role' && c.targetId === current.id) {
      oldRules.push({ type: 'channel', id: c.channelId, allow: c.allow, deny: c.deny });
    }
    for (const c of folderOws) if (c.targetType === 'role' && c.targetId === current.id) {
      oldRules.push({ type: 'category', id: c.categoryId, allow: c.allow, deny: c.deny });
    }
  }
  const rules = restore ? archivedRules : oldRules;
  const preview: ExternalPolicyPreview = {
    revision: fingerprint, separate, memberCount: members.length,
    source: !separate ? 'everyone' : restore ? 'archive' : archive ? 'current-safe' : 'current',
    overrides: rules.map((r) => ({ type: r.type, name: names[r.type].get(r.id)!, allow: r.allow, deny: r.deny })),
    changes: [],
  };
  const resulting = current ? all.filter((r) => r.id !== current.id) : [...all, next];
  const byMember = groupBy(assignments, (a) => a.userId);
  const byRoom = groupBy<OverwriteRow & { channelId: string }>(roomOws, (o) => o.channelId);
  const byFolder = groupBy<OverwriteRow & { categoryId: string }>(folderOws, (o) => o.categoryId);
  if (restore) for (const r of rules) {
    const ow = { targetId: next.id, targetType: 'role', allow: r.allow, deny: r.deny };
    if (r.type === 'channel') byRoom.set(r.id, [...(byRoom.get(r.id) ?? []), { ...ow, channelId: r.id }]);
    else byFolder.set(r.id, [...(byFolder.get(r.id) ?? []), { ...ow, categoryId: r.id }]);
  }

  // Достаточно одного набора на группу с одинаковыми ролями и итоговыми правами. Если
  // личное исключение меняет результат, участник попадает в отдельную строку.
  const groups = new Map<string, ExternalPolicyPreview['changes'][number]>();
  for (const m of [{ userId: '', isBot: false }, ...members]) {
    const assigned = byMember.get(m.userId)?.map((a) => a.roleId) ?? [];
    const context = (serverRoles: RoleRow[]) => memberContextFrom({
      ...server, serverRoles, userId: m.userId, isBot: m.isBot, isGuest: true, assignedRoleIds: assigned,
    });
    const before = context(all);
    const after = context(resulting);
    const changed: ExternalPolicyPreview['changes'][number]['channels'] = [];
    for (const c of rooms) {
      const roomO = byRoom.get(c.id) ?? [];
      const folderO = c.categoryId ? byFolder.get(c.categoryId) ?? [] : [];
      const perms = (subject: typeof before) => subject.isOwner ? subject.serverPermissions
        : resolveLayered(subject.serverPermissions, { ...subject, userId: m.userId }, folderO, roomO);
      const old = perms(before);
      const updated = perms(after);
      if (old !== updated) changed.push({ id: c.id, name: c.name, before: String(old), after: String(updated) });
    }
    const row = { newcomer: !m.userId, roleIds: assigned, before: String(before.serverPermissions),
      after: String(after.serverPermissions), channels: changed };
    const key = JSON.stringify(row);
    const entry = groups.get(key) ?? { ...row, userIds: [] };
    if (m.userId) entry.userIds.push(m.userId);
    groups.set(key, entry);
  }
  preview.changes = [...groups.values()];
  if (!writing) return { ok: true, preview };

  if (current) {
    await tx.insert(externalPolicyVersions).values({ serverId, role: current, overrides: oldRules });
    if (roomIds.length) await tx.delete(channelOverwrites).where(and(inArray(channelOverwrites.channelId, roomIds),
      eq(channelOverwrites.targetType, 'role'), eq(channelOverwrites.targetId, current.id)));
    if (folderIds.length) await tx.delete(categoryOverwrites).where(and(inArray(categoryOverwrites.categoryId, folderIds),
      eq(categoryOverwrites.targetType, 'role'), eq(categoryOverwrites.targetId, current.id)));
    await tx.delete(roles).where(and(eq(roles.id, current.id), eq(roles.serverId, serverId), eq(roles.isGuests, true)));
  } else {
    await tx.insert(roles).values(next);
    for (const r of rules) {
      const ow = { targetId: next.id, targetType: 'role' as const, allow: r.allow, deny: r.deny };
      if (r.type === 'channel') await tx.insert(channelOverwrites).values({ ...ow, channelId: r.id });
      else await tx.insert(categoryOverwrites).values({ ...ow, categoryId: r.id });
    }
  }
  return { ok: true, preview, saved: { roles: resulting, roleId: current?.id ?? next.id } };
}

export async function changeExternalPolicy(
  serverId: string, actorId: string, separate: boolean, revision?: string,
): Promise<PolicyChange> {
  try {
    return await db.transaction((tx) => changeInside(tx, serverId, actorId, separate, revision),
      { isolationLevel: 'serializable' });
  } catch (error) {
    const code = (error as { cause?: { code?: string }; code?: string }).cause?.code ?? (error as { code?: string }).code;
    if (code === '40001' || code === '40P01' || code === '23505') return conflict(stale);
    throw error;
  }
}
