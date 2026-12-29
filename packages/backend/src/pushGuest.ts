/** Прямая доставка Android на гостевом хосте (#296). Дом может быть недоступен. */
import { FED_MEMBERSHIP_STATES } from '@gusvoice/shared';
import { and, eq, gt, inArray, isNotNull, isNull, like, or, sql } from 'drizzle-orm';
import { db } from './db/index.js';
import {
  bans, federationLinks, instanceBans, pushDevices, serverFederationExclusions, serverMembers, servers, users,
} from './db/schema.js';
import { env } from './env.js';
import { federation } from './federation/instance.js';
import { readInstanceMeta } from './federation/instanceMeta.js';
import { encryptWebPush, validWebPushKeys } from './pushCrypto.js';

type Guest = { gen: number; homeGen: number };
type Device = typeof pushDevices.$inferSelect;

/** При регистрации нужен хотя бы один доступный сервер, при доставке — именно сервер упоминания. */
function eligibleGuests(ids: string[], serverId?: string) {
  return db.select({ id: users.id, gen: users.tokenGeneration, homeGen: users.homeGen })
    .from(users)
    .innerJoin(federationLinks, eq(federationLinks.instanceId, users.homeInstanceId))
    .innerJoin(serverMembers, eq(serverMembers.userId, users.id))
    .innerJoin(servers, eq(servers.id, serverMembers.serverId))
    .leftJoin(serverFederationExclusions, and(
      eq(serverFederationExclusions.serverId, servers.id),
      eq(serverFederationExclusions.instanceId, users.homeInstanceId),
    ))
    .leftJoin(bans, and(eq(bans.userId, users.id), eq(bans.serverId, servers.id)))
    .leftJoin(instanceBans, and(
      eq(instanceBans.homeInstanceId, users.homeInstanceId), eq(instanceBans.homeUserId, users.homeUserId),
      isNull(instanceBans.removedAt), or(isNull(instanceBans.expiresAt), gt(instanceBans.expiresAt, sql`now()`)),
    ))
    .where(and(
      inArray(users.id, ids), isNull(users.deletedAt), eq(users.bot, false), isNotNull(users.homeUserId),
      eq(federationLinks.state, 'active'), eq(serverMembers.state, FED_MEMBERSHIP_STATES.active),
      serverId ? eq(servers.id, serverId) : undefined, eq(servers.federatedAccess, true),
      isNull(serverFederationExclusions.instanceId), isNull(bans.userId), isNull(instanceBans.homeUserId),
    ));
}

async function currentHost() {
  const host = env.federation.enabled && federation.identity()?.instanceId;
  return host && !(await readInstanceMeta()).paused ? host : null;
}

// caps — text. Обычная регистрация пропускает только read1 и reply1. Этот формат создаёт лишь хост.
// Ротация личности хоста, отзыв сессии на хосте или у дома требуют новой регистрации.
function marker(guest: Guest, host: string, exp: number) {
  return ['guest1', exp, guest.gen, guest.homeGen, host].join(',');
}

export async function guestPushGrant(
  userId: string,
  session: { gen?: number; exp?: number; deviceUntil?: number },
): Promise<string | null> {
  const { gen, exp, deviceUntil } = session;
  if (!Number.isSafeInteger(gen) || !exp || !Number.isSafeInteger(exp) ||
      (deviceUntil !== undefined && !Number.isSafeInteger(deviceUntil))) return null;
  const until = Math.min(exp, deviceUntil ?? exp);
  const host = await currentHost();
  if (!host) return null;
  const [guest] = await eligibleGuests([userId]).limit(1);
  if (!guest || guest.gen !== gen || until <= Math.floor(Date.now() / 1000)) return null;
  return marker(guest, host, until);
}

/** Безопасный набор полей задаётся здесь, до шифрования. Ни текста, ни автора, ни данных дома. */
export async function sendGuestMentions(
  ids: string[],
  place: { serverId: string; channelId: string },
  quiet: ReadonlySet<string>,
  silent: boolean | undefined,
  post: (device: Device, body: Buffer, ttl: number) => Promise<void>,
): Promise<void> {
  const instanceId = await currentHost();
  if (!instanceId) return;
  const guests = eligibleGuests(ids, place.serverId).as('eligible');
  const devices = await db.select({ device: pushDevices, gen: guests.gen, homeGen: guests.homeGen })
    .from(pushDevices)
    .innerJoin(guests, eq(guests.id, pushDevices.userId))
    .where(and(eq(pushDevices.platform, 'android'), like(pushDevices.caps, 'guest1,%')));
  if (!devices.length) return;
  // Видимость конкретного канала проверена в push.ts до разделения путей доставки.
  await Promise.allSettled(devices.map(async row => {
    const { device } = row;
    const { userId, deviceId, p256dh, auth, caps } = device;
    if (!caps || !/^[a-f0-9]{32}$/.test(deviceId) || !p256dh || !auth) return;
    const until = Number(caps.split(',')[1]);
    const ttl = until - Math.floor(Date.now() / 1000);
    if (!Number.isSafeInteger(until) || ttl <= 0 || caps !== marker(row, instanceId, until)) return;
    const keys = { p256dh, auth };
    if (!validWebPushKeys(keys)) return;
    const plain = JSON.stringify({
      type: 'mention', deviceId, instanceId, serverId: place.serverId, channelId: place.channelId,
      ...(silent || quiet.has(userId) ? { silent: true } : {}),
    });
    // Отказ шифрования изолирован на это устройство. В открытом виде отправлять нечего.
    const wire = Buffer.concat([Buffer.from('GVG1' + deviceId, 'ascii'), encryptWebPush(Buffer.from(plain), keys)]);
    await post(device, wire, ttl);
  }));
}
