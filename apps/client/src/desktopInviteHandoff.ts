type InviteTransport = {
  listen: (notify: (payload: unknown) => void) => Promise<(() => void) | undefined>;
  take: () => Promise<unknown>;
};

/** Передача приглашений между оболочкой и текущим эффектом App. */
export function createDesktopInviteHandoff({ listen, take }: InviteTransport) {
  let active: { handler: (url: string) => void; ready: boolean } | null = null;
  let pending: string | null = null;
  let reading = false;
  let readAgain = false;
  let sawLegacyEvent = false;

  function deliver() {
    if (!active?.ready || pending === null) return;
    const url = pending;
    pending = null;
    active.handler(url);
  }

  async function drain() {
    readAgain = true;
    if (reading) return;
    reading = true;
    // Только одно чтение в полёте, даже при смене эффекта. Если пришёл сигнал,
    // дочитываем буфер перед выдачей: более свежий URL имеет приоритет.
    while (readAgain) {
      readAgain = false;
      const url = await take().catch(() => null);
      if (!sawLegacyEvent && typeof url === 'string' && url) pending = url;
    }
    reading = false;
    deliver();
  }

  return function subscribe(handler: (url: string) => void): () => void {
    const subscription = { handler, ready: false };
    active = subscription;
    let stop: (() => void) | undefined;

    function start() {
      if (active !== subscription) return;
      subscription.ready = true;
      void drain();
    }

    void listen((payload) => {
      if (active !== subscription) return;
      if (typeof payload === 'string' && payload) {
        // Старая оболочка передаёт URL в событии. Любой такой клик новее её argv.
        sawLegacyEvent = true;
        pending = payload;
        deliver();
      } else if (payload === null && subscription.ready) {
        void drain();
      }
    }).then((unlisten) => {
      if (active !== subscription) {
        unlisten?.();
        return;
      }
      stop = unlisten;
      start();
    }, start);

    return () => {
      if (active === subscription) active = null;
      stop?.();
    };
  };
}
