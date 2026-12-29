import type { PermissionName, PermissionOverwrite, ServerMemberInfo } from '@gusvoice/shared';
import { Permission } from '@gusvoice/shared';
import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useStore } from '../store';
import {
  changeOverwrite,
  overwriteChoice,
  sameMasks,
  saveOverwriteDraft,
  type OverwriteChoice,
  type OverwriteMasks,
} from './overwriteDraft';
import { Select } from './Select';
import { roleHex } from './UserContextMenu';

// PRIORITY_SPEAKER and DEAFEN_MEMBERS are intentionally absent: neither does anything yet (see the
// note on PERMS in ServerRolesPanel), so offering them per-channel only promises what we don't do.
export const PERM_LABELS: Partial<Record<PermissionName, string>> = {
  VIEW_CHANNEL: 'Видеть канал',
  READ_HISTORY: 'Читать историю',
  SEND_MESSAGES: 'Писать сообщения',
  MANAGE_MESSAGES: 'Модерация сообщений',
  MENTION_EVERYONE: 'Упоминать @everyone, @here и все роли',
  CONNECT: 'Подключаться',
  SPEAK: 'Говорить',
  VIDEO: 'Камера',
  SHARE_SCREEN: 'Демонстрация экрана',
  MUTE_MEMBERS: 'Мьютить других',
  MOVE_MEMBERS: 'Перемещать других',
  MANAGE_SOUNDS: 'Звуки канала',
};

export const TEXT_PERMS: PermissionName[] = [
  'VIEW_CHANNEL',
  'READ_HISTORY',
  'SEND_MESSAGES',
  'MANAGE_MESSAGES',
  'MENTION_EVERYONE',
  'MANAGE_SOUNDS',
];
export const VOICE_PERMS: PermissionName[] = [
  'VIEW_CHANNEL',
  'CONNECT',
  'SPEAK',
  'VIDEO',
  'SHARE_SCREEN',
  'MUTE_MEMBERS',
  'MOVE_MEMBERS',
  'MANAGE_SOUNDS',
];
// Categories can contain both text and voice channels, so they expose the full set.
export const CATEGORY_PERMS: PermissionName[] = [...new Set([...TEXT_PERMS, ...VOICE_PERMS])] as PermissionName[];

type Target = Pick<PermissionOverwrite, 'targetType' | 'targetId'>;

interface Row extends Target {
  saved: OverwriteMasks | null;
  draft: OverwriteMasks | null;
  status?: 'saving' | 'saved' | 'review' | 'error' | 'unknown' | 'checking';
}

const keyOf = ({ targetType, targetId }: Target) => `${targetType}:${targetId}`;
const masksOf = ({ allow, deny }: PermissionOverwrite): OverwriteMasks => ({ allow: BigInt(allow), deny: BigInt(deny) });
const rowStatuses: Record<NonNullable<Row['status']>, string> = {
  saving: 'Сохраняем права…',
  saved: 'Права сохранены',
  review: 'Сервер вернул другие права. Сверьте показанные значения и повторите нужные изменения.',
  error: 'Сохранение не удалось. Показаны права с сервера. Сверьте их и повторите изменение.',
  unknown: 'Не удалось сверить права с сервером. Показаны последние подтверждённые права.',
  checking: 'Сверяем права…',
};

/** Adapter to the backend for whichever resource (channel or category) hosts the overwrites. */
export interface OverwriteSource {
  serverId: string;
  list: () => Promise<PermissionOverwrite[]>;
  set: (o: PermissionOverwrite) => Promise<void>;
  remove: (targetType: string, targetId: string) => Promise<void>;
}

/**
 * Shared tri-state (allow/inherit/deny) overwrite editor — used for both channel and category
 * permissions. "Make private" toggles @everyone's VIEW_CHANNEL deny. `header` lets a host inject
 * extra controls (e.g. a channel's category-sync toggle).
 */
