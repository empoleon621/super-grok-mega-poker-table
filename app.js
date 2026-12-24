import { $, card, dollars, escape, number, renderTable, signed } from './table.js';
import { Connection, currentRoom, post, roomKey, roomUrl } from './network.js';
import { presets, presetAmount } from './betting.js';
import { TableVideo } from './video.js';

let state, connection, iceServers, toastTimer, actionKey, railKey, view;
const code = currentRoom();
const send = data => {
  if (!connection?.ready || !connection.send(data)) {
    toast('The table is reconnecting. Try again shortly.');
    return false;
  }
  return true;
};
const video = new TableVideo({
  send, onChange: renderVideo,
  onError: () => toast('Camera unavailable. You can keep playing.')
});

function toast(message) {
  const notice = $('#notice');
  notice.hidden = false;
  notice.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { notice.hidden = true; }, 5200);
}

function putVideo(container, stream) {
  let element = container.querySelector('video');
  if (!element) {
    element = document.createElement('video');
    Object.assign(element, { muted: true, autoplay: true, playsInline: true });
    container.append(element);
  }
  if (element.srcObject !== stream) element.srcObject = stream;
}

function renderVideo() {
  const camera = $('#camera');
  camera.textContent = video.active ? 'Camera on' : 'Camera off';
  camera.setAttribute('aria-pressed', String(video.active));
  const stage = $('.stage').getBoundingClientRect();
  for (const tile of document.querySelectorAll('[data-camera-for]')) {
    const id = tile.dataset.cameraFor;
    const stream = video.stream(id);
    const player = state?.players.find(p => p.id === id);
    if ((!player?.camera && id !== state?.self) || !stream?.getVideoTracks().some(track => track.readyState === 'live')) {
      tile.hidden = true;
      tile.querySelector('video')?.remove();
      continue;
    }
    const appeared = tile.hidden;
    tile.hidden = false;
    const seat = tile.closest('.seat').getBoundingClientRect();
    const width = tile.offsetWidth + 8;
    const left = seat.left - stage.left;
    const right = stage.right - seat.right;
    tile.dataset.side = left >= width || left >= right ? 'left' : 'right';
    putVideo(tile, stream);
    if (appeared && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      tile.animate([{ transform: 'scale(.78)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }],
        { duration: 210, easing: 'ease-out' });
    }
  }
  if (view?.kind === 'camera') {
    const stream = video.stream(view.id);
    const tile = [...document.querySelectorAll('[data-camera-for]:not([hidden])')]
      .find(node => node.dataset.cameraFor === view.id);
    const preview = $('#camera-preview');
    if (tile && stream) {
      preview.querySelector('p')?.remove();
      putVideo(preview, stream);
    } else {
      preview.innerHTML = '<p class="muted">Camera is off.</p>';
    }
  }
}

window.addEventListener('resize', renderVideo);

function enter(result) {
  localStorage.setItem(roomKey(result.code), result.token);
  location.assign(roomUrl(result.code));
}

function receive(message) {
  switch (message.type) {
    case 'state': {
      const revealed = state?.hand?.revealedBy;
      state = message.state;
      render();
      if (view?.kind === 'result' && view.hand === state.number && revealed !== state.hand?.revealedBy) showResult();
      const me = state.players.find(player => player.id === state.self);
      if (me?.seat === null && video.active) video.reset();
      const audience = me?.mediaSession ? state.players.filter(player => player.mediaSession) : [];
      void video.update(state.self, audience, iceServers);
      break;
    }
    case 'ice':
      iceServers = message.servers;
      break;
    case 'signal':
      void video.receive(message.from, message.fromSession, message.signal);
      break;
    case 'chat-history':
      $('#chat-log').replaceChildren();
      if (!message.entries.length) {
        const empty = document.createElement('li');
        empty.className = 'muted';
        empty.textContent = 'No messages yet.';
        $('#chat-log').append(empty);
      }
      for (const entry of message.entries) addChat(entry);
      break;
    case 'chat':
      addChat(message.entry);
      if (message.entry.player === state?.self && $('#chat-form input').value.trim() === message.entry.text) {
        $('#chat-form').reset();
      }
      break;
    case 'error':
      toast(message.message);
      break;
    case 'ledger':
      if (view?.kind === 'ledger') {
        view.entries = message.entries;
        view.offset = message.offset;
        renderLedger();
      }
      break;
    case 'history':
      if (view?.kind === 'history' && view.id === message.id && view.after === message.after) {
        view.points.push(...message.points);
        const after = message.points.at(-1)?.[0];
        if (message.points.length === 250 && after < state.number) {
          view.after = after;
          send({ type: 'history', id: view.id, after });
        } else renderHistory();
      }
      break;
  }
}

function status(value) {
  const display = $('#connection');
  display.hidden = false;
  display.textContent = value;
  display.classList.toggle('online', value === 'Connected');
  if (value === 'Invalid seat key' && code) {
    localStorage.removeItem(roomKey(code));
    showJoin();
  }
  if (value !== 'Connected') {
    video.reset();
    if (state) renderActions();
  }
  if (value === 'Connected') queueMicrotask(() => { if (state) renderActions(); });
}

function formHandler(form, handler) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button[type="submit"],button:not([type])');
    button.disabled = true;
    try { await handler(Object.fromEntries(new FormData(form))); }
    catch (error) { toast(error.message); }
    finally { button.disabled = false; }
  });
}

