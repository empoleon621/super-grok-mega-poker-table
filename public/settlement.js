// Round the whole ledger together so the rounded balances still sum to zero.
export function balancesInCents(players, { dollarsCents, chips }) {
  const balances = players.map(({ id, stack, buyIns }, index) => {
    const numerator = (stack - buyIns) * dollarsCents;
    const cents = Math.floor(numerator / chips);
    return { id, cents, remainder: numerator - cents * chips, index };
  });
  const remainder = -balances.reduce((sum, row) => sum + row.cents, 0);
  if (remainder < 0 || remainder > balances.length ||
      players.reduce((sum, row) => sum + row.stack - row.buyIns, 0) !== 0) {
    throw new Error('Settle the current hand before calculating payments.');
  }
  const ranked = [...balances].sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const row of ranked.slice(0, remainder)) row.cents++;
  return balances.map(({ id, cents }) => ({ id, cents }));
}

export function minimumPayments(balances) {
  if (balances.reduce((sum, row) => sum + row.cents, 0) !== 0) {
    throw new Error('The balances must sum to zero.');
  }
  const debtors = balances.filter(row => row.cents < 0);
  const creditors = balances.filter(row => row.cents > 0);
  const payments = [];
  const remaining = [];
  for (const debtor of debtors) {
    const match = creditors.findIndex(row => row.cents === -debtor.cents);
    if (match < 0) remaining.push(debtor);
    else payments.push({ from: debtor.id, to: creditors.splice(match, 1)[0].id, cents: -debtor.cents });
  }
  remaining.push(...creditors);
  remaining.sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents));

  // A transfer graph with k balanced components needs at least n - k edges.
  // Find a partition with the most balanced groups, then settle each group directly.
  const nodes = remaining.map((row, i) => ({ ...row, bit: 1n << BigInt(i) }));
  const memo = new Map([[0n, []]]);
  function partition(mask) {
    if (memo.has(mask)) return memo.get(mask);
    const [seed, ...rest] = nodes.filter(row => (row.bit & mask) !== 0n);
    const positive = rest.filter(row => row.cents > 0).length + Number(seed.cents > 0);
    const upper = Math.min(positive, rest.length + 1 - positive, Math.floor((rest.length + 1) / 3));
    let best = [mask];
    if (upper > 1) {
      const min = Array(rest.length + 1).fill(0);
      const max = Array(rest.length + 1).fill(0);
      for (let index = rest.length - 1; index >= 0; index--) {
        min[index] = min[index + 1] + Math.min(0, rest[index].cents);
        max[index] = max[index + 1] + Math.max(0, rest[index].cents);
      }
      function findGroups(index, sum, group) {
        if (sum === 0) {
          const candidate = [group, ...partition(mask ^ group)];
          if (candidate.length > best.length) best = candidate;
          return;
        }
        if (best.length === upper || index >= rest.length ||
            sum + min[index] > 0 || sum + max[index] < 0) return;
        const row = rest[index];
        findGroups(index + 1, sum + row.cents, group | row.bit);
        findGroups(index + 1, sum, group);
      }
      findGroups(0, seed.cents, seed.bit);
    }
    memo.set(mask, best);
    return best;
  }

  for (const group of partition((1n << BigInt(nodes.length)) - 1n)) {
    const members = nodes.filter(row => (row.bit & group) !== 0n);
    const debts = members.filter(row => row.cents < 0).map(row => ({ ...row, cents: -row.cents }));
    const gains = members.filter(row => row.cents > 0).map(row => ({ ...row }));
    let i = 0;
    let j = 0;
    while (i < debts.length && j < gains.length) {
      const debt = debts[i];
      const gain = gains[j];
      const cents = Math.min(debt.cents, gain.cents);
      payments.push({ from: debt.id, to: gain.id, cents });
      debt.cents -= cents;
      gain.cents -= cents;
      if (!debt.cents) i++;
      if (!gain.cents) j++;
    }
  }
  return payments;
}
