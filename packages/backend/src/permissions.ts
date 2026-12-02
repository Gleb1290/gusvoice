import {
  ALL_PERMISSIONS,
  basePermissions,
  has,
  isAdmin,
  type Overwrite,
  Permission,
  permsFromString,
  resolveChannelPermissions,
} from '@gusvoice/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { isSuperAdmin, superAdminId } from './auth.js';
import { describeChannelAccess } from './channelAccessCheck.js';
import { asUserId } from './superAdminRules.js';
import { db } from './db/index.js';
import {
  categoryOverwrites,
  channelOverwrites,
  channels,
  memberRoles,
  roles,
  serverMembers,
  servers,
  users,
} from './db/schema.js';

import {
  channelAudience,
  memberBasePermissions,
  resolveLayered as resolveLayeredPure,
  toOverwrite,
  type AudienceMember,
  type OverwriteRow,
} from './audienceRules.js';

export type { OverwriteRow };

interface RoleRow {
  id: string;
  isEveryone: boolean;
  permissions: string;
  position: number;
}

export interface MemberContext {
  isOwner: boolean;
  isBot?: boolean;
  roleIds: string[];
  roles: RoleRow[];
  everyoneRoleId: string | null;
  serverPermissions: bigint;
  /**
   * Это виртуальный участник-супер-админ (29.10, замок игр `GAMES_OPEN`): маршруты, которым важно «кто именно», берут
   * признак отсюда, а не новым импортом `auth`. Обычному участнику поля нет.
   */
  superAdmin?: true;
}

/** Load a member's server-level context, or null if they are not a member. */
export async function getMemberContext(serverId: string, userId: string, query: Pick<typeof db, 'select'> = db): Promise<MemberContext | null> {
  // Super-admin is a virtual full-permission member of every server. По id, без похода в базу (#140).
  if (isSuperAdmin(asUserId(userId))) {
    return { isOwner: true, roleIds: [], roles: [], everyoneRoleId: null, serverPermissions: ALL_PERMISSIONS, superAdmin: true };
  }

  const [member] = await query
    .select({ state: serverMembers.state, homeInstanceId: users.homeInstanceId, isBot: users.bot })
    .from(serverMembers)
    .innerJoin(users, eq(serverMembers.userId, users.id))
    .where(and(eq(serverMembers.serverId, serverId), eq(serverMembers.userId, userId)))
    .limit(1);
  if (!member) return null;
  /**
   * Членство есть, но закрыто держателем (#139, F3, §5.3.1) — прав у человека нет НИГДЕ.
   *
   * 🔴 Проверка стоит здесь, в одном месте, а не в маршрутах: «любой запрос гостя к серверу
   * получает отказ» (план §5.3.1) — это десятки маршрутов, и достаточно забыть один, чтобы
   * закрытый гость продолжал, например, писать в канал. Там, где человеку нужен ТЕКСТ с
   * контактами держателя, а не голое «не участник», стоит `guestAccessRefusal`.
   */
  if (member.state !== 'active') return null;

  const [server] = await query.select().from(servers).where(eq(servers.id, serverId)).limit(1);
  const serverRoles = await query.select().from(roles).where(eq(roles.serverId, serverId));
  const mr = await query
    .select({ roleId: memberRoles.roleId })
    .from(memberRoles)
    .where(and(eq(memberRoles.serverId, serverId), eq(memberRoles.userId, userId)));
  return memberContextFrom({
    userId,
    ownerId: server?.ownerId ?? null,
    economyInstanceOnly: server?.economyInstanceOnly ?? false,
    isGuest: member.homeInstanceId !== null,
    isBot: member.isBot,
    serverRoles,
    assignedRoleIds: mr.map((r) => r.roleId),
  });
}

/**
 * Контекст участника из уже загруженных строк (12.10, #218): ОДНО правило для `getMemberContext` (один сервер) и
 * `getChannelPermissionsForServers` (весь список серверов за постоянное число запросов). Членство уже проверено
 * вызывающим: активное, не супер-админ.
 */