formHandler($('#create-form'), async values => {
  enter(await post('/api/rooms', {
    nickname: values.nickname, name: values.name, small: Number(values.small), big: Number(values.big),
    dollarsCents: Math.round(Number(values.dollars) * 100), chips: Number(values.chips),
    dealDelay: Number(values.dealDelay)
  }));
});

formHandler($('#join-form'), async values => {
  const target = values.code.trim().toUpperCase();
  if (!/^[A-Z2-9]{10}$/.test(target)) throw new Error('Enter a 10-character room code.');
  location.assign(roomUrl(target));
});

function showJoin() {
  $('#lobby').innerHTML = `<h2>Join the table</h2><p class="muted">Room <strong>${escape(code)}</strong></p>
    <form id="guest-form"><label>Nickname<input name="name" maxlength="20" autocomplete="nickname" placeholder="e.g. River" required></label>
    <button class="primary wide">Join table</button></form><a class="back-link" href="./">Back to home</a>`;
  formHandler($('#guest-form'), async values => enter(await post(`/api/rooms/${code}/join`, values)));
}

if (code) {
  const token = localStorage.getItem(roomKey(code));
  if (token) connection = new Connection(code, token, { message: receive, status });
  else showJoin();
}
renderTable();

function render() {
  $('#lobby').hidden = true;
  $('#session').hidden = false;
  $('#chat').hidden = false;
  $('#choose-seat').hidden = self().seat !== null;
  $('#choose-seat').disabled = !state.players.some(p => p.id === state.self) ||
    state.players.filter(p => p.seat !== null).length >= 8;
  if (view?.kind === 'seats') renderSeatPicker();
  $('#invite').hidden = false;
  $('#camera').hidden = false;
  $('#camera').disabled = !connection.ready || self().seat === null;
  renderTable(state);
  renderVideo();
  renderRail();
  renderActions();
  if (view?.kind === 'history' && view.number !== completedHands()) loadHistory(view.id);
  if (view?.kind === 'settlement') renderSettlement();
}

const self = () => state.players.find(player => player.id === state.self);
const currentHand = () => state.hand && state.hand.phase !== 'complete';
const completedHands = () => state.number - Number(Boolean(currentHand()));
const myHand = () => state.hand?.players.find(p => p.id === state.self);
const canChange = () => !(currentHand() && myHand());

