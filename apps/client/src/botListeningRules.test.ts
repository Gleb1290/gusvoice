import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  guestBotChoices, listeningConfirmation, readBotListeners,
  rememberedGuestDecision, voiceProfileMetadata,
} from './botListeningRules';
import { getGuestBotListeners, getVoice, setGuestBotListening } from './voiceGuest/guestApi';

it('подтверждение строится только для действительного SID и доказательства из билета', () => {
  const proof = 'p'.repeat(43);
  assert.deepEqual(listeningConfirmation('PA_local', proof), { participantSid: 'PA_local', proof });
  assert.equal(listeningConfirmation('user-id', proof), null);
  assert.equal(listeningConfirmation(undefined, proof), null);
  assert.equal(listeningConfirmation('PA_local'), null);
  assert.equal(listeningConfirmation('PA_local', 'p'.repeat(42)), null);
});

it('обновление профиля в голосе сохраняет серверную метку входа', () => {
  const marker = 'm'.repeat(43);
  assert.deepEqual(JSON.parse(voiceProfileMetadata(JSON.stringify({
    priority: true, botListeningProof: marker, avatarUrl: 'before', bot: true,
  }), 'after')), { avatarUrl: 'after', priority: true, botListeningProof: marker });
  assert.deepEqual(JSON.parse(voiceProfileMetadata(undefined, null)), { avatarUrl: null, priority: false });
  assert.deepEqual(JSON.parse(voiceProfileMetadata('null', null)), { avatarUrl: null, priority: false });
});

it('снимок различает явное разрешение, отказ и отсутствие решения', () => {
  const bots = [true, false, null].map((allowed, index) => ({ id: String(index), name: 'Бот', allowed }));
  assert.deepEqual(readBotListeners({ bots }), bots);
  assert.deepEqual(readBotListeners({ bots: [] }), []);
  assert.throws(() => readBotListeners({ bots: [{ id: '1', name: 'Бот', allowed: 'false' }] }));
  assert.throws(() => readBotListeners({ bots: [{ id: '1', name: 'Бот' }] }));
});

it('гость восстанавливает выбор по инстансу и неизменяемому ID, включая отказ', () => {
  const saved = new Map<string, string>();
  const storage = () => ({
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => { saved.set(key, value); },
  });
  const choices = guestBotChoices(storage, 'https://voice.example');
  assert.equal(choices.set('stable-id', true), true);
  assert.equal(guestBotChoices(storage, 'https://voice.example').get('stable-id'), true);
  assert.equal(guestBotChoices(storage, 'https://other.example').get('stable-id'), null);
  assert.equal(guestBotChoices(storage, 'https://voice.example').get('another-id'), null);
  choices.set('stable-id', false);
  assert.equal(guestBotChoices(storage, 'https://voice.example').get('stable-id'), false);
});

it('сбой записи в хранилище не возвращает отозванное разрешение в текущей вкладке', () => {
  const choices = guestBotChoices(() => ({
    getItem: () => 'allow',
    setItem: () => { throw new Error('storage is read-only'); },
  }), 'https://voice.example');
  assert.equal(choices.get('id'), true);
  assert.equal(choices.set('id', false), false);
  assert.equal(choices.get('id'), false);
});

it('новый гостевой SID повторяет сохранённый выбор, а отказ для текущего SID сильнее старого разрешения', () => {
  assert.equal(rememberedGuestDecision(null, true), true);
  assert.equal(rememberedGuestDecision(null, false), false);
  assert.equal(rememberedGuestDecision(true, false), false);
  assert.equal(rememberedGuestDecision(false, true), null);
  assert.equal(rememberedGuestDecision(true, true), null);
  assert.equal(rememberedGuestDecision(null, null), null);
});

it('гостевой HTTP-запрос передаёт версию только из нового UI и пишет выбор для нужного SID с гостевым токеном', async (t) => {
  const priorWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const priorLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout, clearTimeout } });
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { origin: 'https://voice.example' } });
  t.after(() => {
    if (priorWindow) Object.defineProperty(globalThis, 'window', priorWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (priorLocation) Object.defineProperty(globalThis, 'location', priorLocation);
    else Reflect.deleteProperty(globalThis, 'location');
  });
  const sent: { path: string; method?: string; bearer: string | null; body?: BodyInit | null }[] = [];
  t.mock.method(globalThis, 'fetch', async (path: string, init?: RequestInit) => {
    sent.push({ path, method: init?.method, bearer: new Headers(init?.headers).get('Authorization'), body: init?.body });
    if (path === '/config.json') return new Response(null, { status: 404 });
    if (path.endsWith('/session/voice')) {
      return Response.json({ url: 'wss://voice.example', token: 'test-media-token', room: 'guest-room', participants: [] });
    }
    if (path.endsWith('/session/bot-listeners')) return Response.json({ bots: [] });
    return Response.json({ allowed: false });
  });
  const controller = new AbortController();
  await getVoice('test-session', controller.signal);
  await getVoice('test-session', controller.signal, true);
  await getGuestBotListeners('test-session', controller.signal);
  await setGuestBotListening('test-session', 'stable-bot', false, 'PA_current', controller.signal);
  controller.abort();
  await assert.rejects(setGuestBotListening('test-session', 'stable-bot', true, 'PA_expired', controller.signal));
  assert.deepEqual(sent.slice(1), [
    { path: '/api/voice-guest/session/voice', method: 'POST', bearer: 'Bearer test-session', body: undefined },
    { path: '/api/voice-guest/session/voice', method: 'POST', bearer: 'Bearer test-session', body: '{"botListening":1}' },
    { path: '/api/voice-guest/session/bot-listeners', method: undefined, bearer: 'Bearer test-session', body: undefined },
    { path: '/api/voice-guest/session/bot-listeners/stable-bot', method: 'PUT', bearer: 'Bearer test-session', body: '{"allowed":false,"participantSid":"PA_current"}' },
  ]);
});
