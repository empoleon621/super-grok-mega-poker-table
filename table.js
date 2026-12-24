import { animateTable } from './motion.js';

let previous;
export const $ = selector => document.querySelector(selector);
export const number = new Intl.NumberFormat('en-US').format;
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const dollars = (chips, settings) => money.format(chips * settings.dollarsCents / settings.chips / 100);
export const signed = (chips, settings) => (chips > 0 ? '+' : '') + dollars(chips, settings);
export const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[character]);

const suits = { s: '♠', h: '♥', d: '♦', c: '♣' };
const suitNames = { s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs' };
export function card(code, small = false) {
  if (!code || (code !== 'back' && !/^[2-9TJQKA][shdc]$/.test(code))) return '<span class="card slot" aria-hidden="true"></span>';
  if (code === 'back') return '<span class="card back" aria-label="Face-down card"></span>';
  const suit = code.at(-1);
  const rank = code.slice(0, -1).replace('T', '10');
  return `<span class="card face ${'hd'.includes(suit) ? 'red' : ''} ${small ? 'small-card' : ''}" aria-label="${rank} of ${suitNames[suit]}"><b>${rank}</b><span>${suits[suit]}</span></span>`;
}

export function renderTable(state) {
  const players = state?.players ?? [];
  const hand = state?.hand;
  const seated = players.filter(player => player.seat !== null).sort((a, b) => a.seat - b.seat);
  const playerIndex = seated.findIndex(player => player.id === state?.self);
  const displayOrder = playerIndex < 0 ? seated : [...seated.slice(playerIndex), ...seated.slice(0, playerIndex)];
  const stage = $('.stage');
  const layoutKey = displayOrder.map(p => p.id).join(',');
  const layoutChanged = stage.dataset.layout !== layoutKey;
  const oldPositions = new Map();
  if (layoutChanged) {
    for (const node of stage.querySelectorAll('.seat[data-id]')) {
      const rect = node.getBoundingClientRect();
      oldPositions.set(node.dataset.id, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
    }
    stage.dataset.layout = layoutKey;
    stage.dataset.density = seated.length > 4 ? 'dense' : 'open';
    stage.style.setProperty('--occupied', Math.max(2, seated.length));
  }
  const live = hand && hand.phase !== 'complete';
  document.body.classList.toggle('in-room', Boolean(state));
  $('#room-name').textContent = state?.settings.name ?? 'The table';
  $('#table-detail').innerHTML = state
    ? `No-limit Hold’em <span>·</span> ${number(state.settings.small)} / ${number(state.settings.big)} blinds`
    : 'No-limit Hold’em <span>·</span> Up to 8 players';
  $('#hand-number').textContent = state?.number ? `Hand ${state.number}` : '';
  const board = hand?.board ?? [];
  const boardKey = `${state?.number}:${board.join(',')}`;
  if ($('#board').dataset.key !== boardKey) {
    const old = Number($('#board').dataset.count || 0);
    const sameHand = $('#board').dataset.key?.split(':')[0] === String(state?.number);
    $('#board').innerHTML = Array.from({ length: 5 }, (_, i) =>
      `<span class="${previous && board[i] && (!sameHand || i >= old) ? 'deal-card' : ''}">${card(board[i])}</span>`).join('');
    for (const [i, node] of [...$('#board').children].entries()) {
      node.style.setProperty('--deal-delay', `${Math.max(0, i - (sameHand ? old : 0)) * 65}ms`);
    }
    Object.assign($('#board').dataset, { key: boardKey, count: board.length });
  }
  const pot = $('#pot');
  pot.hidden = !hand;
  pot.innerHTML = hand ? `<span class="chip"></span> ${live ? 'Pot' : 'Total pot'} <b>${number(hand.pot)}</b>` : '';
  let caption = 'SUPER GROK MEGA POKER TABLE';
  if (live) caption = { preflop: 'Pre-flop', flop: 'Flop', turn: 'Turn', river: 'River' }[hand.phase] ?? '';
  if (hand && !live) {
    const payouts = Object.entries(hand.payouts ?? {}).filter(([, amount]) => amount > 0);
    caption = payouts.length ? payouts.map(([seat, amount]) => {
      const winner = hand.players.find(p => p.seat === Number(seat));
      const player = players.find(p => p.id === winner?.id);
      return `${player?.name ?? 'Player'} +${number(amount)}`;
    }).join(' · ') : 'Hand complete';
  }
  $('#table-message').textContent = caption;
  $('#table-message').classList.toggle('felt-title', !hand);
  $('#table-message').classList.toggle('win-caption', Boolean(hand && !live));
  const seats = $('#seats');
  const key = JSON.stringify([players.filter(p => p.seat !== null), hand, state?.self, Boolean(state)]);
  if (seats.dataset.key === key) return;
  seats.dataset.key = key;
  const previousCameras = new Map([...seats.querySelectorAll('[data-camera-for]')].map(node => [node.dataset.cameraFor, node]));
  const previousWagers = new Map([...seats.querySelectorAll('.wager')].map(node => [node.dataset.owner, node.dataset.amount]));
  seats.innerHTML = displayOrder.map(player => {
    const { seat } = player;
    const entry = hand?.players.find(p => p.id === player.id && p.seat === seat);
    const winner = !live && Boolean(hand?.payouts?.[seat]) && Boolean(entry);
    const folding = state.number === previous?.number && state.revision !== previous?.revision &&
      hand?.lastAction?.type === 'fold' && hand.lastAction.seat === seat;
    const own = player.id === state.self;
    const acting = live && entry && hand.currentSeat === seat;
    const position = !entry ? '' : [hand.dealerSeat === seat ? 'D' : '', hand.smallBlindSeat === seat ? 'SB' : '', hand.bigBlindSeat === seat ? 'BB' : ''].filter(Boolean).join(' ');
    const cards = entry?.cards?.length && (!entry.folded || folding) ? entry.cards
      : (live && entry && !entry.folded) || folding ? ['back', 'back'] : [];
    return `<div class="seat s${seat} ${acting ? 'acting' : ''} ${winner ? 'winning' : ''}" data-id="${escape(player.id)}">
      ${cards.length ? `<div class="hole ${entry.folded ? 'folded' : ''}">${cards.map(code => card(code, true)).join('')}</div>` : ''}
      <button class="player-seat" data-player="${escape(player.id)}">
        <span class="avatar avatar-${seat}">${escape(Array.from(player.name)[0]?.toUpperCase())}</span>
        <span class="player-label"><b>${escape(player.name)}${own ? ' <small>(you)</small>' : ''}</b>
        <span>${player.online ? number(player.stack) : 'Offline · ' + number(player.stack)}</span></span>
        ${position ? `<span class="position">${position}</span>` : ''}
      </button>
      <button class="seat-camera" data-camera-for="${escape(player.id)}" aria-label="Enlarge camera for ${escape(player.name)}" hidden></button>
      ${live && entry?.street ? `<div class="wager ${previousWagers.get(player.id) !== String(entry.street) ? 'wager-new' : ''}" data-owner="${escape(player.id)}" data-amount="${entry.street}"><i class="chip"></i> ${number(entry.street)}</div>` : ''}
      ${live && entry?.folded ? '<small class="seat-status">Folded</small>' : ''}
      ${live && entry && !entry.folded && !entry.stack ? '<small class="seat-status">All-in</small>' : ''}
      ${!live && entry?.rank ? `<small class="seat-status">${escape(entry.rank)}</small>` : ''}
    </div>`;
  }).join('');
  for (const [index, node] of [...seats.children].entries()) {
    const angle = Math.PI / 2 + 2 * Math.PI * index / displayOrder.length;
    node.style.setProperty('--seat-x', Math.cos(angle).toFixed(4));
    node.style.setProperty('--seat-y', Math.sin(angle).toFixed(4));
  }
  for (const button of seats.querySelectorAll('[data-camera-for]')) {
    const previousButton = previousCameras.get(button.dataset.cameraFor);
    if (previousButton) {
      previousButton.setAttribute('aria-label', button.getAttribute('aria-label'));
      button.replaceWith(previousButton);
    }
  }
  if (state) animateTable(stage, state, previous, oldPositions, layoutChanged);
  previous = state;
}
