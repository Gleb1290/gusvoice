import assert from 'node:assert/strict';
import { it } from 'node:test';
import { Permission, has, resolveChannelPermissions } from '@gusvoice/shared';
import { changeOverwrite, saveOverwriteDraft, type OverwriteMasks } from './overwriteDraft.js';

for (const scope of ['канал', 'категория'] as const) {
  it(`${scope}: две быстрые правки доходят до сервера по очереди и обе действуют после повторного чтения`, async () => {
    let saved: OverwriteMasks | null = null;
    let draft = changeOverwrite(saved, Permission.VIEW_CHANNEL, 'allow');
    const writes: Array<OverwriteMasks | null> = [];
    let releaseFirstWrite!: () => void;
    let firstWriteStarted!: () => void;
    const firstWrite = new Promise<void>((resolve) => { firstWriteStarted = resolve; });
    const slowResponse = new Promise<void>((resolve) => { releaseFirstWrite = resolve; });
    const read = async () => saved;
    const saving = saveOverwriteDraft(saved, () => draft, read, async (masks) => {
      writes.push(masks);
      if (writes.length === 1) {
        firstWriteStarted();
        await slowResponse;
      }
      saved = masks;
    });

    await firstWrite;
    draft = changeOverwrite(draft, Permission.SPEAK, 'deny');
    assert.deepEqual(writes, [{ allow: Permission.VIEW_CHANNEL, deny: 0n }]);
    releaseFirstWrite();

    assert.deepEqual(await saving, { kind: 'saved', saved: draft });
    assert.deepEqual(writes, [{ allow: Permission.VIEW_CHANNEL, deny: 0n }, draft]);
    const reopened = await read();
    assert.ok(reopened);
    const base = Permission.CONNECT | Permission.SPEAK;
    const inherited = scope === 'категория'
      ? resolveChannelPermissions(base, { roleOverwrites: [reopened] })
      : base;
    const effective = resolveChannelPermissions(inherited, {
      memberOverwrite: scope === 'канал' ? reopened : undefined,
    });
    assert.ok(has(effective, Permission.VIEW_CHANNEL | Permission.CONNECT));
    assert.equal(has(effective, Permission.SPEAK), false);
  });
}

it('свежие изменения другого редактора видны при сверке и сохраняются на сервере', async () => {
  const draft = changeOverwrite(null, Permission.CONNECT, 'allow');
  const current = changeOverwrite(null, Permission.VIEW_CHANNEL, 'deny');
  let writes = 0;
  const result = await saveOverwriteDraft(null, () => draft, async () => current, async () => { writes++; });

  assert.deepEqual(result, { kind: 'review', saved: current });
  assert.equal(writes, 0);
});

it('серверную фильтрацию прав видно после повторного чтения, черновик не отправляется заново', async () => {
  const draft = changeOverwrite(null, Permission.CONNECT, 'allow');
  let writes = 0;
  const result = await saveOverwriteDraft(null, () => draft, async () => null, async () => { writes++; });

  assert.deepEqual(result, { kind: 'review', saved: null });
  assert.equal(writes, 1);
});

it('после неоднозначной ошибки записи редактор узнаёт, какие права на сервере', async () => {
  const draft = changeOverwrite(null, Permission.CONNECT, 'deny');
  let saved: OverwriteMasks | null = null;
  const result = await saveOverwriteDraft(saved, () => draft, async () => saved, async () => {
    saved = draft;
    throw new Error('ответ потерян');
  });

  assert.deepEqual(result, { kind: 'saved', saved: draft });
});

it('потерю связи при сверке видно отдельно от подтверждённого сохранения', async () => {
  const draft = changeOverwrite(null, Permission.CONNECT, 'deny');
  const result = await saveOverwriteDraft(null, () => draft, async () => {
    throw new Error('нет связи');
  }, async () => assert.fail('без чтения запись не выполняется'));

  assert.deepEqual(result, { kind: 'unknown', saved: null });
});
