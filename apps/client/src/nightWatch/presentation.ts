import { WHEEL_SPIN_MS, type WheelRoundDto } from '@gusvoice/shared';
import { wheelPhase, type WheelView } from '../wheelRules';

// Time in the shot is in seconds. Only the server can cross the result boundary.
export function presentation(view: WheelView, saved: WheelRoundDto | null, me: string | null, now: number) {
  const { round, last } = view;
  const phase = wheelPhase(view, now);
  const result = phase.kind === 'cooldown' ? last : null;
  const bets = round ?? (result && saved?.id === result.id ? saved : null);
  const stake = bets ? bets.bets.reduce((n, b) => b.userId === me ? n + b.amount : n, 0) : null;
  let hit = 0, share = 0;
  for (const w of result?.winners ?? []) {
    if (w.userId !== me) continue;
    if (w.pick === 'jackpot') share += w.payout;
    else hit += w.payout;
  }
  const pay = hit + share;
  const net = stake === null ? null : pay - stake;
  const mode = result?.jackpotHit ? 'jackpot' : (net ?? pay) > 0 ? 'win' : 'miss';
  const from = last?.sector ?? 0;
  const target = round?.state === 'locked' ? round.sector ?? from : from;
  return { id: round?.id ?? result?.id, phase, from, target, result, mode, stake, net, hit, share, pay,
    oldPool: result?.jackpotPaid ?? 0, deadline: round?.state === 'locked'
      ? Date.parse(round.settleAt ?? '') : Date.parse(round?.lockAt ?? ''), skew: view.skewMs };
}

export type Frame = ReturnType<typeof presentation>;

export function shotTime(f: Frame, ms: number, calm: boolean) {
  const now = ms + f.skew;
  if (f.result) {
    if (calm) return 13.49;
    const age = Math.max(0, now - Date.parse(f.result.settledAt));
    return Math.min(f.mode === 'jackpot' ? 18.499 : 13.49, 8.5 + age / 1000);
  }
  const left = f.deadline - now;
  if (f.phase.kind === 'spinning') {
    // At 8.5 the artwork starts announcing the prize. Hold the final peg until wheel.result.
    return calm || !Number.isFinite(left) ? 8.499999
      : Math.min(8.499999, 2.5 + Math.max(0, WHEEL_SPIN_MS - left) / 1000);
  }
  return !calm && f.phase.kind === 'open' && left <= 2500 ? Math.min(2.5, 2.5 - left / 1000) : .08;
}
