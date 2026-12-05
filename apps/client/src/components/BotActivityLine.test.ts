import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { runInNewContext } from 'node:vm';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';
import * as rules from '../botActivity';
import * as cache from '../botActivityCache';
import { testVmImports } from '../testVmImports';

function load<T>(path: string, deps: Record<string, unknown>): T {
  const source = new URL(path, import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(source, 'utf8'), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } });
  const module = { exports: {} };
  runInNewContext(outputText, { module, exports: module.exports, document, setTimeout, clearTimeout,
    require: testVmImports(source, { react: React, 'react/jsx-runtime': jsx, ...deps }) });
  return module.exports as T;
}

it('показывает поверхности по контексту, профиль фильтрует комнаты, ссылки и разметку показывает текстом', async () => {
  GlobalRegistrator.register({ url: 'https://client.test' });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  try {
    const calls: rules.BotActivityScope[] = [];
    const text = '<b>@user</b> https://example.test/';
    const response = {
      activities: [
        { botId: 'b', activity: { text } },
        { botId: 'b', activity: { text: 'Сервер', server_id: 's' } },
        { botId: 'b', activity: { text: 'Канал', emoji: '🎵', progress: 50, server_id: 's', chat_id: 'c' } },
        { botId: 'b', activity: { text: 'Ещё канал', server_id: 's', chat_id: 'c2' } },
        { botId: 'b', activity: { text: 'Скрытый канал', server_id: 's', chat_id: 'private' } },
        { botId: 'b', activity: { text: 'Чужой сервер', server_id: 'other' } },
      ], hiddenBotIds: [] as string[],
    };
    const client = load<typeof import('../botActivityClient')>('../botActivityClient.ts', {
      './api': { api: { botActivities: async (scope: rules.BotActivityScope) => {
        calls.push(scope);
        if ('botId' in scope && scope.botId === 'legacy') throw { status: 404 };
        return response;
      } } },
      './botActivityCache': cache,
    });
    const { BotActivityLine, BotActivityProfile } = load<typeof import('./BotActivityLine')>('./BotActivityLine.tsx', {
      '../botActivity': rules, '../botActivityClient': client,
    });
    const activity = (variant: 'voice' | 'member' | 'dm', scope: { serverId?: string; chatId?: string }) =>
      React.createElement(BotActivityLine, { key: variant, variant, botId: 'b', ...scope });
    await React.act(async () => root.render([
      activity('voice', { serverId: 's', chatId: 'c' }),
      activity('member', { serverId: 's' }),
      activity('dm', {}),
      React.createElement(BotActivityProfile, { key: 'server-profile', botId: 'b', serverId: 's',
        voiceChannels: [{ id: 'c', name: 'Музыка' }, { id: 'c2', name: 'Разговорная' }] }),
      React.createElement(BotActivityProfile, { key: 'dm-profile', botId: 'b', voiceChannels: [] }),
      React.createElement(BotActivityLine, { key: 'legacy', botId: 'legacy', variant: 'dm', fallback: 'бот' }),
    ]));
    assert.deepEqual(structuredClone(calls), [{ serverId: 's' }, { botId: 'b' }, { botId: 'legacy' }]);
    assert.equal(host.querySelector('.bot-activity-voice')?.textContent, '🎵 Канал');
    assert.equal(host.querySelector('.bot-activity-member')?.textContent, 'Сервер');
    assert.equal(host.querySelector('.bot-activity-dm')?.textContent, text);
    const profiles = host.querySelectorAll('.bot-activity-profile-list');
    assert.deepEqual([...profiles[0].querySelectorAll('li')].map((item) => item.textContent),
      ['На сервереСервер', 'Музыка🎵 Канал', 'РазговорнаяЕщё канал']);
    assert.equal(profiles[1].textContent, text);
    assert.equal(host.querySelector('.bot-activity-profile progress')?.getAttribute('value'), '50');
    assert.equal(host.querySelector('.bot-activity-voice progress')?.getAttribute('value'), '50');
    assert.equal(host.querySelector('a, b'), null);
    assert.equal(host.lastChild?.textContent, 'бот');

    await React.act(async () => client.botActivityCache.setHidden('s', 'b', true, async () => {
      response.hiddenBotIds.push('b');
    }));
    assert.equal(host.querySelector('.bot-activity-voice, .bot-activity-member'), null);
    assert.equal(host.querySelectorAll('.bot-activity-profile-list').length, 1);
    assert.equal(host.querySelector('.bot-activity-profile-list')?.textContent, text);
    assert.equal(host.querySelector('.bot-activity-dm')?.textContent, text);
  } finally {
    await React.act(async () => root.unmount());
    if (previous) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previous);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    await GlobalRegistrator.unregister();
  }
});
