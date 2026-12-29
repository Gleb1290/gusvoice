/**
 * #296. Три разных документа, ни один из двух первых не открывает сессию как Bearer.
 * Дом один раз ручается за ключ устройства перед конкретным хостом. Хост подписывает
 * свой билет для этого ключа. Вход — только по свежей подписи владельца самого ключа.
 */
import {
  createHash, createPrivateKey, createPublicKey, hkdfSync, randomBytes, randomUUID, sign, verify,
} from 'node:crypto';
import jwt from 'jsonwebtoken';
import { fedId, FED_IDENTITY_SKEW_MS, FED_IDENTITY_TTL_MS } from '@gusvoice/shared';
import type { SigningKeyPair } from './signingKeys.js';

const PURPOSE = 'gv-guest-device1';
const PERMIT = PURPOSE + '.approve.';
const TICKET = PURPOSE + '.ticket.';
const DEVICE_WINDOW_S = 90 * 86_400;
export const CHALLENGE_MS = 60_000;

/** Web Crypto выдаёт канонический base64url без завершающего '=' после кодирования в клиенте. */
function binary(value: unknown, length: number): Buffer | null {
  if (typeof value !== 'string' || value.length !== Math.ceil(length * 4 / 3)) return null;
  const bytes = Buffer.from(value, 'base64url');
  return bytes.length === length && bytes.toString('base64url') === value ? bytes : null;
}

export function deviceKey(value: unknown) {
  const der = binary(value, 91);
  if (!der) return null;
  try {
    const key = createPublicKey({ format: 'der', type: 'spki', key: der });
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') return null;
    return key.export({ type: 'spki', format: 'der' }).equals(der) ? key : null;
  } catch {
    return null;
  }
}

interface HomeApproval {
  home: string;
  owner: string;
  host: string;
  homeGen: number;
  spki: string;
}

/** Отдельный контекст подписи, короткий срок. Не является токеном /fed/v1/session. */
export function approveDevice(
  approval: HomeApproval,
  key: Pick<SigningKeyPair, 'kid' | 'privateKeyDer'>,
  now: number,
) {
  const payload = Buffer.from(JSON.stringify({ ...approval, at: now, nonce: randomUUID() })).toString('base64url');
  const message = PERMIT + key.kid + '.' + payload;
  const sk = createPrivateKey({ key: key.privateKeyDer, format: 'der', type: 'pkcs8' });
  const signature = sign(null, Buffer.from(message), sk);
  return { token: message + '.' + signature.toString('base64url'), expires_at: now + FED_IDENTITY_TTL_MS };
}

export async function verifyApproval(
  token: string,
  getPublicKey: (kid: string) => Promise<Buffer | null>,
  clock: () => number,
): Promise<(HomeApproval & { nonce: string; at: number }) | null> {
  if (!token.startsWith(PERMIT) || token.length > 2048) return null;
  const fields = token.slice(PERMIT.length).split('.');
  const [kid, payload, encoded] = fields;
  const sig = binary(encoded, 64);
  if (fields.length !== 3 || !fedId(kid) || !payload || !sig) return null;
  const der = await getPublicKey(kid);
  if (!der) return null;
  try {
    const key = createPublicKey({ format: 'der', type: 'spki', key: der });
    if (key.asymmetricKeyType !== 'ed25519' ||
        !verify(null, Buffer.from(PERMIT + kid + '.' + payload), key, sig)) return null;
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    // Поиск ключа в визитке мог занять время. Срок проверяется после ответа.
    const now = clock();
    if (!fedId(p.nonce) || !fedId(p.home) || !fedId(p.owner) || !fedId(p.host) ||
        !Number.isSafeInteger(p.homeGen) || p.homeGen < 0 || !Number.isSafeInteger(p.at) ||
        p.at > now + FED_IDENTITY_SKEW_MS || p.at + FED_IDENTITY_TTL_MS <= now || !deviceKey(p.spki)) return null;
    return p;
  } catch {
    return null;
  }
}

/** Новое поколение с ЛЮБОЙ стороны или смена пары инстансов прекращает действие билета. */
export type DeviceGrant = HomeApproval & { shadow: string; gen: number };

// Секрет только хоста. Отдельный ключ и префикс исключают использование билета как JWT сессии.
function ticketKey(secret: string) {
  return Buffer.from(hkdfSync('sha256', secret, '', TICKET, 32));
}

export function signDeviceTicket(grant: DeviceGrant, approvedAt: number, now: number, secret: string) {
  const iat = Math.floor(Math.min(now, approvedAt) / 1000);
  const exp = iat + DEVICE_WINDOW_S;
  const token = jwt.sign({ ...grant, iat, exp }, ticketKey(secret), { algorithm: 'HS256' });
  return { ticket: TICKET + token, expires_at: exp * 1000 };
}

export function verifyDeviceTicket(ticket: string, host: string, now: number, secret: string) {
  if (!ticket.startsWith(TICKET) || ticket.length > 2048) return null;
  try {
    const grant = jwt.verify(ticket.slice(TICKET.length), ticketKey(secret), {
      algorithms: ['HS256'], clockTimestamp: Math.floor(now / 1000),
    }) as DeviceGrant & { iat: number; exp: number };
    if (grant.host !== host || !Number.isSafeInteger(grant.exp) || grant.exp - grant.iat !== DEVICE_WINDOW_S) return null;
    return grant;
  } catch {
    return null;
  }
}

export function newChallenge() {
  return randomBytes(32).toString('base64url');
}

/** Redis хранит только одноразовую отметку для конкретного билета. */
export function challengeKey(ticket: string, challenge: string) {
  return 'fed:device:proof:' + createHash('sha256').update(JSON.stringify([ticket, challenge])).digest('base64url');
}

export function verifyDeviceProof(ticket: string, spki: string, challenge: unknown, signature: unknown) {
  const key = deviceKey(spki);
  const sig = binary(signature, 64);
  if (!key || !sig || !binary(challenge, 32)) return false;
  const bytes = Buffer.from(JSON.stringify([PURPOSE, ticket, challenge]), 'utf8');
  return verify('sha256', bytes, { key, dsaEncoding: 'ieee-p1363' }, sig);
}
