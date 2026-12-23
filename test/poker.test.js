import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, compareHands, createDeck, createHand, evaluate, legalActions, publicHand, showWinnerCards } from '../src/poker.js';
import { presetAmount } from '../public/betting.js';

const blinds = { small: 5, big: 10 };
const players = (...stacks) => stacks.map((stack, seat) => ({ id: String(seat), seat, stack }));
const move = (hand, seat, type, amount) => act(hand, seat, { type, amount });
const cards = value => value.split(' ');
const stackTotal = hand => hand.players.reduce((sum, p) => sum + p.stack, 0);

test('best five-card evaluation handles wheels, double trips, flushes and kickers', () => {
  assert.deepEqual(evaluate(cards('Ah 2h 3h 4h 5h Kh Qh')), [8, 5]);
  assert.deepEqual(evaluate(cards('Ah Ad As Ks Kc Kd 9s')), [6, 14, 13]);
  assert.deepEqual(evaluate(cards('Ah Jh 8h 6h 4h 3h Kd')), [5, 14, 11, 8, 6, 4]);
  assert.deepEqual(evaluate(cards('Ah As Kh Ks Qh Qs 4c')), [2, 14, 13, 12]);
  assert.equal(compareHands(cards('Ah As Kh Js 9s 6d 2c'), cards('Ad Ac Qh Js 9s 6d 2c')), 1);
  assert.equal(compareHands(cards('Ah Kd Qc Js Td 6d 2c'), cards('Ad Kc Qh Jd Ts 6d 2c')), 0);
});

test('heads-up dealer posts small blind, starts preflop, and acts last postflop', () => {
  const seats = [{ id: 'A', seat: 6, stack: 100 }, { id: 'B', seat: 2, stack: 100 }];
  let hand = createHand(seats, 6, blinds);
  assert.deepEqual([hand.smallBlindSeat, hand.bigBlindSeat, hand.currentSeat], [6, 2, 6]);
  assert.throws(() => move(hand, 2, 'check'), /turn/);
  assert.throws(() => move(hand, 6, 'check'), /match/i);
  assert.throws(() => move(hand, 6, 'raise', 19), /legal/i);
  assert.throws(() => move(hand, 6, 'raise', 20.5), /legal/i);
  assert.throws(() => move(hand, 6, 'raise', 101), /legal/i);
  hand = move(hand, 6, 'call');
  assert.equal(legalActions(hand, 2).check, true);
  hand = move(hand, 2, 'check');
  assert.deepEqual([hand.phase, hand.currentSeat, hand.board.length], ['flop', 2, 3]);
});

test('short big blind preserves full bring-in when two players can act', () => {
  let hand = createHand(players(100, 100, 3), 0, blinds);
  assert.equal(legalActions(hand, 0).callAmount, 10);
  hand = move(hand, 0, 'call');
  assert.equal(legalActions(hand, 1).callAmount, 5);
  hand = move(hand, 1, 'call');
  assert.equal(hand.phase, 'flop');
  assert.equal(hand.pot, 23);
  assert.equal(hand.currentSeat, 1);
});

test('a single short all-in does not reopen a raise, while cumulative short all-ins do', () => {
  let hand = createHand(players(25, 100, 100, 100), 0, blinds);
  hand = move(hand, 3, 'raise', 20);
  hand = move(hand, 0, 'raise', 25);
  hand = move(hand, 1, 'call');
  hand = move(hand, 2, 'fold');
  assert.equal(hand.currentSeat, 3);
  assert.equal(legalActions(hand, 3).canRaise, false);

  hand = createHand(players(25, 30, 100, 100, 100), 0, blinds);
  hand = move(hand, 3, 'raise', 20);
  hand = move(hand, 4, 'call');
  hand = move(hand, 0, 'raise', 25);
  hand = move(hand, 1, 'raise', 30);
  hand = move(hand, 2, 'fold');
  assert.equal(hand.currentSeat, 3);
  assert.equal(legalActions(hand, 3).canRaise, true);
  assert.equal(legalActions(hand, 3).minRaiseTo, 40);
});

test('all-ins run out the board, award side pots separately and refund unmatched excess', () => {
  const deck = cards('As Ks Qs Ad Kd Qd 3c 2h 5h 8d 4c 9s 6c Jh');
  let hand = createHand(players(50, 100, 300), 2, blinds, deck);
  hand = move(hand, 2, 'raise', 150);
  hand = move(hand, 0, 'call');
  assert.equal(legalActions(hand, 1).canRaise, false);
  hand = move(hand, 1, 'call');
  assert.equal(hand.phase, 'complete');
  assert.equal(hand.board.length, 5);
  assert.deepEqual(hand.payouts, { 0: 150, 1: 100 });
  assert.deepEqual(hand.refunds, { 2: 50 });
  assert.deepEqual(hand.results.map(pot => pot.amount), [150, 100]);
  assert.equal(stackTotal(hand), 450);
});

