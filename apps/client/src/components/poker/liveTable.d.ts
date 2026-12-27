import type { PokerView, PokerMove } from '@gusvoice/shared';

export interface LivePokerView {
  tableId: string;
  rev: number;
  round: number;
  players: string[];
  ready: boolean[];
  stacks: number[];
  funds: number[];
  risk: number[];
  wallet: number;
  maxRisk: number;
  nextBigBlind?: number;
  buyIn?: { min: number; max: number };
  me: number | null;
  deadline: number | null;
  serverNow: number;
  hand: PokerView | null;
}

export interface LivePokerCommand {
  action: 'join' | 'leave' | 'start' | 'move' | 'topup';
  move?: PokerMove;
  amount?: number;
  maxBigBlind?: number;
  rev: number;
}

export interface LivePokerPacket extends LivePokerCommand {
  tableId: string;
  id: string;
}

export function mountLiveTable(
  root: ShadowRoot,
  initialWindow: Window,
  sendCommand: (command: LivePokerCommand) => Promise<void>,
  train: () => void,
): {
  update(snapshot: LivePokerView): void;
  moveTo(host: Window): void;
  dispose(): void;
};
