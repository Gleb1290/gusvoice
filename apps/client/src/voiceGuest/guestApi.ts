import { readBotListeners } from '../botListeningRules';

export type GuestMode = 'listen' | 'speak';
export interface GuestInvite {
  serverName: string;
  channelName: string;
  mode: GuestMode;
  expiresAt: string;
}
export interface GuestParticipant {
  id: string;
  name: string;
}
export interface GuestSession extends GuestInvite {
  participants: GuestParticipant[];
}
export interface GuestVoice {
  url: string;
  token: string;
  room: string;
  participants: GuestParticipant[];
}

export class GuestApiError extends Error {
  constructor(readonly status: number, readonly code?: string, readonly retryAfter?: number) {
    super('Voice guest API request failed');
  }
}

async function request(path: string, options: RequestInit = {}, timeout = 8000): Promise<Response> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const outerSignal = options.signal;
  if (outerSignal?.aborted) cancel();
  outerSignal?.addEventListener('abort', cancel, { once: true });
  const timer = window.setTimeout(cancel, timeout);
  try {
    const response = await fetch(path, {
      ...options, credentials: 'omit', cache: 'no-store', redirect: 'error',
      referrerPolicy: 'no-referrer', signal: controller.signal,
    });
    // Keep the deadline active while the body is being transferred.
    return await response.text().then((body) => new Response(body || null, {
      status: response.status, headers: response.headers,
    }));
  } finally {
    window.clearTimeout(timer);
    outerSignal?.removeEventListener('abort', cancel);
  }
}

async function resolveApi(): Promise<string> {
  const config = await request('/config.json');
  if (config.status === 404) return '/api';
  if (!config.ok) throw new GuestApiError(config.status);
  const { apiUrl } = await config.json() as { apiUrl?: string };
  if (!apiUrl) return '/api';
  const url = new URL(apiUrl, location.origin);
  if ((url.protocol !== 'https:' && url.origin !== location.origin) || url.username || url.password ||
    url.search || url.hash) throw new Error('Invalid voice guest API origin');
  return url.href.replace(/\/+$/, '') + '/api';
}

let apiBase: Promise<string> | undefined;

function getApiBase() {
  apiBase ??= resolveApi().catch((error: unknown) => {
    apiBase = undefined;
    throw error;
  });
  return apiBase;
}

export async function guestApiOrigin(): Promise<string> {
  return new URL(await getApiBase(), location.origin).origin;
}

async function guestRequest(
  path: string, options: RequestInit = {}, credentials?: string, timeout?: number,
): Promise<Response> {
  const headers = new Headers(options.headers);
  if (credentials) headers.set('Authorization', 'Bearer ' + credentials);
  const base = await getApiBase();
  if (options.signal?.aborted) throw options.signal.reason;
  const response = await request(base + '/voice-guest' + path, { ...options, headers }, timeout);
  if (response.ok) return response;
  const body = await response.json().catch(() => null) as { code?: string } | null;
  const rawDelay = response.headers.get('Retry-After');
  const delay = rawDelay !== null && /^\d+$/.test(rawDelay) ? Number(rawDelay) : undefined;
  throw new GuestApiError(response.status, body?.code, delay);
}

function validInvite(value: GuestInvite): boolean {
  return typeof value?.serverName === 'string' && typeof value.channelName === 'string' &&
    (value.mode === 'listen' || value.mode === 'speak') && typeof value.expiresAt === 'string' &&
    Number.isFinite(Date.parse(value.expiresAt));
}

function validParticipants(value: GuestParticipant[]): boolean {
  return Array.isArray(value) && value.every((p) => typeof p?.id === 'string' && typeof p.name === 'string');
}

export async function getInvite(code: string): Promise<GuestInvite> {
  const value = await (await guestRequest('/invites/' + encodeURIComponent(code))).json() as GuestInvite;
  if (!validInvite(value)) throw new Error('Invalid voice guest invite');
  return value;
}

export async function joinInvite(code: string, nickname: string, retryKey: string, signal: AbortSignal): Promise<string> {
  const response = await guestRequest('/invites/' + encodeURIComponent(code) + '/join', {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nickname, retryKey }),
  });
  const { sessionToken } = await response.json() as { sessionToken: string };
  if (typeof sessionToken !== 'string' || !sessionToken) throw new Error('Missing voice guest session');
  return sessionToken;
}

export async function getSession(sessionToken: string, signal: AbortSignal): Promise<GuestSession> {
  const value = await (await guestRequest('/session', { signal }, sessionToken)).json() as GuestSession;
  if (!validInvite(value) || !validParticipants(value.participants)) throw new Error('Invalid voice guest session');
  return value;
}

export async function getGuestBotListeners(sessionToken: string, signal: AbortSignal) {
  const response = await guestRequest('/session/bot-listeners', { signal }, sessionToken, 3000);
  return readBotListeners(await response.json());
}

export async function setGuestBotListening(
  sessionToken: string, botId: string, allowed: boolean, participantSid: string, signal: AbortSignal,
) {
  await guestRequest('/session/bot-listeners/' + encodeURIComponent(botId), {
    method: 'PUT', signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ allowed, participantSid }),
  }, sessionToken, 3500);
}

async function postVoice(sessionToken: string, signal: AbortSignal, timeout: number, consentUi: boolean): Promise<GuestVoice> {
  const response = await guestRequest('/session/voice', {
    method: 'POST', signal,
    ...(consentUi ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ botListening: 1 }) } : {}),
  }, sessionToken, timeout);
  const value = await response.json() as GuestVoice;
  const url = new URL(value.url);
  if ((url.protocol !== 'https:' && url.protocol !== 'wss:') || url.username || url.password || url.hash ||
    typeof value.token !== 'string' || !value.token || typeof value.room !== 'string' || !value.room ||
    !validParticipants(value.participants)) throw new Error('Invalid voice guest room');
  return value;
}

function waitForVoice(delay: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, delay);
    function cancel() {
      window.clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', cancel, { once: true });
  });
}

export async function getVoice(sessionToken: string, signal: AbortSignal, consentUi = false): Promise<GuestVoice> {
  const deadline = performance.now() + 25_000;
  while (!signal.aborted) {
    const remaining = deadline - performance.now();
    if (remaining <= 0) break;
    try {
      const voice = await postVoice(sessionToken, signal, remaining, consentUi);
      if (performance.now() >= deadline) break;
      return voice;
    } catch (error) {
      if (!(error instanceof GuestApiError && error.status === 503 && error.code === 'guest_voice_starting')) throw error;
      const delay = Math.max(1, error.retryAfter ?? 1) * 1000;
      if (performance.now() + delay >= deadline) break;
      await waitForVoice(delay, signal);
    }
  }
  if (signal.aborted) throw signal.reason;
  throw new GuestApiError(503, 'guest_voice_starting');
}

export async function leaveSession(sessionToken: string): Promise<void> {
  await guestRequest('/session', { method: 'DELETE' }, sessionToken);
}

export function sessionEnded(error: unknown): boolean {
  return error instanceof GuestApiError && [401, 403, 404, 410].includes(error.status);
}
