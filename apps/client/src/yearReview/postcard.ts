export type CardFeedback = {
  text: string;
  kind: 'busy' | 'saved' | 'info' | 'cancelled' | 'error';
  reveal?: () => void;
};
export type CardStatus = (text: string, kind: CardFeedback['kind'], reveal?: () => void) => void;

// One export per viewer at a time. The scene prepares a canvas, the host owns file access and feedback.
export function postcardExporter(
  signal: AbortSignal,
  status: CardStatus,
  send: (png: Blob, name: string) => Promise<string | CardFeedback>,
) {
  let busy = false;
  let reset: ReturnType<typeof setTimeout> | undefined;
  signal.addEventListener('abort', () => clearTimeout(reset), { once: true });

  return async (draw: () => Promise<HTMLCanvasElement>, year: number): Promise<boolean> => {
    if (busy || signal.aborted) return false;
    busy = true;
    clearTimeout(reset);
    status('Готовим открытку…', 'busy');
    try {
      const canvas = await draw();
      if (signal.aborted) return false;
      const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (signal.aborted) return false;
      if (!png?.size) throw new Error('Empty postcard');
      const message = await send(png, `Итоги · ${year}.png`);
      if (signal.aborted) return false;
      const result = typeof message === 'string' ? { text: message, kind: 'saved' as const } : message;
      status(result.text, result.kind, result.reveal);
      return result.kind === 'saved' || result.kind === 'info';
    } catch {
      if (!signal.aborted) status('Не удалось сохранить. Нажмите «Открытка» ещё раз', 'error');
      return false;
    } finally {
      busy = false;
      if (!signal.aborted) reset = setTimeout(() => status('', 'info'), 5500);
    }
  };
}