export function memberContextFrom(p: {
  userId: string;
  ownerId: string | null;
  economyInstanceOnly?: boolean;
  isGuest: boolean;
  isBot?: boolean;
  serverRoles: readonly (RoleRow & { isGuests: boolean; economyForHumansOnly?: boolean })[];
  assignedRoleIds: Iterable<string>;
}): MemberContext {
  const { userId, isGuest, isBot, serverRoles } = p;
  const isOwner = !isBot && p.ownerId === userId;

  const everyone = serverRoles.find((r) => r.isEveryone) ?? null;
  /**
   * Базовые права гостя даёт системная роль «Гости» (#139, F3, §5.9) — она ЗАМЕНЯЕТ `@everyone`.
   *
   * 🔴 Именно заменяет, а не добавляется: роли только прибавляют права, и ограничить всех гостей
   * разом, оставив им `@everyone`, было бы нечем. При создании роль — копия прав `@everyone`, то
   * есть по умолчанию гость равен своему, а сузить может владелец сервера.
   * ⚠️ `everyoneRoleId` при этом остаётся `@everyone`: канальные переопределения на `@everyone` —
   * это «для всех участников канала», и гость участник не меньше прочих. Переопределения на саму
   * роль «Гости» работают поверх — через `roleIds` ниже.
   */
  const guestsRole = serverRoles.find((r) => r.isGuests) ?? null;
  const baseRole = isGuest && guestsRole ? guestsRole : everyone;

  const assigned = new Set(p.assignedRoleIds);

  const effectiveRoles = serverRoles.filter((r) => r.id === baseRole?.id || assigned.has(r.id));
  // ⚠️ `roleIds` отдаём только по СУЩЕСТВУЮЩИМ ролям: он уходит в `applyOverwrites`, а оверрайды на
  // роль хранятся без FK, поэтому висячая связь дотянулась бы до чужого `allow`. Сейчас `member_roles`
  // каскадно чистится при удалении роли, так что вход и так чистый, — но инвариант не должен зависеть
  // от каскада в соседней таблице.
  for (const id of assigned) if (!serverRoles.some((r) => r.id === id)) assigned.delete(id);

  let serverPermissions = memberBasePermissions(effectiveRoles, isBot);
  if (isOwner) serverPermissions = ALL_PERMISSIONS;
  // Держатель получает права раньше, в getMemberContext. Замок относится ко всем остальным,
  // включая владельца, и действует независимо от набора ролей.
  if (p.economyInstanceOnly) serverPermissions &= ~Permission.MANAGE_ECONOMY;

  // Роль «Гости» едет в `roleIds`, чтобы работали её канальные переопределения (скрыть «Админку»,
  // запретить показ экрана) — ради них она и заведена.
  if (isGuest && guestsRole) assigned.add(guestsRole.id);

  return {
    isOwner,
    ...(isBot ? { isBot } : {}),
    roleIds: [...assigned],
    roles: effectiveRoles.map(({ id, isEveryone, permissions, position }) => ({ id, isEveryone, permissions, position })),
    everyoneRoleId: everyone?.id ?? null,
    serverPermissions,
  };
}

/**
 * A member's authority level for the role hierarchy: the highest `position` among their roles
 * (owner / ADMINISTRATOR rank above everyone). You may only manage roles/members strictly below this.
 */
export function highestPosition(ctx: MemberContext): number {
  if (ctx.isOwner || isAdmin(ctx.serverPermissions)) return Number.POSITIVE_INFINITY;
  return ctx.roles.reduce((max, r) => Math.max(max, r.position), 0);
}

/** Serializes role, assignment and server bot writes before they read the actor's permissions. */
export async function lockServerRoleChanges(tx: Pick<typeof db, 'select'>, serverId: string) {
  const [server] = await tx.select({ id: servers.id }).from(servers).where(eq(servers.id, serverId)).for('no key update');
  return server;
}

/** Effective permissions for a member within a specific channel (applies overwrites). */
export async function getChannelPermissions(
  channelId: string,
  userId: string,
  query: Pick<typeof db, 'select'> = db,
): Promise<{ serverId: string; permissions: bigint } | null> {
  const [channel] = await query.select().from(channels).where(eq(channels.id, channelId)).limit(1);
  if (!channel) return null;

  const ctx = await getMemberContext(channel.serverId, userId, query);
  if (!ctx) return null;

  if (ctx.isOwner || isAdmin(ctx.serverPermissions)) {
    return { serverId: channel.serverId, permissions: ctx.serverPermissions };
  }

  // Layered: CATEGORY overwrites are the inherited base for every channel in the category; the channel's
  // own overwrites then override them (e.g. a channel marked private wins over a category-wide grant).
  const [catOws, chanOws] = await loadChannelOverwrites(channel, query);
  const permissions = resolveLayered(ctx, userId, catOws, chanOws);
  return { serverId: channel.serverId, permissions };
}

