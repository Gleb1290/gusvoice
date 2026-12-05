import { useSyncExternalStore, type ReactNode } from 'react';
import { botActivityTiming, selectBotActivity, selectBotProfileActivities, type BotActivity } from '../botActivity';
import { useBotActivitySnapshot } from '../botActivityClient';

const unixNow = () => Math.floor(Date.now() / 1000);
const clockListeners = new Set<() => void>();
let clockTimer: ReturnType<typeof setTimeout> | undefined;

function clockTick() {
  clockTimer = setTimeout(clockTick, 1000 - Date.now() % 1000);
  for (const listener of clockListeners) listener();
}

function subscribeClock(listener: () => void) {
  clockListeners.add(listener);
  if (clockTimer === undefined) {
    clockTimer = setTimeout(clockTick, 1000 - Date.now() % 1000);
    document.addEventListener('visibilitychange', wakeClock);
  }
  return () => {
    clockListeners.delete(listener);
    if (clockListeners.size) return;
    clearTimeout(clockTimer);
    clockTimer = undefined;
    document.removeEventListener('visibilitychange', wakeClock);
  };
}

function wakeClock() {
  if (document.visibilityState === 'visible') for (const listener of clockListeners) listener();
}

const idleClock = () => () => {};
const noTime = () => undefined;

function useActivityClock(active: boolean) {
  useSyncExternalStore(active ? subscribeClock : idleClock, active ? unixNow : noTime);
}

export function BotActivityLine({ botId, serverId, chatId, variant, fallback }: {
  botId: string;
  serverId?: string;
  chatId?: string;
  variant: 'voice' | 'member' | 'dm';
  fallback?: ReactNode;
}) {
  const snapshot = useBotActivitySnapshot(serverId, botId);
  const now = unixNow();
  const activity = selectBotActivity(snapshot, botId, { serverId, chatId }, now);
  const timing = activity && botActivityTiming(activity, now);
  useActivityClock(!!activity && (activity.expires_at !== undefined || timing?.ticks === true));

  if (!activity || !timing) return fallback ?? null;
  return <ActivityText activity={activity} timing={timing} variant={variant} />;
}

export function BotActivityProfile({ botId, serverId, voiceChannels }: {
  botId: string;
  serverId?: string;
  voiceChannels: readonly { id: string; name: string }[];
}) {
  const snapshot = useBotActivitySnapshot(serverId, botId);
  const now = unixNow();
  const items = selectBotProfileActivities(snapshot, botId, serverId, voiceChannels, now)
    .map((item) => ({ ...item, timing: botActivityTiming(item.activity, now) }));
  useActivityClock(items.some(({ activity, timing }) => activity.expires_at !== undefined || timing.ticks));
  if (!items.length) return null;
  return (
    <ul className="bot-activity-profile-list" aria-label="Активность бота">
      {items.map(({ activity, label, timing }) => (
        <li key={activity.chat_id ?? (activity.server_id ? 'server' : 'global')}>
          {items.length > 1 && <span className="bot-activity-scope" dir="auto">{label}</span>}
          <ActivityText activity={activity} timing={timing} variant="profile" />
        </li>
      ))}
    </ul>
  );
}

function ActivityText({ activity, timing, variant }: {
  activity: BotActivity;
  timing: ReturnType<typeof botActivityTiming>;
  variant: 'voice' | 'member' | 'dm' | 'profile';
}) {
  return (
    <span className={`bot-activity bot-activity-${variant}`} title={variant === 'profile' ? undefined : activity.text}>
      <span className="bot-activity-copy" dir="auto">
        {activity.emoji && <>{activity.emoji}{' '}</>}
        {activity.text}
        {timing.label && <span className="bot-activity-time">{' · '}{timing.label}</span>}
      </span>
      {(variant === 'voice' || variant === 'profile') && timing.progress !== undefined && (
        <progress className="bot-activity-progress" aria-label="Прогресс активности бота" max={100} value={timing.progress} />
      )}
    </span>
  );
}
