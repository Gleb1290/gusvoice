import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { Permission as P } from '@gusvoice/shared';
import { ParticipantInfo, ParticipantPermission, Room, TrackSource } from 'livekit-server-sdk';
import { effectiveMemberRoles, isExternalMember, memberBasePermissions } from '../src/audienceRules.js';
import { createTestDb, truncateAll, type TestDb } from './harness.js';

let t: TestDb;
let access: typeof import('../src/permissions.js');
let change: typeof import('../src/externalPolicy.js').changeExternalPolicy;
const view = P.VIEW_CHANNEL;
const base = view | P.READ_HISTORY | P.CONNECT;

before(async () => {
  t = await createTestDb();
  access = await import('../src/permissions.js');
  change = (await import('../src/externalPolicy.js')).changeExternalPolicy;
});

after(async () => {
  await t?.close();
  await (await import('../src/db/index.js')).pool.end();
});

test('после входа счётчик комнаты может отставать, отзыв прав охватывает и такую комнату', async () => {
  const { activeVoiceRooms } = await import('../src/livekit.js');
  const rooms = await activeVoiceRooms(['new', 'active'], {
    async listRooms(names) {
      assert.deepEqual(names, ['new', 'active']);
      return [
        new Room({ name: 'new', numParticipants: 0 }),
        new Room({ name: 'active', numParticipants: 2 }),
        new Room({ name: 'other', numParticipants: 3 }),
      ];
    },
  });
  assert.deepEqual(rooms, ['new', 'active']);
});

beforeEach(async () => {
  await truncateAll(t.raw);
  await t.raw.exec(`
    INSERT INTO users (id, username, display_name, password_hash, home_instance_id, home_user_id) VALUES
      ('owner','owner','Owner','test',NULL,NULL),
      ('local','local','Member','test',NULL,NULL),
      ('remote','outside@b','Member','test','b','local'),
      ('third','outside@c','Member','test','c','local'),
      ('gone','gone@b','Member','test','b','removed');
    INSERT INTO servers(id,name,owner_id,federated_access) VALUES ('s','Example','owner',true);
    INSERT INTO server_members(server_id,user_id,state) VALUES
      ('s','owner','active'), ('s','local','active'), ('s','remote','active'), ('s','third','active'), ('s','gone','closed_by_host');
    INSERT INTO roles (id, server_id, name, permissions, is_everyone)
      VALUES ('all','s','everyone','${base}',true);
    INSERT INTO categories(id,server_id,name) VALUES ('f','s','General');
    INSERT INTO channels(id,server_id,category_id,name,type) VALUES
      ('t','s','f','Text','text'), ('v','s','f','Voice','voice');
  `);
});

async function legacy() {
  await t.raw.exec(`
    INSERT INTO roles (id, server_id, name, permissions, is_guests) VALUES ('old','s','Legacy','${view}',true);
    INSERT INTO category_overwrites(category_id,target_id,target_type,deny) VALUES ('f','old','role','${view}');
    INSERT INTO channel_overwrites(channel_id,target_id,target_type,deny) VALUES ('v','old','role','${P.CONNECT}');
    INSERT INTO channel_overwrites(channel_id,target_id,target_type,allow) VALUES ('t','third','member','${view}');
  `);
}

async function preview(separate: boolean) {
  const result = await change('s', 'owner', separate);
  assert(result.ok, JSON.stringify(result));
  assert.equal(result.saved, undefined);
  return result.preview;
}

async function apply(separate: boolean) {
  const { revision } = await preview(separate);
  const result = await change('s', 'owner', separate, revision);
  assert(result.ok && result.saved, JSON.stringify(result));
  return result.saved;
}

async function sameVisibility(userId: string, channel: string, expected: boolean) {
  const single = await access.getChannelPermissions(channel, userId);
  const many = await access.getChannelPermissionsForServers(userId, ['s']);
  const server = await access.getServerChannelPermissions('s', userId);
  const audience = await access.getChannelAudience(channel);
  assert.equal(single?.permissions, many.get('s')?.perms.get(channel));
  assert.equal(single?.permissions, server?.get(channel));
  assert.equal(!!((single?.permissions ?? 0n) & view), expected);
  assert.equal(audience?.userIds.includes(userId), expected);
}