export async function inspectChannelAccess(channelId: string, serverId: string, userId: string) {
  const [channel] = await db.select().from(channels)
    .where(and(eq(channels.id, channelId), eq(channels.serverId, serverId))).limit(1);
  if (!channel) return null;

  // The virtual super-admin context alone does not make someone a roster entry.
  const [member] = await db.select({ state: serverMembers.state }).from(serverMembers)
    .where(and(eq(serverMembers.serverId, serverId), eq(serverMembers.userId, userId))).limit(1);
  if (!member) return null;
  const ctx = member.state === 'active' ? await getMemberContext(serverId, userId) : null;
  const [catOws, chanOws] = await loadChannelOverwrites(channel);
  return describeChannelAccess(channel.type, ctx, userId, catOws, chanOws);
}

function loadChannelOverwrites(channel: { id: string; categoryId: string | null }, query: Pick<typeof db, 'select'> = db) {
  return Promise.all([
    channel.categoryId
      ? query.select().from(categoryOverwrites).where(eq(categoryOverwrites.categoryId, channel.categoryId))
      : Promise.resolve([] as OverwriteRow[]),
    query.select().from(channelOverwrites).where(eq(channelOverwrites.channelId, channel.id)),
  ]);
}

/** Формула наложения — в `audienceRules.ts`; здесь только переупаковка контекста в subject. */
function resolveLayered(ctx: MemberContext, userId: string, catOws: OverwriteRow[], chanOws: OverwriteRow[]): bigint {
  const subject = { userId, roleIds: ctx.roleIds, everyoneRoleId: ctx.everyoneRoleId, isBot: ctx.isBot };
  return resolveLayeredPure(ctx.serverPermissions, subject, catOws, chanOws);
}

/**
 * Каналы, по которым можно искать сообщения: человек их видит И может читать историю. ОДНА проверка для поиска по серверу
 * (`GET /servers/:id/search`) и по всем серверам (`GET /search/servers`, `srvsearch1`) — свои упрощённые права в поиске запрещены.
 */
export function searchableChannelIds(perms: ReadonlyMap<string, bigint>): string[] {
  return [...perms.entries()]
    .filter(([, p]) => has(p, Permission.VIEW_CHANNEL) && has(p, Permission.READ_HISTORY))
    .map(([cid]) => cid);
}

/** Effective permissions for EVERY channel of a server for one member (single batched pass). */
export async function getServerChannelPermissions(serverId: string, userId: string): Promise<Map<string, bigint> | null> {
  const ctx = await getMemberContext(serverId, userId);
  if (!ctx) return null;

  const chans = await db.select().from(channels).where(eq(channels.serverId, serverId));
  if (ctx.isOwner || isAdmin(ctx.serverPermissions)) {
    return new Map(chans.map((c) => [c.id, ctx.serverPermissions]));
  }

  const chanIds = chans.map((c) => c.id);
  const catIds = [...new Set(chans.map((c) => c.categoryId).filter((x): x is string => !!x))];
  const [chanOws, catOws] = await Promise.all([
    chanIds.length
      ? db.select().from(channelOverwrites).where(inArray(channelOverwrites.channelId, chanIds))
      : Promise.resolve([] as (typeof channelOverwrites.$inferSelect)[]),
    catIds.length
      ? db.select().from(categoryOverwrites).where(inArray(categoryOverwrites.categoryId, catIds))
      : Promise.resolve([] as (typeof categoryOverwrites.$inferSelect)[]),
  ]);

  const byChan = new Map<string, OverwriteRow[]>();
  for (const o of chanOws) {
    const arr = byChan.get(o.channelId);
    if (arr) arr.push(o);
    else byChan.set(o.channelId, [o]);
  }
  const byCat = new Map<string, OverwriteRow[]>();
  for (const o of catOws) {
    const arr = byCat.get(o.categoryId);
    if (arr) arr.push(o);
    else byCat.set(o.categoryId, [o]);
  }

  // Layered per channel: category overwrites (inherited base) then channel overwrites (override).
  const out = new Map<string, bigint>();
  for (const c of chans) {
    const catRows = c.categoryId ? byCat.get(c.categoryId) ?? [] : [];
    const chanRows = byChan.get(c.id) ?? [];
    out.set(c.id, resolveLayered(ctx, userId, catRows, chanRows));
  }
  return out;
}

