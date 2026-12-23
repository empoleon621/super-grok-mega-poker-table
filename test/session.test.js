import test from 'node:test';
import assert from 'node:assert/strict';
import { applyBuyIn, config, dealDelay, integer, nextDealTime, nickname, snapshot } from '../src/session.js';

test('room configuration validates blind and conversion values', () => {
  assert.deepEqual(config({ small: 10, big: 20, dollarsCents: 2000, chips: 2000 }).big, 20);
  assert.throws(() => config({ small: 20, big: 10 }), /Big blind/);
  assert.throws(() => integer(1.5, 'value', 1, 5), /whole number/);
});

test('names are bounded and cleaned', () => {
  assert.equal(nickname('  Al\n\u0000  '), 'Al');
  assert.equal(nickname(''), 'Guest');
  assert.equal(nickname('x'.repeat(30)).length, 20);
});

test('buy-ins and rebuys update chips and ledger entries', () => {
  const room = { issued: 0 };
  const player = { id: 'a', name: 'A', stack: 0, buyIns: 0 };
  assert.equal(applyBuyIn(room, player, 1000).kind, 'Buy-in');
  assert.equal(applyBuyIn(room, player, 500).kind, 'Rebuy');
  assert.equal(player.stack, 1500);
  assert.equal(player.buyIns, 1500);
  assert.equal(room.issued, 1500);
  assert.throws(() => applyBuyIn(room, player, 0), /Buy-in/);
});

test('hand snapshot measures net chip change against total buy-ins', () => {
  assert.deepEqual(snapshot({ players: [
    { id: 'a', stack: 2500, buyIns: 2000 },
    { id: 'b', stack: 500, buyIns: 1000 }
  ] }), [['a', 500], ['b', -500]]);
});

test('automatic dealing waits for funded players and respects pause and active hands', () => {
  assert.equal(dealDelay(3), 3);
  assert.equal(dealDelay(20), 20);
  assert.throws(() => dealDelay(2), /3 to 20/);
  assert.throws(() => dealDelay(21), /3 to 20/);
  assert.throws(() => dealDelay(3.5), /whole number/);
  const room = { settings: config({ dealDelay: 5 }), hand: null };
  assert.equal(nextDealTime(room, 1, 1000), null);
  assert.equal(nextDealTime(room, 2, 1000), 6000);
  assert.equal(nextDealTime({ ...room, nextDealAt: 6000 }, 3, 2000), 6000);
  assert.equal(nextDealTime({ ...room, nextDealAt: 6000 }, 1, 2000), null);
  assert.equal(nextDealTime({ ...room, paused: true }, 2, 1000), null);
  assert.equal(nextDealTime({ ...room, hand: { phase: 'river' } }, 2, 1000), null);
  assert.equal(nextDealTime({ ...room, hand: { phase: 'complete' } }, 2, 1000), 6000);
});
