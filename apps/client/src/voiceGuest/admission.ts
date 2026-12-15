import type { GuestInvite } from './guestApi';

export interface GuestAdmission {
  retryKey: string;
  nickname: string;
  invite?: GuestInvite;
  sessionToken?: string;
  leaving?: true;
}

type SavedAdmission = GuestAdmission | 'ended';

export function guestAdmissionState(saved: SavedAdmission | null) {
  if (saved === 'ended') return { phase: 'ended' } as const;
  if (saved?.leaving) return { phase: 'leave-failed', admission: saved } as const;
  if (saved?.sessionToken) return { phase: 'paused', admission: saved, token: saved.sessionToken } as const;
  return { phase: 'ready', admission: saved } as const;
}

export function admissionStore(code: string) {
  const key = 'gv.voiceGuest.v1.' + code;
  let current: SavedAdmission | null = null;
  let persistent = true;

  function read(): SavedAdmission | null {
    if (!persistent) return current;
    try {
      const value = JSON.parse(localStorage.getItem(key) ?? 'null') as SavedAdmission | null;
      if (value === 'ended') return (current = value);
      if (value && typeof value.nickname === 'string' && /^[a-f0-9]{64}$/.test(value.retryKey)) {
        return (current = value);
      }
      return (current = null);
    } catch {
      persistent = false;
      return current;
    }
  }

  function save(value: SavedAdmission) {
    current = value;
    if (!persistent) return;
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      persistent = false;
    }
  }

  function begin(nickname: string, invite?: GuestInvite) {
    const claim = (): SavedAdmission => {
      const saved = read();
      if (saved === 'ended' || saved?.sessionToken) return saved;
      const next = {
        retryKey: saved?.retryKey ?? Array.from(crypto.getRandomValues(new Uint8Array(32)),
          (byte) => byte.toString(16).padStart(2, '0')).join(''),
        nickname,
        invite: invite ?? saved?.invite,
      };
      // Save before POST: another tab or a reload after a lost response can repeat the admission.
      save(next);
      return next;
    };
    return navigator.locks?.request(key, claim) ?? Promise.resolve(claim());
  }

  return { read, save, begin, isPersistent: () => persistent };
}
