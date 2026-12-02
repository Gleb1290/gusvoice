import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { has, Permission } from '@gusvoice/shared';
import { and, count, desc, eq, gt, inArray, isNull, lte, sql, type SQL } from 'drizzle-orm';
import { db } from './db/index.js';
import { channels, servers, users, voiceGuestInvites, voiceGuestSessions } from './db/schema.js';
import { getChannelPermissions } from './permissions.js';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type VoiceChannel = typeof channels.$inferSelect;
type Invite = typeof voiceGuestInvites.$inferSelect;
export type VoiceGuestMode = Invite['mode'];
export type VoiceGuestPolicy = { enabled: boolean; mode: VoiceGuestMode };
export interface VoiceGuestSession {
  id: string;
  channelId: string;
  serverName: string;
  channelName: string;
  nickname: string;
  mode: VoiceGuestMode;
  expiresAt: Date;
}

const INVITE_LIFETIME_MS = 4 * 60 * 60 * 1000;
const MAX_INVITES_PER_CHANNEL = 20;
const CREDENTIAL_FORMAT = /^[A-Za-z0-9_-]{43}$/;
const newCredential = () => randomBytes(32).toString('base64url');
const digest = (credential: string) => createHash('sha256').update(credential).digest('hex');

// The browser keeps the random retry key until it has received the token. The nonce is generated
// here and stays in the DB. Together they reproduce the same opaque token without storing it.
const sessionTokenFor = (retryKey: string, nonce: string) =>
  createHmac('sha256', retryKey).update('gusvoice:voice-guest-session:').update(nonce).digest('base64url');

export class VoiceGuestError extends Error {
  constructor(readonly statusCode: number, message: string) {
    super(message);
  }
}

function missingInvite(): never {
  throw new VoiceGuestError(404, 'voice guest invite unavailable');
}

function isTransactionConflict(error: unknown): boolean {
  for (let reason = error; reason instanceof Error; reason = reason.cause) {
    const code = (reason as Error & { code?: string }).code;
    if (code === '40001' || code === '40P01') return true;
  }
  return false;
}

// Each mutation locks its channel. A serializable snapshot also covers the issuer's roles,
// membership and overwrites. Retry transactions that PostgreSQL aborts due to concurrent changes.
async function change<T>(operation: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.transaction(operation, { isolationLevel: 'serializable' });
    } catch (error) {
      if (!isTransactionConflict(error)) throw error;
      if (attempt === 3) throw new VoiceGuestError(503, 'voice guest state is busy');
    }
  }
}

