import { balancesInCents, minimumPayments } from './settlement.js';

self.onmessage = ({ data: { players, settings } }) => {
  try {
    const balances = balancesInCents(players, settings);
    self.postMessage({ payments: minimumPayments(balances) });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
