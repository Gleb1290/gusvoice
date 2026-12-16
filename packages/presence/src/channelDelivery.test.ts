import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { PresenceServerMessage, VoiceParticipant } from '@gusvoice/shared';
import { createPresenceSocketSession } from './presenceSession.js';

function channel(channelId: string, user?: string) {
  return {
    t: 'presence.channel' as const, channelId,
    participants: user ? [{ userId: user } as VoiceParticipant] : [],
    occupiedMs: user ? 500 : null,
  };
}

function lab() {
  const sent: PresenceServerMessage[] = [];
  let allowed = ['one'];
  const pending: (() => void)[] = [];
  const session = createPresenceSocketSession({
    verifyToken: () => ({}),
    fetchVisible: async () => ({ outcome: 'ok', visible: new Set(allowed) }),
    snapshot: async (ids) => {
      await new Promise<void>((resolve) => pending.push(resolve));
      return { t: 'presence.snapshot', channels: Object.fromEntries([...ids].map((id) => [id, []])), occupied: {} };
    },
    send: (msg) => sent.push(msg),
    close: () => assert.fail('unexpected close'),
  });
  return { sent, session, pending, allow: (...ids: string[]) => { allowed = ids; } };
}

it('вход во время загрузки снимка виден после него, скрытый канал не выдаётся', async () => {
  const { session, sent, pending } = lab();
  const ready = session.identify('test');
  await Promise.resolve();
  session.channel(channel('one', 'a'));
  session.channel(channel('private', 'b'));
  pending[0]();
  await ready;
  assert.deepEqual(sent.map((m) => m.t), ['presence.snapshot', 'presence.channel']);
  assert.deepEqual(sent.at(-1), channel('one', 'a'));
  session.channel(channel('one'));
  assert.deepEqual(sent.at(-1), channel('one'));
});

it('выход последнего участника во время обновления прав заменяет более ранний вход', async () => {
  const { session, sent, pending, allow } = lab();
  const ready = session.identify('test');
  await Promise.resolve();
  pending[0]();
  await ready;
  allow('two');
  const refresh = session.refresh();
  await Promise.resolve();
  session.channel(channel('two', 'a'));
  session.channel(channel('two'));
  session.channel(channel('one', 'b'));
  pending[1]();
  await refresh;
  assert.equal(sent.length, 3);
  assert.deepEqual(sent.at(-1), channel('two'));
});

it('после отзыва прав запоздалый снимок и накопленные изменения не возвращают скрытый канал', async () => {
  const { session, sent, pending, allow } = lab();
  const ready = session.identify('test');
  await Promise.resolve();
  session.channel(channel('one', 'a'));
  allow();
  const refresh = session.refresh();
  await Promise.resolve();
  pending[1]();
  await refresh;
  pending[0]();
  await ready;
  assert.deepEqual(sent, [{ t: 'presence.snapshot', channels: {}, occupied: {} }]);
});
