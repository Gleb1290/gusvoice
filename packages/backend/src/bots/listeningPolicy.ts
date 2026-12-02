import { createHash, randomBytes } from 'node:crypto';
import { ParticipantInfo_State, TrackSource, TrackType, type TrackInfo } from 'livekit-server-sdk';

export const BOT_LISTENING_MAX_CHANNELS = 100;
export const BOT_LISTENING_MAX_PARTICIPANTS = 256;
export const BOT_LISTENING_MAX_SOURCES = 64;
export const BOT_LISTENING_LEASE_MS = 9_000;

export type ListeningSource = { identity: string; participantSid: string; trackSid: string };
export type ListeningParticipant = {
  identity: string;
  sid: string;
  state: ParticipantInfo_State;
  tracks: Pick<TrackInfo, 'sid' | 'type' | 'source' | 'muted' | 'name'>[];
};

export const listeningDigest = (value: string) => createHash('sha256').update(value).digest('base64url');
export const newListeningProof = () => randomBytes(32).toString('base64url');

export function listeningMetadataField(metadata: string, field: string): unknown {
  try {
    const value: unknown = JSON.parse(metadata);
    return value && typeof value === 'object' && Object.hasOwn(value, field)
      ? (value as Record<string, unknown>)[field] : undefined;
  } catch {
    return undefined;
  }
}

export function guestMicrophoneName(participantSid: string, trackSid: string): string {
  return `guest-mic:${participantSid}:${trackSid}`;
}

export function activeListeningParticipant(participant: ListeningParticipant): boolean {
  return participant.state === ParticipantInfo_State.ACTIVE && !!participant.sid;
}

export function isListeningMicrophone(track: ListeningParticipant['tracks'][number]): boolean {
  return !!track.sid && !track.muted && track.type === TrackType.AUDIO && track.source === TrackSource.MICROPHONE;
}

export function mayConfirmHumanVoice(
  current: { sid: string; metadata: string } | null, participantSid: string, proof: string,
): boolean {
  return !!current && current.sid === participantSid
    && listeningMetadataField(current.metadata, 'botListeningProof') === listeningDigest(proof);
}

/** Apply policy results to exact SFU publications. The guest map is keyed by channel participant SID. */
export function selectListeningSources(
  participants: readonly ListeningParticipant[],
  approvedHumans: ReadonlySet<string>,
  approvedGuestTracks: ReadonlyMap<string, ReadonlySet<string>>,
): ListeningSource[] {
  if (participants.length > BOT_LISTENING_MAX_PARTICIPANTS) return [];
  const sources: ListeningSource[] = [];
  for (const participant of participants) {
    if (!activeListeningParticipant(participant)) continue;
    const guest = participant.identity.startsWith('voiceguest:');
    const guestTracks = guest ? approvedGuestTracks.get(participant.sid) : null;
    if (guest ? !guestTracks?.size : !approvedHumans.has(participant.sid)) continue;
    for (const track of participant.tracks) {
      if (!isListeningMicrophone(track) || (guest && !guestTracks?.has(track.name))) continue;
      sources.push({ identity: participant.identity, participantSid: participant.sid, trackSid: track.sid });
      if (sources.length === BOT_LISTENING_MAX_SOURCES) return sources;
    }
  }
  return sources;
}
