/** IndexedDB клонирует CryptoKey без экспорта в строку. В localStorage, логах,
 * URL и снимках навигации нет ни билета хоста, ни закрытого ключа. */
export interface GuestDevice {
  scope: string;
  ticket: string;
  key: CryptoKey;
  expires: number;
  confirmed: number;
}

async function transaction<T>(mode: IDBTransactionMode, action: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('gv-guest-device', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('grants');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Хранилище недоступно'));
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('grants', mode);
      const request = action(tx.objectStore('grants'));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(new Error('Сохранить устройство не удалось'));
    });
  } finally { db.close(); }
}

export async function savedDevice(id: string): Promise<GuestDevice | undefined> {
  return transaction('readonly', (s) => s.get(id));
}

export async function saveDevice(id: string, value: GuestDevice, current: () => boolean) {
  await transaction('readwrite', (s) => {
    if (!current()) throw new Error('Вход изменился');
    return s.put(value, id);
  });
}

export function forgetDevice(id: string) {
  if (typeof indexedDB === 'undefined') return;
  void transaction('readwrite', (s) => s.delete(id)).catch(() => undefined);
}
