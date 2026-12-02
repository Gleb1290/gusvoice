import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { ParticipantInfo_State, TrackSource, TrackType } from 'livekit-server-sdk';
import { BOT_API_FEATURES, BOT_API_VERSION, botListeningStamp, validBotListeningStamp } from './botRules.js';
import { voiceListeningParams, wireVoiceListening } from './botWire.js';
import {
  BOT_LISTENING_MAX_PARTICIPANTS, BOT_LISTENING_MAX_SOURCES, guestMicrophoneName,
  listeningDigest, mayConfirmHumanVoice, newListeningProof, selectListeningSources, type ListeningParticipant,
} from './listeningPolicy.js';

type Track = ListeningParticipant['tracks'][number];

const mic = (sid: string, extra?: Partial<Track>): Track => ({
  sid, type: TrackType.AUDIO, source: TrackSource.MICROPHONE, muted: false, name: '', ...extra,
});
const peer = (identity: string, sid: string, tracks = [mic('TR_' + sid)]): ListeningParticipant => ({
  identity, sid, state: ParticipantInfo_State.ACTIVE, tracks,
});

it('подтверждение проходит только для SID, который с сервера видит маркер выданного proof', () => {
  const proof = newListeningProof();
  const live = { sid: 'PA_supported', metadata: JSON.stringify({ botListeningProof: listeningDigest(proof) }) };
  assert.equal(mayConfirmHumanVoice(live, 'PA_supported', proof), true);
  assert.equal(mayConfirmHumanVoice(live, 'PA_rejoined', proof), false);
  assert.equal(mayConfirmHumanVoice(live, 'PA_supported', newListeningProof()), false);
  assert.equal(mayConfirmHumanVoice({ ...live, metadata: '{}' }, 'PA_supported', proof), false);
  assert.equal(mayConfirmHumanVoice(null, 'PA_supported', proof), false);
});

it('старому клиенту с тем же аккаунтом не переходит микрофон после смены SID', () => {
  const previous = peer('human', 'PA_supported');
  const current = peer('human', 'PA_old_client');
  const confirmed = new Set([previous.sid]);
  assert.deepEqual(selectListeningSources([previous], confirmed, new Map()), [{
    identity: 'human', participantSid: 'PA_supported', trackSid: 'TR_PA_supported',
  }]);
  assert.deepEqual(selectListeningSources([current], confirmed, new Map()), []);
});

it('из выданных источников исключены камера, звук экрана, заглушённый микрофон и неактивная сессия', () => {
  const human = peer('human', 'PA_human', [
    mic('camera', { source: TrackSource.CAMERA, type: TrackType.VIDEO }),
    mic('stream-audio', { source: TrackSource.SCREEN_SHARE_AUDIO }),
    mic('muted', { muted: true }),
    mic('wrong-kind', { type: TrackType.VIDEO }),
    mic('mic'),
  ]);
  const inactive = { ...peer('reconnecting', 'PA_reconnect'), state: ParticipantInfo_State.JOINING };
  const bot = peer('bot', 'PA_bot');
  const noChoice = peer('unconfirmed', 'PA_unconfirmed');
  assert.deepEqual(selectListeningSources([human, bot, inactive, noChoice],
    new Set([human.sid, inactive.sid]), new Map()), [
    { identity: 'human', participantSid: 'PA_human', trackSid: 'mic' },
  ]);
});

it('гостевой микрофон требует текущие SID relay, браузера и публикации', () => {
  const oldName = guestMicrophoneName('PA_guest_old', 'TR_1');
  const newName = guestMicrophoneName('PA_guest_new', 'TR_2');
  const guest = peer('voiceguest:guest', 'PA_relay', [
    mic('TR_old', { name: oldName }), mic('TR_new', { name: newName }),
    mic('TR_screen', { name: newName, source: TrackSource.SCREEN_SHARE_AUDIO }),
  ]);
  assert.deepEqual(selectListeningSources([guest], new Set([guest.sid]), new Map()), []);
  assert.deepEqual(selectListeningSources([guest], new Set(),
    new Map([['PA_other_relay', new Set([newName])]])), []);
  assert.deepEqual(selectListeningSources([guest], new Set(),
    new Map([[guest.sid, new Set([newName])]])), [
    { identity: guest.identity, participantSid: guest.sid, trackSid: 'TR_new' },
  ]);
});

