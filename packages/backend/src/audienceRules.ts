import {
  basePermissions,
  has,
  isAdmin,
  type Overwrite,
  Permission,
  permsFromString,
  resolveChannelPermissions,
} from '@gusvoice/shared';

/**
 * Чистое ядро прав на канал — БЕЗ базы: наложение оверрайдов и вычисление АУДИТОРИИ канала.
 *
 * Вынесено 2026-07-27 в рамках #91. Здесь считается, кто именно имеет право видеть канал, а значит
 * кому можно отдавать события этого канала по сокету. До этого рассылка шла всем подписчикам
 * сервера без единой проверки, и тело сообщения из приватного канала уезжало тем, кому он закрыт.
 *
 * ⚠️ `permissions.ts` пользуется ЭТИМИ ЖЕ функциями (`applyOverwrites`/`resolveLayered`), а не своими
 * копиями. Иначе получилось бы две реализации одной формулы прав, обязанные совпадать до бита, —
 * ровно тот класс расхождений, на котором проект уже обжигался.
 */

export type OverwriteRow = { targetType: string; targetId: string; allow: string; deny: string };

function permissionsForMember(permissions: bigint, isBot = false): bigint {
  return isBot ? permissions & ~Permission.ADMINISTRATOR : permissions;
}

/** Для бота убираем ADMINISTRATOR и доступ к монетам, ранее полученный только людьми через этот бит. */
export function memberBasePermissions(
  roles: readonly { permissions: string; economyForHumansOnly?: boolean }[],
  isBot = false,
): bigint {
  return basePermissions(roles.map((role) => {
    const permissions = permissionsForMember(permsFromString(role.permissions), isBot);
    return { permissions: isBot && role.economyForHumansOnly ? permissions & ~Permission.MANAGE_ECONOMY : permissions };
  }));
}

/** Кому считаем: его роли и id роли @everyone на сервере. */
export interface PermissionSubject {
  userId: string;
  roleIds: string[];
  everyoneRoleId: string | null;
  isBot?: boolean;
}

export function toOverwrite(row: { allow: string; deny: string }): Overwrite {
  return { allow: permsFromString(row.allow), deny: permsFromString(row.deny) };
}

/** Apply ONE source's overwrites (everyone → roles → member) on top of `base` for this subject. */
export function applyOverwrites(base: bigint, subject: PermissionSubject, ows: OverwriteRow[]): bigint {
  const everyoneOw = subject.everyoneRoleId
    ? ows.find((o) => o.targetType === 'role' && o.targetId === subject.everyoneRoleId)
    : undefined;
  const roleOws = ows.filter((o) => o.targetType === 'role' && subject.roleIds.includes(o.targetId));
  const memberOw = ows.find((o) => o.targetType === 'member' && o.targetId === subject.userId);
  const forSubject = (row: OverwriteRow): Overwrite => {
    const overwrite = toOverwrite(row);
    return { ...overwrite, allow: permissionsForMember(overwrite.allow, subject.isBot) };
  };
  return resolveChannelPermissions(permissionsForMember(base, subject.isBot), {
    everyone: everyoneOw ? forSubject(everyoneOw) : undefined,
    roleOverwrites: roleOws.map(forSubject),
    memberOverwrite: memberOw ? forSubject(memberOw) : undefined,
  });
}

/**
 * Layered channel permissions: server perms → CATEGORY overwrites (inherited by every channel of the
 * category) → CHANNEL overwrites (override the category on conflict). A channel with no own overwrites
 * purely inherits its category; a channel's own deny/allow wins over the category's.
 */
export function resolveLayered(
  serverPermissions: bigint,
  subject: PermissionSubject,
  catOws: OverwriteRow[],
  chanOws: OverwriteRow[],
): bigint {
  return applyOverwrites(applyOverwrites(serverPermissions, subject, catOws), subject, chanOws);
}