function addChat(entry) {
  const log = $('#chat-log');
  const pinned = log.scrollHeight - log.clientHeight - log.scrollTop < 25;
  log.querySelector('.muted')?.remove();
  const item = document.createElement('li');
  const author = document.createElement('b');
  author.textContent = entry.name;
  const time = document.createElement('time');
  const date = new Date(entry.time);
  time.dateTime = date.toISOString();
  time.textContent = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const message = document.createElement('p');
  message.textContent = entry.text;
  item.append(author, time, message);
  log.append(item);
  if (log.children.length > 100) log.firstElementChild.remove();
  if (pinned) log.scrollTop = log.scrollHeight;
}

$('#chat-form').addEventListener('submit', event => {
  event.preventDefault();
  const text = new FormData(event.currentTarget).get('text').trim();
  if (text) send({ type: 'chat', text });
});

function renderSeatPicker() {
  const layout = state.players.filter(p => p.seat !== null);
  const key = JSON.stringify([layout.map(p => [p.id, p.name, p.seat]), canChange()]);
  if (view.key === key) return;
  view.key = key;
  $('#dialog-body').innerHTML = `<div class="seat-picker">${Array.from({ length: 8 }, (_, seat) => {
    const player = layout.find(p => p.seat === seat);
    return `<button class="quiet" data-seat="${seat}" aria-label="Take seat ${seat + 1}" ${player || !canChange() ? 'disabled' : ''}>
      <b>Seat ${seat + 1}</b><small>${player ? escape(player.name) : 'Open'}</small></button>`;
  }).join('')}</div>`;
}

function renderRail() {
  const me = self();
  const seats = state.players.filter(p => p.seat !== null).sort((a, b) => a.seat - b.seat);
  const key = JSON.stringify([seats, me, canChange(), state.paused, state.settings.dealDelay]);
  if (railKey === key) return;
  railKey = key;
  const settings = state.settings;
  $('#session').innerHTML = `
    <div class="rail-title"><h2>Session</h2><div class="bet-row"><button class="quiet" data-command="ledger">Ledger</button><button class="quiet" data-command="settlement">Settle up</button></div></div>
    <div class="room-meta"><button class="room-code" data-command="invite" aria-label="Copy invite for room ${escape(state.code)}">${escape(state.code)} <span>⧉</span></button>
    <small>${dollars(settings.chips, settings)} = ${number(settings.chips)} chips</small></div>
    <div class="section-title"><h3>Players</h3><span>${seats.length} / 8</span></div>
    <div class="roster">${seats.length ? seats.map(p => `<button class="roster-row" data-player="${escape(p.id)}">
      <span class="online-dot ${p.online ? 'on' : ''}"></span>
      <span class="roster-name"><b>${escape(p.name)}${p.id === me.id ? ' (you)' : ''}</b><small>${number(p.stack)} chips · ${dollars(p.stack, settings)}</small></span>
      <span class="net ${p.netChips < 0 ? 'loss' : 'gain'}">${signed(p.netChips, settings)}</span>
    </button>`).join('') : '<p class="muted">Choose a seat to join the table.</p>'}</div>
    <div class="rail-footer">
    ${state.self === state.host ? `<button class="quiet" data-command="pause-deal">${state.paused ? 'Resume dealing' : 'Pause dealing'}</button>
    <button class="quiet" data-command="deal-settings">Deal delay · ${state.settings.dealDelay}s</button>` : ''}
    <button class="quiet" data-command="nickname">Edit nickname</button>
    ${me.seat !== null ? `<button class="quiet" data-command="choose-seat" ${canChange() ? '' : 'disabled'}>Change seat</button>
      <button class="quiet" data-command="stand" ${canChange() ? '' : 'disabled'}>Stand up</button>
      <button class="quiet" data-command="buyin" ${canChange() ? '' : 'disabled'}>${me.buyIns ? 'Add chips' : 'Buy in'}</button>` : ''}
    </div>`;
}

