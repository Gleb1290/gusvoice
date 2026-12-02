export interface BotListener {
  id: string;
  name: string;
  allowed: boolean | null;
}

export function readBotListeners(value: unknown): BotListener[] {
  const bots = (value as { bots?: unknown } | null)?.bots;
  if (!Array.isArray(bots) || !bots.every((bot) =>
    typeof bot?.id === 'string' && bot.id.length > 0 && typeof bot.name === 'string' &&
    (bot.allowed === null || typeof bot.allowed === 'boolean'))) {
    throw new Error('Сервер вернул неизвестный формат разрешений на микрофон');
  }
  return bots;
}

export function listeningChoiceText(allowed: BotListener['allowed']): string {
  if (allowed === true) return 'Доступ к микрофону разрешён';
  if (allowed === false) return 'Доступ к микрофону запрещён';
  return 'Бот запрашивает доступ к микрофону';
}

export function listeningConfirmation(participantSid?: string, proof?: string) {
  if (!participantSid || !/^PA_[\w-]{1,125}$/.test(participantSid) || !proof || !/^[A-Za-z0-9_-]{43}$/.test(proof)) return null;
  return { participantSid, proof };
}

export function voiceProfileMetadata(metadata: string | undefined, avatarUrl: string | null): string {
  let current: { priority?: unknown; botListeningProof?: unknown } | null = null;
  try {
    current = JSON.parse(metadata || '{}');
  } catch {
    // A participant can join without metadata.
  }
  const marker = current?.botListeningProof;
  return JSON.stringify({
    avatarUrl,
    priority: current?.priority === true,
    ...(typeof marker === 'string' && /^[A-Za-z0-9_-]{43}$/.test(marker) ? { botListeningProof: marker } : {}),
  });
}

type BotChoiceStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function guestBotChoices(storage: () => BotChoiceStorage, origin: string) {
  const memory = new Map<string, boolean>();
  const keyOf = (botId: string) => `gusvoice:guest-bot-choice:${JSON.stringify([origin, botId])}`;
  return {
    get(botId: string): boolean | null {
      if (memory.has(botId)) return memory.get(botId)!;
      try {
        const value = storage().getItem(keyOf(botId));
        if (value === 'allow' || value === 'deny') return value === 'allow';
      } catch {
        // Private or restricted browser storage can be unavailable.
      }
      return null;
    },
    set(botId: string, allowed: boolean): boolean {
      memory.set(botId, allowed);
      try {
        storage().setItem(keyOf(botId), allowed ? 'allow' : 'deny');
        memory.delete(botId);
        return true;
      } catch {
        return false;
      }
    },
  };
}

export function rememberedGuestDecision(server: BotListener['allowed'], remembered: boolean | null): boolean | null {
  if (remembered === null || remembered === server) return null;
  // A denial already registered for this session wins over a remembered grant.
  return server === false ? null : remembered;
}
