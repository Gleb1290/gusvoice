import { useState } from 'react';
import { useAccountProfile } from '../accountProfile';
import { STATUS_LABEL } from '../status';
import { useStore } from '../store';
import { toggleSelfDeafen } from '../voiceSelf';
import { Avatar } from './Avatar';
import { useAnimatedAvatarsEnabled } from '../avatarAnimation';
import { usePttMicButton } from '../usePttMicButton';
import { Icon } from './Icon';
import { StatusDot } from './StatusDot';
import { StatusPicker } from './StatusPicker';

/**
 * Always-visible self voice bar (Discord-style account panel) at the bottom of the channel / DM
 * sidebar. Mic-mute + deafen toggle the GLOBAL intent (voiceSelf → store), so they work and show
 * the right state whether or not you're in a voice channel; when you later join, VoiceConnection's
 * apply effect carries the intent into the room. Also a quick settings shortcut.
 */
export function SelfVoiceBar() {
  const micButton = usePttMicButton();
  const active = useStore((s) => s.user);
  const { user: profile, home, ready } = useAccountProfile();
  const user = profile ?? active;
  const selfMuted = useStore((s) => s.selfMuted);
  const selfDeafened = useStore((s) => s.selfDeafened);
  const inVoice = useStore((s) => !!s.voice);
  const voiceState = useStore((s) => s.voiceState);
  const [pickerOpen, setPickerOpen] = useState(false);
  const animatedOn = useAnimatedAvatarsEnabled();
  if (!user) return null;

  // Traffic-light voice status: green = connected, red = connecting/reconnecting, grey = not in voice.
  const voiceStatus =
    voiceState === 'connected'
      ? { cls: 'connected', label: 'В канале' }
      : voiceState === 'reconnecting'
        ? { cls: 'problem', label: 'Переподключение…' }
        : { cls: 'problem', label: 'Подключение…' };
  const custom = profile?.customStatus;
  const hasCustom = !!(custom && (custom.emoji || custom.text));

  return (
    <div className="self-bar">
      {pickerOpen && ready && profile && <StatusPicker key={home?.id ?? user.id} user={profile} onClose={() => setPickerOpen(false)} />}
      <button
        className="self-id"
        title={ready ? 'Задать статус' : 'Нет связи с учёткой. Статус можно изменить после подключения.'}
        disabled={!ready}
        onMouseDown={(e) => e.stopPropagation()} // don't let the picker's outside-click close fire before our toggle
        onClick={() => setPickerOpen((v) => !v)}
      >
        <span className="self-ava-wrap">
          <Avatar
            url={profile?.avatarUrl ?? home?.avatarUrl ?? user.avatarUrl}
            animatedUrl={animatedOn ? profile?.animatedAvatarUrl : undefined}
            name={profile?.displayName ?? home?.displayName ?? user.displayName}
            size={32}
          />
          <span className="self-ava-dot">
            <StatusDot status={profile?.status ?? 'offline'} size={11} ringColor="var(--bg-2)" />
          </span>
        </span>
        <span className="self-meta">
          <span className="self-name">{profile?.displayName ?? home?.displayName ?? user.displayName}</span>
          {inVoice ? (
            <span className={`self-state ${voiceStatus.cls}`}>
              <span className="self-dot" />
              {voiceStatus.label}
            </span>
          ) : hasCustom ? (
            <span className="self-custom">
              {custom!.emoji && <span className="self-custom-emoji">{custom!.emoji}</span>}
              {custom!.text}
            </span>
          ) : (
            <span className="self-state">{ready ? STATUS_LABEL[user.status] : 'Статус недоступен'}</span>
          )}
        </span>
      </button>
      <div className="self-actions">
        <button
          type="button"
          className={`self-ctl ${selfMuted ? 'off' : ''}`}
          {...micButton}
        >
          <Icon name={selfMuted ? 'mic-off' : 'mic'} size={18} />
        </button>
        <button
          type="button"
          className={`self-ctl ${selfDeafened ? 'off' : ''}`}
          title={selfDeafened ? 'Включить звук' : 'Заглушить звук (деафен)'}
          onClick={toggleSelfDeafen}
        >
          <Icon name={selfDeafened ? 'headphones-off' : 'headphones'} size={18} />
        </button>
      </div>
    </div>
  );
}
