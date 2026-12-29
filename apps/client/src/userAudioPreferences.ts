/** Настройки участника принадлежат хосту комнаты. Открытое меню удерживает его до конца жеста. */
type Scope = string | null;
type Storage = {
  activeInstanceId(): Scope;
  scopedGetItem(key: string, instanceId: Scope): string | null;
  scopedSetItem(key: string, value: string, instanceId: Scope): void;
};
type Pref = { volume?: number; muted?: boolean };
type Snapshot = { raw: string | null; users: Map<string, Pref> };
const KEY = 'gv_user_audio';
export const MAX_VOLUME = 2;

function clamp(value: number): number {
  return Math.max(0, Math.min(MAX_VOLUME, value));
}

function parse(raw: string | null): Snapshot {
  const users = new Map<string, Pref>();
  try {
    const obj = JSON.parse(raw ?? '{}');
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      for (const [id, value] of Object.entries(obj)) {
        const p = value as Pref | null;
        if (!p || typeof p !== 'object') continue;
        const volume = typeof p.volume === 'number' && Number.isFinite(p.volume) ? clamp(p.volume) : 1;
        if (volume !== 1 || p.muted === true) users.set(id, { volume, muted: p.muted === true });
      }
    }
  } catch { /* Повреждённая запись одного хоста не влияет на другие. */ }
  return { raw, users };
}

export function createUserAudioPreferences(storage: Storage) {
  const cache = new Map<Scope, Snapshot>();
  const listeners = new Set<(id: string) => void>();
  const emit = (userId: string) => { for (const fn of listeners) fn(userId); };

  function read(scope: Scope): Snapshot {
    const prev = cache.get(scope);
    let raw: string | null = null;
    try { raw = storage.scopedGetItem(KEY, scope); } catch { if (prev) return prev; }
    if (prev?.raw === raw) return prev;
    const entry = parse(raw);
    cache.set(scope, entry);
    return entry;
  }

  function bind(userId: string, instanceId?: Scope) {
    const scope = instanceId ?? storage.activeInstanceId();
    const current = () => read(scope).users.get(userId);
    function update(change: Pref) {
      const entry = read(scope);
      const next = { ...entry.users.get(userId), ...change };
      if (!next.muted && (next.volume ?? 1) === 1) entry.users.delete(userId);
      else entry.users.set(userId, next);
      try {
        const raw = JSON.stringify(Object.fromEntries(entry.users));
        storage.scopedSetItem(KEY, raw, scope);
        entry.raw = raw;
      } catch { /* Старый снимок всё ещё на диске. Пока он не меняется, используем новое значение из памяти. */ }
      emit(userId);
    }
    return {
      get volume() { return current()?.volume ?? 1; },
      get muted() { return !!current()?.muted; },
      get gain() {
        const value = current();
        return value?.muted ? 0 : (value?.volume ?? 1);
      },
      setVolume(volume: number) { if (Number.isFinite(volume)) update({ volume: clamp(volume) }); },
      setMuted(muted: boolean) { update({ muted }); },
      toggleMuted() {
        const next = !current()?.muted;
        update({ muted: next });
        return next;
      },
      reset() { update({ volume: 1 }); },
    };
  }

  function subscribe(fn: (id: string) => void): () => void {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }
  function reload() {
    cache.clear();
    emit('');
  }
  return { bind, subscribe, reload };
}
