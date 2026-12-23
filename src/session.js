export const TURN_MS = 90_000;
export const SEATS = 8;
export const DEFAULT_DEAL_DELAY = 8;
const MAX_BUY_IN = 1_000_000;
const MAX_SESSION_CHIPS = 100_000_000;

export function integer(value, label, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${label} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

function label(value, fallback, limit) {
  if (typeof value !== 'string') return fallback;
  return Array.from(value.trim().replace(/[\u0000-\u001f\u007f]/g, '')).slice(0, limit).join('') || fallback;
}

export const nickname = value => label(value, 'Guest', 20);

export function config(input) {
  const small = integer(input.small ?? 10, 'Small blind', 1, 499_999);
  const big = integer(input.big ?? 20, 'Big blind', small + 1, 500_000);
  return {
    name: label(input.name, 'Friends table', 32),
    small, big,
    dealDelay: dealDelay(input.dealDelay ?? DEFAULT_DEAL_DELAY),
    dollarsCents: integer(input.dollarsCents ?? 2000, 'Dollar amount in cents', 1, 1_000_000),
    chips: integer(input.chips ?? 2000, 'Conversion chips', 1, MAX_BUY_IN)
  };
}

export function dealDelay(value) {
  return integer(value, 'Time between hands', 3, 20);
}

export function nextDealTime(room, fundedPlayers, now = Date.now()) {
  if (room.paused || room.hand && room.hand.phase !== 'complete' || fundedPlayers < 2) return null;
  return room.nextDealAt ?? now + (room.settings.dealDelay ?? DEFAULT_DEAL_DELAY) * 1000;
}

export function applyBuyIn(room, player, amount) {
  integer(amount, 'Buy-in', 1, MAX_BUY_IN);
  if (room.issued + amount > MAX_SESSION_CHIPS) throw new Error('This session has reached its chip limit.');
  const kind = player.buyIns ? 'Rebuy' : 'Buy-in';
  room.issued += amount;
  player.stack += amount;
  player.buyIns += amount;
  return { kind, id: player.id, name: player.name, chips: amount, time: Date.now() };
}

export function snapshot(room) {
  return room.players.map(({ id, stack, buyIns }) => [id, stack - buyIns]);
}
