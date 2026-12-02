import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { click, environment, load, React, sourceOf } from './R171.phoneHarness';

it('адресное событие обновляет только карточку бота своей учётной записи и называет бота в тосте', async () => {
  await environment(async (host, render) => {
    const gatewaySource = new URL('../bgGateways.ts', import.meta.url);
    const gateway = load<typeof import('../bgGateways')>(gatewaySource, readFileSync(gatewaySource, 'utf8'), {
      '@gusvoice/shared': {}, './config': {}, './channelRules': {}, './socketHealth': {},
    });
    const notices: string[] = [];
    const labels: string[] = [];
    const clients: string[] = [];
    const state = { user: { id: 'owner' } };
    const rows = { bots: [{ id: 'bot-A', displayName: 'Музыка', username: 'music_bot' }] };
    const listenerSource = new URL('../ownerBotListening.tsx', import.meta.url);
    const { installOwnerBotListeningNotifications, OwnerBotListeningStatus } = load<typeof import('../ownerBotListening')>(
      listenerSource, readFileSync(listenerSource, 'utf8'), {
        './api': {
          api: { myBots: () => assert.fail('события соседнего инстанса используют его API') },
          apiFor: (id: string) => { clients.push(id); return { myBots: async () => rows }; },
        },
        './bgGateways': gateway,
        './config': { activeInstanceId: () => 'current', instances: () => [{ id: 'current', name: 'Дом' }] },
        './store': { useStore: (select: (value: typeof state) => unknown) => select(state) },
        './toast': {
          toast: (_: string, title: string) => notices.push(title),
          updateToast: (_: number, patch: { subtitle: string }) => labels.push(patch.subtitle),
        },
      });
    const stop = installOwnerBotListeningNotifications();
    const send = (instanceId: string, userId: string | null, botId: string, allowed: unknown) =>
      React.act(async () => gateway.deliverOwnerBotListening(instanceId, userId, { t: 'self.botListening', botId, allowed }));
    try {
      await render(React.createElement(React.Fragment, null,
        React.createElement('div', { id: 'bot-A' }, React.createElement(OwnerBotListeningStatus, { botId: 'bot-A' })),
        React.createElement('div', { id: 'bot-B' }, React.createElement(OwnerBotListeningStatus, { botId: 'bot-B' })),
      ));
      await send('current', null, 'bot-A', true);
      await send('current', 'owner', 'bot-A', 'true');
      assert.equal(notices.length, 0);
      await send('other', 'owner', 'bot-A', true);
      await send('current', 'someone-else', 'bot-A', true);
      assert.equal(host.textContent, '');
      await send('current', 'owner', 'bot-A', true);
      assert.match(host.querySelector('#bot-A')?.textContent ?? '', /доступ к микрофонам разрешён/);
      assert.equal(host.querySelector('#bot-B')?.textContent, '');
      await send('current', 'owner', 'bot-A', false);
      assert.match(host.querySelector('#bot-A')?.textContent ?? '', /разрешение на доступ к микрофонам отозвано/);
      assert.match(notices.at(-1) ?? '', /отозвал/);
      assert.equal(labels.at(-1), 'Музыка · Дом');
      assert.deepEqual(clients, ['other', 'current', 'current', 'current']);
    } finally {
      stop();
    }
  });
});

it('журнал запрашивается для открытого бота у API админки и обновляется после изменения разрешения', async () => {
  await environment(async (host, render) => {
    const requests: string[] = [];
    let allowed = true;
    const client = {
      adminBotListening: async () => ({ allowed }),
      setAdminBotListening: async (_id: string, value: boolean) => { allowed = value; return { allowed }; },
      adminBotListeningAudit: async (id: string) => {
        requests.push(id);
        return { entries: [{ id: 'entry', actorId: 'administrator-id', allowed, createdAt: '2026-11-30T00:00:00Z' }] };
      },
    };
    const { AdminBotListening } = load<typeof import('./BotListeningAdmin')>(
      new URL('./BotListeningAdmin.tsx', import.meta.url), sourceOf('BotListeningAdmin'), {
        '../adminApi': { adminApi: () => client },
        '../toast': { toastError: (error: unknown) => assert.fail(String(error)) },
        './Toggle': { Toggle: ({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) =>
          React.createElement('button', { role: 'switch', onClick: () => onChange(!checked) }, 'Разрешение') },
        './botListening.css': {},
      });
    await render(React.createElement(AdminBotListening, { botId: 'bot-A', name: 'Музыка' }));
    assert.deepEqual(requests, []);
    await click(host, '[aria-expanded="false"]');
    assert.deepEqual(requests, ['bot-A']);
    assert.match(host.textContent ?? '', /Выдано разрешение.*administrator-id/s);
    await click(host, '[role="switch"]');
    assert.deepEqual(requests, ['bot-A', 'bot-A']);
    assert.match(host.textContent ?? '', /Разрешение отозвано/);
  });
});
