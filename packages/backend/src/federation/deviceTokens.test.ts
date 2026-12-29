import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import { FED_IDENTITY_SKEW_MS, FED_IDENTITY_TTL_MS } from '@gusvoice/shared';
import { voiceAdmissionTtl } from '../livekitRules.js';
import { approveDevice, deviceKey, signDeviceTicket, verifyApproval, verifyDeviceTicket } from './deviceTokens.js';
import { peekIdentityToken } from './identityToken.js';

const now = 1_800_000_000_000;
const home = generateKeyPairSync('ed25519');
const key = { kid: 'sample', privateKeyDer: home.privateKey.export({ type: 'pkcs8', format: 'der' }) };
const lookup = async () => home.publicKey.export({ type: 'spki', format: 'der' });
const spki = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64url');
const device = { host: 'host', home: 'home', owner: 'user', homeGen: 2, spki };

test('подтверждение проверяет формат ключа, подпись, срок действия и допустимую разницу часов', async () => {
  assert.ok(deviceKey(spki));
  assert.equal(deviceKey(spki + '='), null);
  assert.equal(deviceKey((await lookup()).toString('base64url')), null);
  assert.equal(deviceKey(Buffer.alloc(91).toString('base64url')), null);
  const { token, expires_at } = approveDevice(device, key, now);
  assert.equal(expires_at, now + FED_IDENTITY_TTL_MS);
  assert.equal(peekIdentityToken(token), null);
  const at = (time: number) => verifyApproval(token, lookup, () => time);
  assert.equal((await at(expires_at - 1))?.spki, spki);
  assert.equal(await at(expires_at), null);
  assert.ok(await at(now - FED_IDENTITY_SKEW_MS));
  assert.equal(await at(now - FED_IDENTITY_SKEW_MS - 1), null);
  assert.equal(await verifyApproval(token, async () => null, () => now), null);
  const other = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' });
  assert.equal(await verifyApproval(token, async () => other, () => now), null);
});

test('билет привязан к хосту и не получает лишнего времени при расхождении часов', () => {
  const grant = { ...device, shadow: 'shadow', gen: 1 };
  for (const skew of [0, -60_000, 60_000]) {
    const { ticket, expires_at } = signDeviceTicket(grant, now + skew, now, 'sample');
    assert.equal(expires_at, now + Math.min(0, skew) + 90 * 86_400_000);
    assert.equal(peekIdentityToken(ticket), null);
    assert.equal(verifyDeviceTicket(ticket, 'host', expires_at - 1, 'sample')?.shadow, 'shadow');
    assert.equal(verifyDeviceTicket(ticket, 'host', expires_at, 'sample'), null);
    assert.equal(verifyDeviceTicket(ticket, 'other', now, 'sample'), null);
    assert.equal(verifyDeviceTicket(ticket, 'host', now, 'changed'), null);
  }
});

test('гостевой допуск в голос, на экран и перенос в закрытый канал ограничен оставшимся временем', () => {
  const sec = now / 1000;
  assert.equal(voiceAdmissionTtl(undefined, now), '4h');
  assert.equal(voiceAdmissionTtl(undefined, now, true), '30s');
  assert.equal(voiceAdmissionTtl(sec + 86_400, now), '14400s');
  assert.equal(voiceAdmissionTtl(sec + 86_400, now, true), '30s');
  assert.equal(voiceAdmissionTtl(sec + 10, now, true), '9s');
  assert.equal(voiceAdmissionTtl(sec + 2, now + 999), '1s');
  assert.throws(() => voiceAdmissionTtl(sec + 1, now), { statusCode: 401 });
  assert.throws(() => voiceAdmissionTtl(sec, now), { statusCode: 401 });
});
