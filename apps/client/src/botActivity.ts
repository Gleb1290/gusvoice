export type BotActivityScope = { serverId: string } | { botId: string };

export type BotActivity = {
  text: string;
  emoji?: string;
  kind?: string;
  progress?: number;
  started_at?: number;
  ends_at?: number;
  expires_at?: number;
  updated_at?: number;
  server_id?: string;
  chat_id?: string;
};

export type BotActivitySnapshot = {
  byBot: ReadonlyMap<string, readonly BotActivity[]>;
  hiddenBotIds: ReadonlySet<string>;
};

function parseActivity(value: unknown): BotActivity | undefined {
  if (!value || typeof value !== 'object') return;
  const { text, emoji, kind, progress, started_at, ends_at, expires_at, updated_at, server_id, chat_id } =
    value as Record<string, unknown>;
  if (typeof text !== 'string' || !text.trim()) return;
  if (server_id != null && (typeof server_id !== 'string' || !server_id)) return;
  if (chat_id != null && (typeof chat_id !== 'string' || !chat_id || !server_id)) return;
  const seconds = (x: unknown) => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 ? x : undefined;
  return {
    text,
    emoji: typeof emoji === 'string' ? emoji : undefined,
    kind: typeof kind === 'string' ? kind : undefined,
    progress: typeof progress === 'number' && Number.isInteger(progress) && progress >= 0 && progress <= 100 ? progress : undefined,
    started_at: seconds(started_at),
    ends_at: seconds(ends_at),
    expires_at: seconds(expires_at),
    updated_at: seconds(updated_at),
    server_id: server_id ?? undefined,
    chat_id: chat_id ?? undefined,
  };
}

export function parseBotActivitySnapshot(value: unknown): BotActivitySnapshot | undefined {
  if (!value || typeof value !== 'object') return;
  const { activities, hiddenBotIds } = value as Record<string, unknown>;
  if (!Array.isArray(activities) || !Array.isArray(hiddenBotIds)) return;
  const byBot = new Map<string, BotActivity[]>();
  for (const row of activities) {
    if (!row || typeof row.botId !== 'string') continue;
    const activity = parseActivity(row.activity);
    if (!activity) continue;
    const group = byBot.get(row.botId);
    if (group) group.push(activity);
    else byBot.set(row.botId, [activity]);
  }
  return { byBot, hiddenBotIds: new Set(hiddenBotIds.filter((id) => typeof id === 'string')) };
}

export function selectBotActivity(
  snapshot: BotActivitySnapshot | undefined,
  botId: string,
  context: { serverId?: string; chatId?: string },
  now: number,
): BotActivity | undefined {
  if (!snapshot || (context.serverId && snapshot.hiddenBotIds.has(botId))) return;
  let best: BotActivity | undefined;
  let bestRank = 0;
  for (const activity of snapshot.byBot.get(botId) ?? []) {
    if (activity.expires_at !== undefined && activity.expires_at <= now) continue;
    if (activity.server_id && activity.server_id !== context.serverId) continue;
    if (activity.chat_id && activity.chat_id !== context.chatId) continue;
    const rank = activity.chat_id ? 3 : activity.server_id ? 2 : 1;
    if (rank > bestRank || (rank === bestRank && (activity.updated_at ?? 0) > (best?.updated_at ?? 0))) {
      best = activity;
      bestRank = rank;
    }
  }
  return best;
}

export function selectBotProfileActivities(
  snapshot: BotActivitySnapshot | undefined,
  botId: string,
  serverId: string | undefined,
  voiceChannels: readonly { id: string; name: string }[],
  now: number,
): { activity: BotActivity; label?: string }[] {
  if (!snapshot || (serverId && snapshot.hiddenBotIds.has(botId))) return [];
  if (serverId) {
    const serverActivity = selectBotActivity(snapshot, botId, { serverId }, now);
    const scoped = serverActivity?.server_id ? [{ activity: serverActivity, label: 'На сервере' }] : [];
    for (const { id, name } of voiceChannels) {
      const activity = selectBotActivity(snapshot, botId, { serverId, chatId: id }, now);
      if (activity?.chat_id) scoped.push({ activity, label: name });
    }
    if (scoped.length) return scoped;
  }
  const global = selectBotActivity(snapshot, botId, {}, now);
  return global ? [{ activity: global }] : [];
}

function duration(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function botActivityTiming(activity: BotActivity, now: number): { label?: string; progress?: number; ticks: boolean } {
  const { kind, started_at: start, ends_at: end, updated_at: updated } = activity;
  const paused = kind === 'paused';
  const position = paused ? updated ?? start : now;
  if (position === undefined) return { progress: activity.progress, ticks: false };

  const finished = end !== undefined && position >= end;
  const origin = start ?? updated;
  const span = origin !== undefined && end !== undefined && end > origin ? end - origin : undefined;
  const elapsed = start === undefined ? undefined : Math.max(0, Math.min(position, end ?? position) - start);
  const track = kind === 'playing' || paused;
  let label = elapsed === undefined ? undefined : duration(elapsed);
  if (track && label && span !== undefined) label += ` / ${duration(span)}`;
  if ((!track || !label) && end !== undefined) label = `осталось ${duration(Math.max(0, end - position))}`;
  const timedProgress = span !== undefined && origin !== undefined
    ? Math.round(100 * Math.max(0, Math.min(1, (position - origin) / span)))
    : undefined;
  return { label, progress: activity.progress ?? timedProgress, ticks: !paused && !finished && label !== undefined };
}
