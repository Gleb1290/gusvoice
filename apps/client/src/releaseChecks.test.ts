import assert from 'node:assert/strict';
import { it } from 'node:test';
import { confirmedChecks } from '../../../scripts/releaseChecks.ts';

const sha = 'a'.repeat(40);
const green = { status: 'completed', conclusion: 'success' };
const step = (name: string) => ({ name, ...green });

function fixture() {
  const master = { id: 21, event: 'push', head_branch: 'master', head_sha: sha, ...green };
  const heavy = { ...master, id: 25, event: 'workflow_dispatch' };
  const runs = [master, heavy];
  const checks = { name: 'checks', run_id: master.id, ...green, steps: [
    step('Unit tests'), step('Тесты с настоящей базой (PGlite, ядро)'), step('Verified master checkout'),
  ] };
  const full = { name: 'heavy', run_id: heavy.id, ...green, steps: [
    step('Unit tests + мутанты'), step('Клиент — тяжёлые тест-файлы (Vite SSR, > 2 с) + мутанты'),
    step('Тесты с настоящей базой (PGlite, весь набор) + мутанты'), step('Verified heavy checkout'),
  ] };
  const jobs = new Map<number, typeof checks[]>([[21, [checks]], [25, [full]]]);
  const read = async (path: string) => {
    if (path === 'runs?limit=30') return { workflow_runs: runs };
    const id = Number(path.split('/')[1]);
    return { jobs: jobs.get(id) };
  };
  return { master, heavy, checks, full, jobs, runs, read };
}

it('два успешных прогона на полном SHA подтверждают проверку, соседний запуск Android не считается heavy', async () => {
  const f = fixture();
  f.runs.unshift({ ...f.heavy, id: 26 });
  f.jobs.set(26, [{ ...f.full, run_id: 26, name: 'apk' }]);
  assert.deepEqual(await confirmedChecks(sha, f.read), { master: 21, heavy: 25 });
  assert.equal(await confirmedChecks(sha.slice(0, 7), f.read), null);
});

it('другой коммит, ветка, ночной прогон или отсутствие одного из запусков требуют полной проверки', async () => {
  for (const key of ['master', 'heavy'] as const) {
    for (const change of [{ head_sha: 'b'.repeat(40) }, { head_branch: 'other' }, { event: 'schedule' }]) {
      const f = fixture();
      Object.assign(f[key], change);
      assert.equal(await confirmedChecks(sha, f.read), null);
    }
    const f = fixture();
    f.runs.splice(f.runs.indexOf(f[key]), 1);
    assert.equal(await confirmedChecks(sha, f.read), null);
  }
});

it('одинаковый SHA запуска без подтверждения реального checkout не даёт пропустить проверки', async () => {
  for (const key of ['checks', 'full'] as const) {
    const f = fixture();
    f[key].steps.at(-1)!.conclusion = 'skipped';
    assert.equal(await confirmedChecks(sha, f.read), null);
    f[key].steps.pop();
    assert.equal(await confirmedChecks(sha, f.read), null);
  }
});

it('неуспешный запуск, пропущенная задача или незавершённый шаг требуют полного прогона', async () => {
  for (const key of ['master', 'heavy', 'checks', 'full'] as const) {
    const f = fixture();
    f[key].conclusion = 'failure';
    assert.equal(await confirmedChecks(sha, f.read), null);
  }
  for (const key of ['checks', 'full'] as const) {
    const f = fixture();
    f[key].steps[0].status = 'in_progress';
    assert.equal(await confirmedChecks(sha, f.read), null);
  }
});

it('после неудачной повторной проверки нельзя использовать старый зелёный результат', async () => {
  const f = fixture();
  f.runs.push({ ...f.heavy, id: 29, conclusion: 'failure' });
  f.jobs.set(29, [{ ...f.full, run_id: 29, conclusion: 'failure' }]);
  assert.equal(await confirmedChecks(sha, f.read), null);
});

it('ответ с чужим номером запуска или двумя одноимёнными задачами не подтверждает результат', async () => {
  const f = fixture();
  f.full.run_id = 24;
  assert.equal(await confirmedChecks(sha, f.read), null);
  f.full.run_id = 25;
  f.jobs.get(25)!.push(f.full);
  assert.equal(await confirmedChecks(sha, f.read), null);
});

it('пустой ответ сервера не даёт пропустить проверки', async () => {
  assert.equal(await confirmedChecks(sha, async () => ({})), null);
  const f = fixture();
  f.jobs.clear();
  assert.equal(await confirmedChecks(sha, f.read), null);
});
