import { BOT_LISTENING_VERSION, has, Permission, roomForChannel } from '@gusvoice/shared';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { ParticipantInfo } from 'livekit-server-sdk';
import { db } from '../db/index.js';
import { botListeningChannels, botListeningConsents, bots, channels, serverBots, users } from '../db/schema.js';
import { listVoiceParticipants, readActiveVoiceParticipant } from '../livekit.js';
import { getChannelPermissions, getMemberContext, lockServerRoleChanges } from '../permissions.js';
import { redisPub } from '../realtime.js';
import { loadVoiceGuestSessionById, type VoiceGuestSession } from '../voiceGuestStore.js';
import { botVoiceEnabled, validBotListeningStamp } from './botRules.js';
import { readBotSettings } from './botStore.js';
import {
  activeListeningParticipant, BOT_LISTENING_MAX_PARTICIPANTS, guestMicrophoneName,
  isListeningMicrophone, listeningDigest, listeningMetadataField, mayConfirmHumanVoice, newListeningProof,
  selectListeningSources,
} from './listeningPolicy.js';

const BOT_VOICE = Permission.VIEW_CHANNEL | Permission.CONNECT | Permission.SPEAK;
const HUMAN_CONFIRM_TTL_S = 24 * 60 * 60;
const HUMAN_PROOF_TTL_S = 120;
const GUEST_PREFIX = 'voiceguest:';
export const guestVoiceRoom = (id: string) => 'guestvoice_' + id;

const scopedKey = (namespace: string, ...components: string[]) =>
  'botlisten:' + namespace + ':' + listeningDigest(JSON.stringify(components));

const humanKey = (room: string, identity: string, sid: string) => scopedKey('human', room, identity, sid);
const guestKey = (guestId: string, sid: string, botId: string) => scopedKey('guest', guestId, sid, botId);

export const voiceChannelFilter = (channelId: string) => and(eq(channels.id, channelId), eq(channels.type, 'voice'));

export async function activeListeningHuman(userId: string): Promise<boolean> {
  const [user] = await db.select({ id: users.id }).from(users)
    .where(and(eq(users.id, userId), eq(users.bot, false), isNull(users.deletedAt)));
  return !!user;
}

/** Register the proof before signing its public digest into the initial voice token. */
export async function issueHumanListeningProof(room: string, userId: string) {
  const proof = newListeningProof();
  await redisPub.set(scopedKey('proof-issued', room, userId, proof), String(Date.now()), 'EX', HUMAN_PROOF_TTL_S);
  return { proof, marker: listeningDigest(proof) };
}

export async function confirmHumanListening(channelId: string, userId: string, sid: string, proof: string): Promise<boolean> {
  const room = roomForChannel(channelId);
  const current = await readActiveVoiceParticipant(room, userId);
  if (!current || !mayConfirmHumanVoice(current, sid, proof) || current.joinedAtMs <= 0n) return false;
  // A copied digest is insufficient: this exact proof must have been issued by the API before
  // the participant joined. The first claim consumes the proof; retries for the same SID are safe.
  const confirmed = await redisPub.eval(`
    local owner = redis.call('GET', KEYS[1])
    if owner then return owner == ARGV[1] and 1 or 0 end
    local issuedAt = redis.call('GET', KEYS[3])
    if not issuedAt or tonumber(ARGV[3]) < tonumber(issuedAt) then return 0 end
    redis.call('DEL', KEYS[3])
    redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[4])
    redis.call('SET', KEYS[2], '1', 'EX', ARGV[2])
    return 1
  `, 3, scopedKey('proof', room, userId, proof), humanKey(room, userId, sid),
  scopedKey('proof-issued', room, userId, proof), sid, HUMAN_CONFIRM_TTL_S, current.joinedAtMs.toString(), HUMAN_PROOF_TTL_S);
  return confirmed === 1;
}

export async function settingsChannels(serverId: string, botId: string, actor: string, replacement?: string[]) {
  return db.transaction(async (tx) => {
    const server = await lockServerRoleChanges(tx, serverId);
    if (!server) return { status: 404 } as const;
    const ctx = await getMemberContext(serverId, actor, tx);
    if (!ctx) return { status: 404 } as const;
    if (!ctx.isOwner && !has(ctx.serverPermissions, Permission.MANAGE_SERVER)) return { status: 403 } as const;
    const membership = and(eq(serverBots.serverId, serverId), eq(serverBots.botId, botId));
    const [existing] = await tx.select({ id: serverBots.botId }).from(serverBots)
      .innerJoin(bots, eq(bots.userId, serverBots.botId))
      .innerJoin(users, eq(users.id, bots.userId))
      .where(and(membership, isNull(users.deletedAt))).for('key share', { of: serverBots });
    if (!existing) return { status: 404 } as const;
    const scope = and(eq(botListeningChannels.serverId, serverId), eq(botListeningChannels.botId, botId));
    const rows = await tx.select({ id: botListeningChannels.channelId }).from(botListeningChannels)
      .where(scope).orderBy(botListeningChannels.channelId);
    if (replacement !== undefined) {
      const channelIds = [...new Set(replacement)].sort();
      if (channelIds.length) {
        const valid = await tx.select({ id: channels.id }).from(channels)
          .where(and(eq(channels.serverId, serverId), eq(channels.type, 'voice'), inArray(channels.id, channelIds)))
          .for('key share');
        if (valid.length !== channelIds.length) return { status: 400 } as const;
      }
      const existingIds = new Set(rows.map(({ id }) => id));
      const requestedIds = new Set(channelIds);
      const revoked = [...existingIds].filter((id) => !requestedIds.has(id));
      const added = channelIds.filter((id) => !existingIds.has(id));
      if (revoked.length) {
        await tx.delete(botListeningChannels).where(and(scope, inArray(botListeningChannels.channelId, revoked)));
      }
      if (added.length) {
        await tx.insert(botListeningChannels).values(added.map((channelId) => ({ serverId, botId, channelId })));
      }
      return { status: 200, channelIds, revoked } as const;
    }
    return { status: 200, channelIds: rows.map((row) => row.id) } as const;
  });
}

