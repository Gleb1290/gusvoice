import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as rules from '../botListeningRules';
import { testVmImports } from '../testVmImports';
import * as voiceRules from '../voiceRules';
import { GuestApiError } from '../voiceGuest/guestApi';
import { click, environment, icon, load, React, sourceOf } from './R171.phoneHarness';

const settle = () => React.act(async () => { await Promise.resolve(); });

it('транспорт голосового канала сохраняет старый запрос и отправляет доказательство на инстанс активной комнаты', async () => {
  const source = new URL('../api.ts', import.meta.url);
  const requests: { url: string; init: RequestInit }[] = [];
  const proof = 'p'.repeat(43);
  const record = { id: 'voice-home', apiUrl: 'https://voice.example', token: 'test-account' };
  const module = { exports: {} as typeof import('../api') };
  const code = ts.transpileModule(readFileSync(source, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  runInNewContext(code, {
    module, exports: module.exports, localStorage: { getItem: () => null },
    require: testVmImports(source, { './config': {
      config: { apiUrl: 'https://other.example' }, instances: () => [record], activeInstance: () => null,
      activeInstanceId: () => null,
    } }),
    fetch: async (url: string, init: RequestInit) => {
      requests.push({ url, init });
      if (url.endsWith('/confirm')) return new Response(null, { status: 204 });
      if (url.includes('/me/bot-listening/')) return Response.json(JSON.parse(String(init.body)));
      return Response.json({ url: 'wss://voice.example', token: 'test-media-token', botListeningProof: proof });
    },
  });
  const api = module.exports.apiFor(record.id);
  await api.voiceToken('voice-channel');
  await api.voiceToken('voice-channel', 'move-ticket');
  const ticket = await api.voiceToken('voice-channel', 'move-ticket', 1);
  const signal = new AbortController().signal;
  await api.confirmBotListening('voice-channel', { participantSid: 'PA_current', proof: ticket.botListeningProof! }, signal);
  assert.deepEqual(await api.setMyBotListening('new/bot', true), { allowed: true });
  assert.deepEqual(requests.map(({ init }) => init.body && JSON.parse(String(init.body))), [
    undefined, { moveTicket: 'move-ticket' }, { botListening: 1, moveTicket: 'move-ticket' },
    { participantSid: 'PA_current', proof },
    { allowed: true },
  ]);
  assert.equal(requests[3].url, 'https://voice.example/api/channels/voice-channel/voice/bot-listening/confirm');
  assert.equal(requests[3].init.signal, signal);
  assert.equal(requests[4].url, 'https://voice.example/api/me/bot-listening/new%2Fbot');
});

it('интерфейс подтверждает текущий SID без выдачи согласия, а слушатель получает выбор один раз', async () => {
  await environment(async (_host, render) => {
    let bots: rules.BotListener[] = [];
    const choices: boolean[] = [];
    const confirmations: unknown[] = [];
    const handlers = new Map<string, () => void>();
    const room = {
      localParticipant: { sid: 'PA_current' },
      state: 'connected',
      on(event: string, handler: () => void) { handlers.set(event, handler); return this; },
      off(event: string) { handlers.delete(event); return this; },
    };
    const state = {
      voice: { token: 'voice-token' },
      voiceBotEars: null as { labels: ReadonlyMap<string, string> } | null,
    };
    const useStore = {
      getState: () => state,
      setState: (patch: Partial<typeof state>) => Object.assign(state, patch),
    };
    const api = {
      channelBotListeners: async () => ({ bots }),
      setMyBotListening: async (id: string, allowed: boolean) => {
        choices.push(allowed);
        bots = bots.map((bot) => bot.id === id ? { ...bot, allowed } : bot);
        return { allowed };
      },
      confirmBotListening: async (channel: string, body: unknown) => { confirmations.push({ channel, body }); },
    };
    const source = new URL('./BotListening.tsx', import.meta.url);
    const { VoiceBotListening } = load<typeof import('./BotListening')>(source, sourceOf('BotListening'), {
      'livekit-client': {
        RoomEvent: { ParticipantConnected: 'join', ParticipantDisconnected: 'leave', Reconnected: 'reconnect' },
      },
      '../api': { api }, '../botListeningRules': rules, '../config': {}, '../store': { useStore }, '../toast': {}, './ContextMenu': {},
      './Icon': { Icon: icon }, './botListening.css': {},
    }, { Event, EventTarget, CustomEvent, AbortController });
    const proof = 'p'.repeat(43);
    await render(React.createElement(VoiceBotListening, {
      client: api as never, accountId: 'human', channelId: 'channel', room: room as never, participantSid: 'PA_current', proof,
      voiceToken: 'voice-token',
    }));
    const voicePanel = () => document.querySelector<HTMLElement>('[aria-label="Доступ ботов к микрофону"]');
    assert.equal(voicePanel(), null);
    assert.deepEqual(choices, []);
    assert.deepEqual(confirmations, [{ channel: 'channel', body: { participantSid: 'PA_current', proof } }]);
    bots = [{ id: 'real-bot', name: 'Музыка', allowed: null }];
    await React.act(async () => handlers.get('join')?.());
    const panel = voicePanel();
    assert.ok(panel?.textContent?.includes('Музыка'));
    assert.match(state.voiceBotEars?.labels.get('real-bot') ?? '', /Ждёт согласия/);
    assert.equal(state.voiceBotEars?.labels.get('other-bot'), undefined);
    const buttons = () => [...voicePanel()!.querySelectorAll('button')];
    await React.act(async () => buttons().find((button) => button.textContent?.startsWith('Не разрешать'))?.click());
    await settle();
    assert.deepEqual(choices, [false]);
    assert.equal(voicePanel(), null);
    assert.match(state.voiceBotEars?.labels.get('real-bot') ?? '', /отказано/);
    bots.push({ id: 'another-bot', name: 'Радио', allowed: null });
    await React.act(async () => handlers.get('join')?.());
    assert.match(voicePanel()?.textContent ?? '', /Радио/);
    assert.doesNotMatch(voicePanel()?.textContent ?? '', /Музыка/);
    await React.act(async () => buttons().find((button) => button.textContent?.startsWith('Да, разрешить'))?.click());
    await settle();
    assert.deepEqual(choices, [false, true]);
    await React.act(async () => handlers.get('reconnect')?.());
    assert.equal(voicePanel(), null);
    assert.match(state.voiceBotEars?.labels.get('another-bot') ?? '', /доступ к моему микрофону разрешён/i);
    assert.deepEqual(confirmations, [{ channel: 'channel', body: { participantSid: 'PA_current', proof } }]);
  });
});

it('опрос молча переживает краткий сбой, показывает длительный и восстанавливается после повтора', async () => {
  await environment(async (_host, render) => {
    let failing = true;
    let reads = 0;
    let confirmations = 0;
    let tick: (() => void) | undefined;
    let delay = 0;
    const api = {
      channelBotListeners: async () => {
        reads++;
        if (failing) throw new Error('timeout');
        return { bots: [] };
      },
      confirmBotListening: async () => { confirmations++; },
    };
    const room = { state: 'connected', localParticipant: { sid: 'PA_test' },
      on() { return this; }, off() { return this; } };
    const clock = {
      addEventListener: window.addEventListener.bind(window), removeEventListener: window.removeEventListener.bind(window),
      setTimeout: (callback: () => void, ms: number) => {
        if (ms !== 5000) { tick = callback; delay = ms; }
        return ms;
      },
      clearTimeout: () => {},
    };
    const { VoiceBotListening } = load<typeof import('./BotListening')>(new URL('./BotListening.tsx', import.meta.url),
      sourceOf('BotListening'), { 'livekit-client': { RoomEvent: {} }, '../api': { api }, '../botListeningRules': rules, '../store': {}, '../config': {},
        '../toast': {}, './Icon': { Icon: icon }, './ContextMenu': {}, './botListening.css': {} },
      { Event, EventTarget, CustomEvent, AbortController, window: clock });
    await render(React.createElement(VoiceBotListening, { client: api as never, room: room as never,
      accountId: 'human', channelId: 'channel', participantSid: 'PA_test', proof: 'p'.repeat(43) }));
    const panel = () => document.querySelector<HTMLElement>('.voice-bot-listening');
    assert.equal(panel(), null);
    assert.equal(delay, 3000);
    window.dispatchEvent(new Event('focus'));
    assert.equal(reads, 1);
    await React.act(async () => tick!());
    assert.equal(panel(), null);
    await React.act(async () => tick!());
    assert.match(panel()?.textContent ?? '', /Не удалось проверить/);
    assert.equal(confirmations, 0);
    failing = false;
    await React.act(async () => panel()?.querySelector('button')?.click());
    assert.equal(panel(), null);
    assert.equal(confirmations, 1);
    assert.equal(delay, 12000);
  });
});

it('ПКМ предлагает первое согласие при пустом списке аккаунта и сохраняет его для выбранного бота', async () => {
  await environment(async (host, render) => {
    const requests: unknown[][] = [];
    let allowed: boolean | undefined;
    const api = {
      myBotListening: async () => ({ bots: allowed === undefined ? [] : [{ id: 'new', name: 'Новый бот', allowed }] }),
      channelBotListeners: () => assert.fail('ПКМ не загружает отдельный список канала'),
      setMyBotListening: async (id: string, value: boolean) => {
        requests.push([id, value]);
        allowed = value;
        return { allowed: value };
      },
    };
    const state = { user: { id: 'human' }, voice: null, instanceEpoch: 0 };
    const { BotListeningProfile } = load<typeof import('./BotListening')>(new URL('./BotListening.tsx', import.meta.url), sourceOf('BotListening'), {
      '../api': { api }, '../botListeningRules': rules, '../config': { activeInstanceId: () => null },
      '../store': { useStore: (select: (value: typeof state) => unknown) => select(state) },
      '../toast': {}, './Icon': { Icon: icon }, './botListening.css': {},
      './ContextMenu': { MenuItem: ({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) =>
        React.createElement('button', { role: 'menuitem', onClick, disabled }, label) },
    }, { Event, EventTarget, CustomEvent });
    await render(React.createElement(BotListeningProfile, { botId: 'new', name: 'Новый бот', channelId: 'channel', menu: true }));
    const grant = [...host.querySelectorAll('button')].find((button) => button.textContent?.startsWith('Да, разрешить'));
    assert.ok(grant);
    await React.act(async () => grant.click());
    assert.deepEqual(requests, [['new', true]]);
    assert.match(host.textContent ?? '', /Отозвать доступ/);
  });
});

it('плитка и список показывают подписанное ухо рядом с нотой только у слушателя текущего подключения', async () => {
  await environment(async (host, render) => {
    const participants = ['listener', 'player'].map((identity) => ({
      identity, metadata: '{"bot":true}', isMicrophoneEnabled: true, on() { return this; }, off() { return this; },
    }));
    const label = 'Музыка. Ждёт согласия на доступ к моему микрофону';
    const state = {
      voice: { channelId: 'room', token: 'current' },
      voiceBotEars: { token: 'current', channelId: 'room', labels: new Map([['listener', label]]) },
      liveVoice: { listener: { speaking: true }, player: { speaking: true } },
      presence: {},
    };
    const deps = {
      '@livekit/components-react': { useParticipants: () => participants },
      'livekit-client': { ParticipantEvent: {} },
      '../store': { useStore: (select: (value: typeof state) => unknown) => select(state) },
      '../voiceRules': voiceRules,
      '../memberName': { useVoiceName: () => (p: { identity: string }) => p.identity },
      '../localUserAudio': { useUserAudio: () => ({ muted: false }) },
      '../avatarAnimation': { useAnimatedAvatarUrl: () => () => null },
      './Avatar': { Avatar: () => null },
      './Icon': { Icon: icon },
      './UserContextMenu': { useUserMenu: () => ({ open() {}, menu: null }) },
      './Crown': { useIsCrowned: () => false, crownGlow: () => '' },
    };
    const list = load<typeof import('./VoiceParticipants')>(
      new URL('./VoiceParticipants.tsx', import.meta.url), sourceOf('VoiceParticipants'), deps,
    );
    const { StageTile } = load<{ StageTile: React.ComponentType<{
      p: typeof participants[number]; channelId: string; tipMode: string;
    }> }>(new URL('./VoiceChannelView.tsx', import.meta.url), sourceOf('VoiceChannelView') + '\nexport { StageTile };', {
      ...deps, './VoiceParticipants': list,
    });
    const show = () => render(React.createElement(React.Fragment, null,
      React.createElement(list.VoiceParticipants),
      ...participants.map((p) => React.createElement(StageTile, { key: p.identity, p, channelId: 'room', tipMode: 'none' })),
    ));
    await show();
    const ears = [...host.querySelectorAll('.bot-ear')];
    assert.equal(ears.length, 2);
    for (const ear of ears) {
      assert.equal(ear.getAttribute('aria-label'), label);
      assert.equal(ear.getAttribute('title'), label);
      assert.equal(ear.previousElementSibling?.getAttribute('aria-label'), 'Бот воспроизводит аудио');
    }
    state.voice.token = 'new-connection';
    await show();
    assert.equal(host.querySelectorAll('.bot-ear').length, 0);
    assert.equal(host.querySelectorAll('[aria-label="Бот воспроизводит аудио"]').length, 4);
  });
});

it('аккаунт показывает ожидание, отключает голос при тайм-ауте отзыва и принимает подтверждённый повтор', async () => {
  await environment(async (host, render) => {
    let resolveRevoke!: (value: { allowed: boolean }) => void;
    let expire!: () => void;
    let revokeSignal: AbortSignal | undefined;
    let persisted = true;
    const api = {
      myBotListening: async () => ({ bots: [{ id: 'bot', name: 'Музыка', allowed: persisted }] }),
      setMyBotListening: (_id: string, _allowed: boolean, signal: AbortSignal) =>
        new Promise<{ allowed: boolean }>((resolve) => { resolveRevoke = resolve; revokeSignal = signal; }),
    };
    let left = 0;
    const notices: string[] = [];
    const state = { user: { id: 'human' }, voice: { selfId: 'human', instanceId: null, botListeningProof: 'p' },
      instanceEpoch: 0, leaveVoice: () => { left++; } };
    const useStore = Object.assign((select: (value: typeof state) => unknown) => select(state), { getState: () => state });
    const { BotListeningSettings } = load<typeof import('./BotListening')>(new URL('./BotListening.tsx', import.meta.url), sourceOf('BotListening'), {
      '../api': { api }, '../botListeningRules': rules, '../config': { activeInstanceId: () => null }, '../store': { useStore },
      '../toast': {
        toast: (_: string, message: string, detail: string) => notices.push(message, detail),
        useToasts: { getState: () => ({ dismiss: () => {} }) },
      },
      './ContextMenu': {}, './Icon': { Icon: icon }, './botListening.css': {},
    }, { Event, EventTarget, CustomEvent, AbortController, window: {
      addEventListener: window.addEventListener.bind(window),
      removeEventListener: window.removeEventListener.bind(window),
      setTimeout: (callback: () => void, delay: number) => {
        assert.equal(delay, 2500);
        expire = callback;
        return 1;
      },
      clearTimeout: () => {},
      clearInterval: () => {},
    } });
    await render(React.createElement(BotListeningSettings));
    await click(host, 'button');
    assert.match(host.textContent ?? '', /Отзыв доступа ожидает подтверждения/);
    assert.doesNotMatch(host.textContent ?? '', /Согласие сохранено|Доступ к микрофону запрещён/);
    assert.equal(left, 0);
    await React.act(async () => expire());
    assert.equal(revokeSignal?.aborted, true);
    assert.equal(left, 1);
    assert.match(host.textContent ?? '', /Сервер не подтвердил отзыв доступа/);
    assert.match(notices.join(' '), /Голос отключён/);
    await click(host, 'button');
    persisted = false;
    await React.act(async () => resolveRevoke({ allowed: false }));
    assert.match(host.textContent ?? '', /Доступ к микрофону запрещён/);
    assert.equal(left, 1);
  });
});

it('гость может отозвать сохранённое разрешение после ухода бота', async () => {
  await environment(async (host) => {
    host.innerHTML = '<section hidden><p role="status"></p><ul></ul></section>';
    const view = host.querySelector('section')!;
    let bots: rules.BotListener[] = [{ id: 'stable', name: 'Записная книжка', allowed: null }];
    const sends: unknown[][] = [];
    const control = new AbortController();
    const memory = rules.guestBotChoices(() => window.localStorage, 'https://voice.example');
    memory.set('stable', true);
    const source = new URL('../voiceGuest/botListening.ts', import.meta.url);
    const { guestListening } = load<typeof import('../voiceGuest/botListening')>(source, readFileSync(source, 'utf8'), {
      '../botListeningRules': rules,
      './guestApi': {
        GuestApiError,
        getGuestBotListeners: async () => bots,
        setGuestBotListening: async (...args: unknown[]) => { sends.push(args.slice(0, 4)); },
      },
    });
    try {
      guestListening({ view, session: 'guest-A', participantSid: 'PA_guest', choices: memory, signal: control.signal,
        onUnconfirmedRevoke: () => assert.fail('API подтвердил отзыв') });
      await settle();
      assert.deepEqual(sends, [['guest-A', 'stable', true, 'PA_guest']]);
      assert.equal(view.hidden, false);
      bots = [];
      window.dispatchEvent(new Event('storage'));
      await settle();
      await click(view, 'button[aria-label^="Отозвать"]');
      await settle();
      assert.deepEqual(sends, [
        ['guest-A', 'stable', true, 'PA_guest'], ['guest-A', 'stable', false, 'PA_guest'],
      ]);
      assert.equal(memory.get('stable'), false);
    } finally {
      control.abort();
    }
  });
});
