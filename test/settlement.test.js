import test from 'node:test';
import assert from 'node:assert/strict';
import { balancesInCents, minimumPayments } from '../public/settlement.js';

const balances = (...cents) => cents.map((amount, index) => ({ id: String(index), cents: amount }));

function verifyPayments(rows, payments) {
  const net = new Map(rows.map(p => [p.id, p.cents]));
  const original = new Map(net);
  for (const { from, to, cents } of payments) {
    assert.ok(cents > 0 && Number.isSafeInteger(cents));
    assert.ok(original.get(from) < 0 && original.get(to) > 0);
    net.set(from, net.get(from) + cents);
    net.set(to, net.get(to) - cents);
  }
  assert.ok([...net.values()].every(cents => cents === 0));
}

test('a player down one buy-in pays both winners directly', () => {
  const rows = balances(-2000, 1000, 1000, 0);
  const payments = minimumPayments(rows);
  assert.deepEqual(payments, [
    { from: '0', to: '1', cents: 1000 },
    { from: '0', to: '2', cents: 1000 }
  ]);
  verifyPayments(rows, payments);
});

test('finds an optimal partition when paying in list order would cost an extra transfer', () => {
  const rows = balances(-9, -8, -7, -6, 15, 15);
  const payments = minimumPayments(rows);
  assert.equal(payments.length, 4);
  verifyPayments(rows, payments);
});

test('rounds fractional cents across the session without adding or losing money', () => {
  const rows = balancesInCents([
    { id: 'a', stack: 2, buyIns: 0 },
    { id: 'b', stack: 0, buyIns: 1 },
    { id: 'c', stack: 0, buyIns: 1 }
  ], { dollarsCents: 1, chips: 3 });
  assert.deepEqual(rows.map(p => p.cents), [1, 0, -1]);
  verifyPayments(rows, minimumPayments(rows));
});

test('settlement uses total buy-ins and remaining stacks even for offline players', () => {
  const rows = balancesInCents([
    { id: 'a', stack: 500, buyIns: 2500, online: false, seat: null },
    { id: 'b', stack: 5000, buyIns: 3000 },
    { id: 'c', stack: 2000, buyIns: 2000 }
  ], { dollarsCents: 2000, chips: 2000 });
  assert.deepEqual(minimumPayments(rows), [{ from: 'a', to: 'b', cents: 2000 }]);
  assert.deepEqual(minimumPayments(balances(0, 0)), []);
  assert.throws(() => minimumPayments(balances(-2, 1)), /sum to zero/);
});

test('matches exhaustive small-ledger minimum counts', () => {
  function brute(rows) {
    const first = rows.findIndex(value => value !== 0);
    if (first < 0) return 0;
    let count = rows.length;
    for (let i = first + 1; i < rows.length; i++) {
      if (rows[first] * rows[i] >= 0) continue;
      const next = [...rows];
      next[i] += next[first];
      next[first] = 0;
      count = Math.min(count, 1 + brute(next));
    }
    return count;
  }

  let seed = 21;
  for (let trial = 0; trial < 500; trial++) {
    const amounts = Array.from({ length: 7 }, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed >>> 10) % 17 - 8;
    });
    amounts.push(-amounts.reduce((sum, value) => sum + value, 0));
    const rows = balances(...amounts);
    const payments = minimumPayments(rows);
    assert.equal(payments.length, brute(amounts));
    verifyPayments(rows, payments);
  }
});
