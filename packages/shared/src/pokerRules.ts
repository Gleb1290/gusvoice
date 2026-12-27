/** Вход и докупка ограничены отдельно от максимальной ставки за одну раздачу. */
export const POKER_BUY_IN_MIN = 100;
export const POKER_BUY_IN_MAX = 15_000;

// Ступень зависит от самого короткого стека и доступных в раздаче монет.
// На повышенной ступени у каждого должно хватать не меньше чем на десять ББ.
const blindLevels = [
  [12_000, 150], [8_000, 100], [4_000, 50], [2_500, 30], [1_500, 20], [0, 10],
] as const;

export function isPokerBigBlind(value: unknown): value is number {
  return blindLevels.some(([, blind]) => blind === value);
}

export function pokerBigBlind(stacks: readonly number[], maxRisk: number): number {
  const shortest = stacks.length ? Math.min(...stacks) : 0;
  return blindLevels.find(([min, blind]) => shortest >= min && maxRisk >= 10 * blind)?.[1] ?? 10;
}

/** Техасский холдем. Одно место = индекс в плотном массиве участников по часовой стрелке. */
export interface PokerSetup {
  stacks: readonly number[];
  button: number;
  smallBlind: number;
  bigBlind: number;
  feePct: number;
  /** Все 52 карты в порядке сдачи. Перемешивание выполняет организатор раздачи. */
  deck: readonly string[];
}

/** Число — итоговая ставка на улице. Неполный ответ последними фишками — 'call'. */
export type PokerMove = 'fold' | 'check' | 'call' | number;

export interface PokerLimits {
  /** Сколько добавить для колла, с учётом доступного стека. */
  call: number;
  /** Границы итоговой ставки. При коротком олл-ине min = max. */
  min: number;
  max: number;
  canRaise: boolean;
}

export interface PokerRank {
  /** От старшей карты (0) до стрит-флеша (8). Чем больше score, тем сильнее пятёрка. */
  category: number;
  score: number;
  cards: string[];
}

export interface PokerPot {
  amount: number;
  fee: number;
  eligible: number[];
  winners: number[];
}

export interface PokerResult {
  /** Сумма разыгранных банков до комиссии, без неуравнённой части. */
  gross: number;
  fee: number;
  refunds: number[];
  payouts: number[];
  pots: PokerPot[];
  hands: (PokerRank | null)[];
  showdown: boolean;
}

interface PokerPosition {
  button: number;
  sb: number;
  bb: number;
  smallBlind: number;
  bigBlind: number;
  feePct: number;
  /** 0 — префлоп, 1 — флоп, 2 — тёрн, 3 — ривер. */
  street: 0 | 1 | 2 | 3;
  turn: number | null;
  /** Доступные фишки. После расчёта уже включают выигрыш и возврат. */
  stack: number[];
  /** Взносы на текущей улице и за всю раздачу соответственно. */
  bet: number[];
  paid: number[];
  out: boolean[];
  pairs: string[][];
  board: string[];
  pot: number;
  result: PokerResult | null;
}

/** Приватное состояние сервера или локальной тренировки. Во внешние события отдавать только pokerView. */
export interface PokerState extends PokerPosition {
  deck: string[];
  lastRaise: number;
  /** Уровень ставки после последнего действия. Блайнды действием не считаются. */
  actedAt: (number | null)[];
}

export interface PokerView extends PokerPosition {
  limits: PokerLimits | null;
}

const ranks = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const values = new Map(ranks.flatMap((r, i) => ['c', 'd', 'h', 's'].map(s => [r + s, i + 2] as const)));

export function pokerDeck(): string[] {
  return [...values.keys()];
}

function checkCards(cards: readonly string[], min: number, max: number) {
  const unique = new Set(cards);
  if (cards.length < min || cards.length > max || unique.size !== cards.length
    || [...unique].some(c => !values.has(c))) throw new Error('Invalid poker cards');
}

function rankFive(cards: string[]): PokerRank {
  const count = new Map<number, number>();
  for (const card of cards) {
    const rank = values.get(card)!;
    count.set(rank, (count.get(rank) ?? 0) + 1);
  }
  // Одинаковая кратность сравнивается по достоинству. Те же группы дают порядок кикеров.
  const groups = [...count.keys()].sort((a, b) => count.get(b)! - count.get(a)! || b - a);
  const a = count.get(groups[0]), b = count.get(groups[1]);
  const flush = cards.every(c => c.at(-1) === cards[0].at(-1));
  const wheel = groups.length === 5 && groups[0] === 14 && groups[1] === 5;
  const straight = wheel || (groups.length === 5 && groups[0] - groups[4] === 4);
  const category = straight && flush ? 8 : a === 4 ? 7 : a === 3 && b === 2 ? 6 : flush ? 5
    : straight ? 4 : a === 3 ? 3 : a === 2 && b === 2 ? 2 : a === 2 ? 1 : 0;
  // Пять разрядов по основанию 15. У стрита достаточно старшей карты, у A2345 это 5.
  const key = straight ? [wheel ? 5 : groups[0]] : groups;
  let score = category;
  for (let i = 0; i < 5; i++) score = score * 15 + (key[i] ?? 0);
  return { category, score, cards };
}