function renderActions() {
  const hand = state.hand;
  const legal = state.legal;
  const me = self();
  const playing = currentHand();
  const key = JSON.stringify([state.number, state.revision, state.deadline, state.nextDealAt, state.paused, connection.ready, me.seat,
    me.stack, state.autoAction, hand?.canShowCards, hand?.revealedBy, state.players.map(p => [p.id, p.seat, p.online, p.stack, p.name])]);
  if (key === actionKey) return;
  const oldInput = $('#bet-amount');
  const editing = oldInput && document.activeElement === oldInput;
  const preserved = oldInput && oldInput.dataset.turn === String(state.revision) ? oldInput.value : null;
  actionKey = key;
  const actions = $('#actions');
  if (!connection.ready) {
    actions.innerHTML = '<div class="action-status">Connecting to the table…</div>';
  } else if (playing && legal?.fold) {
    const minimum = Math.min(legal.minRaiseTo, legal.maxRaiseTo);
    actions.innerHTML = `<div class="action-heading"><strong>Your turn</strong><span id="clock"></span></div>
      <div class="bet-row"><button class="quiet" data-act="fold">Fold</button>
      <button class="quiet" data-act="${legal.check ? 'check' : 'call'}">${legal.check ? 'Check' : `Call ${number(legal.callAmount)}`}</button>
      ${legal.canRaise ? `<form id="raise-form"><input aria-label="Total bet" id="bet-amount" name="amount" type="number" inputmode="numeric" step="1" min="${minimum}" max="${legal.maxRaiseTo}" value="${escape(preserved ?? minimum)}" data-turn="${state.revision}" required>
      <button class="primary">${hand.players.some(p => p.street > 0) ? 'Raise to' : 'Bet'}</button></form>` : ''}</div>
      ${legal.canRaise || legal.call && legal.callAmount === me.stack ? `<div class="presets">${legal.canRaise ? presets.map(([label, multiple]) =>
        `<button class="quiet" data-preset="${multiple}">${label}</button>`).join('') : ''}
      <button class="quiet" data-command="all-in">All-in</button></div>` : ''}`;
  } else if (playing) {
    const actor = state.players.find(p => p.seat === hand.currentSeat);
    const entry = myHand();
    const showAutoActions = entry && !entry.folded && entry.stack > 0;
    actions.innerHTML = `<div class="action-status">Waiting for <strong>${escape(actor?.name ?? 'the next player')}</strong> <span id="clock"></span></div>
      ${showAutoActions ? `<div class="auto-actions" role="group" aria-label="Queue one action for your next turn">
        <button class="quiet" data-auto="check-fold" aria-pressed="${state.autoAction === 'check-fold'}" title="Check if possible. Otherwise fold.">Auto check/fold</button>
        <button class="quiet" data-auto="call-any" aria-pressed="${state.autoAction === 'call-any'}" title="Check if possible. Otherwise call up to your full stack.">Call any</button>
      </div>` : ''}`;
  } else {
    const hint = state.nextDealAt ? 'Next hand in <span id="deal-countdown"></span>'
      : state.paused ? 'Dealing paused.'
      : me.seat === null ? 'Choose an open seat to play.'
      : !me.stack ? 'Buy in to join the next hand.'
      : 'Waiting for a second player with chips.';
    actions.innerHTML = `<div class="action-status">${hint}${hand?.results?.length ? ' <button class="result-link" data-command="result">Last hand</button>' : ''}</div><div class="bet-row">
      ${hand?.canShowCards ? '<button class="quiet" data-command="show-cards" title="Reveal both cards to the table">Show cards</button>' : ''}
      ${me.seat !== null && !me.stack ? '<button class="primary" data-command="buyin">Buy in</button>' : ''}</div>`;
  }
  if (editing && preserved !== null) $('#bet-amount')?.focus();
  timer();
}

function timer() {
  const clock = $('#clock');
  const next = $('#deal-countdown');
  if (next && state?.nextDealAt) next.textContent = `${Math.max(0, Math.ceil((state.nextDealAt - Date.now()) / 1000))}s`;
  if (clock && state?.deadline) clock.textContent = `${Math.max(0, Math.ceil((state.deadline - Date.now()) / 1000))}s`;
}
setInterval(timer, 500);

function action(action, amount) {
  send({ type: 'act', action, amount, hand: state.number, revision: state.revision });
}

