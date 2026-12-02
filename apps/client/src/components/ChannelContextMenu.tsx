import { type Category, type Channel, has, Permission, permsFromString, type VoiceGuestMode } from '@gusvoice/shared';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { api } from '../api';
import {
  isCategoryCollapsed,
  notifyLevel,
  setNotifyLevel,
  toggleCategoryCollapse,
  useChannelPrefsVersion,
} from '../channelPrefs';
import { channelForceMuted } from '../channelRules';
import { useStore } from '../store';
import { setHideNoVideo, useHideNoVideo } from '../stageViewPrefs';
import { resetStageOrder, useHasStageOrder } from '../stageOrderPrefs';
import { toast, toastError } from '../toast';
import { confirmAction } from '../confirm';
import { useDialogChrome } from '../dialogChrome';
import { CategoryPermissionsEditor } from './CategoryPermissionsEditor';
import { ChannelSettingsModal } from './ChannelSettingsModal';
import { ContextMenu, MenuDivider, MenuItem, MenuSection, type MenuPos } from './ContextMenu';
import { CreateChannelModal } from './CreateChannelModal';
import { Icon } from './Icon';

type Target =
  | { kind: 'channel'; channel: Channel; pos: MenuPos }
  | { kind: 'category'; category: Category; pos: MenuPos };

function allowedGuestMode(channel: Channel | undefined, memberMode: VoiceGuestMode | undefined): VoiceGuestMode | null {
  if (channel?.type !== 'voice' || channel.voiceGuestsEnabled !== true ||
    (memberMode !== 'listen' && memberMode !== 'speak')) return null;
  return channel.voiceGuestsMode === 'speak' && memberMode === 'speak' ? 'speak' : 'listen';
}

function copyLink(url: string) {
  navigator.clipboard
    ?.writeText(url)
    .then(() => toast('success', 'Ссылка скопирована'))
    .catch(() => toast('error', 'Не удалось скопировать'));
}

/** Mark a set of channels read without opening them (clears the client-side unread flags). */
function markRead(ids: string[]) {
  useStore.setState((s) => {
    const unreadCounts = { ...s.unreadCounts };
    for (const id of ids) delete unreadCounts[id];
    return { unreadCounts };
  });
}

/**
 * Right-click menus for channel rows and category headers (round-7 P5). Returns openers to
 * spread onto onContextMenu plus a `menus` node to render once. Self-contained: it owns the
 * modals its actions spawn (channel settings, create-channel, rename/permissions of a category).
 */