export async function userListeningChoices(userId: string) {
  return db.select({ id: users.id, name: users.displayName, allowed: botListeningConsents.allowed })
    .from(botListeningConsents).innerJoin(users, eq(users.id, botListeningConsents.botId))
    .where(and(eq(botListeningConsents.userId, userId), isNull(users.deletedAt))).orderBy(users.id);
}

export async function setUserListeningChoice(userId: string, botId: string, allowed: boolean): Promise<boolean> {
  return db.transaction(async (tx) => {
    const active = await tx.select({ id: users.id }).from(users)
      .where(and(inArray(users.id, [userId, botId]), isNull(users.deletedAt)))
      .orderBy(users.id).for('share');
    if (active.length !== 2) return false;
    const [bot] = await tx.select({ id: bots.userId }).from(bots).innerJoin(users, eq(users.id, bots.userId))
      .where(and(eq(bots.userId, botId), isNull(users.deletedAt))).for('key share', { of: bots });
    if (!bot) return false;
    await tx.insert(botListeningConsents).values({ userId, botId, allowed }).onConflictDoUpdate({
      target: [botListeningConsents.userId, botListeningConsents.botId],
      set: { allowed },
    });
    return true;
  });
}

export async function listListeningRoom(channelId: string): Promise<ParticipantInfo[]> {
  const people = await listVoiceParticipants(roomForChannel(channelId));
  return people.length <= BOT_LISTENING_MAX_PARTICIPANTS ? people : [];
}

export async function eligibleListeningBots(channelId: string, participants: readonly ParticipantInfo[]) {
  const active = new Map(participants.filter(activeListeningParticipant).map((p) => [p.identity, p]));
  if (!active.size || !(botVoiceEnabled(await readBotSettings()))) return [];
  const room = roomForChannel(channelId);
  const rows = await db.select({
    id: bots.userId, name: users.displayName, tokenHash: bots.tokenHash,
    botGeneration: bots.listeningGeneration, channelGeneration: botListeningChannels.generation,
  })
    .from(botListeningChannels)
    .innerJoin(channels, and(eq(channels.id, botListeningChannels.channelId), eq(channels.serverId, botListeningChannels.serverId)))
    .innerJoin(bots, eq(bots.userId, botListeningChannels.botId))
    .innerJoin(users, eq(users.id, bots.userId))
    .where(and(
      eq(botListeningChannels.channelId, channelId), eq(channels.type, 'voice'), inArray(bots.userId, [...active.keys()]),
      eq(bots.listeningAllowed, true), isNull(bots.disabledAt), eq(users.bot, true), isNull(users.deletedAt),
    ));
  const possible = rows.filter((row) => {
    const participant = active.get(row.id)!;
    return participant.permission?.canUpdateMetadata === false && participant.permission.canSubscribe === false && validBotListeningStamp(
      listeningMetadataField(participant.metadata, 'botListeningStamp'), row.tokenHash, room, row.id,
    );
  });
  const result = await Promise.all(possible.map(async ({ id, name, tokenHash, botGeneration, channelGeneration }) => {
    const permissions = await getChannelPermissions(channelId, id);
    if (!permissions || !has(permissions.permissions, BOT_VOICE)) return null;
    const generation = listeningDigest(JSON.stringify([botGeneration, channelGeneration, tokenHash]));
    return { id, name, tokenHash, generation, sid: active.get(id)!.sid };
  }));
  return result.filter((bot) => bot !== null).sort((a, b) => a.id.localeCompare(b.id));
}

export async function listeningBotsForUser(channelId: string, userId: string) {
  // Most rooms have never enabled a listening bot. Their periodic consent check
  // can finish locally, even while the media server is slow to answer.
  const [configured] = await db.select({ id: botListeningChannels.botId }).from(botListeningChannels)
    .innerJoin(bots, eq(bots.userId, botListeningChannels.botId))
    .where(and(eq(botListeningChannels.channelId, channelId), eq(bots.listeningAllowed, true), isNull(bots.disabledAt)))
    .limit(1);
  if (!configured) return [];
  const candidates = await eligibleListeningBots(channelId, await listListeningRoom(channelId));
  if (!candidates.length) return [];
  const existing = await db.select({ id: botListeningConsents.botId, allowed: botListeningConsents.allowed })
    .from(botListeningConsents).where(and(eq(botListeningConsents.userId, userId),
      inArray(botListeningConsents.botId, candidates.map((bot) => bot.id))));
  const choices = new Map(existing.map(({ id, allowed }) => [id, allowed]));
  return candidates.map(({ id, name }) => ({ id, name, allowed: choices.get(id) ?? null }));
}

