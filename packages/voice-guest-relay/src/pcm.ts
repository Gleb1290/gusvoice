import type { ReadableStream } from 'node:stream/web';

export function pumpPcm<Frame>(
  stream: ReadableStream<Frame>,
  capture: (frame: Frame) => Promise<void>,
  signal: AbortSignal,
  fail: () => void,
): Promise<void> {
  const reader = stream.getReader();
  let capturing = false;
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancel();

  return (async () => {
    try {
      while (!signal.aborted) {
        const next = await reader.read();
        if (next.done || signal.aborted) break;
        // Keep reading if the sink is slow so old voice frames never accumulate for playback.
        if (capturing) continue;
        capturing = true;
        void capture(next.value).then(
          () => { capturing = false; },
          () => { if (!signal.aborted) fail(); },
        );
      }
    } finally {
      signal.removeEventListener('abort', cancel);
      reader.releaseLock();
    }
  })();
}
