import { MAX_LEASE_MS } from './lease.ts';
import type { LeaseSnapshot } from './lease.ts';

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const leaseId = new RegExp(`^(?:${uuid}|[A-Za-z0-9_-]{43})$`);
const channelRoom = new RegExp(`^channel_${uuid}$`);
const accountIdentity = new RegExp(`^${uuid}$`);
const speakerIdentity = new RegExp(`^(?:voiceguest:)?${uuid}$`);
const participantSid = /^PA_[A-Za-z0-9]+$/;
const trackSid = /^TR_[A-Za-z0-9]+$/;
const MAX_SOURCES = 64;
export const earSubscriberIdentity = (id: string) => `botlisten:${id}`;
export const earPublisherIdentity = (id: string) => `botlisten-relay:${id}`;

export interface EarAdmission {
  identity: string;
  participantSid: string;
  trackSid: string;
}

export interface EarLease {
  url: string;
  channelToken: string;
  listenerToken: string;
  channelRoom: string;
  listenerRoom: string;
  botId: string;
  botSid: string;
  expiresAt: number;
  sources: EarAdmission[];
}

function isAdmission(entry: unknown): entry is EarAdmission {
  if (!entry || typeof entry !== 'object') return false;
  const item = entry as Partial<EarAdmission>;
  return typeof item.identity === 'string' && speakerIdentity.test(item.identity) &&
    typeof item.participantSid === 'string' && participantSid.test(item.participantSid) &&
    typeof item.trackSid === 'string' && trackSid.test(item.trackSid);
}

function validRelayToken(token: string, id: string, room: string, output: boolean): boolean {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return false;
  try {
    // The SFU authenticates the signature. Verify the controller gave each leg only its own grant.
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    const v = claims?.video;
    const identity = output ? earPublisherIdentity(id) : earSubscriberIdentity(id);
    if (claims?.sub !== identity || v?.room !== room || v.roomJoin !== true ||
        v.canSubscribe !== !output || v.canPublish !== output || v.canPublishData !== false ||
        v.canUpdateOwnMetadata === true || v.roomAdmin || v.roomCreate || v.roomList ||
        v.roomRecord || v.ingressAdmin || v.destinationRoom) return false;
    if (!output) return v.hidden === true;
    return !v.hidden && Array.isArray(v.canPublishSources) && v.canPublishSources.length === 1 &&
      v.canPublishSources[0] === 'microphone';
  } catch {
    return false;
  }
}

export function readEarLease(
  id: string, raw: string, ttl: number, sampledAt: number, wallTime: number,
): LeaseSnapshot<EarLease> | undefined {
  if (!leaseId.test(id)) return;
  let value: Partial<EarLease>;
  try {
    value = JSON.parse(raw);
    if (!value || typeof value.url !== 'string' || !['ws:', 'wss:'].includes(new URL(value.url).protocol)) return;
  } catch {
    return;
  }
  if (
    typeof value.channelToken !== 'string' || !value.channelToken ||
    typeof value.listenerToken !== 'string' || !value.listenerToken ||
    typeof value.channelRoom !== 'string' || !channelRoom.test(value.channelRoom) ||
    value.listenerRoom !== `botlisten_${id}` ||
    typeof value.botId !== 'string' || !accountIdentity.test(value.botId) ||
    typeof value.botSid !== 'string' || !participantSid.test(value.botSid) ||
    typeof value.expiresAt !== 'number' || !Number.isSafeInteger(value.expiresAt) ||
    !Array.isArray(value.sources) || value.sources.length > MAX_SOURCES || !value.sources.every(isAdmission)
  ) return;
  const { url, channelToken, channelRoom: source, listenerRoom, listenerToken, botId, botSid } = value;
  if (!validRelayToken(channelToken, id, source, false) || !validRelayToken(listenerToken, id, listenerRoom, true)) return;
  const remaining = Math.min(ttl, value.expiresAt - wallTime, MAX_LEASE_MS);
  if (!(remaining > 0)) return;
  const sources = value.sources.map(({ identity, participantSid, trackSid }) => ({
    identity, participantSid, trackSid,
  })).sort((a, b) => a.trackSid.localeCompare(b.trackSid));
  if (sources.some((a) => a.identity === botId) || new Set(sources.map((a) => a.trackSid)).size !== sources.length) return;
  return {
    id, raw, deadline: sampledAt + remaining,
    lease: { url, channelToken, channelRoom: source, listenerRoom, listenerToken, botId, botSid,
      sources, expiresAt: wallTime + remaining },
  };
}

export function sameEarRoute(left: EarLease, right: EarLease): boolean {
  return left.url === right.url && left.channelRoom === right.channelRoom && left.listenerRoom === right.listenerRoom &&
    left.botId === right.botId && left.botSid === right.botSid;
}

export interface EarInput {
  identity: string;
  participantSid: string | undefined;
  trackSid: string | undefined;
  audio: boolean;
  microphone: boolean;
  bot: boolean;
}

export function admitsMicrophone(admission: EarAdmission | undefined, input: EarInput): boolean {
  // Redis admits only sessions with an authenticated capability confirmation; SDK attributes alone do not add a route.
  return !!admission && input.audio && input.microphone && !input.bot &&
    admission.identity === input.identity && admission.participantSid === input.participantSid &&
    admission.trackSid === input.trackSid;
}

/** The media process checks this gate both before subscribing and before every PCM capture. */
export class EarGate {
  private allowed: ReadonlyMap<string, EarAdmission>;
  private deadline = 0;
  private expiresAt = 0;
  private revoked = false;
  private readonly wallTime: () => number;
  private readonly now: () => number;

  constructor(lease: EarLease, wallTime = Date.now, now = () => performance.now()) {
    this.wallTime = wallTime;
    this.now = now;
    this.allowed = new Map(lease.sources.map((a) => [a.trackSid, a]));
    this.setDeadline(lease.expiresAt);
  }

  get remainingMs(): number {
    if (this.revoked) return 0;
    return Math.max(0, Math.min(this.expiresAt - this.wallTime(), this.deadline - this.now()));
  }

  refresh(expiresAt: number, sources: readonly EarAdmission[]): void {
    if (this.remainingMs <= 0) this.revoke();
    else {
      this.allowed = new Map(sources.map((a) => [a.trackSid, a]));
      this.setDeadline(expiresAt);
    }
  }

  revoke(): void {
    this.revoked = true;
  }

  allows(input: EarInput): boolean {
    return this.remainingMs > 0 && !!input.trackSid && admitsMicrophone(this.allowed.get(input.trackSid), input);
  }

  private setDeadline(expiresAt: number): void {
    this.expiresAt = expiresAt;
    this.deadline = this.now() + Math.min(expiresAt - this.wallTime(), MAX_LEASE_MS);
  }
}
