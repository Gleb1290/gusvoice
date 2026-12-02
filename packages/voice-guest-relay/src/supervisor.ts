import type { Lease, LeaseSnapshot } from './lease.ts';

export type MediaCommand<L = Lease> =
  | { type: 'start'; id: string; generation: number; lease: L }
  | { type: 'stop'; id: string; generation: number };

export type MediaEvent =
  | { type: 'online' | 'presence'; id: string; generation: number; hasGuest: boolean }
  | { type: 'stopping' | 'stopped'; id: string; generation: number };

export const CLEANUP_MS = 700;
const START_MS = 8000;

interface MediaControl<L> {
  send(command: MediaCommand<L>): boolean;
  refresh?(current: LeaseSnapshot<L>, generation: number): boolean;
  reset(): void;
  clearReady(id: string): void;
}

interface Session<L> {
  current: LeaseSnapshot<L>;
  generation: number;
  ready: boolean;
  hasGuest: boolean;
  closing: boolean;
  expiry?: ReturnType<typeof setTimeout>;
  start?: ReturnType<typeof setTimeout>;
  cleanup?: ReturnType<typeof setTimeout>;
}

export class Sessions<L = Lease> {
  private readonly jobs = new Map<string, Session<L>>();
  private readonly control: MediaControl<L>;
  private readonly sameRoute: (left: L, right: L) => boolean;
  private readonly now: () => number;
  private generation = 0;

  constructor(control: MediaControl<L>, sameRoute: (left: L, right: L) => boolean, now = () => performance.now()) {
    this.control = control;
    this.sameRoute = sameRoute;
    this.now = now;
  }

  get idle(): boolean {
    return this.jobs.size === 0;
  }

  reconcile(snapshots: LeaseSnapshot<L>[]): void {
    const valid = new Map(snapshots.filter((snapshot) => snapshot.deadline > this.now())
      .map((snapshot) => [snapshot.id, snapshot]));

    for (const [id, job] of this.jobs) {
      if (job.closing) continue;
      const latest = valid.get(id);
      if (job.current.deadline <= this.now() || !latest || !this.sameRoute(job.current.lease, latest.lease)) {
        this.close(job);
      } else {
        if (latest.raw !== job.current.raw && this.control.refresh?.(latest, job.generation) === false) {
          this.close(job);
          continue;
        }
        job.current = latest;
        this.armExpiry(job);
      }
    }

    for (const [id, current] of valid) {
      if (this.jobs.has(id) || current.deadline <= this.now()) continue;
      const generation = ++this.generation;
      if (!this.control.send({ type: 'start', id, generation, lease: current.lease })) continue;
      const job: Session<L> = { current, generation, ready: false, hasGuest: false, closing: false };
      this.jobs.set(id, job);
      this.armExpiry(job);
      job.start = setTimeout(() => this.close(job), START_MS);
    }
  }

  onMedia(event: MediaEvent): void {
    const job = this.jobs.get(event.id);
    if (!job || job.generation !== event.generation) return;
    if (event.type === 'stopped') {
      this.forget(job);
    } else if (event.type === 'stopping' || job.current.deadline <= this.now()) {
      this.close(job);
    } else if (!job.closing && 'hasGuest' in event) {
      if (event.type === 'online') {
        clearTimeout(job.start);
        job.ready = true;
      }
      job.hasGuest = event.hasGuest;
    }
  }

  *readySessions(): Iterable<{ current: LeaseSnapshot<L>; hasGuest: boolean }> {
    for (const job of this.jobs.values()) {
      if (job.ready && !job.closing && job.current.deadline > this.now()) yield job;
    }
  }

  closeAll(): void {
    for (const job of this.jobs.values()) this.close(job);
  }

  mediaExited(): void {
    for (const job of this.jobs.values()) this.forget(job);
  }

  private armExpiry(job: Session<L>): void {
    clearTimeout(job.expiry);
    job.expiry = setTimeout(() => this.close(job), Math.ceil(job.current.deadline - this.now()));
  }

  private forget(job: Session<L>): void {
    clearTimeout(job.expiry);
    clearTimeout(job.start);
    clearTimeout(job.cleanup);
    if (job.ready) this.control.clearReady(job.current.id);
    this.jobs.delete(job.current.id);
  }

  private close(job: Session<L>): void {
    if (job.closing) return;
    job.closing = true;
    clearTimeout(job.expiry);
    clearTimeout(job.start);
    // The RTC process may be stuck inside an SDK call. Its lifetime is supervised here.
    job.cleanup = setTimeout(() => this.control.reset(), CLEANUP_MS);
    this.control.send({ type: 'stop', id: job.current.id, generation: job.generation });
    if (job.ready) this.control.clearReady(job.current.id);
    job.ready = false;
  }
}
