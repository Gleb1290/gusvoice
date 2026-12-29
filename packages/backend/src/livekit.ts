import { AccessToken, ParticipantInfo_State, ParticipantPermission, RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import { env } from './env.js';
import { BOT_VOICE_TOKEN_TTL_S } from '@gusvoice/shared';
import { botPublishGrant, publishGrant, voiceAdmissionTtl, voiceTokenMetadata } from './livekitRules.js';

const roomService = new RoomServiceClient(env.livekit.urlInternal, env.livekit.apiKey, env.livekit.apiSecret);

/**
 * Server-mute (or unmute) a participant's microphone. We enforce it by REVOKING the
 * MICROPHONE publish grant rather than soft-muting the live track: a plain
 * `mutePublishedTrack` is a mute the client can immediately toggle back on, and its unmute
 * direction needs LiveKit's `enable_remote_unmute` which our self-hosted SFU doesn't set
 * (it errors "remote unmute not enabled"). Updating the grant both stops the current mic
 * and blocks re-publishing it until a moderator unmutes. No-op if they aren't in the room.
 *
 * `permissions` are the target's resolved channel permissions — needed to restore the
 * correct set of allowed sources on unmute (and to keep camera/screen rights intact while muted).
 */
export async function serverMute(
  room: string,
  identity: string,
  muted: boolean,
  permissions: bigint,
  opts?: { bot?: boolean },
): Promise<void> {
  const parts = await roomService.listParticipants(room);
  if (!parts.some((x) => x.identity === identity)) return;
  await roomService.updateParticipant(room, identity, {
    permission: opts?.bot ? botVoicePermission(permissions, muted) : new ParticipantPermission({
      canSubscribe: true,
      ...publishGrant(permissions, muted),
      canUpdateMetadata: true,
    }),
  });
}

/**
 * Права бота в основном канале при мьюте/размьюте: `canSubscribe: false`, из публикаций только микрофон.
 * Приём согласованных микрофонов выполняется в изолированной комнате по отдельному билету.
 */
export function botVoicePermission(permissions: bigint, muted: boolean): ParticipantPermission {
  return new ParticipantPermission({
    canSubscribe: false,
    canPublishData: false,
    ...botPublishGrant(permissions, muted),
    canUpdateMetadata: false,
  });
}

export async function listVoiceParticipants(room: string) {
  try {
    return await roomService.listParticipants(room);
  } catch (error) {
    if (typeof error === 'object' && error && 'status' in error && error.status === 404) return [];
    throw error;
  }
}

export async function activeVoiceRooms(names: string[], service: Pick<RoomServiceClient, 'listRooms'> = roomService) {
  if (!names.length) return [];
  // Счётчик LiveKit запаздывает после подключения. Даже при нуле в комнате уже может
  // передаваться звук. Только listParticipants определяет, чьи права надо пересчитать.
  const requested = new Set(names);
  return (await service.listRooms(names)).map((room) => room.name).filter((name) => requested.has(name));
}

/** Урезаем текущий грант. Не восстанавливаем выключенный модератором микрофон и не меняем подписки. */
export function narrowedVoiceGrant(current: ParticipantPermission, allowed: TrackSource[], data: boolean) {
  const canPublishSources = allowed.filter((source) => !current.canPublishSources.length || current.canPublishSources.includes(source));
  const canPublish = current.canPublish && canPublishSources.length > 0;
  const canPublishData = current.canPublishData && data;
  if (canPublish === current.canPublish && canPublishData === current.canPublishData &&
    (!canPublish || current.canPublishSources.length === canPublishSources.length)) return;
  return new ParticipantPermission({ ...current, canPublish, canPublishSources, canPublishData });
}

export async function restrictVoicePublishing(
  room: string, identity: string, current: ParticipantPermission, allowed: TrackSource[], data: boolean,
) {
  const permission = narrowedVoiceGrant(current, allowed, data);
  if (permission) await roomService.updateParticipant(room, identity, { permission });
}

/** The session SID changes when someone leaves and joins again, even with the same identity. */
export async function activeVoiceParticipantSid(room: string, identity: string): Promise<string | null> {
  return (await readActiveVoiceParticipant(room, identity))?.sid ?? null;
}

export async function readActiveVoiceParticipant(room: string, identity: string) {
  try {
    const participant = await roomService.getParticipant(room, identity);
    return participant.state === ParticipantInfo_State.ACTIVE && participant.sid ? participant : null;
  } catch {
    // Participant not found, room gone, or LiveKit unavailable: no temporary access.
    return null;
  }
}

/** Move a participant from one voice room to another. */
export async function moveUser(fromRoom: string, identity: string, toRoom: string): Promise<void> {
  await roomService.moveParticipant(fromRoom, identity, toRoom);
}

/** Disconnect a participant from a voice room (they leave the call, not the server). */
export async function disconnectUser(room: string, identity: string): Promise<void> {
  await roomService.removeParticipant(room, identity);
}

/**
 * Enforce single-channel voice presence: remove `identity` from every active voice room EXCEPT
 * `keepRoom`. Called when a user joins/switches channels — a quick move→switch can leave a stale
 * (ghost) participant in the previous room (its leave didn't propagate before the new join), so the
 * user shows up in two channels at once. Best-effort: removeParticipant 404s for rooms they aren't in.
 */
export async function removeFromOtherRooms(identity: string, keepRoom: string): Promise<void> {
  let rooms: { name: string; numParticipants: number }[];
  try {
    rooms = await roomService.listRooms();
  } catch {
    return;
  }
  await Promise.all(
    rooms
      .filter((r) => r.name !== keepRoom && r.numParticipants > 0)
      .map((r) =>
        roomService.removeParticipant(r.name, identity).catch(() => {
          /* not in that room — ignore */
        }),
      ),
  );
}

/**
 * Mint a LiveKit access token for a voice channel. Publish rights are gated at the
 * SFU per the member's permissions: SPEAK -> microphone, VIDEO -> camera,
 * SHARE_SCREEN -> screen (the legacy STREAM bit grants both). Enforced by LiveKit itself.
 */
export async function createVoiceToken(opts: {
  identity: string;
  name: string;
  room: string;
  permissions: bigint;
  avatarUrl?: string | null;
  /** If they're currently server-muted, mint the token WITHOUT mic so the mute survives (re)joins. */
  serverMuted?: boolean;
  temporary?: boolean;
  deviceUntil?: number;
  botListeningMarker?: string;
}): Promise<string> {
  const at = new AccessToken(env.livekit.apiKey, env.livekit.apiSecret, {
    identity: opts.identity,
    name: opts.name,
    ttl: voiceAdmissionTtl(opts.deviceUntil, Date.now(), opts.temporary),
    // Carried through to LiveKit webhooks: avatar for presence, priority for speaker ordering.
    metadata: voiceTokenMetadata(opts.permissions, opts.avatarUrl, { botListeningProof: opts.botListeningMarker }),
  });
  at.addGrant({
    roomJoin: true,
    room: opts.room,
    canSubscribe: true,
    ...publishGrant(opts.permissions, opts.serverMuted),
    canUpdateOwnMetadata: true, // lets the client publish its own deafen state via participant attributes
  });
  return at.toJwt();
}

/**
 * Токен LiveKit БОТА (#232, этап 4, ТЗ §1.2). Личность = обычный id пользователя бота (на нём держатся presence, отсев из
 * экономики, мьют/отключение по `/channels/:id/voice/:userId/*`, громкость у слушателя). Токен канала сохраняет
 * `canSubscribe: false`; допускает только публикацию микрофона и запрещает изменение атрибутов.
 * Живёт 10 минут: украденный JWT нельзя отозвать перевыпуском токена бота, дальше токен продлевает сам LiveKit.
 */
export async function createBotVoiceToken(opts: {
  botId: string;
  name: string;
  room: string;
  permissions: bigint;
  avatarUrl?: string | null;
  serverMuted?: boolean;
}, listeningStamp?: string): Promise<string> {
  const at = new AccessToken(env.livekit.apiKey, env.livekit.apiSecret, {
    identity: opts.botId,
    name: opts.name,
    ttl: BOT_VOICE_TOKEN_TTL_S,
    metadata: voiceTokenMetadata(opts.permissions, opts.avatarUrl, { bot: true, botListeningStamp: listeningStamp }),
  });
  at.addGrant({
    roomJoin: true,
    room: opts.room,
    canSubscribe: false,
    canPublishData: false,
    canUpdateOwnMetadata: false,
    ...botPublishGrant(opts.permissions, opts.serverMuted),
  });
  return at.toJwt();
}

/**
 * Токен для проверки голоса из браузера (мастер установки, шаг «Готово»). Служебная комната
 * `setup-voice-test-*`: presence такие не трогает (не `channel_*`), публиковать нельзя — подключения
 * хватает, чтобы проверить, доходят ли до сервера медиа-порты 7881/tcp и 7882/udp. Живёт 10 минут.
 */
export async function createVoiceTestToken(identity: string, room: string): Promise<string> {
  const at = new AccessToken(env.livekit.apiKey, env.livekit.apiSecret, { identity, ttl: '10m' });
  at.addGrant({ roomJoin: true, room, canSubscribe: true, canPublish: false, canPublishData: false });
  return at.toJwt();
}

/**
 * Mint a token for the COMPANION "#screen" participant that publishes a native (desktop) screen
 * share. The desktop app connects this as a second participant alongside the user's voice
 * participant and publishes the natively-captured screen — bypassing WebView2's getDisplayMedia
 * picker. Publish-only (no subscribe); the `screenOwner` metadata lets clients merge its video onto
 * the owner's tile. Caller must have already verified SHARE_SCREEN permission for the channel.
 */
export async function createScreenShareToken(opts: {
  userId: string;
  name: string;
  room: string;
  deviceUntil?: number;
}): Promise<string> {
  const at = new AccessToken(env.livekit.apiKey, env.livekit.apiSecret, {
    identity: `${opts.userId}#screen`,
    name: opts.name,
    ttl: voiceAdmissionTtl(opts.deviceUntil, Date.now()),
    metadata: JSON.stringify({ screenOwner: opts.userId }),
  });
  at.addGrant({
    roomJoin: true,
    room: opts.room,
    canPublish: true,
    canSubscribe: false,
    canPublishData: false,
    canPublishSources: [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO],
    canUpdateOwnMetadata: false,
  });
  return at.toJwt();
}