export function useChannelContextMenu(): {
  openChannelMenu: (e: React.MouseEvent, channel: Channel) => void;
  openCategoryMenu: (e: React.MouseEvent, category: Category) => void;
  menus: ReactNode;
} {
  const [target, setTarget] = useState<Target | null>(null);
  const [editChannel, setEditChannel] = useState<{ channel: Channel; tab: 'main' | 'access' | 'voice-guests' } | null>(null);
  const [createInCat, setCreateInCat] = useState<string | null>(null);
  const [renameCat, setRenameCat] = useState<Category | null>(null);
  const [permCat, setPermCat] = useState<Category | null>(null);
  const [guestInviteTarget, setGuestInviteTarget] = useState<{ serverId: string; id: string } | null>(null);

  const bootstrap = useStore((s) => s.bootstrap);
  const openChannel = useStore((s) => s.openChannel);
  const joinVoice = useStore((s) => s.joinVoice);
  const voice = useStore((s) => s.voice);
  useChannelPrefsVersion(); // re-render on mute/collapse toggles so labels/icons update live
  const hideNoVideo = useHideNoVideo();

  const userId = useStore((s) => s.user?.id);
  const perms = permsFromString(bootstrap?.permissions);
  const canManage = has(perms, Permission.MANAGE_CHANNELS);
  const canManageSounds = has(perms, Permission.MANAGE_SOUNDS);
  // MANAGE_SERVER тоже открывает вкладку «Генерал» внутри настроек канала — значит и вход сюда.
  const canManageServer = has(perms, Permission.MANAGE_SERVER);
  // Вебхуки (#24): раздел настроек текстового канала по своему праву — без MANAGE_CHANNELS нужен свой вход.
  const canManageWebhooks = has(perms, Permission.MANAGE_WEBHOOKS);
  const close = () => setTarget(null);

  function openChannelMenu(e: React.MouseEvent, channel: Channel) {
    e.preventDefault();
    e.stopPropagation();
    setTarget({ kind: 'channel', channel, pos: { x: e.clientX, y: e.clientY } });
  }
  function openCategoryMenu(e: React.MouseEvent, category: Category) {
    e.preventDefault();
    e.stopPropagation();
    setTarget({ kind: 'category', category, pos: { x: e.clientX, y: e.clientY } });
  }

  function enter(c: Channel) {
    if (c.type !== 'voice' || voice?.channelId === c.id) {
      void openChannel(c.id);
      return;
    }
    joinVoice(c.id)
      .then(() => openChannel(c.id))
      .catch((err) => toastError(err));
  }

  async function delChannel(c: Channel) {
    const ok = await confirmAction({
      title: `Удалить канал «${c.name}»?`,
      body: 'Сообщения канала исчезнут вместе с ним. Отменить это нельзя.',
      tone: 'danger',
      confirmLabel: 'Удалить канал',
    });
    if (!ok) return;
    try {
      await api.deleteChannel(c.id);
      await useStore.getState().openServer(c.serverId);
    } catch (err) {
      toastError(err);
    }
  }

  async function delCategory(cat: Category) {
    const ok = await confirmAction({
      title: `Удалить категорию «${cat.name}»?`,
      body: 'Каналы внутри останутся — они просто перестанут быть сгруппированы.',
      tone: 'danger',
      confirmLabel: 'Удалить категорию',
    });
    if (!ok) return;
    try {
      await api.deleteCategory(cat.id);
      await useStore.getState().openServer(cat.serverId);
    } catch (err) {
      toastError(err);
    }
  }

  const linkBase = typeof location !== 'undefined' ? location.origin : '';

  // Capture the narrowed target into a local const so the discriminated-union narrowing flows
  // into the onClick closures below (it would not flow through `target?.kind === ...` alone).
  const liveChannel = target?.kind === 'channel'
    ? bootstrap?.channels.find((channel) => channel.id === target.channel.id && channel.serverId === target.channel.serverId)
    : undefined;
  const c = liveChannel ?? (target?.kind === 'channel' ? target.channel : null);
  const guestMode = liveChannel && allowedGuestMode(liveChannel, bootstrap?.voiceGuestInviteModes?.[liveChannel.id]);
  const inviteChannel = guestInviteTarget && guestInviteTarget.serverId === bootstrap?.server?.id
    ? bootstrap.channels.find((channel) => channel.id === guestInviteTarget.id)
    : undefined;
  const inviteMode = inviteChannel
    ? allowedGuestMode(inviteChannel, bootstrap?.voiceGuestInviteModes?.[inviteChannel.id])
    : null;
  const cat = target?.kind === 'category' ? target.category : null;
  // Пункт «Сбросить раскладку плиток» — только когда есть что сбрасывать (как прочие пункты по условию).
  const hasStageOrder = useHasStageOrder(c?.type === 'voice' ? c.id : null);

  const channelMenu = c && target?.kind === 'channel' && (
    <ContextMenu pos={target.pos} onClose={close} width={232} fit={c.type === 'voice'}>
      <MenuItem
        icon="chevron-right"
        label={c.type === 'voice' ? 'Войти в канал' : 'Открыть'}
        onClick={() => {
          enter(c);
          close();
        }}
      />
      {c.type === 'voice' && (
        <MenuItem
          icon={hideNoVideo ? 'check' : 'camera-off'}
          label="Скрыть участников без видео"
          sub="только для вас"
          active={hideNoVideo}
          onClick={() => {
            setHideNoVideo(!hideNoVideo);
            close();
          }}
        />
      )}
      {c.type === 'voice' && hasStageOrder && (
        <MenuItem
          icon="reset"
          label="Сбросить раскладку плиток"
          sub="при всех ширинах окна"
          onClick={() => {
            resetStageOrder(c.id);
            close();
          }}
        />
      )}
      {c.type === 'text' && (
        <MenuItem
          icon="check"
          label="Пометить прочитанным"
          onClick={() => {
            markRead([c.id]);
            close();
          }}
        />
      )}
      <MenuDivider />
      <MenuSection>Уведомления</MenuSection>
      {channelForceMuted(c) ? (
        <MenuItem icon="bell-off" label="Тихий канал" sub="Уведомления отключены для всех" disabled />
      ) : (
        [
          ['all', 'bell', 'Все сообщения'],
          ['mentions', 'at', 'Только упоминания'],
          ['none', 'bell-off', 'Выключить'],
        ] as const
      ).map(([lvl, icon, label]) => (
        <MenuItem
          key={lvl}
          icon={icon}
          label={label}
          active={notifyLevel(c.id) === lvl}
          onClick={() => {
            setNotifyLevel(c.id, lvl);
            close();
          }}
        />
      ))}
      <MenuDivider />
      <MenuItem
        icon="link"
        label="Копировать ссылку"
        onClick={() => {
          copyLink(`${linkBase}/channels/${c.serverId}/${c.id}`);
          close();
        }}
      />
      {guestMode && (
        <MenuItem
          icon="link"
          label="Пригласить гостя"
          onClick={() => {
            setGuestInviteTarget({ id: c.id, serverId: c.serverId });
            close();
          }}
        />
      )}
      {canManage && (
        <>
          <MenuDivider />
          <MenuItem
            icon="settings"
            label="Изменить канал"
            onClick={() => {
              setEditChannel({ channel: c, tab: 'main' });
              close();
            }}
          />
          <MenuItem
            icon="shield"
            label="Права доступа"
            onClick={() => {
              setEditChannel({ channel: c, tab: 'access' });
              close();
            }}
          />
          {c.type === 'voice' && c.serverId === bootstrap?.server.id && (
            <MenuItem
              icon="link"
              label="Гостевой доступ"
              onClick={() => {
                setEditChannel({ channel: c, tab: 'voice-guests' });
                close();
              }}
            />
          )}
          <MenuDivider />
          <MenuItem
            icon="trash"
            label="Удалить канал"
            danger
            onClick={() => {
              close();
              void delChannel(c);
            }}
          />
        </>
      )}
      {/* Channel general (or a MANAGE_SOUNDS holder) without MANAGE_CHANNELS: a way into their channel
          sounds, since they don't get the "Изменить канал" entry above. The modal lands them on its
          "Генерал" tab. */}
      {!canManage && c.type === 'voice' && (canManageServer || canManageSounds || c.generalUserId === userId) && (
        <>
          <MenuDivider />
          <MenuItem
            icon="settings"
            label={canManageServer ? 'Настройки канала' : 'Звуки канала'}
            onClick={() => {
              setEditChannel({ channel: c, tab: 'main' });
              close();
            }}
          />
        </>
      )}
      {!canManage && c.type === 'text' && canManageWebhooks && (
        <>
          <MenuDivider />
          <MenuItem
            icon="link"
            label="Вебхуки канала"
            onClick={() => {
              setEditChannel({ channel: c, tab: 'main' });
              close();
            }}
          />
        </>
      )}
    </ContextMenu>
  );

  const categoryMenu = cat && target?.kind === 'category' && (
    <ContextMenu pos={target.pos} onClose={close} width={232}>
      <MenuItem
        icon={isCategoryCollapsed(cat.id) ? 'chevron-right' : 'chevron-down'}
        label={isCategoryCollapsed(cat.id) ? 'Развернуть категорию' : 'Свернуть категорию'}
        onClick={() => {
          toggleCategoryCollapse(cat.id);
          close();
        }}
      />
      <MenuItem
        icon="check"
        label="Пометить прочитанным"
        onClick={() => {
          const ids = (bootstrap?.channels ?? []).filter((ch) => ch.categoryId === cat.id).map((ch) => ch.id);
          markRead(ids);
          close();
        }}
      />
      {canManage && (
        <>
          <MenuDivider />
          <MenuItem
            icon="plus"
            label="Создать канал"
            onClick={() => {
              setCreateInCat(cat.id);
              close();
            }}
          />
          <MenuItem
            icon="settings"
            label="Изменить категорию"
            onClick={() => {
              setRenameCat(cat);
              close();
            }}
          />
          <MenuItem
            icon="shield"
            label="Права доступа"
            onClick={() => {
              setPermCat(cat);
              close();
            }}
          />
          <MenuDivider />
          <MenuItem
            icon="trash"
            label="Удалить категорию"
            danger
            onClick={() => {
              close();
              void delCategory(cat);
            }}
          />
        </>
      )}
    </ContextMenu>
  );

  const menus = (
    <>
      {channelMenu}
      {categoryMenu}
      {guestInviteTarget && (
        <VoiceGuestInviteDialog
          key={guestInviteTarget.id}
          channelId={guestInviteTarget.id}
          maxMode={inviteMode}
          onClose={() => setGuestInviteTarget(null)}
        />
      )}
      {editChannel && bootstrap && (
        <ChannelSettingsModal
          channel={editChannel.channel}
          categories={bootstrap.categories}
          initialTab={editChannel.tab}
          onClose={() => setEditChannel(null)}
        />
      )}
      {createInCat !== null && bootstrap && (
        <CreateChannelModal
          serverId={bootstrap.server.id}
          categories={bootstrap.categories}
          defaultCategoryId={createInCat}
          onClose={() => setCreateInCat(null)}
        />
      )}
      {renameCat && <CategoryRenameModal category={renameCat} onClose={() => setRenameCat(null)} />}
      {permCat && (
        <div className="modal-overlay" onClick={() => setPermCat(null)}>
          <div className="modal channel-settings" onClick={(e) => e.stopPropagation()}>
            <div className="admin-head">
              <h2>Доступ · {permCat.name}</h2>
              <button type="button" className="icon-close" title="Закрыть" onClick={() => setPermCat(null)}>
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="muted" style={{ fontSize: 13 }}>
              Эти права наследуют все каналы категории как базу. Права отдельного канала переопределяют их —
              приватность канала важнее доступа категории.
            </div>
            <CategoryPermissionsEditor category={permCat} />
          </div>
        </div>
      )}
    </>
  );

  return { openChannelMenu, openCategoryMenu, menus };
}

