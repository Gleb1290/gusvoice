import assert from 'node:assert/strict';
import { it } from 'node:test';
import { sendChannelText } from './channelSendReceipt.js';

const attempt = { authorId: 'guest', clientId: 'key', channelId: 'channel' };
const sent = { id: 'm', channelId: attempt.channelId, author: { id: attempt.authorId } };
const confirmed = { ...sent, clientId: attempt.clientId };
const lost = new TypeError('network');
const pause = async () => {};
const current = () => true;
const failed = async (): Promise<typeof sent> => { throw lost; };

it('полученный ответ принимается без дополнительного запроса, даже если на старом сервере нет ключа', async () => {
  let reads = 0;
  assert.equal(await sendChannelText(attempt, async () => sent, async () => {
    reads++;
    return [];
  }, current, pause), sent);
  assert.equal(reads, 0);
});

it('после обрыва гость находит сохранённое сообщение без повторной отправки', async () => {
  let posts = 0;
  let reads = 0;
  const found = await sendChannelText(attempt, async () => {
    posts++;
    throw lost;
  }, async () => {
    if (++reads === 1) throw Object.assign(new Error(), { timeout: true });
    return [confirmed];
  }, current, pause);
  assert.equal(found, confirmed);
  assert.deepEqual([posts, reads], [1, 2]);
});

it('чужая, соседняя или последняя строка старого хоста без точного ключа не подтверждает доставку', async () => {
  for (const other of [sent, { ...confirmed, clientId: 'other' }, { ...confirmed, channelId: 'other' },
    { ...confirmed, author: { id: 'other' } }]) {
    await assert.rejects(sendChannelText(attempt, failed, async () => [other], current, pause), (err) => err === lost);
  }
});

it('смена аккаунта до запроса отменяет сверку, а во время запроса отбрасывает уже полученный ответ', async () => {
  for (const before of [true, false]) {
    let active = true;
    let reads = 0;
    await assert.rejects(sendChannelText(attempt, failed, async () => {
      reads++;
      active = false;
      return [confirmed];
    }, () => active, async () => { if (before) active = false; }), (err) => err === lost);
    assert.equal(reads, before ? 0 : 1);
  }
});

it('явный отказ не запускает сверку, постоянная потеря связи ограничивает число запросов', async () => {
  let reads = 0;
  const denied = Object.assign(new Error(), { status: 403 });
  const lookup = async () => { reads++; return []; };
  await assert.rejects(sendChannelText(attempt, async () => { throw denied; }, lookup, current, pause), (err) => err === denied);
  assert.equal(reads, 0);
  await assert.rejects(sendChannelText(attempt, failed, lookup, current, pause), (err) => err === lost);
  assert.equal(reads, 2);
});
