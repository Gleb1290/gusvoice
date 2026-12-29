import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPresenceSocketSession } from './presenceSession.js';

test('адресный отзыв сразу прекращает выдачу присутствия, не трогает новый вход и другие аккаунты', async () => {
  let closed = 0;
  const session = createPresenceSocketSession({
    verifyToken: () => ({ sub: 'guest', gen: 2 }),
    fetchVisible: async () => ({ outcome: 'ok', visible: new Set(['room']) }),
    snapshot: async () => ({ t: 'presence.snapshot', channels: {}, occupied: {} }),
    send: () => {}, close: () => { closed++; },
  });
  await session.identify('device');
  session.revoke('other', 3);
  session.revoke('guest', 2);
  assert.equal(session.visible.size, 1);
  session.revoke('guest', 3);
  session.revoke('guest', 3);
  assert.equal(closed, 1);
  assert.equal(session.visible.size, 0);
  assert.equal(session.token, null);
});

test('истечение доверия снимает видимость каналов даже при недоступном API и не закрывает соседний сокет', async (ctx) => {
  let now = 0, closed = 0;
  let run: () => void = () => assert.fail();
  ctx.mock.method(Date, 'now', () => now);
  ctx.mock.method(globalThis, 'setTimeout', (fn: () => void, ms: number) => {
    assert.ok(ms > 0 && ms <= 2_147_483_647);
    run = () => { now += ms; fn(); };
    return 1;
  });
  const create = () => createPresenceSocketSession({
    verifyToken: token => token === 'device' ? { deviceUntil: 90 * 86_400 } : {},
    fetchVisible: async () => now ? { outcome: 'unavailable' } : { outcome: 'ok', visible: new Set(['room']) },
    snapshot: async () => ({ t: 'presence.snapshot', channels: {}, occupied: {} }),
    send: () => {}, close: () => { closed++; },
  });
  const guest = create(), sibling = create();
  await guest.identify('device');
  await sibling.identify('ordinary');
  run();
  assert.equal(await guest.refresh(), 'unavailable');
  assert.equal(guest.visible.size, 1);
  for (let i = 0; i < 3; i++) run();
  assert.equal(now, 90 * 86_400_000);
  assert.equal(closed, 1);
  assert.equal(guest.visible.size, 0);
  assert.equal(guest.token, null);
  assert.equal(sibling.visible.size, 1);
});
