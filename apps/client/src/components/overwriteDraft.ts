export interface OverwriteMasks {
  allow: bigint;
  deny: bigint;
}

export type OverwriteChoice = 'allow' | 'deny' | 'inherit';

const emptyMasks = { allow: 0n, deny: 0n };

export function sameMasks(a: OverwriteMasks | null, b: OverwriteMasks | null) {
  return (a ?? emptyMasks).allow === (b ?? emptyMasks).allow
    && (a ?? emptyMasks).deny === (b ?? emptyMasks).deny;
}

export function overwriteChoice(masks: OverwriteMasks | null, bit: bigint): OverwriteChoice {
  if ((masks?.allow ?? 0n) & bit) return 'allow';
  if ((masks?.deny ?? 0n) & bit) return 'deny';
  return 'inherit';
}

export function changeOverwrite(masks: OverwriteMasks | null, bit: bigint, choice: OverwriteChoice): OverwriteMasks {
  const { allow, deny } = masks ?? emptyMasks;
  return {
    allow: choice === 'allow' ? allow | bit : allow & ~bit,
    deny: choice === 'deny' ? deny | bit : deny & ~bit,
  };
}

interface SaveResult {
  kind: 'saved' | 'review' | 'error' | 'unknown';
  saved: OverwriteMasks | null;
}

export async function saveOverwriteDraft(
  initial: OverwriteMasks | null,
  draft: () => OverwriteMasks | null,
  read: () => Promise<OverwriteMasks | null>,
  write: (masks: OverwriteMasks | null) => Promise<void>,
): Promise<SaveResult> {
  let saved = initial;
  try {
    while (!sameMasks(saved, draft())) {
      // The API replaces both masks. Compare with the last confirmed state before sending another write.
      const current = await read();
      if (!sameMasks(saved, current)) return { kind: 'review', saved: current };

      const next = draft();
      if (sameMasks(saved, next)) break;
      await write(next);

      // A successful request can still leave different masks (e.g. rights were filtered by the server).
      saved = await read();
      if (!sameMasks(next, saved)) return { kind: 'review', saved };
    }
    return { kind: 'saved', saved };
  } catch (error) {
    try {
      const current = await read();
      const status = (error as { status?: number } | null)?.status;
      if (status === 409 || status === 412) return { kind: 'review', saved: current };
      if (sameMasks(draft(), current)) return { kind: 'saved', saved: current };
      return { kind: sameMasks(saved, current) ? 'error' : 'review', saved: current };
    } catch {
      return { kind: 'unknown', saved };
    }
  }
}