function dialog(title, kind, html = '') {
  view?.worker?.terminate();
  view = kind;
  $('#dialog-title').textContent = title;
  $('#dialog-body').innerHTML = html;
  if (!$('#dialog').open) $('#dialog').showModal();
}

function simpleDialog(kind) {
  const isBuy = kind === 'buyin';
  dialog(isBuy ? (self().buyIns ? 'Add chips' : 'Buy in') : 'Edit nickname', { kind }, `
    <form class="dialog-form" id="simple-form">
    ${isBuy ? `<label>Chips<input name="amount" type="number" min="1" max="1000000" value="${state.settings.chips}" required></label>
      <p class="muted" id="equivalent"></p>` : `<label>Nickname<input name="name" maxlength="20" value="${escape(self().name)}" required></label>`}
    <button class="primary">${isBuy ? 'Record buy-in' : 'Save nickname'}</button></form>`);
  if (isBuy) {
    const amount = $('#simple-form input');
    const equivalent = () => { $('#equivalent').textContent = `${dollars(Number(amount.value), state.settings)} equivalent for the session ledger`; };
    amount.oninput = equivalent;
    equivalent();
  }
  formHandler($('#simple-form'), async values => {
    if (send(isBuy ? { type: 'buyin', amount: Number(values.amount) } : { type: kind, name: values.name })) $('#dialog').close();
  });
}

function loadHistory(id) {
  const player = state.players.find(p => p.id === id);
  if (!player) return;
  dialog(player.name, { kind: 'history', id, after: 0, points: [], number: completedHands() });
  renderHistory();
  send({ type: 'history', id });
}

function renderHistory() {
  const p = state.players.find(player => player.id === view.id);
  const settings = state.settings;
  const points = [[0, 0], ...view.points];
  const high = Math.max(1, ...points.map(point => point[1]));
  const low = Math.min(-1, ...points.map(point => point[1]));
  const x = i => 20 + i * 460 / Math.max(1, points.length - 1);
  const y = amount => 18 + (high - amount) * 135 / (high - low);
  $('#dialog-body').innerHTML = `<dl class="stats">
    <div><dt>Stack</dt><dd>${number(p.stack)} chips</dd><small>${dollars(p.stack, settings)}</small></div>
    <div><dt>Recorded buy-ins</dt><dd>${number(p.buyIns)} chips</dd><small>${dollars(p.buyIns, settings)}</small></div>
    <div><dt>Net result</dt><dd>${signed(p.netChips, settings)}</dd></div></dl>
    <h3>Net result by hand</h3>
    ${points.length > 1 ? `<svg class="chart" viewBox="0 0 500 174" role="img" aria-label="Net profit and loss after each hand">
      <line x1="20" x2="480" y1="${y(0)}" y2="${y(0)}"></line>
      <polyline points="${points.map(([, amount], i) => `${x(i)},${y(amount)}`).join(' ')}"></polyline>
      <circle id="chart-point" r="5"></circle></svg>
      <input class="chart-slider" aria-label="Select completed hand" type="range" min="0" max="${points.length - 1}" value="${points.length - 1}">
      <p id="chart-readout" class="chart-readout" aria-live="polite"></p>` : '<p class="muted">The graph updates after the first completed hand.</p>'}`;
  const slider = $('.chart-slider');
  if (!slider) return;
  const update = () => {
    const index = Number(slider.value);
    const [hand, amount] = points[index];
    $('#chart-point').setAttribute('cx', x(index));
    $('#chart-point').setAttribute('cy', y(amount));
    $('#chart-readout').textContent = `${hand ? 'Hand ' + hand : 'Start'} · ${signed(amount, settings)}`;
  };
  slider.oninput = update;
  $('.chart').onpointerdown = event => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const relative = ((event.clientX - bounds.left) / bounds.width * 500 - 20) / 460;
    slider.value = Math.round(relative * (points.length - 1));
    update();
  };
  update();
}

