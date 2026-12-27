import { pokerBest, type PokerRank } from '@gusvoice/shared';

// Индекс совпадает с категорией движка. Роял-флеш — старший стрит-флеш,
// отдельная строка в справке, без изменения сравнения рук и выплат.
export const hands = [
  { name: 'Старшая карта', detail: 'Нет других комбинаций', example: ['As', 'Jh', '8c', '6d', '3s'], main: 1 },
  { name: 'Пара', detail: 'Две одного ранга', example: ['Kh', 'Ks', '9c', '6d', '3s'], main: 2 },
  { name: 'Две пары', detail: 'Две разные пары', example: ['Qd', 'Qc', '8s', '8h', '3c'], main: 4 },
  { name: 'Тройка', detail: 'Три одного ранга', example: ['7c', '7d', '7s', 'Kh', '2d'], main: 3 },
  { name: 'Стрит', detail: 'Пять подряд', example: ['9c', '8h', '7d', '6s', '5c'], main: 5 },
  { name: 'Флеш', detail: 'Пять одной масти', example: ['Ad', 'Jd', '8d', '6d', '3d'], main: 5 },
  { name: 'Фул-хаус', detail: 'Тройка и пара', example: ['Qh', 'Qs', 'Qc', '6d', '6s'], main: 5 },
  { name: 'Каре', detail: 'Четыре одного ранга', example: ['Js', 'Jh', 'Jc', 'Jd', '8c'], main: 4 },
  { name: 'Стрит-флеш', detail: 'Подряд одной масти', example: ['9s', '8s', '7s', '6s', '5s'], main: 5 },
  { name: 'Роял-флеш', detail: 'От 10 до туза одной масти', example: ['Ah', 'Kh', 'Qh', 'Jh', '10h'], main: 5 },
] as const;

export function handIndex(rank: PokerRank): number {
  return rank.category === 8 && rank.cards.some(c => c[0] === 'A') && rank.cards.some(c => c[0] === 'K')
    ? 9 : rank.category;
}

const faces = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const face = (card: string) => card.slice(0, -1);

/** Движок сохраняет порядок раздачи. Кикеры остаются в пятёрке для сравнения и истории. */
export function combinationCards(rank: PokerRank | null | undefined): readonly string[] {
  if (!rank) return [];
  const { cards } = rank;
  const main = hands[handIndex(rank)].main;
  if (main === 5) return cards;
  if (main === 1) {
    return [cards.reduce((high, card) => faces.indexOf(face(card)) > faces.indexOf(face(high)) ? card : high)];
  }
  return cards.filter(card => cards.some(other => other !== card && face(card) === face(other)));
}

export function visibleHand(pocket: readonly string[], board: readonly string[], hints: boolean): number | null {
  if (!hints || pocket.length !== 2) return null;
  if (board.length < 3) return pocket[0].slice(0, -1) === pocket[1].slice(0, -1) ? 1 : null;
  return handIndex(pokerBest([...pocket, ...board]));
}