it('старый голосовой токен бота теряет допуск при смене комнаты, личности или поколения токена', () => {
  const stamp = botListeningStamp('test-token-hash', 'channel_first', 'bot');
  assert.equal(validBotListeningStamp(stamp, 'test-token-hash', 'channel_first', 'bot'), true);
  assert.equal(validBotListeningStamp(stamp, 'rotated-token-hash', 'channel_first', 'bot'), false);
  assert.equal(validBotListeningStamp(stamp, 'test-token-hash', 'channel_second', 'bot'), false);
  assert.equal(validBotListeningStamp(stamp, 'test-token-hash', 'channel_first', 'other'), false);
  assert.equal(validBotListeningStamp(undefined, 'test-token-hash', 'channel_first', 'bot'), false);
});

it('Bot API объявляет прослушивание и принимает необязательную комнату поколения', () => {
  const room = 'botlisten_' + newListeningProof();
  assert.equal(BOT_API_VERSION, 5);
  assert.ok(BOT_API_FEATURES.includes('voice_listening'));
  assert.deepEqual(voiceListeningParams.parse({ chat_id: 'channel' }), { chat_id: 'channel' });
  assert.deepEqual(voiceListeningParams.parse({ chat_id: 'channel', room }), { chat_id: 'channel', room });
  assert.equal(voiceListeningParams.safeParse({ chat_id: 'channel', room: 'channel_ordinary' }).success, false);
  assert.equal(wireVoiceListening.safeParse({ room, url: 'wss://example.invalid', token: 'ticket',
    expires_in: 30, renew_in: 15 }).success, true);
});

it('миграция закрывает прослушивание по умолчанию и меняет поколение после удаления допуска', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE users (id text PRIMARY KEY, deleted_at timestamptz);
      CREATE TABLE bots (user_id text PRIMARY KEY REFERENCES users);
      CREATE TABLE channels (id text PRIMARY KEY);
      CREATE TABLE server_bots (server_id text, bot_id text, PRIMARY KEY (server_id, bot_id));
      INSERT INTO users (id) VALUES ('bot'), ('person'), ('other');
      INSERT INTO bots VALUES ('bot');
      INSERT INTO channels VALUES ('voice');
      INSERT INTO server_bots VALUES ('server', 'bot');
    `);
    await db.exec(await readFile(new URL('../../drizzle/0176_bot_listening.sql', import.meta.url), 'utf8'));
    const bot = await db.query<{ listening_allowed: boolean }>('SELECT listening_allowed FROM bots');
    assert.deepEqual(bot.rows, [{ listening_allowed: false }]);

    const grant = () => db.query<{ generation: string }>(`
      INSERT INTO bot_listening_channels (server_id, bot_id, channel_id)
      VALUES ('server', 'bot', 'voice') RETURNING generation
    `);
    const first = await grant();
    await db.exec("DELETE FROM server_bots WHERE server_id = 'server' AND bot_id = 'bot'");
    const removed = await db.query('SELECT generation FROM bot_listening_channels');
    assert.deepEqual(removed.rows, []);
    await db.exec("INSERT INTO server_bots VALUES ('server', 'bot')");
    const second = await grant();
    assert.notEqual(first.rows[0].generation, second.rows[0].generation);

    await db.exec(`
      INSERT INTO bot_listening_consents VALUES ('person', 'bot', true), ('other', 'bot', false);
      UPDATE users SET deleted_at = now() WHERE id = 'person';
    `);
    const choices = await db.query('SELECT user_id, allowed FROM bot_listening_consents');
    assert.deepEqual(choices.rows, [{ user_id: 'other', allowed: false }]);
  } finally {
    await db.close();
  }
});

it('выборка ограничивает количество источников и закрывает доступ при переполнении списка участников', () => {
  const people = Array.from({ length: BOT_LISTENING_MAX_PARTICIPANTS + 1 },
    (_, index) => peer('human-' + index, 'PA_' + index));
  const approved = new Set(people.map(({ sid }) => sid));
  assert.equal(selectListeningSources(people.slice(1), approved, new Map()).length, BOT_LISTENING_MAX_SOURCES);
  assert.deepEqual(selectListeningSources(people, approved, new Map()), []);
});