/** Канал в разборе прав по всему списку серверов (`getChannelPermissionsForServers`). */
export interface ServerChannelRow {
  id: string;
  serverId: string;
  categoryId: string | null;
  name: string;
  type: string;
}

/**
 * Права человека на КАЖДЫЙ канал КАЖДОГО из серверов списка — за постоянное число запросов, а не по запросу на сервер
 * (12.10, #218: счётчики и последнее сообщение в `GET /servers`, сводка `GET /unread`). Правило то же, что у
 * `getMemberContext` + `getServerChannelPermissions`: супер-админ — виртуальный владелец любого сервера; членства нет
 * или оно закрыто держателем (`state <> 'active'`) — сервера в ответе нет; владелец и ADMINISTRATOR используют серверные права;
 * остальным — переопределения категории, поверх них канала (`resolveLayered`).
 */
export async function getChannelPermissionsForServers(
  userId: string,
  serverIds: readonly string[],
): Promise<Map<string, { ctx: MemberContext; channels: ServerChannelRow[]; perms: Map<string, bigint> }>> {
  const out = new Map<string, { ctx: MemberContext; channels: ServerChannelRow[]; perms: Map<string, bigint> }>();
  const ids = [...new Set(serverIds)];
  if (!ids.length) return out;
  const chanCols = { id: channels.id, serverId: channels.serverId, categoryId: channels.categoryId, name: channels.name, type: channels.type };

  const ctxs = new Map<string, MemberContext>();
  if (isSuperAdmin(asUserId(userId))) {
    for (const sid of ids) {
      ctxs.set(sid, { isOwner: true, roleIds: [], roles: [], everyoneRoleId: null, serverPermissions: ALL_PERMISSIONS });
    }
  } else {
    const [members, srvRows, roleRows, mrRows] = await Promise.all([
      db
        .select({ serverId: serverMembers.serverId, state: serverMembers.state, homeInstanceId: users.homeInstanceId, isBot: users.bot })
        .from(serverMembers)
        .innerJoin(users, eq(serverMembers.userId, users.id))
        .where(and(eq(serverMembers.userId, userId), inArray(serverMembers.serverId, ids))),
      db.select({ id: servers.id, ownerId: servers.ownerId, economyInstanceOnly: servers.economyInstanceOnly })
        .from(servers).where(inArray(servers.id, ids)),
      db.select().from(roles).where(inArray(roles.serverId, ids)),
      db
        .select({ serverId: memberRoles.serverId, roleId: memberRoles.roleId })
        .from(memberRoles)
        .where(and(eq(memberRoles.userId, userId), inArray(memberRoles.serverId, ids))),
    ]);
    const serverInfo = new Map(srvRows.map((r) => [r.id, r]));
    for (const m of members) {
      if (m.state !== 'active') continue;
      ctxs.set(
        m.serverId,
        memberContextFrom({
          userId,
          ownerId: serverInfo.get(m.serverId)?.ownerId ?? null,
          economyInstanceOnly: serverInfo.get(m.serverId)?.economyInstanceOnly ?? false,
          isGuest: m.homeInstanceId !== null,
          isBot: m.isBot,
          serverRoles: roleRows.filter((r) => r.serverId === m.serverId),
          assignedRoleIds: mrRows.filter((r) => r.serverId === m.serverId).map((r) => r.roleId),
        }),
      );
    }
  }
  if (!ctxs.size) return out;

  const chans: ServerChannelRow[] = await db.select(chanCols).from(channels).where(inArray(channels.serverId, [...ctxs.keys()]));
  // Переопределения нужны только тем, у кого нет «всех прав» на сервере.
  const layered = chans.filter((c) => {
    const ctx = ctxs.get(c.serverId)!;
    return !(ctx.isOwner || isAdmin(ctx.serverPermissions));
  });
  const chanIds = layered.map((c) => c.id);
  const catIds = [...new Set(layered.map((c) => c.categoryId).filter((x): x is string => !!x))];
  const [chanOws, catOws] = await Promise.all([
    chanIds.length
      ? db.select().from(channelOverwrites).where(inArray(channelOverwrites.channelId, chanIds))
      : Promise.resolve([] as (typeof channelOverwrites.$inferSelect)[]),
    catIds.length
      ? db.select().from(categoryOverwrites).where(inArray(categoryOverwrites.categoryId, catIds))
      : Promise.resolve([] as (typeof categoryOverwrites.$inferSelect)[]),
  ]);
  const byChan = new Map<string, OverwriteRow[]>();
  for (const o of chanOws) byChan.set(o.channelId, [...(byChan.get(o.channelId) ?? []), o]);
  const byCat = new Map<string, OverwriteRow[]>();
  for (const o of catOws) byCat.set(o.categoryId, [...(byCat.get(o.categoryId) ?? []), o]);

  for (const [sid, ctx] of ctxs) out.set(sid, { ctx, channels: [], perms: new Map() });
  for (const c of chans) {
    const entry = out.get(c.serverId)!;
    const ctx = entry.ctx;
    entry.channels.push(c);
    entry.perms.set(
      c.id,
      ctx.isOwner || isAdmin(ctx.serverPermissions)
        ? ctx.serverPermissions
        : resolveLayered(ctx, userId, c.categoryId ? byCat.get(c.categoryId) ?? [] : [], byChan.get(c.id) ?? []),
    );
  }
  return out;
}

