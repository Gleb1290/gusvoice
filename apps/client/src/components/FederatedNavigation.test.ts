import assert from 'node:assert/strict';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MessagePort } from 'node:worker_threads';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { act, createElement, type ComponentType } from 'react';
import type { Root } from 'react-dom/client';
import { createServer, type ViteDevServer } from 'vite';

// Два самостоятельных входа и гостевая запись именно второго. Одинаковые ID
// пользователей, каналов и стримеров намеренно встречаются у разных инстансов.
it('из общего списка серверов гость открывает ЛС дома, голос и PiP живут до смены аккаунта', { timeout: 30000 }, async (t) => {
  const handles = () => (process as unknown as { _getActiveHandles(): object[] })._getActiveHandles();
  const original = new Set(handles());
  GlobalRegistrator.register({
    url: 'https://owner.invalid/',
    settings: { disableJavaScriptFileLoading: true, enableImageFileLoading: false },
  });
  const entries = ['other', 'owner', 'guest'].map((id, order) => {
    const guest = id === 'guest';
    const claims = {
      typ: 'auth', sub: 'self', username: guest ? 'self@site-owner' : id,
      rememberMe: true, gen: 1, exp: Math.floor(Date.now() / 1000) + 3600,
    };
    return {
      id, order, name: id, apiUrl: 'https://' + id + '.invalid', presenceWs: 'wss://' + id + '.invalid/presence',
      token: 'fixture.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.test',
      userId: claims.sub, federationInstanceId: 'site-' + id,
      servers: [{ id: 's-' + id, name: 'Server ' + id, iconUrl: null }],
      ...(guest ? { guestOf: 'owner', guestHomeUserId: 'self', domain: 'guest.invalid' } : {}),
    };
  });
  const active = () => localStorage.getItem('gv_active_instance');
  const lists: string[] = [];
  const serverReads: string[] = [];
  let homeCreation = true;
  const fetchStub: typeof fetch = async (input, init) => {
    const { origin, pathname } = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (pathname.startsWith('/api/servers/')) serverReads.push(pathname);
    const entry = entries.find((e) => e.apiUrl === origin);
    if (!entry || new Headers(init?.headers).get('Authorization') !== 'Bearer ' + entry.token) return new Response(null, { status: 401 });
    const self = { id: entry.userId, username: entry.id, displayName: entry.id, features: ['conv1', 'conv2'],
      ...(entry.guestOf ? { homeInstance: { domain: 'owner.invalid', id: 'site-owner' } } : {}) };
    if (pathname === '/api/auth/me') return Response.json({ ...self, canCreateServers: entry.id === 'owner' && homeCreation });
    if (pathname === '/api/unread') return Response.json({ servers: {}, dms: 0 });
    if (pathname === '/api/instance') return Response.json({ name: entry.name, federation: true });
    if (pathname === '/api/fed/my-guest') return Response.json({ places: entry.id !== 'owner' ? [] : [{
      instanceId: 'site-guest', name: 'guest', domain: 'guest.invalid', clientOrigin: 'https://guest.invalid',
      linkState: 'active', servers: [{ serverId: 's-guest', name: 'Server guest', state: 'active', reason: null }],
    }] });
    if (pathname === '/api/servers') return Response.json(entry.servers);
    if (pathname === '/api/servers/s-' + entry.id) return Response.json({
      server: entry.servers[0], member: { userId: self.id, user: self, roleIds: [] },
      categories: [], channels: [], roles: [], emojis: [], readStates: [], sounds: {},
    });
    if (pathname === '/api/channels/same/voice/token') return Response.json({ url: 'wss://media.invalid', token: 'fixture-voice' });
    if (pathname === '/api/conv') {
      lists.push(entry.id);
      return Response.json({ pts: 1, conversations: [{
        id: 'chat-' + entry.id, kind: 'direct', otherUser: { id: 'peer', username: 'peer', displayName: 'peer-' + entry.id },
        unread: 0, createdAt: '2026-01-01T00:00:00Z', lastMessageAt: null, lastMessage: null,
      }] });
    }
    return new Response(null, { status: 503 });
  };
  // Рукопожатие и снимки доставляются асинхронно. Подписки и права обрабатывает настоящий клиент.
  const sockets: OfflineSocket[] = [];
  class OfflineSocket extends EventTarget {
    static readonly OPEN = 1;
    readonly OPEN = 1;
    readonly CONNECTING = 0;
    readyState = this.CONNECTING;
    onopen?: () => void;
    onmessage?: (event: MessageEvent) => void;
    onclose?: () => void;
    readonly id: string;
    readonly gateway: boolean;
    identifies = 0;
    readonly subscriptions: string[] = [];
    constructor(url: string) {
      super();
      const endpoint = new URL(url);
      this.id = endpoint.hostname.split('.')[0];
      this.gateway = endpoint.pathname === '/gateway';
      sockets.push(this);
      queueMicrotask(() => {
        if (this.readyState !== this.CONNECTING) return;
        this.readyState = this.OPEN;
        this.onopen?.();
      });
    }
    send(data: string) {
      const msg = JSON.parse(data);
      if (msg.t === 'subscribe') this.subscriptions.push(msg.serverId);
      if (msg.t !== 'identify') return;
      this.identifies++;
      const entry = entries.find((e) => e.id === this.id);
      assert.ok(entry && msg.token === entry.token, 'каждому шлюзу передаётся только его сессия');
      const reply = this.gateway
        ? { t: 'ready', userId: entry.userId, canCreateServers: entry.id === 'owner' }
        : { t: 'presence.snapshot', channels: {}, occupied: {} };
      queueMicrotask(() => {
        if (this.readyState === this.OPEN) this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(reply) }));
      });
    }
    close() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.onclose?.();
    }
  }
  let server: ViteDevServer | undefined;
  let root: Root | undefined;
  let disconnect: (() => void) | undefined;
  const before = { fetch: globalThis.fetch, WebSocket: globalThis.WebSocket };
  try {
    localStorage.setItem('gv_instances', JSON.stringify(entries));
    localStorage.setItem('gv_active_instance', 'owner');
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, fetch: fetchStub, WebSocket: OfflineSocket });
    const { createRoot } = await import('react-dom/client');
    server = await createServer({
      root: fileURLToPath(new URL('../../', import.meta.url)), configFile: false, envFile: false,
      optimizeDeps: { noDiscovery: true, include: [] }, esbuild: { jsx: 'automatic' },
      server: { middlewareMode: true, hmr: false, watch: null, ws: false },
      plugins: [{
        name: 'offline-voice',
        enforce: 'pre',
        resolveId(source) { if (source === './VoiceConnection') return '\0offline-voice'; },
        load(id) {
          if (id !== '\0offline-voice') return;
          return [
            "import { createElement, useState } from 'react'",
            "import { RoomContext } from '@livekit/components-react'",
            "import { Room } from 'livekit-client'",
            "export function VoiceConnection({ children }) {",
            "  const [room] = useState(() => new Room())",
            "  return createElement(RoomContext.Provider, { value: room }, createElement('div', { 'data-room': '' }, children))",
            "}",
          ].join('\n');
        },
      }],
    });
    const { App } = await server.ssrLoadModule('/src/App.tsx') as { App: ComponentType };
    const { useStore } = await server.ssrLoadModule('/src/store.ts') as typeof import('../store');
    const { switchInstance } = await server.ssrLoadModule('/src/instanceSwitch.ts') as typeof import('../instanceSwitch');
    const { disconnectSockets } = await server.ssrLoadModule('/src/sockets.ts') as typeof import('../sockets');
    const { stopBgGateways } = await server.ssrLoadModule('/src/bgGateways.ts') as typeof import('../bgGateways');
    disconnect = () => { disconnectSockets(); stopBgGateways(); };
    const state = useStore.getState;
    const host = document.createElement('div');
    document.body.append(host);
    const tree = root = createRoot(host);
    async function until(check: () => boolean, why: string) {
      for (let i = 0; i < 80 && !check(); i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
      assert.ok(check(), why);
    }
    const ready = (id: string) => active() === id && !state().switching && state().user?.username === id && !!state().servers.length;
    async function click(selector: string) {
      const button = host.querySelector<HTMLButtonElement>(selector);
      assert.ok(button && !button.disabled, selector);
      await act(async () => { button.click(); });
    }
    await act(async () => { tree.render(createElement(App)); });
    await until(() => ready('owner') && sockets.filter((s) => s.subscriptions.length).length >= 2, 'вход и обе подписки');
    const icon = (id: string) => 'button.rail-icon[title="Server ' + id + '"]';
    const inbox = 'button.rail-icon.home';
    const rail = host.querySelector('.rail');
    assert.ok(rail);
    assert.equal(rail.querySelectorAll(icon('owner')).length, 1);
    assert.equal(rail.querySelectorAll(icon('guest')).length, 1);
    assert.ok(!rail.querySelector(icon('other')), 'самостоятельный вход не входит в список владельца');
    assert.equal(state().user?.canCreateServers, true);
    await click(icon('owner'));
    await until(() => state().currentServerId === 's-owner', 'выбор своего сервера');
    const add = 'button.rail-icon[title="Добавить сервер"]';
    const action = rail.querySelector(add);
    assert.ok(action);
    async function repeat(id: string) {
      await until(() => !state().membersLoading, 'первый запрос списка завершился');
      const { bootstrap, members, currentChannelId } = state();
      const requests = serverReads.length;
      const resets: string[] = [];
      const stop = useStore.subscribe((s) => {
        if (s.bootstrap !== bootstrap || s.members !== members || s.currentChannelId !== currentChannelId) resets.push(id);
      });
      try {
        for (let i = 0; i < 15; i++) await click(icon(id));
        assert.deepEqual(resets, [], 'канал и участники остаются на месте во время каждого клика');
        assert.equal(serverReads.length, requests, 'повторный выбор не перечитывает сервер');
        assert.equal(rail!.querySelector(add), action, 'кнопка добавления не пересоздалась');
      } finally { stop(); }
    }
    await t.test('повторный выбор домашнего сервера не выключает список людей', () => repeat('owner'));
    await act(async () => {
      await state().joinVoice('same');
      state().setVoiceState('connected');
      state().setSelfVoice({ muted: true, deafened: true });
      state().watchStream('screen');
      state().addPipStream('peer', 4);
      state().setStreamVolume('peer', 0.41);
      state().toggleStreamMute('peer');
    });
    const room = host.querySelector('[data-room]');
    assert.ok(room);
    const voice = state().voice;
    assert.ok(voice);
    assert.equal(voice.instanceId, 'owner');
    assert.equal(voice.serverId, 's-owner');
    assert.equal(voice.channelId, 'same');
    const pips = state().pipStreams;
    assert.deepEqual(pips, ['peer']);
    assert.deepEqual(state().watchedStreams, ['screen']);
    const breaks: string[] = [];
    const unsubscribe = useStore.subscribe((s) => {
      if (s.voice !== voice || s.voiceState !== 'connected' || s.pipStreams !== pips ||
          !s.watchedStreams.includes('screen') || !s.mutedStreams.includes('peer') || !s.selfDeafened || !s.selfMuted) {
        breaks.push(String(active()));
      }
    });
    // Выбор ЛС отменяет предыдущий переход, даже если сервер ещё загружается.
    await act(async () => {
      host.querySelector<HTMLButtonElement>(icon('guest'))!.click();
      host.querySelector<HTMLButtonElement>(inbox)!.click();
    });
    await until(() => ready('owner') && state().view === 'dm', 'последний выбор ведёт в ЛС владельца');
    for (const selector of [inbox, '.mobile-nav button:nth-child(2)']) {
      await click(icon('guest'));
      await until(() => ready('guest'), 'переход в гости');
      assert.equal(state().currentServerId, 's-guest');
      assert.equal(state().bootstrap?.server.name, 'Server guest');
      assert.equal(state().user?.canCreateServers, false, 'право владельца не переносится к гостю');
      if (selector === inbox) {
        await t.test('у гостя остаётся та же кнопка добавления, повторный выбор не перезагружает сервер', () => repeat('guest'));
        await t.test('в гостях создание доступно дома, отзыв права оставляет только приглашение', async () => {
          for (const allowed of [true, false]) {
            homeCreation = allowed;
            await click(add);
            const first = () => document.querySelector<HTMLButtonElement>('.server-choice-item');
            await until(() => first()?.querySelector('small')?.textContent ===
              (allowed ? 'owner' : 'Нет права на создание сервера'), 'права дома проверены заново');
            assert.equal(first()?.disabled, !allowed);
            assert.equal(document.querySelector<HTMLButtonElement>('.server-choice-item:last-child')?.disabled, false);
            assert.equal(active(), 'guest', 'просмотр прав не переключил подключение');
            await act(async () => { document.querySelector<HTMLButtonElement>('.server-choice .icon-close')!.click(); });
          }
          homeCreation = true;
        });
      }
      assert.equal(state().convActive, false);
      assert.equal(state().dms.length, 0);
      assert.equal(state().streamVolumes.peer, selector === inbox ? 0.41 : 0);
      await act(async () => { state().setStreamVolume('peer', 0); });
      await click(selector);
      await until(() => ready('owner') && state().view === 'dm' && !!state().dms.length, 'входящие владельца');
      assert.equal(state().dms[0].id, 'chat-owner');
      assert.equal(state().user?.canCreateServers, true);
      assert.ok(host.querySelector('.rail') === rail, 'список серверов сохранился');
      assert.ok(host.querySelector('[data-room]') === room, 'голосовая комната не пересоздана на переходе в ЛС');
    }
    assert.equal(sockets.length, 4, 'по одному шлюзу и presence на каждую площадку');
    for (const id of ['owner', 'guest']) {
      const pair = sockets.filter((s) => s.id === id);
      assert.equal(pair.length, 2);
      assert.ok(pair.every((s) => s.readyState === s.OPEN && s.identifies === 1));
      assert.deepEqual(pair.filter((s) => s.gateway).map((s) => s.subscriptions), [['s-' + id]]);
    }
    unsubscribe();
    assert.deepEqual(breaks, []);
    assert.deepEqual([...new Set(lists)], ['owner']);
    const previousSockets = sockets.slice();
    await act(async () => { await switchInstance('other'); });
    await until(() => ready('other'), 'самостоятельный вход');
    assert.ok(!host.querySelector(icon('guest')), 'скрыт сервер гостя');
    assert.ok(!host.querySelector(icon('owner')), 'скрыт сервер владельца');
    assert.ok(host.querySelector(icon('other')));
    assert.ok(previousSockets.every((s) => s.readyState === 3), 'шлюзы предыдущей учётки закрыты');
    assert.ok(!room.isConnected && !host.querySelector('[data-room]'), 'смена аккаунта снимает голосовую комнату');
    assert.equal(state().voice, null);
    assert.equal(state().voiceState, 'disconnected');
    assert.deepEqual(state().watchedStreams, []);
    assert.deepEqual(state().pipStreams, []);
    assert.deepEqual(state().mutedStreams, []);
    assert.equal(state().streamVolumes.peer, undefined);
    assert.equal(state().selfMuted, false);
    assert.equal(state().selfDeafened, false);
    await click(inbox);
    await until(() => state().dms[0]?.id === 'chat-other', 'свои ЛС второго входа');
    assert.equal(state().voice, null);
    await click(icon('other'));
    await until(() => state().currentServerId === 's-other', 'сервер нового аккаунта');
    await act(async () => {
      await state().joinVoice('same');
      state().setVoiceState('connected');
    });
    const newRoom = host.querySelector('[data-room]');
    assert.ok(newRoom && newRoom !== room, 'второй вход создаёт свою комнату');
    assert.equal(state().voice?.serverId, 's-other');
    assert.equal(state().voice?.instanceId, 'other');
    assert.deepEqual(state().pipStreams, []);
    assert.deepEqual(state().mutedStreams, []);
    assert.equal(state().streamVolumes.peer, undefined);
    await act(async () => {
      state().addPipStream('peer', 4);
      state().leaveVoice();
    });
    assert.deepEqual(state().pipStreams, []);
    assert.ok(!newRoom.isConnected);
    // Громкость, изменённая у гостя, относится к комнате владельца. Возвращаемся без голоса.
    await act(async () => { await switchInstance('guest'); });
    await until(() => ready('guest'), 'свежий вход без комнаты');
    assert.equal(state().streamVolumes.peer, undefined);
    await act(async () => { await switchInstance('owner'); });
    await until(() => ready('owner'), 'возврат к настройкам владельца');
    assert.equal(state().streamVolumes.peer, 0);
    assert.equal(state().selfMuted, true);
    assert.equal(state().selfDeafened, true);
    assert.ok(!host.querySelector('[data-room]'), 'голосовая комната снята');
  } finally {
    if (root) act(() => root!.unmount());
    disconnect?.();
    await server?.close();
    Object.assign(globalThis, before);
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    await GlobalRegistrator.unregister();
    for (const handle of handles()) if (!original.has(handle) && handle instanceof MessagePort) handle.unref();
  }
});