export function OverwriteEditor({
  source,
  perms,
  header,
}: {
  source: OverwriteSource;
  perms: PermissionName[];
  header?: ReactNode;
}) {
  const bootstrap = useStore((s) => s.bootstrap?.server.id === source.serverId ? s.bootstrap : null);
  const roles = bootstrap?.roles ?? [];
  const [members, setMembers] = useState<ServerMemberInfo[]>([]);
  const [rows, setRows] = useState<Map<string, Row>>(() => new Map());
  const currentRows = useRef(rows);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [session] = useState(() => {
    const { instanceEpoch, user } = useStore.getState();
    return { instanceEpoch, userId: user?.id };
  });
  const [error, setError] = useState<string | null>(null);
  const everyone = roles.find((r) => r.isEveryone);
  const memberName = ({ user }: ServerMemberInfo) => user.homeInstance
    ? `${user.displayName} (@${user.username}) · ${user.homeInstance.domain || 'Площадка не подтверждена'}`
    : user.displayName;

  function updateRow(key: string, row: Row | null) {
    const next = new Map(currentRows.current);
    if (row) next.set(key, row);
    else next.delete(key);
    currentRows.current = next;
    setRows(next);
  }

  useEffect(() => {
    let active = true;
    setLoaded(false);
    setError(null);
    async function load() {
      try {
        ensureSameSession();
        const list = await source.list();
        if (!active) return;
        const next = new Map(list.map((overwrite) => {
          const saved = masksOf(overwrite);
          const { targetId, targetType } = overwrite;
          return [keyOf(overwrite), { targetId, targetType, saved, draft: saved }] as const;
        }));
        currentRows.current = next;
        setRows(next);
        setLoaded(true);
      } catch {
        if (active) setError('Не удалось загрузить права.');
      }
    }
    void load();
    api.listMembers(source.serverId).then((list) => { if (active) setMembers(list); }).catch(() => {});
    return () => { active = false; };
    // Hosts key the editor by channel or mount it for one category at a time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.serverId, loadAttempt]);

  const nameFor = (o: Target) => {
    if (o.targetType === 'role') {
      const r = roles.find((x) => x.id === o.targetId);
      return r?.isEveryone ? '@everyone' : r?.isGuests ? 'Участники с других площадок' : r?.name ?? 'роль';
    }
    const member = members.find((m) => m.user.id === o.targetId);
    return member ? memberName(member) : 'участник';
  };

  function ensureSameSession() {
    const { instanceEpoch, user } = useStore.getState();
    if (instanceEpoch !== session.instanceEpoch || user?.id !== session.userId) throw new Error('Сеанс изменился.');
  }

  async function readTarget(key: string) {
    ensureSameSession();
    const overwrite = (await source.list()).find((entry) => keyOf(entry) === key);
    return overwrite ? masksOf(overwrite) : null;
  }

  async function edit(target: Target, change: (draft: OverwriteMasks | null) => OverwriteMasks | null) {
    const key = keyOf(target);
    const row = currentRows.current.get(key) ?? { ...target, saved: null, draft: null };
    if (row.status === 'unknown' || row.status === 'checking') return;
    const draft = change(row.draft);
    if (row.status !== 'saving' && sameMasks(row.saved, draft)) {
      if (!draft) updateRow(key, null);
      return;
    }
    updateRow(key, { ...row, draft, status: 'saving' });
    if (row.status === 'saving') return;

    const { targetId, targetType } = target;
    const result = await saveOverwriteDraft(
      row.saved,
      () => currentRows.current.get(key)?.draft ?? null,
      () => readTarget(key),
      async (masks) => {
        ensureSameSession();
        if (masks) await source.set({ targetType, targetId, allow: masks.allow.toString(), deny: masks.deny.toString() });
        else await source.remove(targetType, targetId);
      },
    );
    const current = currentRows.current.get(key);
    if (!current) return;
    if (result.kind === 'saved' && !current.draft) {
      updateRow(key, null);
      return;
    }
    updateRow(key, { targetId, targetType, saved: result.saved, draft: result.saved, status: result.kind });
  }

  async function reviewTarget(row: Row) {
    const key = keyOf(row);
    if (currentRows.current.get(key)?.status !== 'unknown') return;
    updateRow(key, { ...row, status: 'checking' });
    try {
      const saved = await readTarget(key);
      updateRow(key, { ...row, saved, draft: saved, status: 'review' });
    } catch {
      updateRow(key, row);
    }
  }

  function setBit(target: Target, bit: bigint, choice: OverwriteChoice) {
    void edit(target, (draft) => changeOverwrite(draft, bit, overwriteChoice(draft, bit) === choice ? 'inherit' : choice));
  }

  function addTarget(targetType: 'role' | 'member', targetId: string) {
    const target = { targetType, targetId };
    const key = keyOf(target);
    if (!targetId || currentRows.current.has(key)) return;
    updateRow(key, { ...target, saved: null, draft: null });
  }

  const everyoneTarget = everyone ? { targetType: 'role' as const, targetId: everyone.id } : null;
  const everyoneRow = everyoneTarget ? rows.get(keyOf(everyoneTarget)) : undefined;
  const isPrivate = overwriteChoice(everyoneRow?.draft ?? null, Permission.VIEW_CHANNEL) === 'deny';
  const addableRoles = roles.filter((role) => !rows.has(keyOf({ targetType: 'role', targetId: role.id })));
  const addableMembers = members.filter((member) => !rows.has(keyOf({ targetType: 'member', targetId: member.user.id })));

  return (
    <div className="ow-editor">
      {header}

      {error && (
        <div className="error" role="alert">
          {error} <button type="button" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>Повторить</button>
        </div>
      )}
      {!loaded && !error && <p className="muted" role="status">Загружаем права…</p>}

      {loaded && everyoneTarget && (
        <div className="ow-private">
          <button type="button" disabled={everyoneRow?.status === 'unknown' || everyoneRow?.status === 'checking'}
            onClick={() => setBit(everyoneTarget, Permission.VIEW_CHANNEL, 'deny')}>
            {isPrivate ? 'Сделать публичным' : 'Сделать приватным'}
          </button>
          <span className="muted" style={{ fontSize: 12 }}>
            Управляет запретом «Видеть канал» для @everyone
          </span>
        </div>
      )}

      {[...rows.values()].map((o) => (
        <div className="ow-card" key={keyOf(o)}>
          <div className="ow-card-head">
            <strong>{nameFor(o)}</strong>
            <button type="button" className="link" disabled={o.status === 'saving' || o.status === 'unknown' || o.status === 'checking'}
              onClick={() => void edit(o, () => null)}>
              убрать
            </button>
          </div>
          {o.status && (
            <p className={o.status === 'error' || o.status === 'unknown' ? 'error' : 'muted'} role="status">
              {rowStatuses[o.status]}
              {o.status === 'unknown' && (
                <> <button type="button" onClick={() => void reviewTarget(o)}>Перечитать права</button></>
              )}
            </p>
          )}
          <fieldset className="ow-perms" disabled={o.status === 'unknown' || o.status === 'checking'}
            style={{ border: 0, margin: 0, padding: 0, minInlineSize: 0 }}>
            {perms.map((p) => {
              const bit = Permission[p];
              const st = overwriteChoice(o.draft, bit);
              return (
                <div className="ow-perm" key={p}>
                  <span className="ow-perm-label">{PERM_LABELS[p] ?? p}</span>
                  <div className="ow-tri">
                    <button
                      type="button"
                      className={st === 'deny' ? 'on deny' : ''}
                      title="Запретить"
                      aria-pressed={st === 'deny'}
                      onClick={() => setBit(o, bit, 'deny')}
                    >
                      ✕
                    </button>
                    <button
                      type="button"
                      className={st === 'inherit' ? 'on' : ''}
                      title="Наследовать"
                      aria-pressed={st === 'inherit'}
                      onClick={() => setBit(o, bit, 'inherit')}
                    >
                      –
                    </button>
                    <button
                      type="button"
                      className={st === 'allow' ? 'on allow' : ''}
                      title="Разрешить"
                      aria-pressed={st === 'allow'}
                      onClick={() => setBit(o, bit, 'allow')}
                    >
                      ✓
                    </button>
                  </div>
                </div>
              );
            })}
          </fieldset>
        </div>
      ))}

      {loaded && (
        <Select
          className="ow-add"
          value=""
          placeholder="+ добавить роль или участника…"
          ariaLabel="Добавить роль или участника"
          title="Добавить роль или участника"
          onChange={(v) => {
            if (v.startsWith('r:')) addTarget('role', v.slice(2));
            else if (v.startsWith('m:')) addTarget('member', v.slice(2));
          }}
          options={[
            ...addableRoles.map((r) => ({
              value: `r:${r.id}`,
              label: r.isEveryone ? '@everyone' : r.isGuests ? 'Участники с других площадок' : r.name,
              dot: r.color ? roleHex(r.color) : undefined,
              group: 'Роли',
            })),
            ...addableMembers.map((m) => ({
              value: `m:${m.user.id}`,
              label: memberName(m),
              group: 'Участники',
            })),
          ]}
        />
      )}
    </div>
  );
}