/** Лучшая пятёрка из 5–7 разных карт, включая вариант игры целиком общей доской. */
export function pokerBest(cards: readonly string[]): PokerRank {
  checkCards(cards, 5, 7);
  let best: PokerRank | undefined;
  const n = cards.length;
  for (let a = 0; a < n - 4; a++)
    for (let b = a + 1; b < n - 3; b++)
      for (let c = b + 1; c < n - 2; c++)
        for (let d = c + 1; d < n - 1; d++)
          for (let e = d + 1; e < n; e++) {
            const hand = rankFive([cards[a], cards[b], cards[c], cards[d], cards[e]]);
            if (!best || hand.score > best.score) best = hand;
          }
  return best!;
}

const sum = (items: number[]) => items.reduce((a, b) => a + b, 0);
const playable = (s: PokerState, i: number) => !s.out[i] && s.stack[i] > 0;
const actors = (s: PokerState) => s.stack.filter((_, i) => playable(s, i)).length;

function after(s: PokerState, seat: number): number[] {
  return s.stack.map((_, i) => (seat + i + 1) % s.stack.length);
}

function collect(s: PokerState, i: number, chips: number) {
  s.stack[i] -= chips;
  s.bet[i] += chips;
  s.paid[i] += chips;
  s.pot += chips;
}

/** Неполный большой блайнд не снижает порог входа, пока возможна торговля между двумя стеками. */
function target(s: PokerState): number {
  return Math.max(...s.bet, s.street === 0 && actors(s) > 1 ? s.bigBlind : 0);
}

export function pokerLimits(s: PokerState): PokerLimits | null {
  const i = s.turn;
  if (i === null) return null;
  const level = target(s), acted = s.actedAt[i];
  const call = Math.min(s.stack[i], level - s.bet[i]);
  const max = s.stack[i] + s.bet[i];
  const min = Math.min(max, level + s.lastRaise);
  // Несколько коротких олл-инов могут вместе открыть повторное повышение для одного места,
  // но не для игрока, который уже отвечал на часть этих ставок.
  const reopened = acted === null || level - acted >= s.lastRaise;
  return { call, min, max, canRaise: reopened && max > level && actors(s) > 1 };
}

function potsOf(s: PokerState, refunds: number[]): PokerPot[] {
  const pots: PokerPot[] = [];
  const order = after(s, s.button);
  const levels = [...new Set(s.paid)].filter(n => n > 0).sort((a, b) => a - b);
  let prev = 0;
  for (const level of levels) {
    const contributors = order.filter(i => s.paid[i] >= level);
    const amount = (level - prev) * contributors.length;
    prev = level;
    if (contributors.length === 1) {
      refunds[contributors[0]] = amount;
      continue;
    }
    const eligible = contributors.filter(i => !s.out[i]);
    if (eligible.length === 0) throw new Error('No eligible players');
    // Сбросивший карты добавляет деньги, но не создаёт ещё один делёж той же группы.
    // С ростом уровня набор претендентов может только уменьшаться.
    const last = pots.at(-1);
    if (last && last.eligible.length === eligible.length) last.amount += amount;
    else pots.push({ amount, fee: 0, eligible, winners: [] });
  }
  return pots;
}

/** Один расчёт на всю раздачу, по банкам — метод наибольших остатков. */
function distributeFee(pots: PokerPot[], gross: number, fee: number) {
  if (!fee) return;
  let left = fee;
  const parts = pots.map(pot => {
    const product = BigInt(pot.amount) * BigInt(fee);
    pot.fee = Number(product / BigInt(gross));
    left -= pot.fee;
    return { pot, remainder: Number(product % BigInt(gross)) };
  });
  parts.sort((a, b) => b.remainder - a.remainder);
  for (const { pot } of parts.slice(0, left)) pot.fee++;
}