export async function currentGuestListeningParticipant(session: VoiceGuestSession) {
  const participant = await readActiveVoiceParticipant(guestVoiceRoom(session.id), GUEST_PREFIX + session.id);
  if (participant?.permission?.canUpdateMetadata !== false ||
      listeningMetadataField(participant.metadata, 'botListeningGuest') !== BOT_LISTENING_VERSION) return null;
  return participant;
}

export async function listeningBotsForGuest(session: VoiceGuestSession) {
  if (session.mode !== 'speak') return [];
  const [participant, candidates] = await Promise.all([
    currentGuestListeningParticipant(session),
    listListeningRoom(session.channelId).then((people) => eligibleListeningBots(session.channelId, people)),
  ]);
  const previous = participant && candidates.length
    ? await redisPub.mget(...candidates.map((bot) => guestKey(session.id, participant.sid, bot.id)))
    : [];
  return candidates.map(({ id, name }, index) => ({
    id, name, allowed: previous[index] === '1' ? true : previous[index] === '0' ? false : null,
  }));
}

export async function setGuestListeningChoice(
  session: VoiceGuestSession, botId: string, sid: string, allowed: boolean,
): Promise<boolean> {
  const current = await currentGuestListeningParticipant(session);
  if (!current || current.sid !== sid) return false;
  if (allowed) {
    const candidates = await eligibleListeningBots(session.channelId, await listListeningRoom(session.channelId));
    if (session.mode !== 'speak' || !candidates.some((bot) => bot.id === botId)) return false;
  }
  const timeLeft = session.expiresAt.getTime() - Date.now();
  if (timeLeft <= 0) return false;
  await redisPub.set(guestKey(session.id, sid, botId), allowed ? '1' : '0', 'PX', timeLeft);
  return true;
}

/** Trusted media input, authorizing one bot SID in one canonical voice room. */
export async function trustedListeningSources(
  channelId: string, botId: string, botSid: string, generation: string,
) {
  const people = await listListeningRoom(channelId);
  const [bot] = await eligibleListeningBots(channelId, people.filter((p) => p.identity === botId));
  if (!bot || bot.sid !== botSid || bot.generation !== generation) return null;
  const room = roomForChannel(channelId);
  const activeMics = people.filter((p) => activeListeningParticipant(p) && p.tracks.some(isListeningMicrophone));
  const accounts = activeMics.filter((p) => !p.identity.startsWith(GUEST_PREFIX));
  const guests = activeMics.filter((p) => p.identity.startsWith(GUEST_PREFIX));
  const [confirmed, approvedGuests] = await Promise.all([
    allowedHumanSids(accounts, botId, room),
    allowedGuestTracks(guests, botId, channelId),
  ]);
  return { sources: selectListeningSources(people, confirmed, approvedGuests) };
}

async function allowedHumanSids(accounts: readonly ParticipantInfo[], botId: string, room: string) {
  if (!accounts.length) return new Set<string>();
  const choices = await db.select({ id: users.id }).from(botListeningConsents)
    .innerJoin(users, eq(users.id, botListeningConsents.userId))
    .where(and(eq(botListeningConsents.botId, botId), eq(botListeningConsents.allowed, true), eq(users.bot, false),
      isNull(users.deletedAt), inArray(users.id, accounts.map((p) => p.identity))));
  const ids = new Set(choices.map((row) => row.id));
  const candidates = accounts.filter((p) => ids.has(p.identity));
  if (!candidates.length) return new Set<string>();
  const confirmed = await redisPub.mget(...candidates.map((p) => humanKey(room, p.identity, p.sid)));
  return new Set(candidates.filter((_, i) => confirmed[i] === '1').map((p) => p.sid));
}

async function allowedGuestTracks(guests: readonly ParticipantInfo[], botId: string, channelId: string) {
  const approved = new Map<string, ReadonlySet<string>>();
  // The guest relay admits at most 32 sessions instance-wide.
  if (guests.length > 32) return approved;
  await Promise.all(guests.map(async (guest) => {
    const session = await loadVoiceGuestSessionById(guest.identity.slice(GUEST_PREFIX.length));
    if (session?.channelId !== channelId || session.mode !== 'speak') return;
    const current = await currentGuestListeningParticipant(session);
    if (!current || await redisPub.get(guestKey(session.id, current.sid, botId)) !== '1') return;
    const names = current.tracks.filter(isListeningMicrophone).map((track) => guestMicrophoneName(current.sid, track.sid));
    if (names.length) approved.set(guest.sid, new Set(names));
  }));
  return approved;
}