test('split pot odd chip goes to the first tied winner left of the button', () => {
  const deck = cards('2s 3s 4s 5d 6d 7d 8c Th Jh Qh 9c Kh 2c Ah');
  let hand = createHand(players(100, 100, 100), 0, blinds, deck);
  hand = move(hand, 0, 'call');
  hand = move(hand, 1, 'fold');
  hand = move(hand, 2, 'check');
  for (let street = 0; street < 3; street++) {
    hand = move(hand, 2, 'check');
    hand = move(hand, 0, 'check');
  }
  assert.deepEqual(hand.payouts, { 0: 12, 2: 13 });
  assert.equal(stackTotal(hand), 300);
  assert.deepEqual(publicHand(hand, '0').players[1].cards, []);
  assert.equal(publicHand(hand, '0').players[2].cards.length, 2);
  assert.equal(publicHand(hand, '0').canShowCards, false);
  assert.throws(() => showWinnerCards(hand, '0'), /uncontested/);
});

test('projection hides other cards, even after an uncontested win', () => {
  let hand = createHand(players(100, 100), 0, blinds);
  const view = publicHand(hand, '0');
  assert.equal('deck' in view, false);
  assert.equal(view.players[0].cards.length, 2);
  assert.deepEqual(view.players[1].cards, []);
  assert.deepEqual(publicHand(hand, null).players.map(p => p.cards), [[], []]);
  hand = move(hand, 0, 'fold');
  assert.deepEqual(publicHand(hand, '0').players[1].cards, []);
  assert.equal(hand.pot, 10);
  assert.deepEqual(hand.refunds, { 1: 5 });
});

test('an uncontested winner can reveal only their two cards after the hand ends', () => {
  const live = createHand(players(100, 100), 0, blinds);
  assert.throws(() => showWinnerCards(live, '1'), /uncontested/);
  const hand = move(live, 0, 'fold');
  assert.equal(publicHand(hand, '1').canShowCards, true);
  assert.equal(publicHand(hand, '0').canShowCards, false);
  assert.equal(publicHand(hand, null).canShowCards, false);
  assert.throws(() => showWinnerCards(hand, '0'), /winner/);
  assert.throws(() => showWinnerCards(hand, null), /winner/);
  const revealed = showWinnerCards(hand, '1');
  assert.equal(showWinnerCards(revealed, '1'), revealed);
  assert.equal(hand.revealedBy, undefined);
  assert.equal(publicHand(revealed, '1').canShowCards, false);
  assert.deepEqual(publicHand(revealed, null).players.map(p => p.cards), [[], hand.players[1].cards]);
  assert.equal(stackTotal(revealed), stackTotal(hand));
});

test('stack plus live pot conserves chips across varied hands and fold/all-in paths', () => {
  let seed = 719;
  const pick = n => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % n;
  };
  for (let trial = 0; trial < 150; trial++) {
    const entries = players(...Array.from({ length: 2 + pick(7) }, () => 1 + pick(200)));
    const total = entries.reduce((sum, p) => sum + p.stack, 0);
    let hand = createHand(entries, pick(entries.length), blinds, createDeck());
    let turns = 0;
    while (hand.phase !== 'complete') {
      assert.ok(++turns < 200);
      assert.equal(stackTotal(hand) + hand.pot, total);
      const legal = legalActions(hand, hand.currentSeat);
      const options = legal.call ? ['call', 'fold'] : ['check', 'check'];
      if (legal.canRaise) options.push('raise', 'raise');
      const choice = options[pick(options.length)];
      const target = pick(2) ? legal.maxRaiseTo : Math.min(legal.minRaiseTo, legal.maxRaiseTo);
      hand = move(hand, hand.currentSeat, choice, target);
    }
    assert.equal(stackTotal(hand), total);
  }
});

test('pot presets size off the pot after calling and clamp to legal totals', () => {
  const legal = { callAmount: 60, minRaiseTo: 160, maxRaiseTo: 500 };
  assert.deepEqual([.25, .5, .75, 1, 1.5, 2].map(m => presetAmount(legal, 20, 240, m)),
    [160, 230, 305, 380, 500, 500]);
  assert.equal(presetAmount({ ...legal, maxRaiseTo: 125 }, 20, 240, 1), 125);
});