test('изменение общей базы сразу меняет видимость в каналах для всех допущенных участников', async () => {
  for (const id of ['local', 'remote', 'third']) await sameVisibility(id, 't', true);
  await sameVisibility('gone', 't', false);
  await t.raw.exec("UPDATE roles SET permissions = '0' WHERE id = 'all'");
  for (const id of ['local', 'remote', 'third']) await sameVisibility(id, 't', false);
  await sameVisibility('owner', 't', true);
});

test('перенос маршрута не меняет сторону сервера у двух людей с одинаковым локальным id', () => {
  const roles = [
    { id: 'all', permissions: String(base), isEveryone: true },
    { id: 'outside', permissions: '0', isEveryone: false },
  ];
  for (const route of ['a','b','c']) {
    const localize = (instance: string) => route === instance ? null : instance;
    const rights = (home: string) => memberBasePermissions(effectiveMemberRoles(roles, [],
      isExternalMember(localize(home), localize('a')), 'outside'));
    assert.equal(rights('a'), base);
    assert.equal(rights('b'), 0n);
    assert.equal(rights('c'), 0n);
  }
});

test('архивирование и возврат старого ограничения сохраняют слои личных и общих исключений', async () => {
  await legacy();
  const proposal = await preview(false);
  assert.equal(proposal.memberCount, 2);
  assert.equal(proposal.overrides.length, 2);
  assert.equal(proposal.changes.find((g) => g.userIds.includes('remote'))?.channels.find((c) => c.id === 't')?.before, '0');
  assert.equal(proposal.changes.find((g) => g.userIds.includes('third'))?.channels.find((c) => c.id === 't')?.before, String(view));
  await sameVisibility('remote', 't', false);
  await sameVisibility('third', 't', true);
  await sameVisibility('local', 't', true);
  const joined = await apply(false);
  assert.equal(joined.roles.length, 1);
  await sameVisibility('remote', 't', true);
  assert.equal((await preview(true)).source, 'archive');
  const restored = await apply(true);
  assert.notEqual(restored.roleId, 'old');
  assert.deepEqual((await access.getMemberContext('s', 'remote'))?.roleIds, [restored.roleId]);
  await sameVisibility('remote', 't', false);
  await sameVisibility('third', 't', true);
  await sameVisibility('gone', 'v', false);
  assert.equal((await access.getChannelPermissions('v','remote'))?.permissions, 0n);
});

test('отдельная база заменяет общую, роль добавляет права, а личный запрет остаётся последним', async () => {
  const saved = await apply(true);
  assert.equal(saved.roles.find((r) => r.isGuests)?.permissions, String(base));
  await t.raw.exec(`
    UPDATE roles SET permissions = '0' WHERE is_guests;
    INSERT INTO roles(id,server_id,name,permissions) VALUES ('extra','s','Extra','${P.SEND_MESSAGES}');
    INSERT INTO member_roles(server_id,user_id,role_id) VALUES ('s','remote','extra');
    INSERT INTO channel_overwrites(channel_id,target_id,target_type,allow,deny) VALUES
      ('t','all','role','0','${view}'),('t','extra','role','${view}','0');
  `);
  assert.equal((await access.getMemberContext('s','remote'))?.serverPermissions, P.SEND_MESSAGES);
  await sameVisibility('remote','t',true);
  await sameVisibility('third','t',false);
  await t.raw.exec(`INSERT INTO channel_overwrites(channel_id,target_id,target_type,deny) VALUES ('t','remote','member','${view}')`);
  await sameVisibility('remote','t',false);
});

test('изменение исключения после сравнения и повтор запроса не применяют устаревшие права', async () => {
  await legacy();
  const first = await preview(false);
  await t.raw.exec("DELETE FROM channel_overwrites WHERE target_id = 'third'");
  const stale = await change('s','owner',false,first.revision);
  assert(!stale.ok && stale.code === 409);
  await sameVisibility('third','t',false);
  const second = await preview(false);
  assert((await change('s','owner',false,second.revision)).ok);
  assert.equal((await change('s','owner',false,second.revision)).ok,false);
  await apply(true);
  assert.equal((await change('s','owner',false,second.revision)).ok,false);
});

