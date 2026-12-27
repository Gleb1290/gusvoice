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
it('из группы и с сервера гостя открываются переписки его дома, PiP живёт до смены комнаты', { timeout: 30000 }, async () => {
  const handles = () => (process as unknown as { _getActiveHandles(): object[] })._getActiveHandles();
  const original = new Set(handles());
  GlobalRegistrator.register({
    url: 'https://owner.invalid/',
    settings: { disableJavaScriptFileLoading: true, enableImageFileLoading: false },
  });
  const entries = ['other', 'owner', 'guest'].map((id, order) => ({
    id, order, name: id, apiUrl: 'https://' + id + '.invalid', token: 'fixture-' + id, userId: 'self',
    servers: [{ id: 's-' + id, name: 'Server ' + id, iconUrl: null }],
    ...(id === 'guest' ? { guestOf: 'owner' } : {}),
  }));
  const active = () => localStorage.getItem('gv_active_instance');
  const lists: string[] = [];
  const fetchStub: typeof fetch = async (input, init) => {
    const { origin, pathname } = new URL(input instanceof Request ? input.url : String(input), location.href);
    const entry = entries.find((e) => e.apiUrl === origin);
    if (!entry || new Headers(init?.headers).get('Authorization') !== 'Bearer ' + entry.token) return new Response(null, { status: 401 });
    const self = { id: entry.userId, username: entry.id, displayName: entry.id, features: ['conv1', 'conv2'],
      ...(entry.guestOf ? { homeInstance: { domain: 'owner.invalid', id: 'home' } } : {}) };
    if (pathname === '/api/auth/me') return Response.json(self);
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
  class OfflineSocket { close() {} send() {} addEventListener() {} removeEventListener() {} }
  let server: ViteDevServer | undefined;
  let root: Root | undefined;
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
    await until(() => ready('owner'), 'первый вход');
    await act(async () => {
      await state().joinVoice('same');
      state().setVoiceState('connected');
      state().addPipStream('peer', 4);
      state().setStreamVolume('peer', 0.41);
      state().toggleStreamMute('peer');
    });
    const room = host.querySelector('[data-room]');
    assert.ok(room);
    const voice = state().voice;
    const pips = state().pipStreams;
    assert.deepEqual(pips, ['peer']);
    const breaks: string[] = [];
    const unsubscribe = useStore.subscribe((s) => {
      if (s.voice !== voice || s.pipStreams !== pips || !s.mutedStreams.includes('peer')) breaks.push(String(active()));
    });
    const guestGroup = '.rail-group:has(button.rail-icon[title*="Server guest"]) ';
    // Последнее действие выигрывает, даже если получение записи гостя ещё не завершилось.
    await act(async () => {
      host.querySelector<HTMLButtonElement>(guestGroup + 'button.rail-group-head.go')!.click();
      host.querySelector<HTMLButtonElement>('button.rail-icon.home')!.click();
    });
    assert.equal(active(), 'owner');
    assert.equal(state().view, 'dm');
    for (const selector of ['button.rail-group-head.go', 'button.rail-icon']) {
      await click(guestGroup + selector);
      await until(() => ready('guest'), 'переход в гости');
      if (selector === 'button.rail-icon') assert.equal(state().currentServerId, 's-guest');
      assert.equal(state().convActive, false);
      assert.equal(state().dms.length, 0);
      assert.equal(state().streamVolumes.peer, selector === 'button.rail-icon' ? 0 : 0.41);
      await act(async () => { state().setStreamVolume('peer', 0); });
      await click(selector === 'button.rail-icon' ? '.mobile-nav button:nth-child(2)' : 'button.rail-icon.home');
      await until(() => ready('owner') && state().view === 'dm' && !!state().dms.length, 'входящие владельца');
      assert.equal(state().dms[0].id, 'chat-owner');
      assert.equal(host.querySelector('[data-room]'), room);
    }
    unsubscribe();
    assert.deepEqual(breaks, []);
    assert.deepEqual([...new Set(lists)], ['owner']);
    await act(async () => { await switchInstance('other'); });
    await until(() => ready('other'), 'самостоятельный вход');
    await click('button.rail-icon.home');
    await until(() => state().dms[0]?.id === 'chat-other', 'свои ЛС второго входа');
    assert.equal(state().voice, voice);
    await act(async () => { await state().joinVoice('same'); });
    assert.equal(state().voice?.instanceId, 'other');
    assert.deepEqual(state().pipStreams, []);
    assert.deepEqual(state().mutedStreams, []);
    assert.equal(state().streamVolumes.peer, undefined);
    await act(async () => {
      state().addPipStream('peer', 4);
      state().leaveVoice();
    });
    assert.deepEqual(state().pipStreams, []);
    // Громкость, изменённая у гостя, относится к комнате владельца. Возвращаемся без голоса.
    await act(async () => { await switchInstance('guest'); });
    await until(() => ready('guest'), 'свежий вход без комнаты');
    assert.equal(state().streamVolumes.peer, undefined);
    await act(async () => { await switchInstance('owner'); });
    await until(() => ready('owner'), 'возврат к настройкам владельца');
    assert.equal(state().streamVolumes.peer, 0);
    assert.equal(host.querySelector('[data-room]'), null);
  } finally {
    if (root) act(() => root!.unmount());
    await server?.close();
    Object.assign(globalThis, before);
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    await GlobalRegistrator.unregister();
    for (const handle of handles()) if (!original.has(handle) && handle instanceof MessagePort) handle.unref();
  }
});
