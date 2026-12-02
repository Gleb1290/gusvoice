import type { ReadableStream } from 'node:stream/web';
import type { VoiceListenFrame, VoiceListenOptions, VoiceListeningResult } from '@gusvoice/bot';
import { decodeJwtPayload } from './grants.js';

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const roomName = new RegExp(`^botlisten_(${uuid}|[A-Za-z0-9_-]{43})$`);
const speakerId = new RegExp(`^(?:voiceguest:)?${uuid}$`);
export const isSpeakerId = (id: string) => speakerId.test(id);
export const listeningRoomId = (room: unknown): string | undefined =>
  typeof room === 'string' ? roomName.exec(room)?.[1] : undefined;
export const publisherIdentity = (id: string) => `botlisten-relay:${id}`;

export function validListeningTicket(ticket: VoiceListeningResult): boolean {
  const id = listeningRoomId(ticket?.room);
  if (!id || typeof ticket.url !== 'string' || !Number.isSafeInteger(ticket.expires_in) ||
      !Number.isSafeInteger(ticket.renew_in) || ticket.renew_in <= 0 || ticket.renew_in >= ticket.expires_in) return false;
  try {
    if (!['ws:', 'wss:'].includes(new URL(ticket.url).protocol)) return false;
  } catch {
    return false;
  }
  // LiveKit verifies the JWT signature. Check its scope before invoking the RTC SDK.
  const claims = decodeJwtPayload(ticket.token);
  if (typeof claims?.sub !== 'string' || !claims.sub || claims.sub === publisherIdentity(id) ||
      !claims.video || typeof claims.video !== 'object') return false;
  const v = claims.video as Record<string, unknown>;
  return v.room === ticket.room && v.roomJoin === true && v.canSubscribe === true &&
    v.canPublish === false && v.canPublishData === false &&
    !v.roomAdmin && !v.roomCreate && !v.roomList && !v.roomRecord && !v.ingressAdmin && !v.destinationRoom;
}

interface PcmFrame {
  data: Int16Array;
  sampleRate: number;
  channels: number;
}

export async function receivePcm(
  stream: ReadableStream<PcmFrame>,
  source: Pick<VoiceListenFrame, 'trackId' | 'speakerId'>,
  onFrame: VoiceListenOptions['onFrame'],
  signal: AbortSignal,
  isCurrent: () => boolean,
  fail: (error: unknown) => void,
): Promise<void> {
  const reader = stream.getReader();
  let busy = false;
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancel();
  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done || signal.aborted) break;
      if (busy || !isCurrent() || value.sampleRate !== 48000 || value.channels !== 1) continue;
      busy = true;
      // Copy the SDK's frame data so a callback can use it after the next native read.
      void Promise.resolve(onFrame({ ...source, sampleRate: 48000, samples: new Int16Array(value.data) })).then(
        () => { busy = false; },
        (error: unknown) => { if (!signal.aborted) fail(error); },
      );
    }
  } finally {
    cancel();
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}
