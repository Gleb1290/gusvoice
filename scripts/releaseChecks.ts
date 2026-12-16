/** Reuse only completed runs of the two *different* jobs on this exact checkout.
 * The run's head SHA alone does not identify a workflow_dispatch checkout. */
type Result = { status: string; conclusion: string | null };
type Run = Result & { id: number; event: string; head_branch: string; head_sha: string };
type Step = Result & { name: string };
type Job = Step & { run_id: number; steps: Step[] };
type Read = (path: string) => Promise<unknown>;

const passed = (item: Result) => item.status === 'completed' && item.conclusion === 'success';

export async function confirmedChecks(sha: string, read: Read): Promise<{ master: number; heavy: number } | null> {
  if (!/^[0-9a-f]{40}$/.test(sha)) return null;
  const { workflow_runs: runs } = await read('runs?limit=30') as { workflow_runs: Run[] };
  if (!Array.isArray(runs)) return null;
  const candidates = runs.filter(r => r.head_sha === sha && r.head_branch === 'master')
    .sort((a, b) => b.id - a.id);
  const proof = { master: 0, heavy: 0 };
  for (const run of candidates) {
    const key = run.event === 'push' ? 'master' : run.event === 'workflow_dispatch' ? 'heavy' : null;
    if (!key || proof[key]) continue;
    if (!Number.isSafeInteger(run.id) || run.id < 1) return null;
    const { jobs } = await read(`runs/${run.id}/jobs`) as { jobs: Job[] };
    if (!Array.isArray(jobs) || !jobs.length) return null;
    const matches = jobs.filter(j => j.name === (key === 'master' ? 'checks' : 'heavy'));
    if (!matches.length) continue; // Android, a trial build or an unrelated dispatch
    // Never fall through to an older green run after a failed or incomplete retry.
    const [job] = matches;
    if (matches.length !== 1 || job.run_id !== run.id || !passed(run) || !passed(job)) return null;
    if (!Array.isArray(job.steps)) return null;
    const markers = job.steps.filter(s => s.name === `Verified ${key} checkout`);
    if (markers.length !== 1 || !passed(markers[0])) return null;
    // Both workflows have a mandatory test step. An accidentally skipped step
    // can still leave the job green. Check that the suites actually ran.
    const suites = key === 'master'
      ? ['Unit tests', 'Тесты с настоящей базой (PGlite, ядро)']
      : ['Unit tests + мутанты', 'Клиент — тяжёлые тест-файлы (Vite SSR, > 2 с) + мутанты', 'Тесты с настоящей базой (PGlite, весь набор) + мутанты'];
    if (!suites.every(name => job.steps.some(s => s.name === name && passed(s)))) return null;
    proof[key] = run.id;
    if (proof.master && proof.heavy) return proof.master !== proof.heavy ? proof : null;
  }
  return null;
}
