import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { InvitePreviewView } from '@gusvoice/shared';
import { memberAddress, memberDisambiguator } from './memberOrigin.js';
import { inviteHomes, safeInvite, validInviteReply } from './inviteCheckRules.js';
import { searchSettings, visibleSections, withAccessSettings } from './settingsNav.js';

const here = { id: 'one', displayName: 'Штурман', username: 'pilot', homeInstance: null };
const peer = { instanceId: 'external', domain: 'other.example', name: 'local.example' };
const there = { ...here, id: 'two', homeInstance: peer };

it('у единственного участника со сторонней площадки нет метки рядом с именем', () => {
  const members = [{ user: here }, { user: there, nickname: 'Матрос' }];
  assert.equal(memberDisambiguator(members, 'two'), null);
  assert.equal(memberDisambiguator(members, 'unknown'), null);
});

it('при одинаковых именах и логинах различимы обе площадки, включая местную', () => {
  const members = [{ user: here }, { user: there }];
  assert.equal(memberDisambiguator(members, 'one', 'local.example'), '@pilot@local.example');
  assert.equal(memberDisambiguator(members, 'two', 'local.example'), '@pilot@other.example');
  assert.equal(memberDisambiguator(members, 'one'), '@pilot');
});

it('смена ника пересчитывает совпадения с учётом регистра, невидимых знаков и других тёзок', () => {
  const next = { user: { ...there, id: 'three', username: 'crew' }, nickname: ' ШТУР\u200bман ' };
  const initial = [{ user: here }, { user: there }, next];
  assert.equal(memberDisambiguator(initial, 'three'), '@crew@other.example');
  const after = [{ user: here, nickname: 'Механик' }, ...initial.slice(1)];
  assert.equal(memberDisambiguator(after, 'one'), null);
  assert.equal(memberDisambiguator(after, 'two'), '@pilot@other.example');
  assert.equal(memberDisambiguator(after, 'three'), '@crew@other.example');
});

it('совпадение внутреннего id в двух снимках не переносит адрес из старого сервера', () => {
  const original = [{ user: here }, { user: there }];
  const other = [{ user: { ...there, id: 'one' } }];
  assert.equal(memberDisambiguator(original, 'one'), '@pilot');
  assert.equal(memberDisambiguator(other, 'one'), null);
});

it('название площадки не заменяет неизвестный домен, а технический логин не становится адресом', () => {
  const user = { ...there, homeInstance: { ...peer, domain: '' } };
  assert.equal(memberAddress(user, 'local.example'), 'Адрес не подтверждён');
  assert.equal(memberAddress({ ...there, username: 'x@instance' }), 'Адрес не подтверждён');
  assert.equal(memberAddress(there), '@pilot@other.example');
});

it('вход предлагается только по отдельным доверенным HTTPS-адресам, без логинов и параметров', () => {
  const rows = [
    'https://here.example/', 'https://other.example/path?next=offsite', 'https://OTHER.example',
    'https://account@fake.example', 'http://cleartext.example', 'javascript:void(0)', 'invalid',
    'https://other.example:444/',
  ].map((clientOrigin) => ({ name: 'Площадка', clientOrigin }));
  const homes = inviteHomes(rows, 'https://here.example');
  assert.deepEqual(homes.map((p) => p.host), ['other.example', 'other.example:444']);
  assert.equal(homes[0]!.clientOrigin, 'https://other.example');
});

it('пересланное приглашение очищается до кода и исходной площадки, а URL с учётными данными отвергается', () => {
  assert.equal(safeInvite('  ABCD  ')?.value, 'ABCD');
  assert.equal(safeInvite('https://other.example/i/ABCD?t=1#id')?.value, 'https://other.example/i/ABCD');
  assert.equal(safeInvite('https://user@other.example/i/ABCD'), null);
  assert.equal(safeInvite('data:text/plain,/i/ABCD'), null);
});

const invite: InvitePreviewView = {
  code: 'ABCD', scope: 'peer', instance: peer, alreadyMember: false, contacts: [], problem: null,
  server: { serverId: 'srv', name: 'Бухта', iconHash: null, members: 7, expiresAt: 123 },
};

it('чужая ссылка не подтверждается локальным ответом, старым кодом или карточкой без оператора', () => {
  assert.equal(validInviteReply(invite, 'ABCD', true), true);
  assert.equal(validInviteReply(invite, 'EFGH', true), false);
  assert.equal(validInviteReply({ ...invite, instance: null }, 'ABCD', true), false);
  const local = { ...invite, scope: 'local' as const, server: null, instance: null };
  assert.equal(validInviteReply(local, 'ABCD', true), false);
  assert.equal(validInviteReply(local, 'ABCD', false), true);
});

it('отказ площадки остаётся доступен для объяснения, даже если она не прислала карточку', () => {
  assert.equal(validInviteReply({ ...invite, problem: 'banned', server: null }, 'ABCD', true), true);
  assert.equal(validInviteReply({ ...invite, server: null }, 'ABCD', true), false);
});

it('единые настройки ведут к серверам раньше самостоятельных аккаунтов и не меняют режим отката', () => {
  const base = visibleSections({ federation: true, desktop: true, mobile: false, multi: true });
  const unified = withAccessSettings(base);
  assert.deepEqual(unified.find((s) => s.key === 'federation')?.groups.map((g) => g.id),
    ['set-g-guest', 'set-g-instances']);
  assert.equal(searchSettings('покинуть', unified).find((s) => s.id === 'set-g-guest')?.title, 'Серверы и доступ');
  assert.equal(searchSettings('инстанс', base).find((s) => s.id === 'set-g-guest')?.title, 'Где я гость');
  assert.equal(searchSettings('инстанс', unified).find((s) => s.id === 'set-g-instances')?.path,
    'Серверы и доступ › Аккаунты на устройстве');
});

it('без федерации нет ссылки на управление сторонними площадками, в браузере скрыта смена аккаунта', () => {
  const sections = (federation: boolean) => withAccessSettings(visibleSections({ federation, desktop: false, mobile: false }));
  assert.equal(searchSettings('покинуть', sections(false)).some((s) => s.id === 'set-g-guest'), false);
  assert.deepEqual(searchSettings('инстанс', sections(true)).map((s) => s.id), ['set-g-guest']);
});
