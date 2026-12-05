import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activityChangeAudience, visibleBotActivities, type BotActivityTarget } from './botActivityDeliveryRules.js';

const global: BotActivityTarget & { text: string } = { text: 'Общий' };
const local = { server_id: 'a', text: 'Только сервер A' };
const elsewhere = { server_id: 'b', text: 'Только сервер B' };
const voice = { server_id: 'a', chat_id: 'room', text: 'Только голос A' };

test('в ЛС доходит только общий статус, в серверном списке учитываются сервер и право видеть голос', async () => {
  const values = [global, local, elsewhere, voice, { chat_id: 'room', text: 'Нет сервера' }];
  assert.deepEqual(await visibleBotActivities(values, { kind: 'dm' }), [global]);
  const view = { kind: 'server' as const, serverId: 'a' };
  const visible = await visibleBotActivities(values, { ...view, canSeeChannel: async (id) => id === 'room' });
  assert.deepEqual(visible, [global, local, voice]);
  assert.deepEqual(await visibleBotActivities(values, { ...view, canSeeChannel: async () => false }), [global, local]);
});

test('серверная область запрашивает аудиторию только указанного сервера', async () => {
  const args: (string | undefined)[][] = [];
  const recipients = await activityChangeAudience([local, local], {
    server: async (...ids) => { args.push(ids); return ['member']; },
    dm: async () => { throw new Error('ЛС не входят в область сервера'); },
  });
  assert.deepEqual(args, [['a', undefined]]);
  assert.deepEqual([...recipients], ['member']);
});

test('голосовая область требует пару сервера и канала, общий статус догоняет ЛС', async () => {
  const readers = {
    server: async (serverId?: string, channelId?: string) =>
      serverId === 'a' && channelId === 'room' ? ['voice-viewer'] : ['member'],
    dm: async () => ['dm-viewer', 'member'],
  };
  assert.deepEqual([...await activityChangeAudience([voice], readers)], ['voice-viewer']);
  assert.deepEqual([...await activityChangeAudience([global], readers)], ['member', 'dm-viewer']);
  assert.deepEqual([...await activityChangeAudience([{ chat_id: 'room' }], readers)], []);
});