function VoiceGuestInviteDialog({ channelId, maxMode, onClose }: {
  channelId: string;
  maxMode: VoiceGuestMode | null;
  onClose: () => void;
}) {
  const titleId = useId();
  const [choice, setChoice] = useState<VoiceGuestMode>('listen');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fresh, setFresh] = useState<{ url: string; mode: VoiceGuestMode; expiresAt: string } | null>(null);
  const mode = maxMode === 'speak' ? choice : 'listen';
  const link = maxMode && (fresh?.mode === 'listen' || maxMode === 'speak') ? fresh : null;
  const close = () => { if (!busy) onClose(); };
  const dialog = useDialogChrome<HTMLFormElement>(close);

  useEffect(() => {
    if (fresh && !link) setFresh(null);
    if (maxMode !== 'speak') setChoice('listen');
  }, [fresh, link, maxMode]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!maxMode || busy || link) return;
    setBusy(true);
    setError('');
    try {
      const { url, expiresAt } = await api.createVoiceGuestInvite(channelId, mode);
      setFresh({ url, mode, expiresAt });
    } catch (err) {
      const status = (err as { status?: number })?.status;
      setError(status === 403 || status === 404 ? 'Гостевое приглашение больше недоступно для этого канала.'
        : status === 409 ? 'Настройки канала изменились или исчерпан лимит приглашений.'
          : status === 503 ? 'Гостевой голос временно недоступен.'
            : 'Не удалось создать гостевую ссылку. Попробуйте ещё раз.');
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!link) return;
    if (Date.parse(link.expiresAt) <= Date.now()) {
      setFresh(null);
      setError('Срок ссылки истёк. Создайте новую.');
      return;
    }
    try {
      await navigator.clipboard.writeText(link.url);
      setError('');
      toast('success', 'Гостевая ссылка скопирована');
    } catch {
      setError('Не удалось скопировать. Выделите ссылку и скопируйте её вручную.');
    }
  }

  return (
    <div className="modal-overlay" onClick={close}>
      <form
        className="modal"
        ref={dialog}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={busy}
        onClick={(e) => e.stopPropagation()}
        onSubmit={create}
      >
        <div className="admin-head"><h2 id={titleId}>Пригласить гостя</h2></div>
        {!maxMode ? (
          <p role="status">Гостевые приглашения сейчас недоступны для этого канала.</p>
        ) : link ? (
          <label className="field">
            Гостевая ссылка
            <input type="url" value={link.url} readOnly onFocus={(e) => e.target.select()} />
          </label>
        ) : (
          <label className="field">
            Доступ гостя
            <select disabled={busy} value={mode} onChange={(e) => setChoice(e.target.value === 'speak' ? 'speak' : 'listen')}>
              <option value="listen">Только слушать</option>
              {maxMode === 'speak' && <option value="speak">Слушать и говорить</option>}
            </select>
          </label>
        )}
        {error && <div className="error" role="alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="link" onClick={close} disabled={busy}>
            {link || !maxMode ? 'Закрыть' : 'Отмена'}
          </button>
          {link ? (
            <button type="button" onClick={() => void copy()}>Копировать ссылку</button>
          ) : maxMode && (
            <button type="submit" disabled={busy}>{busy ? 'Создаём…' : 'Создать ссылку'}</button>
          )}
        </div>
      </form>
    </div>
  );
}

function CategoryRenameModal({ category, onClose }: { category: Category; onClose: () => void }) {
  const [name, setName] = useState(category.name);
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n || n === category.name) {
      onClose();
      return;
    }
    setBusy(true);
    try {
      await api.updateCategory(category.id, n);
      await useStore.getState().openServer(category.serverId);
      onClose();
    } catch (err) {
      toastError(err);
      setBusy(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <form className="modal create-channel" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <div className="admin-head">
          <h2>Переименовать категорию</h2>
          <button type="button" className="icon-close" title="Закрыть" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </div>
        <label className="field">
          Название
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
        <div className="modal-actions">
          <button type="button" className="link" onClick={onClose}>
            Отмена
          </button>
          <button type="submit" disabled={busy || !name.trim()}>
            {busy ? '…' : 'Сохранить'}
          </button>
        </div>
      </form>
    </div>
  );
}
