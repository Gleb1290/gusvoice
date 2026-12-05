/** The identity of a stored BotActivity, also used to invalidate a removed activity. */
export type BotActivityTarget = { server_id?: string; chat_id?: string };

type ActivityScope =
  | { kind: 'global' }
  | { kind: 'server'; serverId: string }
  | { kind: 'channel'; serverId: string; channelId: string };

export function activityScopeOf(activity: BotActivityTarget): ActivityScope | null {
  const { server_id: serverId, chat_id: channelId } = activity;
  if (serverId === undefined && channelId === undefined) return { kind: 'global' };
  if (typeof serverId !== 'string' || !serverId) return null;
  if (channelId === undefined) return { kind: 'server', serverId };
  if (typeof channelId !== 'string' || !channelId) return null;
  return { kind: 'channel', serverId, channelId };
}

type ActivityView = { kind: 'dm' } | {
  kind: 'server'; serverId: string; canSeeChannel: (id: string) => Promise<boolean>;
};

export async function visibleBotActivities<T extends BotActivityTarget>(
  activities: readonly T[], view: ActivityView,
): Promise<T[]> {
  const visible = await Promise.all(activities.map(async (activity) => {
    const scope = activityScopeOf(activity);
    if (!scope) return false;
    if (scope.kind === 'global') return true;
    if (view.kind === 'dm' || scope.serverId !== view.serverId) return false;
    return scope.kind === 'server' || await view.canSeeChannel(scope.channelId);
  }));
  return activities.filter((_, index) => visible[index]);
}

export async function activityChangeAudience(
  targets: readonly BotActivityTarget[], readers: {
    server: (serverId?: string, channelId?: string) => Promise<readonly string[]>;
    dm: () => Promise<readonly string[]>;
  },
): Promise<Set<string>> {
  const reads = new Map<string, Promise<readonly string[]>>();
  for (const target of targets) {
    const scope = activityScopeOf(target);
    if (!scope) continue;
    if (scope.kind === 'global') {
      if (!reads.has('global')) {
        reads.set('global', readers.server());
        reads.set('dm', readers.dm());
      }
      continue;
    }
    const channelId = scope.kind === 'channel' ? scope.channelId : undefined;
    const key = JSON.stringify([scope.serverId, channelId]);
    if (!reads.has(key)) reads.set(key, readers.server(scope.serverId, channelId));
  }
  return new Set((await Promise.all(reads.values())).flat());
}
