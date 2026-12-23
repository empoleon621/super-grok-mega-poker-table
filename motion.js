const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

function center(element) {
  const bounds = element.getBoundingClientRect();
  return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
}

function moveChips(stage, from, to, delay = 0) {
  const origin = center(from);
  const target = center(to);
  const bounds = stage.getBoundingClientRect();
  for (let i = 0; i < 3; i++) {
    const chip = document.createElement('span');
    chip.className = 'chip flying-chip';
    chip.setAttribute('aria-hidden', 'true');
    chip.style.left = `${origin.x - bounds.left - 6 + i * 3}px`;
    chip.style.top = `${origin.y - bounds.top - 6 - i * 2}px`;
    stage.append(chip);
    const flight = chip.animate([
      { transform: 'scale(.65)', opacity: 0, offset: 0 },
      { opacity: 1, offset: .2 },
      { transform: `translate(${target.x - origin.x}px, ${target.y - origin.y}px) scale(.75)`, opacity: 0, offset: 1 }
    ], { duration: 330, delay: delay + i * 25, fill: 'both', easing: 'ease-in-out' });
    flight.onfinish = () => chip.remove();
  }
}

export function animateTable(stage, state, previous, oldPositions, layoutChanged) {
  if (reducedMotion.matches || !previous) return;
  if (layoutChanged) {
    for (const node of stage.querySelectorAll('.seat[data-id]')) {
      const old = oldPositions.get(node.dataset.id);
      if (!old) continue;
      const current = center(node);
      node.animate([
        { transform: `translate(calc(-50% + ${old.x - current.x}px), calc(-50% + ${old.y - current.y}px))` },
        { transform: 'translate(-50%, -50%)' }
      ], { duration: 280, easing: 'ease-out' });
    }
  }
  const hand = state.hand;
  if (!hand || state.revision === previous.revision) return;
  const newHand = state.number !== previous.number;
  const pot = stage.querySelector('#pot');
  const seatFor = seat => stage.querySelector(`.seat.s${seat}`);
  const action = hand.lastAction;
  if (newHand) {
    const opening = [...stage.querySelectorAll('.hole .card')];
    for (const [index, card] of opening.entries()) {
      const from = center(pot);
      const to = center(card);
      card.animate([
        { transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(.65)`, opacity: 0 },
        { transform: 'none', opacity: 1 }
      ], { duration: 260, delay: index * 18, fill: 'backwards', easing: 'ease-out' });
    }
    for (const seat of [hand.smallBlindSeat, hand.bigBlindSeat]) {
      const node = seatFor(seat);
      if (node) moveChips(stage, node, pot, 85);
    }
  } else if (action?.chips > 0) {
    const node = seatFor(action.seat);
    if (node) moveChips(stage, node, pot);
  }
  if (hand.pot !== previous.hand?.pot) {
    pot.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.14)' }, { transform: 'scale(1)' }],
      { duration: 240, delay: action?.chips > 0 ? 220 : 0, easing: 'ease-out' });
  }
  if (action?.type === 'fold' && !newHand) {
    const cards = seatFor(action.seat)?.querySelector('.hole');
    if (cards) cards.animate([
      { opacity: 1, transform: 'none' },
      { opacity: 0, transform: 'translateY(10px) rotate(-9deg) scale(.8)' }
    ], { duration: 270, fill: 'forwards', easing: 'ease-in' });
  }
  if (hand.phase === 'complete' && (newHand || previous.hand?.phase !== 'complete')) {
    const delay = Math.max(action?.chips > 0 ? 300 : 0,
      hand.board.length > (newHand ? 0 : previous.hand?.board.length ?? 0) ? 390 : 0);
    for (const seat of Object.keys(hand.payouts ?? {})) {
      const winner = seatFor(seat);
      if (!winner) continue;
      moveChips(stage, pot, winner, delay);
      winner.querySelector('.player-seat').animate(
        [{ backgroundColor: '#172131' }, { backgroundColor: '#60482d' }, { backgroundColor: '#172131' }],
        { duration: 580, delay: delay + 245, easing: 'ease-out' });
    }
  }
}
