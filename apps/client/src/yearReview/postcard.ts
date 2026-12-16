// One export per viewer at a time. The scene prepares a canvas, the host owns file access and feedback.
export function postcardExporter(
  signal: AbortSignal,
  status: (message: string) => void,
  send: (png: Blob, name: string) => Promise<string>,
) {
  let busy = false;
  let reset: ReturnType<typeof setTimeout> | undefined;
  signal.addEventListener('abort', () => clearTimeout(reset), { once: true });

  return async (draw: () => Promise<HTMLCanvasElement>, year: number): Promise<boolean> => {
    if (busy || signal.aborted) return false;
    busy = true;
    clearTimeout(reset);
    status('Готовим открытку…');
    try {
      const canvas = await draw();
      if (signal.aborted) return false;
      const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (signal.aborted) return false;
      if (!png?.size) throw new Error('Empty postcard');
      const message = await send(png, `Итоги · ${year}.png`);
      if (signal.aborted) return false;
      status(message);
      return true;
    } catch {
      if (!signal.aborted) status('Не удалось сохранить. Нажмите «Открытка» ещё раз');
      return false;
    } finally {
      busy = false;
      if (!signal.aborted) reset = setTimeout(() => status(''), 5500);
    }
  };
}