function renderLedger() {
  const settings = state.settings;
  const players = state.players.filter(p => p.buyIns > 0);
  $('#dialog-body').innerHTML = `
    ${players.length ? `<div class="ledger-scroll"><table><thead><tr><th>Player</th><th>Stack</th><th>Buy-ins</th><th>Net</th></tr></thead>
    <tbody>${players.map(p => `<tr><td>${escape(p.name)}</td><td>${number(p.stack)}<small>${dollars(p.stack, settings)}</small></td>
      <td>${number(p.buyIns)}<small>${dollars(p.buyIns, settings)}</small></td><td>${signed(p.netChips, settings)}</td></tr>`).join('')}</tbody></table></div>` : ''}
    <h3>Buy-in activity</h3>
    ${view.entries.length ? `<ul class="ledger-list">${view.entries.map(entry => `<li><span><b>${escape(entry.name)}</b> · ${escape(entry.kind)}<small>${new Date(entry.time).toLocaleString()}</small></span><strong>${number(entry.chips)} chips<small>${dollars(entry.chips, settings)}</small></strong></li>`).join('')}</ul>` : '<p class="muted">No buy-ins on this page.</p>'}
    <div class="pager">${view.offset ? `<button class="quiet" data-offset="${view.offset - 50}">Newer</button>` : ''}
    ${view.entries.length === 50 ? `<button class="quiet" data-offset="${view.offset + 50}">Older</button>` : ''}</div>`;
}

function dealSettings() {
  dialog('Deal delay', { kind: 'settings' }, `
    <form class="dialog-form" id="deal-settings">
      <label>Seconds between hands<input name="delay" type="number" min="3" max="20" step="1" value="${state.settings.dealDelay}" required></label>
      <button class="primary">Save deal delay</button>
    </form>`);
  formHandler($('#deal-settings'), async values => {
    if (send({ type: 'table-settings', paused: state.paused, dealDelay: Number(values.delay) })) $('#dialog').close();
  });
}

function renderSettlement() {
  const settlement = view;
  const body = $('#dialog-body');
  const unsettled = Boolean(currentHand() || state.nextDealAt);
  const players = state.players.filter(p => p.buyIns > 0);
  const key = JSON.stringify([unsettled, players.map(p => [p.id, p.name, p.stack - p.buyIns])]);
  if (settlement.key === key) return;
  settlement.key = key;
  settlement.worker?.terminate();
  if (unsettled) {
    body.innerHTML = '<p class="muted">Pause dealing and finish the current hand to calculate payouts.</p>';
    return;
  }
  body.innerHTML = '<p class="muted" role="status">Calculating the fewest direct payments…</p>';
  const worker = new Worker(new URL('./settlement-worker.js', import.meta.url), { type: 'module' });
  settlement.worker = worker;
  worker.onerror = () => {
    if (view === settlement) body.textContent = 'Unable to calculate payouts. Reopen Settle up to try again.';
    worker.terminate();
  };
  worker.onmessage = ({ data }) => {
    worker.terminate();
    if (view !== settlement || settlement.key !== key) return;
    if (data.error) {
      body.textContent = data.error;
      return;
    }
    if (!data.payments.length) {
      body.innerHTML = '<p class="muted">No payments are due.</p>';
      return;
    }
    const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
    const name = id => {
      const index = players.findIndex(p => p.id === id);
      const player = players[index];
      return escape(players.filter(p => p.name === player.name).length > 1
        ? `${player.name} (player ${index + 1})` : player.name);
    };
    body.innerHTML = `<p class="muted">${data.payments.length} suggested ${data.payments.length === 1 ? 'payment' : 'payments'}. Based on each player’s stack minus their recorded buy-ins. No money is transferred here.</p>
      <div class="ledger-scroll"><table><thead><tr><th scope="col">Pays</th><th scope="col">Receives</th><th scope="col">Amount</th></tr></thead>
      <tbody>${data.payments.map(payment => `<tr><td>${name(payment.from)}</td><td>${name(payment.to)}</td>
        <td>${usd.format(payment.cents / 100)}</td></tr>`).join('')}</tbody></table></div>`;
  };
  worker.postMessage({ players, settings: state.settings });
}

