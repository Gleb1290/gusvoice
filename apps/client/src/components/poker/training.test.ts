import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pokerBest } from '@gusvoice/shared';
import { combinationCards, handIndex, hands, visibleHand } from './handRanks';
import { choices, filmMoves, limits, story } from './training';
import { crossed, soundtrack, tableVolume } from './soundtrack';

describe('Подсветка комбинации на вскрытии', () => {
  it('пара десяток выделяется без трёх кикеров, пятёрка и порядок в истории сохраняются', () => {
    const rank = pokerBest(['10s', '3c', '4h', '5d', '6c', 'Kh', '10d']);
    const original = [...rank.cards];
    assert.deepEqual(combinationCards(rank), ['10s', '10d']);
    assert.deepEqual(rank.cards, original);
    assert.equal(rank.cards.length, 5);
  });

  it('две пары выделяются целиком, даже если между ними лежит туз', () => {
    const rank = pokerBest(['7d', '2h', 'As', '7s', '2s']);
    assert.deepEqual(combinationCards(rank), ['7d', '2h', '7s', '2s']);
  });

  it('у тройки и каре подсвечиваются только карты повторяющегося достоинства', () => {
    assert.deepEqual(combinationCards(pokerBest(['Kh', '5d', '5h', 'As', '5c'])), ['5d', '5h', '5c']);
    assert.deepEqual(combinationCards(pokerBest(['Jd', 'Js', 'As', 'Jc', 'Jh'])), ['Jd', 'Js', 'Jc', 'Jh']);
  });

  it('у старшей карты учитывается порядок достоинств от двойки до туза', () => {
    assert.deepEqual(combinationCards(pokerBest(['9c', '2s', '5c', '10d', '4s'])), ['10d']);
    assert.deepEqual(combinationCards(pokerBest(['Kc', 'Ah', '10c', '7d', '2h'])), ['Ah']);
  });

  it('младший стрит, флеш, фул-хаус и стрит-флеш выделяются всеми пятью картами', () => {
    for (const cards of [
      ['2d', '5h', 'As', '3c', '4c'],
      ['Jd', '3d', 'Ad', '5d', '8d'],
      ['Ac', 'Kh', 'Ad', 'Kd', 'As'],
      ['4s', '3s', '5s', '2s', 'As'],
      ['Ah', 'Kh', 'Qh', 'Jh', '10h'],
    ]) assert.deepEqual(combinationCards(pokerBest(cards)), cards);
  });

  it('без раскрытой руки подсветки нет', () => {
    assert.deepEqual(combinationCards(null), []);
    assert.deepEqual(combinationCards(undefined), []);
  });
});

describe('Покер с Капитаном', () => {
  it('десять примеров в справке совпадают с движком и строго упорядочены по силе', () => {
    assert.equal(hands.length, 10);
    let previous = -1;
    hands.forEach(({ example }, index) => {
      const result = pokerBest(example);
      assert.equal(handIndex(result), index);
      assert.ok(result.score > previous);
      previous = result.score;
    });
  });
  it('справка учитывает только видимые карты и скрывает отметку при отключённых подсказках', () => {
    const board = ['Qh', 'Jh', '10h'];
    assert.equal(visibleHand(['Kh','Ah'], board, true), 9);
    assert.equal(visibleHand(['Kh','Ah'], board, false), null);
    assert.equal(visibleHand([], board, true), null);
    assert.equal(visibleHand(['Ah','2h'], ['3h','4h','5h'], true), 8);
    assert.equal(visibleHand(['Qh','Qd'], [], true), 1);
    assert.equal(visibleHand(['Qh','Jd'], [], true), null);
    assert.equal(visibleHand(['Qh','Qd'], ['Qs','6s','6d','9h'], true), 6);
  });
  it('показ и ручные решения приводят к одной выплате и совпадают по балансу', () => {
    const film = story(filmMoves, true);
    const play = story(filmMoves);
    assert.deepEqual(play.last.s, film.last.s);
    assert.deepEqual(play.last.s.stack.slice(0, 2), [1172, 800]);
    assert.deepEqual([play.last.s.gross, play.last.s.fee, play.last.s.paid], [400, 28, 372]);
    for (const { s } of film.events) {
      assert.equal(s.stack.reduce((a, b) => a + b) + s.pot + s.fee, 6245);
    }
  });

  it('после паса Рифу возвращается 70 до расчёта комиссии, карты скрыты', () => {
    const path = story([30, 40, 60, 'check', 'fold']);
    assert.equal(path.events.find((e) => e.type === 'refund')?.sum, 70);
    assert.deepEqual([path.last.s.gross, path.last.s.fee, path.last.s.paid], [260, 18, 242]);
    assert.equal(path.last.s.show, false);
    assert.equal(story(['fold']).last.s.fee, 0);
  });

  it('на ривере нижнее и верхнее повышение разрешены, с выходом за пределы запрещены', () => {
    const moves = filmMoves.slice(0, 4);
    const state = story(moves).last.s;
    assert.deepEqual(limits(state), { call: 70, min: 140, max: 870, half: 270, full: 470, canRaise: true });
    for (const n of [139, 140.5, 871]) assert.equal(choices(state, n), false);
    for (const n of [140, 870]) assert.ok(choices(state, n));
    assert.equal(story([...moves, 870]).last.s.paid, 1970);
    assert.equal(story([1000]).last.s.paid, 1970);
  });

  it('короткий олл-ин соперника можно уравнять, дальнейшего повышения нет', () => {
    const s = story([999, 'check']).last.s;
    assert.equal(limits(s).call, 1);
    assert.equal(choices(s, 1), false);
    assert.equal(choices(s, 'call'), true);
    assert.equal(story([999, 'check', 'call']).last.s.paid, 1970);
  });

  it('на 12 карт приходится 12 шорохов, на флоп один переворот, на комиссию один щелчок', () => {
    const { events } = story(filmMoves, true);
    const hits = soundtrack(events);
    const count = (cue: string) => hits.filter((h) => h.cue === cue).length;
    assert.equal(count('slide'), 12);
    assert.equal(count('flip'), 5);
    assert.equal(count('turn'), 5);
    assert.equal(count('slot'), 1);
    assert.equal(
      soundtrack(story(['fold']).events).some((h) => h.cue === 'slot'),
      false,
    );
  });

  it('звук принадлежит одному кадру, при паузе и пропуске не всплывает очередь', () => {
    const hit = soundtrack(story(filmMoves).events)[0],
      t = hit.time;
    assert.deepEqual(crossed([hit], t - 16, t), [hit]);
    for (const [from, to] of [
      [t, t],
      [t, t + 16],
      [t + 16, t - 20],
      [t - 400, t + 110],
    ]) {
      assert.deepEqual(crossed([hit], from, to), []);
    }
  });

  it('отключение стола сохраняется, а пустая настройка даёт обычную громкость', () => {
    assert.equal(tableVolume('0'), 0);
    assert.equal(tableVolume('37'), 37);
    assert.equal(tableVolume('110'), 100);
    assert.equal(tableVolume('-1'), 0);
    assert.equal(tableVolume(null), 65);
    assert.equal(tableVolume('NaN'), 65);
  });
});
