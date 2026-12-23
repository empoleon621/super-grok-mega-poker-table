const RANKS = '23456789TJQKA';
const SUITS = 'cdhs';
const STREETS = ['preflop', 'flop', 'turn', 'river'];
const HAND_NAMES = ['High card', 'Pair', 'Two pair', 'Three of a kind', 'Straight',
  'Flush', 'Full house', 'Four of a kind', 'Straight flush'];

export function createDeck() {
  return [...RANKS].flatMap(rank => [...SUITS].map(suit => rank + suit));
}

function shuffledDeck() {
  const deck = createDeck();
  const sample = new Uint32Array(1);
  for (let i = deck.length - 1; i > 0; i--) {
    const range = i + 1;
    const limit = 2 ** 32 - (2 ** 32 % range);
    do { crypto.getRandomValues(sample); } while (sample[0] >= limit);
    const j = sample[0] % range;
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function orderAfter(players, seat) {
  return [...players].sort((a, b) => ((a.seat - seat + 7) % 8) - ((b.seat - seat + 7) % 8));
}

function compareScores(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function straightHigh(values) {
  const unique = [...new Set(values)];
  if (unique[0] === 14) unique.push(1);
  for (let i = 0; i + 4 < unique.length; i++) {
    if (unique[i] - unique[i + 4] === 4) return unique[i];
  }
  return 0;
}

export function evaluate(cards) {
  const ranks = cards.map(card => RANKS.indexOf(card[0]) + 2).sort((a, b) => b - a);
  const flush = [...SUITS].map(suit => cards.filter(card => card[1] === suit)
    .map(card => RANKS.indexOf(card[0]) + 2).sort((a, b) => b - a)).find(group => group.length >= 5);
  const straightFlush = flush ? straightHigh(flush) : 0;
  if (straightFlush) return [8, straightFlush];
  const counts = new Map();
  for (const rank of ranks) counts.set(rank, (counts.get(rank) ?? 0) + 1);
  const groups = [...counts];
  const quads = groups.find(([, count]) => count === 4)?.[0];
  if (quads) return [7, quads, ranks.find(rank => rank !== quads)];
  const trips = groups.find(([, count]) => count === 3)?.[0];
  const paired = groups.filter(([rank, count]) => rank !== trips && count >= 2).map(([rank]) => rank);
  if (trips && paired.length) return [6, trips, paired[0]];
  if (flush) return [5, ...flush.slice(0, 5)];
  const straight = straightHigh(ranks);
  if (straight) return [4, straight];
  if (trips) return [3, trips, ...ranks.filter(rank => rank !== trips).slice(0, 2)];
  if (paired.length >= 2) {
    const [high, low] = paired;
    return [2, high, low, ranks.find(rank => rank !== high && rank !== low)];
  }
  if (paired.length) return [1, paired[0], ...ranks.filter(rank => rank !== paired[0]).slice(0, 3)];
  return [0, ...ranks.slice(0, 5)];
}

export const compareHands = (a, b) => Math.sign(compareScores(evaluate(a), evaluate(b)));

function commit(hand, player, amount) {
  player.stack -= amount;
  player.street += amount;
  player.committed += amount;
  hand.pot += amount;
}

export function createHand(input, dealerSeat, blinds, deck = shuffledDeck()) {
  if (input.length < 2 || input.length > 8 ||
      new Set(input.map(p => p.seat)).size !== input.length ||
      input.some(p => !Number.isInteger(p.seat) || p.seat < 0 || p.seat > 7 ||
        !Number.isSafeInteger(p.stack) || p.stack < 1) || !input.some(p => p.seat === dealerSeat)) {
    throw new Error('A hand needs two to eight funded seats and a dealer.');
  }
  if (!Number.isSafeInteger(blinds.small) || !Number.isSafeInteger(blinds.big) ||
      blinds.small < 1 || blinds.big <= blinds.small) throw new Error('Invalid blinds.');
  const players = input.map(({ id, seat, stack }) => ({
    id, seat, stack, cards: [], folded: false, committed: 0, street: 0, actedAt: null
  }));
  const order = orderAfter(players, dealerSeat);
  const small = players.length === 2 ? order[1] : order[0];
  const big = players.length === 2 ? order[0] : order[1];
  const hand = {
    players, deck: [...deck], board: [], phase: 'preflop', dealerSeat,
    smallBlindSeat: small.seat, bigBlindSeat: big.seat, pot: 0, currentSeat: null,
    bigBlind: blinds.big, currentBet: blinds.big, minimumRaise: blinds.big
  };
  for (let round = 0; round < 2; round++) for (const player of order) player.cards.push(hand.deck.shift());
  commit(hand, small, Math.min(blinds.small, small.stack));
  commit(hand, big, Math.min(blinds.big, big.stack));
  progress(hand, big.seat);
  return hand;
}

function outstanding(hand, player) {
  const opponents = hand.players.filter(p => p.seat !== player.seat && !p.folded);
  const target = opponents.some(p => p.stack > 0)
    ? hand.currentBet
    : Math.max(...opponents.map(p => p.street));
  return Math.max(0, target - player.street);
}

export function legalActions(hand, seat) {
  if (hand.phase === 'complete' || seat === null || seat !== hand.currentSeat) return {};
  const player = hand.players.find(p => p.seat === seat);
  const callAmount = Math.min(player.stack, outstanding(hand, player));
  const reopened = player.actedAt === null || hand.currentBet - player.actedAt >= hand.minimumRaise;
  const canRaise = reopened && player.stack > callAmount &&
    hand.players.some(p => p.seat !== seat && !p.folded && p.stack > 0);
  return {
    fold: true, check: callAmount === 0, call: callAmount > 0, callAmount, canRaise,
    minRaiseTo: hand.currentBet + hand.minimumRaise, maxRaiseTo: player.street + player.stack
  };
}

export function act(previous, seat, action) {
  const legal = legalActions(previous, seat);
  if (!legal.fold) throw new Error('It is not your turn.');
  const hand = structuredClone(previous);
  const player = hand.players.find(p => p.seat === seat);
  switch (action.type) {
    case 'fold':
      player.folded = true;
      break;
    case 'check':
      if (!legal.check) throw new Error('Match the bet or fold.');
      break;
    case 'call':
      if (!legal.call) throw new Error('There is no bet to call.');
      commit(hand, player, legal.callAmount);
      break;
    case 'raise': {
      const target = action.amount;
      if (!legal.canRaise || !Number.isSafeInteger(target) || target > legal.maxRaiseTo ||
        target <= hand.currentBet || (target < legal.minRaiseTo && target !== legal.maxRaiseTo)) {
        throw new Error('Enter a legal total bet or use all-in.');
      }
      hand.minimumRaise = Math.max(hand.minimumRaise, target - hand.currentBet);
      hand.currentBet = target;
      commit(hand, player, target - player.street);
      break;
    }
    default:
      throw new Error('Unknown betting action.');
  }
  player.actedAt = hand.currentBet;
  hand.lastAction = { seat, type: action.type, chips: player.committed - previous.players.find(p => p.seat === seat).committed };
  progress(hand, seat);
  return hand;
}

function progress(hand, after) {
  while (true) {
    const live = orderAfter(hand.players.filter(p => !p.folded), after);
    if (live.length === 1) return settle(hand, false);
    const able = live.filter(p => p.stack > 0);
    const next = able.find(p => outstanding(hand, p) > 0 || (able.length > 1 && p.actedAt === null));
    if (next) {
      hand.currentSeat = next.seat;
      return;
    }
    if (hand.phase === 'river') return settle(hand, true);
    hand.phase = STREETS[STREETS.indexOf(hand.phase) + 1];
    hand.deck.shift();
    hand.board.push(...hand.deck.splice(0, hand.phase === 'flop' ? 3 : 1));
    hand.currentBet = 0;
    hand.minimumRaise = hand.bigBlind;
    for (const player of hand.players) Object.assign(player, { street: 0, actedAt: null });
    after = hand.dealerSeat;
  }
}

function settle(hand, showdown) {
  const players = orderAfter(hand.players, hand.dealerSeat);
  const live = players.filter(p => !p.folded);
  const scores = new Map(showdown ? live.map(p => [p.seat, evaluate([...p.cards, ...hand.board])]) : []);
  const tiers = [...new Set(players.map(p => p.committed))].sort((a, b) => a - b);
  const payouts = {};
  const refunds = {};
  const results = [];
  let previous = 0;
  for (const tier of tiers) {
    const contributors = players.filter(p => p.committed >= tier);
    const amount = (tier - previous) * contributors.length;
    previous = tier;
    if (!amount) continue;
    if (contributors.length === 1) {
      const [player] = contributors;
      player.stack += amount;
      hand.pot -= amount;
      refunds[player.seat] = amount;
      continue;
    }
    const eligible = showdown ? contributors.filter(p => !p.folded) : live;
    const winners = showdown ? eligible.filter(p => eligible.every(q =>
      compareScores(scores.get(p.seat), scores.get(q.seat)) >= 0)) : eligible;
    const shares = winners.map((p, index) => {
      const share = Math.floor(amount / winners.length) + Number(index < amount % winners.length);
      p.stack += share;
      payouts[p.seat] = (payouts[p.seat] ?? 0) + share;
      return { seat: p.seat, amount: share };
    });
    results.push({ amount, shares });
  }
  for (const p of live) if (showdown) p.rank = HAND_NAMES[scores.get(p.seat)[0]];
  Object.assign(hand, { phase: 'complete', currentSeat: null, showdown, payouts, refunds, results });
}

function uncontestedWinner(hand) {
  if (hand.phase !== 'complete' || hand.showdown) return undefined;
  return hand.players.find(p => !p.folded);
}

export function showWinnerCards(hand, playerId) {
  if (playerId == null || uncontestedWinner(hand)?.id !== playerId) {
    throw new Error('Only the winner of an uncontested hand can show cards.');
  }
  return hand.revealedBy === playerId ? hand : { ...hand, revealedBy: playerId };
}

export function publicHand(hand, viewerId) {
  const { phase, currentSeat, dealerSeat, smallBlindSeat, bigBlindSeat, board, pot, lastAction, payouts, refunds, results } = hand;
  return {
    phase, currentSeat, dealerSeat, smallBlindSeat, bigBlindSeat, board, pot, lastAction, payouts, refunds, results,
    revealedBy: hand.revealedBy ?? null,
    canShowCards: viewerId != null && !hand.revealedBy && uncontestedWinner(hand)?.id === viewerId,
    players: hand.players.map(p => {
      const ownCards = viewerId != null && p.id === viewerId;
      const revealed = !p.folded && (hand.showdown || (hand.revealedBy != null && hand.revealedBy === p.id));
      return {
        id: p.id, seat: p.seat, stack: p.stack, street: p.street, folded: p.folded, rank: p.rank,
        cards: ownCards || revealed ? p.cards : []
      };
    })
  };
}