function settle(s: PokerState, showdown: boolean) {
  const refunds = s.paid.map(() => 0), payouts = s.paid.map(() => 0);
  const pots = potsOf(s, refunds);
  const gross = sum(pots.map(pot => pot.amount));
  const fee = s.street === 0 ? 0
    : Math.min(3 * s.bigBlind, Number(BigInt(gross) * BigInt(s.feePct) / 100n));
  distributeFee(pots, gross, fee);

  const hands = s.pairs.map((pair, i) =>
    showdown && !s.out[i] ? pokerBest([...s.board, ...pair]) : null);
  for (const pot of pots) {
    const score = (i: number) => hands[i]?.score ?? 0;
    const best = Math.max(...pot.eligible.map(score));
    pot.winners = pot.eligible.filter(i => score(i) === best);
    const net = pot.amount - pot.fee;
    // Места уже идут по часовой стрелке от следующего за кнопкой.
    const share = Math.floor(net / pot.winners.length);
    pot.winners.forEach((i, j) => { payouts[i] += share + (j < net % pot.winners.length ? 1 : 0); });
  }
  if (sum(s.paid) !== s.pot || gross + sum(refunds) !== s.pot || sum(payouts) + fee !== gross)
    throw new Error('Unbalanced poker settlement');
  s.stack = s.stack.map((value, i) => value + refunds[i] + payouts[i]);
  s.result = { gross, fee, refunds, payouts, pots, hands, showdown };
  s.pot = 0;
  s.turn = null;
}

function advance(s: PokerState, previous: number) {
  if (s.out.filter(out => !out).length === 1) return settle(s, false);
  while (true) {
    const level = target(s), options = actors(s);
    const next = after(s, previous).find(i => playable(s, i)
      && (s.bet[i] < level || (options > 1 && s.actedAt[i] === null)));
    if (next !== undefined) {
      s.turn = next;
      return;
    }
    if (s.street === 3) return settle(s, true);
    // В закрытой торговле автоматически доводим общие карты до вскрытия.
    const first = s.stack.length * 2 + s.board.length + s.street + 1; // Пропуск сжигаемой карты.
    s.board.push(...s.deck.slice(first, first + (s.street === 0 ? 3 : 1)));
    s.street++;
    s.bet.fill(0);
    s.actedAt.fill(null);
    s.lastRaise = s.bigBlind;
    previous = s.button;
  }
}

const positive = (n: number) => Number.isSafeInteger(n) && n > 0;

export function pokerStart(setup: PokerSetup): PokerState {
  const { button, smallBlind, bigBlind, feePct } = setup;
  const stack = [...setup.stacks], deck = [...setup.deck];
  const n = stack.length;
  if (n < 2 || n > 6 || !stack.every(positive) || !positive(sum(stack))
    || !Number.isInteger(button) || button < 0 || button >= n
    || !positive(smallBlind) || !positive(bigBlind) || smallBlind >= bigBlind
    || !Number.isInteger(feePct) || feePct < 0 || feePct > 100)
    throw new Error('Invalid poker setup');
  checkCards(deck, 52, 52);

  const sb = n === 2 ? button : (button + 1) % n, bb = (sb + 1) % n;
  const pairs = stack.map((_, i) => {
    const first = (i - button - 1 + n) % n;
    return [deck[first], deck[first + n]];
  });
  const state: PokerState = {
    button, sb, bb, smallBlind, bigBlind, feePct, deck, stack, pairs,
    street: 0, turn: null, board: [], lastRaise: bigBlind, result: null, pot: 0,
    out: stack.map(() => false), bet: stack.map(() => 0), paid: stack.map(() => 0),
    actedAt: stack.map(() => null),
  };
  collect(state, sb, Math.min(stack[sb], smallBlind));
  collect(state, bb, Math.min(stack[bb], bigBlind));
  advance(state, bb);
  return state;
}

/** Возвращает новый снимок или null при недопустимом ходе. Исходный снимок остаётся прежним. */
export function pokerStep(state: PokerState, seat: number, move: PokerMove): PokerState | null {
  if (state.turn !== seat) return null;
  const limits = pokerLimits(state);
  if (!limits) return null;
  const level = target(state);
  if (move === 'check') {
    if (limits.call) return null;
  } else if (move === 'fold' || move === 'call') {
    if (!limits.call) return null;
  } else if (!Number.isSafeInteger(move) || !limits.canRaise || move < limits.min || move > limits.max) {
    return null;
  }

  const next = structuredClone(state);
  if (move === 'fold') next.out[seat] = true;
  if (move === 'call') collect(next, seat, limits.call);
  if (typeof move === 'number') {
    collect(next, seat, move - state.bet[seat]);
    next.lastRaise = Math.max(state.lastRaise, move - level);
  }
  next.actedAt[seat] = next.bet[seat];
  advance(next, seat);
  return next;
}

/** Явный набор данных для зрителя или одного места. После паса карты остаются закрыты. */
export function pokerView(s: PokerState, viewer: number | null): PokerView {
  const { button, sb, bb, smallBlind, bigBlind, feePct, street, turn, stack, bet, paid, out, board, pot, result } = s;
  const pairs = s.pairs.map((pair, i) => !out[i] && (viewer === i || result?.showdown) ? pair : []);
  return structuredClone({
    button, sb, bb, smallBlind, bigBlind, feePct, street, turn, stack, bet, paid, out, board, pot, result, pairs,
    limits: viewer !== null && viewer === turn ? pokerLimits(s) : null,
  });
}