export interface AudienceRole {
  id: string;
  isEveryone: boolean;
  /** Десятичный битфилд, как он лежит в базе. */
  permissions: string;
  economyForHumansOnly?: boolean;
}

/**
 * В локальных строках null обозначает собственный инстанс. У исходного сервера origin тоже null.
 * После переноса сервера на другой узел обе величины кодируются в ОДНОЙ системе координат.
 * Адрес запроса, активная сессия и текущий обработчик в сравнении не участвуют.
 */
export function isExternalMember(accountHome: string | null, serverOrigin: string | null): boolean {
  return accountHome !== serverOrigin;
}

/**
 * HTTP, сокеты, поиск, голос и уведомления используют одну базу. Отсутствие системной
 * роли — живая @everyone. При включённых отдельных правилах @everyone сохраняет только
 * общий слой переопределений в каналах. Удалённые роли не дают ни битов, ни оставшихся
 * в канале allow. Если старая версия записала ручную привязку системной роли, её прежнее
 * действие сохраняется, а смену базы блокирует проверка в externalPolicy.
 */
export function effectiveMemberRoles<T extends AudienceRole>(
  roles: readonly T[], assignedIds: Iterable<string>, external: boolean, externalRoleId?: string | null,
): T[] {
  const assigned = new Set(assignedIds);
  const separate = external && !!externalRoleId && roles.some((r) => r.id === externalRoleId);
  return roles.filter((role) => assigned.has(role.id) || (separate ? role.id === externalRoleId : role.isEveryone));
}

export interface AudienceMember {
  userId: string;
  roleIds: string[];
  /** Владелец сервера или супер-админ — видит всё, оверрайды не применяются. */
  privileged: boolean;
  /** Дом учётки отличается от инстанса происхождения сервера. */
  isGuest?: boolean;
  isBot?: boolean;
}

/**
 * Кто имеет право ВИДЕТЬ канал — то есть кому можно отдавать его события.
 *
 * Считается по факту, на момент публикации, а не по кэшу у соединения: кэш пришлось бы
 * инвалидировать при каждом изменении прав, и любой пропущенный путь давал бы утечку до истечения
 * TTL. Так делают Zulip и Synapse; Mattermost же от кэша с таймаутом отказался в пользу явной
 * инвалидации, а Rocket.Chat, который проверяет только при подписке, — самое слабое звено из
 * рассмотренных.
 *
 * ⚠️ Ошибка в СТОРОНУ ЛИШНЕГО получателя = утечка. Ошибка в сторону недостающего = человек не увидит
 * событие в реальном времени, и следующий bootstrap это исправит. Поэтому при сомнении не включаем.
 */
export function channelAudience(p: {
  members: AudienceMember[];
  roles: AudienceRole[];
  everyoneRoleId: string | null;
  /** Совместимое поле для отдельной базы. null — общая @everyone. */
  guestsRoleId?: string | null;
  categoryOverwrites: OverwriteRow[];
  channelOverwrites: OverwriteRow[];
}): string[] {
  const out: string[] = [];

  for (const m of p.members) {
    if (m.privileged && !m.isBot) {
      out.push(m.userId);
      continue;
    }
    const live = effectiveMemberRoles(p.roles, m.roleIds, !!m.isGuest, p.guestsRoleId);
    const liveRoleIds = live.filter((r) => !r.isEveryone).map((r) => r.id);
    const base = memberBasePermissions(live, m.isBot);
    if (isAdmin(base)) {
      out.push(m.userId);
      continue;
    }
    const subject: PermissionSubject = { userId: m.userId, roleIds: liveRoleIds, everyoneRoleId: p.everyoneRoleId, isBot: m.isBot };
    const perms = resolveLayered(base, subject, p.categoryOverwrites, p.channelOverwrites);
    if (has(perms, Permission.VIEW_CHANNEL)) out.push(m.userId);
  }
  return out;
}