function read<T>(operation: (tx: Tx) => Promise<T>) {
  return db.transaction(operation, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}

async function localPermissions(tx: Tx, channelId: string, userId: string) {
  const [local] = await tx.select({ id: users.id }).from(users).where(and(
    eq(users.id, userId), isNull(users.homeInstanceId), isNull(users.deletedAt), eq(users.bot, false),
  ));
  return local ? getChannelPermissions(channelId, userId, tx) : null;
}

function canIssue(perms: bigint, mode: VoiceGuestMode) {
  return has(perms, Permission.VIEW_CHANNEL) && has(perms, Permission.CONNECT) &&
    has(perms, Permission.CREATE_INVITE) && (mode === 'listen' || has(perms, Permission.SPEAK));
}

function policyAllows(channel: VoiceChannel, mode: VoiceGuestMode) {
  return channel.type === 'voice' && channel.voiceGuestsEnabled &&
    (mode === 'listen' || channel.voiceGuestsMode === 'speak');
}

async function voiceChannel(tx: Tx, channelId: string, lock = false) {
  const query = tx.select().from(channels).where(and(eq(channels.id, channelId), eq(channels.type, 'voice')));
  const [channel] = await (lock ? query.for('no key update') : query);
  return channel;
}

async function authorizedChannel(tx: Tx, channelId: string, actorId: string, mode?: VoiceGuestMode, lock = true) {
  const channel = await voiceChannel(tx, channelId, lock);
  const access = channel && await localPermissions(tx, channelId, actorId);
  if (!access || !has(access.permissions, Permission.VIEW_CHANNEL)) {
    throw new VoiceGuestError(404, 'voice channel not found');
  }
  const allowed = mode ? canIssue(access.permissions, mode) : has(access.permissions, Permission.MANAGE_CHANNELS);
  if (!allowed) throw new VoiceGuestError(403, 'forbidden');
  return channel;
}

function policyOf(channel: VoiceChannel): VoiceGuestPolicy {
  return { enabled: channel.voiceGuestsEnabled, mode: channel.voiceGuestsMode };
}

export function getVoiceGuestPolicy(channelId: string, actorId: string) {
  return read(async (tx) => policyOf(await authorizedChannel(tx, channelId, actorId, undefined, false)));
}

export function setVoiceGuestPolicy(channelId: string, actorId: string, policy: VoiceGuestPolicy) {
  return change(async (tx) => {
    const channel = await authorizedChannel(tx, channelId, actorId);
    await tx.update(channels)
      .set({ voiceGuestsEnabled: policy.enabled, voiceGuestsMode: policy.mode })
      .where(eq(channels.id, channelId));
    if (!policy.enabled || (channel.voiceGuestsMode === 'speak' && policy.mode === 'listen')) {
      const now = new Date();
      const filter = and(
        eq(voiceGuestInvites.channelId, channelId),
        policy.enabled ? eq(voiceGuestInvites.mode, 'speak') : undefined,
      );
      await tx.update(voiceGuestInvites).set({ closedAt: now }).where(and(filter, isNull(voiceGuestInvites.closedAt)));
      const ids = tx.select({ id: voiceGuestInvites.id }).from(voiceGuestInvites).where(filter);
      await tx.update(voiceGuestSessions).set({ revokedAt: now })
        .where(and(inArray(voiceGuestSessions.inviteId, ids), isNull(voiceGuestSessions.revokedAt)));
    }
    return policy;
  });
}

export function issueVoiceGuestInvite(channelId: string, actorId: string, mode: VoiceGuestMode) {
  return change(async (tx) => {
    const channel = await authorizedChannel(tx, channelId, actorId, mode);
    if (!policyAllows(channel, mode)) throw new VoiceGuestError(409, 'voice guest policy does not allow this mode');

    const now = new Date();
    const forChannel = eq(voiceGuestInvites.channelId, channelId);
    await tx.delete(voiceGuestInvites).where(and(forChannel, lte(voiceGuestInvites.expiresAt, now)));
    const [total] = await tx.select({ count: count() }).from(voiceGuestInvites).where(forChannel);
    if (total.count >= MAX_INVITES_PER_CHANNEL) {
      throw new VoiceGuestError(409, 'voice guest invite limit reached');
    }
    const code = newCredential();
    const expiresAt = new Date(now.getTime() + INVITE_LIFETIME_MS);
    await tx.insert(voiceGuestInvites).values({
      id: randomUUID(), channelId, issuerId: actorId, codeHash: digest(code), mode, expiresAt,
    });
    return { code, expiresAt: expiresAt.toISOString() };
  });
}

export function listVoiceGuestInvites(channelId: string, actorId: string) {
  return read(async (tx) => {
    await authorizedChannel(tx, channelId, actorId, undefined, false);
    const rows = await tx.select({
      id: voiceGuestInvites.id,
      expiresAt: voiceGuestInvites.expiresAt,
      mode: voiceGuestInvites.mode,
      closedAt: voiceGuestInvites.closedAt,
      guest: { id: voiceGuestSessions.id, nickname: voiceGuestSessions.nickname, revokedAt: voiceGuestSessions.revokedAt },
    }).from(voiceGuestInvites).leftJoin(voiceGuestSessions, eq(voiceGuestSessions.inviteId, voiceGuestInvites.id))
      .where(and(eq(voiceGuestInvites.channelId, channelId), gt(voiceGuestInvites.expiresAt, new Date())))
      .orderBy(desc(voiceGuestInvites.expiresAt), desc(voiceGuestInvites.id));
    return { invites: rows.map(({ id, expiresAt, mode, closedAt, guest }) => ({
      id, expiresAt: expiresAt.toISOString(), mode, closed: closedAt !== null,
      guest: guest && { id: guest.id, nickname: guest.nickname, revoked: guest.revokedAt !== null },
    })) };
  });
}

export function closeVoiceGuestInvite(channelId: string, actorId: string, inviteId: string, terminate: boolean) {
  return change(async (tx) => {
    await authorizedChannel(tx, channelId, actorId);
    const target = and(eq(voiceGuestInvites.id, inviteId), eq(voiceGuestInvites.channelId, channelId));
    const [invite] = terminate
      ? await tx.delete(voiceGuestInvites).where(target).returning({ id: voiceGuestInvites.id })
      : await tx.update(voiceGuestInvites)
        .set({ closedAt: sql`coalesce(${voiceGuestInvites.closedAt}, now())` })
        .where(target).returning({ id: voiceGuestInvites.id });
    if (!invite) missingInvite();
  });
}

export function revokeVoiceGuestSession(channelId: string, actorId: string, sessionId: string) {
  return change(async (tx) => {
    await authorizedChannel(tx, channelId, actorId);
    const ids = tx.select({ id: voiceGuestInvites.id }).from(voiceGuestInvites)
      .where(eq(voiceGuestInvites.channelId, channelId));
    const [session] = await tx.update(voiceGuestSessions)
      .set({ revokedAt: sql`coalesce(${voiceGuestSessions.revokedAt}, now())` })
      .where(and(eq(voiceGuestSessions.id, sessionId), inArray(voiceGuestSessions.inviteId, ids))).returning({ id: voiceGuestSessions.id });
    if (!session) throw new VoiceGuestError(404, 'voice guest session not found');
  });
}

async function issuerStillAllowed(tx: Tx, invite: Invite, channel: VoiceChannel) {
  if (invite.expiresAt.getTime() <= Date.now() || !policyAllows(channel, invite.mode)) return false;
  const access = await localPermissions(tx, channel.id, invite.issuerId);
  return !!access && canIssue(access.permissions, invite.mode) && invite.expiresAt.getTime() > Date.now();
}

export function previewVoiceGuestInvite(code: string) {
  if (!CREDENTIAL_FORMAT.test(code)) missingInvite();
  return read(async (tx) => {
    const [row] = await tx.select({ invite: voiceGuestInvites, channel: channels, serverName: servers.name })
      .from(voiceGuestInvites).innerJoin(channels, eq(channels.id, voiceGuestInvites.channelId))
      .innerJoin(servers, eq(servers.id, channels.serverId)).where(eq(voiceGuestInvites.codeHash, digest(code)));
    if (!row || row.invite.closedAt || !(await issuerStillAllowed(tx, row.invite, row.channel))) missingInvite();
    return {
      serverName: row.serverName, channelName: row.channel.name, mode: row.invite.mode,
      expiresAt: row.invite.expiresAt.toISOString(),
    };
  });
}

export function joinVoiceGuestInvite(code: string, nickname: string, retryKey: string) {
  if (!CREDENTIAL_FORMAT.test(code)) missingInvite();
  return change(async (tx) => {
    const [invite] = await tx.select().from(voiceGuestInvites).where(eq(voiceGuestInvites.codeHash, digest(code)));
    if (!invite) missingInvite();
    const channel = await voiceChannel(tx, invite.channelId, true);
    if (!channel || !(await issuerStillAllowed(tx, invite, channel))) missingInvite();
    const [existing] = await tx.select().from(voiceGuestSessions).where(eq(voiceGuestSessions.inviteId, invite.id));
    if (existing) {
      if (existing.revokedAt) missingInvite();
      const sessionToken = sessionTokenFor(retryKey, existing.tokenNonce);
      if (!timingSafeEqual(Buffer.from(digest(sessionToken), 'hex'), Buffer.from(existing.tokenHash, 'hex'))) {
        throw new VoiceGuestError(409, 'voice guest invite already used');
      }
      return { sessionToken };
    }
    if (invite.closedAt) missingInvite();

    const tokenNonce = newCredential();
    const sessionToken = sessionTokenFor(retryKey, tokenNonce);
    const [created] = await tx.insert(voiceGuestSessions).values({
      id: randomUUID(), inviteId: invite.id, tokenHash: digest(sessionToken), tokenNonce, nickname,
    }).onConflictDoNothing({ target: voiceGuestSessions.inviteId }).returning({ id: voiceGuestSessions.id });
    if (!created) throw new VoiceGuestError(409, 'voice guest invite already used');
    return { sessionToken };
  });
}

export function voiceGuestBearer(header: string | undefined): string | null {
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(header ?? '');
  return match?.[1] ?? null;
}

export async function leaveVoiceGuestSession(token: string) {
  await db.update(voiceGuestSessions).set({ revokedAt: new Date() })
    .where(and(eq(voiceGuestSessions.tokenHash, digest(token)), isNull(voiceGuestSessions.revokedAt)));
}

async function loadSession(filter: SQL): Promise<VoiceGuestSession | null> {
  return read(async (tx) => {
    const [row] = await tx.select({
      id: voiceGuestSessions.id, nickname: voiceGuestSessions.nickname,
      invite: voiceGuestInvites, channel: channels, serverName: servers.name,
    }).from(voiceGuestSessions).innerJoin(voiceGuestInvites, eq(voiceGuestInvites.id, voiceGuestSessions.inviteId))
      .innerJoin(channels, eq(channels.id, voiceGuestInvites.channelId))
      .innerJoin(servers, eq(servers.id, channels.serverId))
      .where(and(filter, isNull(voiceGuestSessions.revokedAt)));
    if (!row || !(await issuerStillAllowed(tx, row.invite, row.channel))) return null;
    return {
      id: row.id, channelId: row.channel.id, serverName: row.serverName, channelName: row.channel.name,
      nickname: row.nickname, mode: row.invite.mode, expiresAt: row.invite.expiresAt,
    };
  });
}

export async function loadVoiceGuestSession(token: string): Promise<VoiceGuestSession | null> {
  return CREDENTIAL_FORMAT.test(token) ? loadSession(eq(voiceGuestSessions.tokenHash, digest(token))) : null;
}

export async function loadVoiceGuestSessionById(id: string): Promise<VoiceGuestSession | null> {
  return loadSession(eq(voiceGuestSessions.id, id));
}
