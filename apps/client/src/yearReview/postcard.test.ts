import assert from 'node:assert/strict';
import { it } from 'node:test';
import { postcardExporter } from './postcard';

const image = new Blob(['image'], { type: 'image/png' });
function draw(png: Blob | null = image) {
  return async () => ({
    toBlob(done: BlobCallback, mime?: string) {
      assert.equal(mime, 'image/png');
      done(png);
    },
  }) as HTMLCanvasElement;
}

it('открытка ждёт подтверждения галереи и не дублируется при втором нажатии', async () => {
  const controller = new AbortController();
  const updates: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((done) => { release = done; });
  let writes = 0;
  const save = postcardExporter(controller.signal, (s) => updates.push(s), async (png, name) => {
    writes++;
    assert.equal(png, image);
    assert.equal(name, 'Итоги · 2026.png');
    await gate;
    return 'Готово';
  });
  try {
    const first = save(draw(), 2026);
    assert.equal(await save(draw(), 2026), false);
    assert.deepEqual(updates, ['Готовим открытку…']);
    release();
    assert.equal(await first, true);
    assert.equal(writes, 1);
    assert.equal(updates.at(-1), 'Готово');
  } finally { controller.abort(); }
});

it('пустой PNG и отказ записи показывают ошибку и разрешают повтор', async () => {
  const controller = new AbortController();
  const updates: string[] = [];
  let writes = 0;
  const save = postcardExporter(controller.signal, (s) => updates.push(s), async () => {
    if (++writes === 1) throw Error('storage');
    return 'Готово';
  });
  try {
    for (const png of [null, new Blob(), image]) {
      assert.equal(await save(draw(png), 2026), false);
      assert.match(updates.at(-1)!, /Не удалось/);
    }
    assert.equal(await save(draw(), 2026), true);
    assert.equal(writes, 2);
  } finally { controller.abort(); }
});

it('после закрытия итогов подготовленный рисунок не отправляется в галерею', async () => {
  const controller = new AbortController();
  let writes = 0;
  const save = postcardExporter(controller.signal, () => {}, async () => String(++writes));
  const result = save(draw(), 2026);
  controller.abort();
  assert.equal(await result, false);
  assert.equal(writes, 0);
});