/**
 * The set of channel ids that the @everyone role can VIEW — i.e. the PUBLIC channels. A channel not in
 * this set is "private" (restricted access) and the client shows a lock badge. Layered like everything
 * else: @everyone base perms → category's @everyone overwrite (inherited) → channel's @everyone overwrite
 * (override) — so a channel marked private (channel-level deny VIEW) reads as private even if its category
 * grants VIEW, and a channel can re-open VIEW that its category denied.
 */
export async function getEveryoneViewableChannels(serverId: string): Promise<Set<string>> {
  const serverRoles = await db.select().from(roles).where(eq(roles.serverId, serverId));
  const chans = await db.select().from(channels).where(eq(channels.serverId, serverId));
  const everyone = serverRoles.find((r) => r.isEveryone);
  if (!everyone) return new Set(chans.map((c) => c.id)); // no @everyone role — treat all as public

  const everyoneBase = basePermissions([{ permissions: permsFromString(everyone.permissions) }]);
  const chanIds = chans.map((c) => c.id);
  const catIds = [...new Set(chans.map((c) => c.categoryId).filter((x): x is string => !!x))];
  const [chanOws, catOws] = await Promise.all([
    chanIds.length
      ? db.select().from(channelOverwrites).where(inArray(channelOverwrites.channelId, chanIds))
      : Promise.resolve([] as (typeof channelOverwrites.$inferSelect)[]),
    catIds.length
      ? db.select().from(categoryOverwrites).where(inArray(categoryOverwrites.categoryId, catIds))
      : Promise.resolve([] as (typeof categoryOverwrites.$inferSelect)[]),
  ]);

  const everyoneOw = (rows: { targetType: string; targetId: string; allow: string; deny: string }[]) =>
    rows.find((o) => o.targetType === 'role' && o.targetId === everyone.id);

  const view = new Set<string>();
  for (const c of chans) {
    const catOw = c.categoryId ? everyoneOw(catOws.filter((o) => o.categoryId === c.categoryId)) : undefined;
    const chanOw = everyoneOw(chanOws.filter((o) => o.channelId === c.id));
    let perms = resolveChannelPermissions(everyoneBase, { everyone: catOw ? toOverwrite(catOw) : undefined });
    perms = resolveChannelPermissions(perms, { everyone: chanOw ? toOverwrite(chanOw) : undefined });
    if (has(perms, Permission.VIEW_CHANNEL)) view.add(c.id);
  }
  return view;
}

/**
 * Кому МОЖНО отдавать события этого канала: id участников с правом `VIEW_CHANNEL` (#91).
 *
 * Считается по факту, одним батчем на событие — не по кэшу у соединения. Запросы мелкие и все по
 * индексам; на фоне записи самого сообщения в базу это незаметно, зато нет ни кэша, который надо
 * инвалидировать, ни окна между сменой прав и рассылкой.
 *
 * ⚠️ Супер-админ включается всегда: он виртуальный участник любого сервера (см. `getMemberContext`),
 * и без этого он молча перестал бы получать события там, где формально не состоит.
 * ⚠️ Для `channel.delete` аудиторию надо взять ДО удаления строки — после неё считать уже не по чему.
 */
