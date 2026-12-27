import { randomInt } from 'node:crypto';
import {
  POKER_BUY_IN_MAX, POKER_BUY_IN_MIN, isPokerBigBlind, pokerBigBlind, pokerDeck, pokerLimits, pokerStart, pokerStep, pokerView,
  type PokerMove, type PokerState, type PokerView,
} from '@gusvoice/shared';

export interface PokerRoomCommand {
  id: string;
  rev: number;
  action: 'join' | 'topup' | 'leave' | 'start' | 'move';
  move?: PokerMove;
  amount?: number;
  /** Верхняя граница при посадке или подтверждении. Клиенты без неё согласны только на 5/10. */
  maxBigBlind?: number;
}

export interface PokerRoomView {
  rev: number;
  round: number;
  players: string[];
  ready: boolean[];
  stacks: number[];
  me: number | null;
  deadline: number | null;
  hand: PokerView | null;
}

const trainingStack = 1000;
const turnMs = 25_000;
const receiptLimit = 128;
const rules = (bigBlind: number) => ({ smallBlind: bigBlind / 2, bigBlind, feePct: 7 });

interface Snapshot {
  version: 1;
  rev: number;
  round: number;
  players: string[];
  ready?: string[];
  // Минимум всех согласий до сдачи. Выход или докупка не повышают уже принятый потолок.
  readyBlind?: number;
  // До вычета блайндов. Для текущих стеков при наличии руки используется hand.stack.
  stacks: number[];
  button: number;
  deadline: number | null;
  deal: { deck: string[]; moves: PokerMove[]; bigBlind?: number } | null;
  receipts: (PokerRoomCommand & { actor: string })[];
}