function showResult() {
  const playerName = seat => {
    const entry = state.hand.players.find(p => p.seat === Number(seat));
    return escape(state.players.find(p => p.id === entry?.id)?.name ?? 'Player');
  };
  const refunds = Object.entries(state.hand.refunds ?? {});
  const revealed = state.hand.players.find(p => p.id === state.hand.revealedBy);
  dialog(`Hand ${state.number}`, { kind: 'result', hand: state.number }, `
    <ul class="ledger-list">${state.hand.results.map((pot, index) => `<li>
      <span>${index ? 'Side pot ' + index : 'Main pot'}<small>${number(pot.amount)} chips</small></span>
      <strong>${pot.shares.map(share => `${playerName(share.seat)} +${number(share.amount)}`).join('<br>')}</strong></li>`).join('')}
      ${refunds.map(([seat, amount]) => `<li><span>Uncalled bet returned</span><strong>${playerName(seat)} +${number(amount)}</strong></li>`).join('')}</ul>
    ${revealed ? `<div class="revealed-cards"><span>${playerName(revealed.seat)} showed</span>
      ${revealed.cards.map(code => card(code, true)).join('')}</div>` : ''}`);
}

async function invite() {
  try {
    await navigator.clipboard.writeText(location.href);
    toast('Invite link copied.');
  } catch {
    dialog('Share invite', { kind: 'invite' }, `<label>Invite link<input readonly value="${escape(location.href)}"></label>`);
    $('#dialog-body input').select();
  }
}

$('#invite').onclick = invite;
$('#camera').onclick = async () => {
  const button = $('#camera');
  button.disabled = true;
  try { await video.toggle(); }
  finally { button.disabled = !connection.ready || self().seat === null; }
};

$('#dialog').addEventListener('close', () => {
  view?.worker?.terminate();
  view = null;
});

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || button.disabled || !state) return;
  const { seat, player, command, act, offset, preset, auto, cameraFor } = button.dataset;
  if (seat !== undefined && send({ type: 'seat', seat: Number(seat) })) $('#dialog').close();
  if (player) loadHistory(player);
  if (cameraFor) {
    const name = state.players.find(item => item.id === cameraFor)?.name ?? 'Player';
    dialog(`${name}’s camera`, { kind: 'camera', id: cameraFor }, '<div id="camera-preview"></div>');
    renderVideo();
  }
  if (offset !== undefined) send({ type: 'ledger', offset: Number(offset) });
  if (act) action(act);
  if (auto) send({
    type: 'auto-action', mode: state.autoAction === auto ? null : auto,
    hand: state.number, revision: state.revision
  });
  if (preset) $('#bet-amount').value = presetAmount(state.legal, myHand().street, state.hand.pot, Number(preset));
  switch (command) {
    case 'pause-deal':
      send({ type: 'table-settings', paused: !state.paused, dealDelay: state.settings.dealDelay });
      break;
    case 'deal-settings': dealSettings(); break;
    case 'settlement':
      dialog('Settle up', { kind: 'settlement' });
      renderSettlement();
      break;
    case 'choose-seat':
      dialog('Choose a seat', { kind: 'seats' });
      renderSeatPicker();
      break;
    case 'stand': send({ type: 'seat', seat: null }); break;
    case 'invite': void invite(); break;
    case 'buyin':
    case 'nickname': simpleDialog(command); break;
    case 'show-cards':
      send({ type: 'show-cards', hand: state.number });
      break;
    case 'result':
      showResult();
      break;
    case 'ledger':
      dialog('Session ledger', { kind: command, entries: [], offset: 0 }, '<p class="muted">Loading…</p>');
      send({ type: command });
      break;
    case 'all-in':
      if (state.legal.canRaise) {
        $('#bet-amount').value = state.legal.maxRaiseTo;
        $('#bet-amount').focus();
      } else action('call');
      break;
  }
});
document.addEventListener('submit', event => {
  if (event.target.id !== 'raise-form') return;
  event.preventDefault();
  action('raise', Number($('#bet-amount').value));
});
