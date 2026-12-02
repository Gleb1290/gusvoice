export interface Lease {
  url: string;
  channelToken: string;
  guestRoomToken: string;
  channelRoom: string;
  guestRoom: string;
  guestIdentity: string;
  canSpeak: boolean;
  expiresAt: number;
}

export const MAX_LEASE_MS = 9000;
export const relayIdentity = (id: string) => `relay:${id}`;
export const guestMicrophoneName = (participantSid?: string, trackSid?: string): string =>
  participantSid && trackSid ? `guest-mic:${participantSid}:${trackSid}` : 'microphone';

export interface LeaseSnapshot<L = Lease> {
  id: string;
  raw: string;
  lease: L;
  deadline: number;
}

export function readLease(
  id: string, raw: string, ttl: number, sampledAt: number, wallTime: number,
): LeaseSnapshot | undefined {
  let value: Partial<Lease> | null;
  try {
    value = JSON.parse(raw);
    if (!value || !value.url || !['ws:', 'wss:'].includes(new URL(value.url).protocol)) return;
  } catch {
    return;
  }
  if (
    typeof value.url !== 'string' ||
    typeof value.channelToken !== 'string' || !value.channelToken ||
    typeof value.guestRoomToken !== 'string' || !value.guestRoomToken ||
    typeof value.channelRoom !== 'string' || !value.channelRoom ||
    typeof value.guestRoom !== 'string' || !value.guestRoom || value.guestRoom === value.channelRoom ||
    value.guestIdentity !== `voiceguest:${id}` ||
    typeof value.canSpeak !== 'boolean' ||
    typeof value.expiresAt !== 'number' || !Number.isSafeInteger(value.expiresAt)
  ) return;

  // Anchor the Redis TTL to the start of the request so a delayed response cannot extend it.
  const remaining = Math.min(ttl, value.expiresAt - wallTime, MAX_LEASE_MS);
  if (remaining > 0) return { id, raw, lease: value as Lease, deadline: sampledAt + remaining };
}

export function sameRoute(left: Lease, right: Lease): boolean {
  return left.url === right.url && left.channelRoom === right.channelRoom &&
    left.guestRoom === right.guestRoom && left.guestIdentity === right.guestIdentity &&
    left.canSpeak === right.canSpeak;
}

export type Side = 'channel' | 'guest';

export function canRelayMicrophone(
  side: Side, identity: string, isAudio: boolean, isMicrophone: boolean, lease: Lease,
): boolean {
  if (!identity || !isAudio || !isMicrophone) return false;
  return side === 'guest'
    ? lease.canSpeak && identity === lease.guestIdentity
    : identity !== lease.guestIdentity;
}