test('старое разрешение канала не восстанавливает доступ после запрета в общей базе', async () => {
  await legacy();
  await t.raw.exec(`UPDATE channel_overwrites SET allow = '${view}' WHERE target_id = 'old'`);
  await apply(false);
  await t.raw.exec(`UPDATE roles SET permissions = '${P.CONNECT}' WHERE id = 'all'`);
  assert.equal((await preview(true)).source, 'current-safe');
  await apply(true);
  await sameVisibility('remote','v',false);
});

test('чужая ревизия, ручная привязка системной роли и отсутствие владения останавливают переход', async () => {
  await legacy();
  await t.raw.exec(`UPDATE roles SET permissions = '${base | P.ADMINISTRATOR}' WHERE is_everyone`);
  const proposal = await preview(false);
  for (const actor of ['local','gone','third']) {
    for (const revision of [undefined, proposal.revision]) {
      const result = await change('s',actor,false,revision);
      assert(!result.ok && result.code === 403);
    }
  }
  await t.raw.exec("INSERT INTO member_roles(server_id,user_id,role_id) VALUES ('s','remote','all')");
  const conflict = await change('s','owner',false);
  assert(!conflict.ok && conflict.code === 409);
  assert.equal((await access.getMemberContext('s', 'remote'))?.serverPermissions,
    (await access.getMemberContext('s', 'local'))?.serverPermissions);
});

test('замок экономики не обходится заменой базы, права бота не получают наследственный админский доступ', async () => {
  await legacy();
  await t.raw.exec(`
    UPDATE servers SET economy_instance_only = true;
    UPDATE roles SET permissions = '${base | P.ADMINISTRATOR | P.MANAGE_ECONOMY}', economy_for_humans_only = true WHERE is_everyone;
  `);
  const result = await change('s','owner',false);
  assert(!result.ok && result.code === 403);
  const bot = memberBasePermissions([{ permissions: String(base | P.ADMINISTRATOR | P.MANAGE_ECONOMY), economyForHumansOnly: true }], true);
  assert.equal(bot, base);
});

test('пересчёт в действующей комнате сохраняет слушателя, ретранслятор, бота и разрешённые источники', async () => {
  const { syncVoice } = await import('../src/voiceAccess.js');
  const { narrowedVoiceGrant } = await import('../src/livekit.js');
  await legacy();
  await t.raw.exec(`
    UPDATE users SET bot = true WHERE id = 'local';
    UPDATE roles SET permissions = '${base | P.SPEAK}' WHERE is_everyone;
    INSERT INTO channel_overwrites(channel_id,target_type,target_id,allow)
      VALUES ('v','member','third','${base | P.SPEAK | P.VIDEO}');
  `);
  const dropped: string[] = [];
  const restricted: string[] = [];
  const grant = new ParticipantPermission({
    canPublish: true, canSubscribe: true, canPublishSources: [TrackSource.CAMERA, TrackSource.SCREEN_SHARE],
  });
  const botGrant = new ParticipantPermission({ canPublish: true, canSubscribe: false, canPublishSources: [TrackSource.MICROPHONE] });
  await syncVoice('s', {
    activeVoiceRooms: async (names) => names,
    listVoiceParticipants: async () => ['voiceguest:1', 'botlisten-relay:relay', 'remote', 'remote#screen',
      'local', 'gone', 'third', 'third#screen'].map((identity) => new ParticipantInfo({
      identity, permission: identity === 'local' ? botGrant : grant,
    })),
    disconnectUser: async (_, identity) => { dropped.push(identity); },
    restrictVoicePublishing: async (_, identity, old, sources, data) => {
      const next = narrowedVoiceGrant(old, sources, data);
      if (!next) return;
      assert.deepEqual(next.canPublishSources, [TrackSource.CAMERA]);
      assert.equal(next.canSubscribe, true);
      restricted.push(identity);
    },
  });
  assert.deepEqual(dropped, ['remote', 'remote#screen', 'gone', 'third#screen']);
  assert.deepEqual(restricted, ['third']);
});