function shuffledDeck() {
  const deck = pokerDeck();
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function validKey(s: unknown): s is string {
  return typeof s === 'string' && s.length <= 128 && s.trim().length > 0;
}

function validTime(t: number) {
  return Number.isSafeInteger(t) && t >= 0 && Number.isSafeInteger(t + turnMs);
}

function decodeMove(hand: PokerState, move: PokerMove) {
  return hand.turn === null ? null : pokerStep(hand, hand.turn, move);
}

/** Состояние комнаты под блокировкой poker_tables. В денежной игре стек раздачи
 * приходит только из фактически зарезервированной суммы под блокировкой кошельков.
 * Основной баланс места хранится отдельно, в poker_funds. */
export class PokerRoom {
  constructor(private readonly funded = false) {}

  private snapshot: Snapshot = {
    version: 1, rev: 0, round: 0, players: [], stacks: [], button: -1,
    deadline: null, deal: null, receipts: [],
  };
  private hand: PokerState | null = null;

  // Вход подтверждает первую раздачу. Повторно играть на чужом согласии нельзя.
  canDeal(actor: string): boolean {
    const { players, ready = [] } = this.snapshot;
    return !this.funded || players.every(id => id === actor || ready.includes(id));
  }

  /** Если готовность ещё никто не дал, ограничение наложит первый участник. */
  blindCeiling(): number {
    return this.snapshot.ready?.length ? this.snapshot.readyBlind ?? 10 : 150;
  }

  view(actor: string | null): PokerRoomView {
    const { rev, round, players, stacks, deadline } = this.snapshot;
    const seat = actor === null ? -1 : players.indexOf(actor);
    const me = seat < 0 ? null : seat;
    return {
      rev, round, players: [...players], stacks: [...(this.hand?.stack ?? stacks)], me, deadline,
      ready: players.map(id => !!this.snapshot.ready?.includes(id)),
      hand: this.hand && pokerView(this.hand, me),
    };
  }

  private advance(move: PokerMove, now: number): boolean {
    const { deal } = this.snapshot;
    if (!deal || !this.hand) return false;
    const next = decodeMove(this.hand, move);
    if (!next) return false;
    this.hand = next;
    deal.moves.push(move);
    this.snapshot.deadline = next.turn === null ? null : now + turnMs;
    this.snapshot.rev++;
    return true;
  }

  /** После паузы сервера следующий игрок получает полные 25 секунд. */
  tick(now: number): boolean {
    const { deadline } = this.snapshot;
    if (!validTime(now) || deadline === null || now < deadline || !this.hand) return false;
    return this.advance(pokerLimits(this.hand)!.call ? 'fold' : 'check', now);
  }

  command(actor: string, cmd: PokerRoomCommand, now: number, reserved?: readonly number[], bigBlind = 10): string | null {
    if (!validKey(actor) || !cmd || !validKey(cmd.id) || !validTime(now)) return 'invalid';
    this.tick(now);
    const s = this.snapshot;
    const { id, rev, action, move } = cmd;
    if (cmd.maxBigBlind !== undefined && ((action !== 'join' && action !== 'start') ||
      !isPokerBigBlind(cmd.maxBigBlind))) return 'invalid';
    const previous = s.receipts.find(r => r.actor === actor && r.id === id);
    if (previous) {
      return previous.rev === rev && previous.action === action && previous.move === move &&
        previous.amount === cmd.amount && previous.maxBigBlind === cmd.maxBigBlind ? null : 'id_conflict';
    }
    // Старая команда не применится и после вытеснения её квитанции.
    if (rev !== s.rev) return 'stale';
    const i = s.players.indexOf(actor);
    if (action !== 'join' && i < 0) return 'not_seated';
    if (action === 'join' || action === 'topup') {
      if ((this.funded || action === 'topup' || cmd.amount !== undefined)
        && (!Number.isInteger(cmd.amount) || cmd.amount! < POKER_BUY_IN_MIN || cmd.amount! > POKER_BUY_IN_MAX)) return 'bad-amount';
    } else if (cmd.amount !== undefined) return 'invalid';
    if (action === 'move') {
      if (!this.hand || this.hand.turn === null) return 'no_hand';
      if (this.hand.turn !== i) return 'not_turn';
      if (move === undefined || !this.advance(move, now)) return 'invalid_move';
    } else {
      if (move !== undefined) return 'invalid';
      if (s.deadline !== null) return 'in_hand';
      const stacks = [...(this.hand?.stack ?? s.stacks)];
      const ceiling = Math.min(this.blindCeiling(), cmd.maxBigBlind ?? 10);
      if (action === 'start' && s.players.length < 2) return 'too_few';
      if (action === 'start' && !this.canDeal(actor)) {
        if (reserved) return 'invalid';
        const ready = s.ready ?? [];
        if (ready.includes(actor)) s.ready = ready.filter(id => id !== actor);
        else {
          s.ready = [...ready, actor];
          s.readyBlind = ceiling;
        }
      } else if (action === 'start') {
        const button = (s.button + 1) % s.players.length;
        const deck = shuffledDeck();
        if (!isPokerBigBlind(bigBlind) || bigBlind > ceiling || (!this.funded && bigBlind !== 10)) return 'invalid';
        if (this.funded && (!reserved || reserved.length !== stacks.length ||
          reserved.some(n => !Number.isSafeInteger(n) || n < (bigBlind === 10 ? 10 : 10 * bigBlind)))) return 'unfunded';
        const initial = this.funded ? [...reserved!] : stacks.map(n => n || trainingStack);
        const next = pokerStart({ ...rules(bigBlind), stacks: initial, button, deck });
        s.stacks = initial;
        s.ready = [];
        s.round++;
        s.button = button;
        s.deal = { deck, moves: [], bigBlind };
        s.deadline = next.turn === null ? null : now + turnMs;
        this.hand = next;
      } else {
        if (action === 'join') {
          if (i >= 0) return 'already_seated';
          if (s.players.length >= 6) return 'full';
          s.players.push(actor);
          if (this.funded) {
            (s.ready ??= []).push(actor);
            s.readyBlind = Math.min(ceiling, pokerBigBlind([cmd.amount!], cmd.amount!));
          }
          stacks.push(cmd.amount ?? trainingStack);
        } else if (action === 'topup') {
          stacks[i] += cmd.amount!;
        } else if (action === 'leave') {
          s.players.splice(i, 1);
          s.ready = s.ready?.filter(id => id !== actor);
          stacks.splice(i, 1);
          // Сохраняем очередь дилера при уплотнении мест.
          if (i <= s.button) s.button--;
        } else return 'invalid';
        s.stacks = stacks;
        s.deal = null;
        this.hand = null;
      }
      if (!s.ready?.length) delete s.readyBlind;
      s.rev++;
    }
    s.receipts.push({ actor, id, rev, action, move, amount: cmd.amount, maxBigBlind: cmd.maxBigBlind });
    if (s.receipts.length > receiptLimit) s.receipts.shift();
    return null;
  }

  /** Только для закрытого хранилища сервера. Клиенту отправляется исключительно view(). */
  save(): string {
    return JSON.stringify(this.snapshot);
  }

  static restore(data: string, funded = false): PokerRoom {
    const s: Snapshot = JSON.parse(data);
    if (s?.version !== 1 || !Number.isSafeInteger(s.rev) || s.rev < 0
      || !Number.isSafeInteger(s.round) || s.round < 0 || s.round > s.rev
      || !Array.isArray(s.players) || s.players.length > 6 || !s.players.every(validKey)
      || new Set(s.players).size !== s.players.length
      || (s.ready !== undefined && (!Array.isArray(s.ready) || s.ready.length > s.players.length
        || !s.ready.every(id => s.players.includes(id)) || new Set(s.ready).size !== s.ready.length))
      || (s.readyBlind !== undefined && (!s.ready?.length || !isPokerBigBlind(s.readyBlind)))
      || !Array.isArray(s.stacks) || s.stacks.length !== s.players.length
      || !s.stacks.every(n => Number.isSafeInteger(n) && n >= 0)
      || !Number.isInteger(s.button) || s.button < -1 || s.button >= s.players.length
      || !Array.isArray(s.receipts) || s.receipts.length > receiptLimit
      || !s.receipts.every(r => r && validKey(r.id) && validKey(r.actor) && Number.isSafeInteger(r.rev) && r.rev < s.rev)
      || (s.deadline !== null && !validTime(s.deadline))) throw Error('Invalid poker room');
    const room = new PokerRoom(funded);
    // Восстанавливаем производные данные и закрытые карты из колоды и законных действий.
    if (s.deal !== null) {
      if (!s.round || !Array.isArray(s.deal.moves) || s.deal.moves.length >= s.rev) throw Error('Invalid poker deal');
      const { bigBlind = 10 } = s.deal;
      if (!isPokerBigBlind(bigBlind) || (funded && s.stacks.some(n => n < bigBlind))) throw Error('Invalid poker blind');
      let hand = pokerStart({ ...rules(bigBlind), stacks: s.stacks, button: s.button, deck: s.deal.deck });
      for (const move of s.deal.moves) {
        const next = decodeMove(hand, move);
        if (!next) throw Error('Invalid poker move');
        hand = next;
      }
      room.hand = hand;
    }
    if ((s.deadline !== null) !== (room.hand?.turn != null)) throw Error('Invalid poker deadline');
    room.snapshot = s;
    return room;
  }
}