export async function getChannelAudience(
  channelId: string,
): Promise<{ serverId: string; userIds: string[]; forceMuted?: boolean } | null> {
  const [channel] = await db.select().from(channels).where(eq(channels.id, channelId)).limit(1);
  if (!channel) return null;
  // ⚠️ `serverId` берём ИЗ КАНАЛА, а не от вызывающего: иначе, назвав чужой канал вместе со своим
  // сервером, можно было бы посчитать аудиторию не тем составом.
  const serverId = channel.serverId;

  const [server, memberRows, serverRoles, memberRoleRows, chanOws] = await Promise.all([
    db.select({ ownerId: servers.ownerId }).from(servers).where(eq(servers.id, serverId)).limit(1),
    /**
     * 🔴 Только ДЕЙСТВУЮЩИЕ членства и с признаком гостя (аудит 19.09, F-03). Строка членства гостя
     * переживает закрытие сервера для федерации (`closed_by_host`) и запрет (`removed`) — так
     * задумано, чтобы возврат был без потерь, — но в аудиторию такой человек входить не должен:
     * `getMemberContext` отвечает про него «не участник», и рассылка обязана отвечать так же.
     */
    db
      .select({ userId: serverMembers.userId, homeInstanceId: users.homeInstanceId, isBot: users.bot })
      .from(serverMembers)
      .innerJoin(users, eq(serverMembers.userId, users.id))
      .where(and(eq(serverMembers.serverId, serverId), eq(serverMembers.state, 'active'))),
    db.select().from(roles).where(eq(roles.serverId, serverId)),
    db
      .select({ userId: memberRoles.userId, roleId: memberRoles.roleId })
      .from(memberRoles)
      .where(eq(memberRoles.serverId, serverId)),
    db.select().from(channelOverwrites).where(eq(channelOverwrites.channelId, channelId)),
  ]);
  const catOws = channel.categoryId
    ? await db.select().from(categoryOverwrites).where(eq(categoryOverwrites.categoryId, channel.categoryId))
    : [];

  const ownerId = server[0]?.ownerId ?? null;
  const rolesByUser = new Map<string, string[]>();
  for (const r of memberRoleRows) {
    const arr = rolesByUser.get(r.userId);
    if (arr) arr.push(r.roleId);
    else rolesByUser.set(r.userId, [r.roleId]);
  }

  // Супер-админ — ровно один человек, id привязан при старте (#140); логин из env не спрашиваем.
  const superId = superAdminId();

  const members: AudienceMember[] = memberRows.map((m) => ({
    userId: m.userId,
    roleIds: rolesByUser.get(m.userId) ?? [],
    privileged: m.userId === ownerId || m.userId === superId,
    isGuest: m.homeInstanceId !== null,
    isBot: m.isBot,
  }));

  // Супер-админ, НЕ состоящий в сервере, участником не числится, но подписаться на него может —
  // добавляем отдельно, иначе он молча перестанет получать события.
  if (superId && !memberRows.some((m) => m.userId === superId)) {
    members.push({ userId: superId, roleIds: [], privileged: true });
  }

  const userIds = channelAudience({
    members,
    roles: serverRoles,
    everyoneRoleId: serverRoles.find((r) => r.isEveryone)?.id ?? null,
    guestsRoleId: serverRoles.find((r) => r.isGuests)?.id ?? null,
    categoryOverwrites: catOws,
    channelOverwrites: chanOws,
  });
  return { serverId, userIds, ...(channel.type === 'text' ? { forceMuted: channel.forceMuted } : {}) };
}

/** Voice channel ids (across all the user's servers) the user can VIEW — used to filter presence. */
export async function getVisibleVoiceChannelIds(userId: string): Promise<string[]> {
  // Super-admin oversees every server (mirrors getMemberContext's bypass): return ALL voice
  // channels so presence (who-is-in-voice) shows up even in servers they aren't a member of.
  // Without this, voice-visibility is built only from serverMembers, so an un-joined super-admin
  // sees the channel but never who's sitting in it.
  if (isSuperAdmin(asUserId(userId))) {
    const all = await db.select({ id: channels.id }).from(channels).where(eq(channels.type, 'voice'));
    return all.map((c) => c.id);
  }

  const memberships = await db
    .select({ serverId: serverMembers.serverId })
    .from(serverMembers)
    .where(eq(serverMembers.userId, userId));

  const visible: string[] = [];
  for (const { serverId } of memberships) {
    const perms = await getServerChannelPermissions(serverId, userId);
    if (!perms) continue;
    const voice = await db
      .select({ id: channels.id })
      .from(channels)
      .where(and(eq(channels.serverId, serverId), eq(channels.type, 'voice')));
    for (const c of voice) {
      if (has(perms.get(c.id) ?? 0n, Permission.VIEW_CHANNEL)) visible.push(c.id);
    }
  }
  return visible;
}
