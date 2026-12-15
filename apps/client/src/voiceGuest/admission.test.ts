import assert from 'node:assert/strict';
import { it } from 'node:test';
import { guestAdmissionState, type GuestAdmission } from './admission';

const pending: GuestAdmission = { nickname: 'Гость', retryKey: 'a'.repeat(64) };
const saved: GuestAdmission = { ...pending, sessionToken: 'guest-session' };

it('без сохранённого допуска новый гость может начать вход по приглашению', () => {
  assert.deepEqual(guestAdmissionState(null), { phase: 'ready', admission: null });
});

it('после оборванного первого входа без токена можно повторить его с прежним ключом', () => {
  assert.deepEqual(guestAdmissionState(pending), { phase: 'ready', admission: pending });
});

it('сохранённый допуск открывается на перерыве с тем же ником и токеном', () => {
  assert.deepEqual(guestAdmissionState(saved), { phase: 'paused', admission: saved, token: 'guest-session' });
});

it('незавершённый окончательный выход блокирует возврат даже при наличии токена', () => {
  const leaving = { ...saved, leaving: true } as const;
  assert.deepEqual(guestAdmissionState(leaving), { phase: 'leave-failed', admission: leaving });
});

it('после окончательного выхода ссылка не предлагает новый вход или возврат', () => {
  assert.deepEqual(guestAdmissionState('ended'), { phase: 'ended' });
});
