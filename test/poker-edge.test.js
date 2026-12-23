import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createHand, evaluate, legalActions } from '../src/poker.js';

const blinds = { small: 5, big: 10 };
const roster = (...stacks) => stacks.map((stack, seat) => ({ id: String(seat), seat, stack }));
const cards = text => text.split(' ');
const take = (hand, type, amount) => act(hand, hand.currentSeat, { type, amount });
const chips = hand => hand.players.reduce((total, player) => total + player.stack, 0) + (hand.phase === 'complete' ? 0 : hand.pot);

test('scores all nine hand categories and their tie breakers', () => {
  const cases = [
    ['Ac Kd Jc 8d 6s 4s 2h', [0, 14, 13, 11, 8, 6]],
    ['As Ac Kd Js 9h 4d 2s', [1, 14, 13, 11, 9]],
    ['As Ac Kd Kh Qs Qd Jc', [2, 14, 13, 12]],
    ['As Ac Ah Kd Js 4s 2h', [3, 14, 13, 11]],
    ['As 2c 3d 4h 5s Kc Qd', [4, 5]],
    ['As Js 8s 5s 3s 2s Kh', [5, 14, 11, 8, 5, 3]],
    ['As Ac Ad Kc Kd Ks 2h', [6, 14, 13]],
    ['As Ac Ad Ah Kc 9s 2h', [7, 14, 13]],
    ['As Js 8s 7s 6s 5s 4s', [8, 8]]
  ];
  for (const [hand, score] of cases) assert.deepEqual(evaluate(cards(hand)), score);
});

test('a very short big blind is all in while the small blind can complete', () => {
  let hand = createHand(roster(100, 100, 3), 0, blinds, cards('As Kd Qs Jh Tc 9h 8c 7d 6s 5h 4c 3d 2s'));
  assert.equal(hand.currentSeat, 0);
  hand = take(hand, 'call');
  assert.equal(hand.currentSeat, 1);
  assert.equal(legalActions(hand, 1).callAmount, 5);
  hand = take(hand, 'call');
  assert.equal(hand.phase, 'flop');
  assert.equal(hand.pot, 23);
  assert.equal(chips(hand), 203);
});

test('folded players contribute chips but cannot win a side pot', () => {
  const deck = cards('Ks As Qs Js Kd Ad Qd Jd 2d 3c 5c 7h 4d 9s 6d Th');
  let hand = createHand(roster(50, 200, 200, 200), 3, blinds, deck);
  assert.equal(hand.currentSeat, 2);
  hand = take(hand, 'raise', 100);
  for (let turn = 0; turn < 3; turn++) hand = take(hand, 'call');
  assert.equal(hand.currentSeat, 1);
  hand = take(hand, 'check');
  hand = take(hand, 'raise', 50);
  hand = take(hand, 'call');
  hand = take(hand, 'fold');
  while (hand.phase !== 'complete') hand = take(hand, 'check');
  assert.equal(hand.players.find(p => p.seat === 1).folded, true);
  assert.deepEqual(hand.payouts, { 0: 200, 2: 250 });
  assert.deepEqual(hand.players.map(p => p.stack), [200, 100, 300, 50]);
  assert.equal(chips(hand), 650);
});

test('rejects a check facing a bet, a raise without reopening, and out-of-turn actions', () => {
  let hand = createHand(roster(100, 100, 25), 0, blinds);
  assert.throws(() => act(hand, 1, { type: 'call' }), /turn/);
  hand = take(hand, 'raise', 20);
  assert.throws(() => take(hand, 'check'), /match/i);
  hand = take(hand, 'call');
  hand = take(hand, 'raise', 25);
  assert.equal(hand.currentSeat, 0);
  assert.equal(legalActions(hand, 0).canRaise, false);
  assert.throws(() => take(hand, 'raise', 35), /legal/i);
});

test('all-in raise can call but cannot re-raise when no other player has chips', () => {
  let hand = createHand(roster(25, 100), 0, blinds);
  hand = take(hand, 'raise', 25);
  assert.equal(hand.currentSeat, 1);
  assert.equal(legalActions(hand, 1).canRaise, false);
  hand = take(hand, 'call');
  assert.equal(hand.phase, 'complete');
  assert.equal(chips(hand), 125);
});
