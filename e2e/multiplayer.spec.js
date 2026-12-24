import { expect, test } from '@playwright/test';

test('independent rooms clients play, keep hole cards private and reconnect', async ({ browser, baseURL }) => {
  const hostContext = await browser.newContext({ permissions: ['camera', 'clipboard-read', 'clipboard-write'] });
  const guestContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const host = await hostContext.newPage();
  const guest = await guestContext.newPage();
  await host.addInitScript(() => {
    window.observedTableMotion = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      if (this.closest('.stage')) window.observedTableMotion.push(this.className);
      return animate.apply(this, args);
    };
  });
  const failures = [];
  for (const page of [host, guest]) page.on('pageerror', error => failures.push(error.message));
  const frames = [];
  guest.on('websocket', socket => socket.on('framereceived', ({ payload }) => {
    const message = JSON.parse(payload.toString());
    if (message.type === 'state') frames.push(message.state);
  }));

  await host.goto(baseURL);
  await host.getByLabel('Nickname').fill('Dealer');
  await host.getByLabel('Table name').fill('Friday Table');
  await host.getByRole('button', { name: 'Create table' }).click();
  await expect(host.getByRole('heading', { name: 'Friday Table' })).toBeVisible();
  await host.getByRole('button', { name: 'Pause dealing' }).click();
  await expect(host.getByRole('button', { name: 'Resume dealing' })).toBeVisible();
  await host.getByRole('button', { name: /Deal delay/ }).click();
  await host.getByRole('dialog').getByLabel('Seconds between hands').fill('3');
  await host.getByRole('button', { name: 'Save deal delay' }).click();
  await expect(host.getByRole('button', { name: 'Deal delay · 3s' })).toBeVisible();
  await host.getByRole('button', { name: 'Copy invite', exact: true }).click();
  await expect(host.getByRole('status')).toHaveText('Invite link copied.');

  await guest.goto(baseURL);
  const room = new URL(host.url());
  await guest.getByLabel('Room code').fill(room.searchParams.get('room') ?? room.pathname.split('/').at(-1));
  await guest.getByRole('button', { name: 'Join table' }).click();
  await expect(guest.getByRole('heading', { name: 'Join the table' })).toBeVisible();
  await guest.getByLabel('Nickname').fill('River');
  await guest.getByRole('button', { name: 'Join table' }).click();
  await expect(guest.getByRole('heading', { name: 'Friday Table' })).toBeVisible();

  for (const [page, seat] of [[host, '1'], [guest, '2']]) {
    await page.getByRole('button', { name: 'Choose seat', exact: true }).click();
    await page.getByRole('button', { name: `Take seat ${seat}` }).click();
    await page.getByRole('button', { name: 'Buy in', exact: true }).last().click();
    await page.getByRole('button', { name: 'Record buy-in' }).click();
  }
  await guest.getByRole('button', { name: 'Edit nickname' }).click();
  await guest.getByRole('dialog').getByLabel('Nickname').fill('River Two');
  await guest.getByRole('button', { name: 'Save nickname' }).click();
  await expect(host.locator('.roster')).toContainText('River Two');
  const spectatorContext = await browser.newContext();
  const spectator = await spectatorContext.newPage();
  await spectator.goto(host.url());
  await expect(spectator.getByRole('heading', { name: 'Join the table' })).toBeVisible();
  await spectator.getByLabel('Nickname').fill('Casey');
  await spectator.getByRole('button', { name: 'Join table' }).click();
  const felt = host.locator('.stage .table');
  const headsUpWidth = await felt.evaluate(node => node.offsetWidth);
  await spectator.getByRole('button', { name: 'Choose seat', exact: true }).click();
  await spectator.getByRole('button', { name: 'Take seat 3' }).click();
  await expect(host.locator('.seat[data-id]')).toHaveCount(3);
  await expect.poll(() => felt.evaluate(node => node.offsetWidth)).toBeGreaterThan(headsUpWidth + 15);
  await spectator.getByRole('button', { name: 'Stand up' }).click();
  await expect(host.locator('.seat[data-id]')).toHaveCount(2);
  await expect.poll(() => felt.evaluate(node => node.offsetWidth)).toBe(headsUpWidth);
  await spectatorContext.close();

  await guest.getByRole('textbox', { name: 'Chat message' }).fill('Good luck! <b>Everyone</b>');
  await guest.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(host.getByRole('log')).toContainText('Good luck! <b>Everyone</b>');
  await expect(guest.getByRole('textbox', { name: 'Chat message' })).toHaveValue('');
  await host.getByRole('button', { name: 'Resume dealing' }).click();
  await expect(host.getByText('Next hand in')).toBeVisible();
  await expect(host.getByText('Your turn')).toBeVisible({ timeout: 9000 });
  await host.getByRole('button', { name: 'Pause dealing' }).click();
  await expect(host.getByRole('button', { name: 'Resume dealing' })).toBeVisible();

  await expect(host.getByText('Your turn')).toBeVisible();
  await expect(guest.locator('.hole .face')).toHaveCount(2);
  await expect(guest.locator('.hole .back')).toHaveCount(2);
  const before = frames.at(-1);
  expect(before.hand).not.toHaveProperty('deck');
  expect(before.players.some(player => 'token' in player)).toBe(false);
  expect(before.hand.players.find(player => player.id !== before.self).cards).toEqual([]);
  const privateCards = before.hand.players.find(player => player.id === before.self).cards;
  await guest.reload();
  await expect(guest.locator('.hole .face')).toHaveCount(2);
  expect(frames.at(-1).hand.players.find(player => player.id === before.self).cards).toEqual(privateCards);

  await expect(guest.getByRole('log')).toContainText('Good luck! <b>Everyone</b>');
  const autoCall = guest.getByRole('button', { name: 'Call any', exact: true });
  await autoCall.click();
  await expect(autoCall).toHaveAttribute('aria-pressed', 'true');
  expect(frames.at(-1).autoAction).toBe('call-any');
  await guest.reload();
  await expect(autoCall).toHaveAttribute('aria-pressed', 'true');
  await host.getByRole('button', { name: '½ pot', exact: true }).click();
  await expect(host.getByLabel('Total bet')).toHaveValue('40');
  await host.getByRole('button', { name: 'Raise to' }).click();
  await expect(guest.locator('#pot')).toContainText('80');
  await expect(guest.getByRole('button', { name: 'Check', exact: true })).toBeVisible();
  const autoCheck = host.getByRole('button', { name: 'Auto check/fold', exact: true });
  await autoCheck.click();
  await expect(autoCheck).toHaveAttribute('aria-pressed', 'true');
  await guest.getByRole('button', { name: 'Check', exact: true }).click();
  await expect(guest.locator('.board .face')).toHaveCount(4);
  await expect(autoCheck).toHaveAttribute('aria-pressed', 'false');
  for (let street = 0; street < 2; street++) {
    await guest.getByRole('button', { name: 'Check', exact: true }).click();
    await host.getByRole('button', { name: 'Check', exact: true }).click();
  }
  await expect(guest.locator('.hole .face')).toHaveCount(4);
  await expect(guest.locator('.board .face')).toHaveCount(5);
  await guest.locator('.roster').getByRole('button', { name: /River Two/ }).click();
  await expect(guest.getByText('Net result by hand')).toBeVisible();
  await expect(guest.locator('#chart-readout')).toContainText('Hand 1');
  await guest.getByRole('slider').fill('0');
  await expect(guest.locator('#chart-readout')).toContainText('Start');
  await guest.getByRole('button', { name: 'Close dialog' }).click();

  await guest.getByRole('button', { name: 'Add chips' }).click();
  await guest.getByRole('dialog').getByLabel('Chips').fill('500');
  await guest.getByRole('button', { name: 'Record buy-in' }).click();
  await guest.reload();
  await guest.getByRole('button', { name: 'Ledger' }).click();
  await expect(guest.getByRole('dialog')).toContainText('Rebuy');
  await expect(guest.getByRole('dialog')).toContainText('$5.00');
  await guest.getByRole('button', { name: 'Close dialog' }).click();
  await host.getByRole('button', { name: 'Resume dealing' }).click();
  await expect(guest.getByText('Your turn')).toBeVisible({ timeout: 9000 });
  await host.getByRole('button', { name: 'Pause dealing' }).click();
  await expect(host.getByRole('button', { name: 'Resume dealing' })).toBeVisible();
  await autoCheck.click();
  await expect(autoCheck).toHaveAttribute('aria-pressed', 'true');
  await autoCheck.click();
  await expect(autoCheck).toHaveAttribute('aria-pressed', 'false');
  await autoCheck.click();
  await expect(autoCheck).toHaveAttribute('aria-pressed', 'true');
  await guest.getByRole('button', { name: 'Raise to', exact: true }).click();
  await expect(guest.locator('#table-message')).toContainText('River Two +');
  await expect(guest.locator('.winning')).toHaveCount(1);
  await expect(host.locator('.winning .hole .face')).toHaveCount(0);
  await expect(host.getByRole('button', { name: 'Show cards', exact: true })).toHaveCount(0);
  await host.getByRole('button', { name: 'Last hand' }).click();
  await guest.getByRole('button', { name: 'Show cards', exact: true }).click();
  await expect(host.getByRole('dialog').getByText('River Two showed')).toBeVisible();
  await expect(host.locator('.revealed-cards .face')).toHaveCount(2);
  await expect(guest.getByRole('button', { name: 'Show cards', exact: true })).toHaveCount(0);
  const motion = await host.evaluate(() => window.observedTableMotion);
  await host.reload();
  await expect(host.locator('.winning .hole .face')).toHaveCount(2);
  await expect(host.locator('.seat:not(.winning) .hole .face')).toHaveCount(0);
  await expect(host.getByText('Dealing paused.')).toBeVisible();
  await guest.getByRole('button', { name: 'Settle up', exact: true }).click();
  await expect(guest.getByRole('dialog')).toContainText('1 suggested payment.');
  const payment = guest.getByRole('dialog').locator('tbody tr');
  await expect(payment).toContainText('Dealer');
  await expect(payment).toContainText('River Two');
  await guest.getByRole('button', { name: 'Close dialog' }).click();

  await host.getByRole('button', { name: 'Camera off' }).click();
  await expect(host.getByRole('button', { name: 'Camera on' })).toBeVisible();
  await expect(guest.locator('.seat-camera video')).toHaveCount(1, { timeout: 15000 });
  const remoteCamera = guest.getByRole('button', { name: 'Enlarge camera for Dealer' });
  await expect(remoteCamera).toBeVisible();
  await expect.poll(() => remoteCamera.evaluate(node => node.clientWidth)).toBeGreaterThan(100);
  const shape = await remoteCamera.evaluate(node => {
    const rect = node.getBoundingClientRect();
    const seat = node.closest('.seat').querySelector('.player-seat').getBoundingClientRect();
    return { round: getComputedStyle(node).borderRadius, square: Math.abs(rect.width - rect.height) < .5, separate: rect.right < seat.left || rect.left > seat.right };
  });
  expect(shape).toEqual({ round: '50%', square: true, separate: true });
  await remoteCamera.click();
  await expect(guest.getByRole('dialog').locator('video')).toBeVisible();
  await guest.getByRole('button', { name: 'Close dialog' }).click();
  await host.getByRole('button', { name: 'Camera on' }).click();
  await expect(guest.locator('.seat-camera video')).toHaveCount(0);
  await expect(guest.locator('body')).toHaveJSProperty('scrollWidth', 390);

  for (const name of ['card', 'flying-chip', 'hole', 'player-seat']) {
    expect(motion.some(classes => classes.split(' ').includes(name))).toBe(true);
  }
  expect(failures).toEqual([]);
  await hostContext.close();
  await guestContext.close();
});

test('eight live identities can sit and a ninth cannot take an occupied seat', async ({ request, baseURL }) => {
  const apiOrigin = process.env.FELT_HOUSE_TEST_API_URL || baseURL;
  const headers = { Origin: new URL(baseURL).origin };
  const created = await request.post(new URL('/api/rooms', apiOrigin).href, { headers, data: { nickname: 'Host', dealDelay: 3 } });
  expect(created.status()).toBe(201);
  const { code, token } = await created.json();
  const url = new URL(`/api/rooms/${code}/socket`, apiOrigin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  const sockets = [];

  async function connect(key) {
    const ws = new WebSocket(url, { headers });
    const client = { send: value => ws.send(JSON.stringify(value)), latest: null, error: null };
    sockets.push(ws);
    ws.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data);
      if (message.type === 'state') client.latest = message.state;
      if (message.type === 'error') client.error = message.message;
    });
    ws.addEventListener('open', () => client.send({ type: 'auth', token: key }), { once: true });
    await expect.poll(() => Boolean(client.latest)).toBe(true);
    return client;
  }

  try {
    const host = await connect(token);
    const connected = await Promise.all(Array.from({ length: 8 }, async (_, index) => {
      const joined = await request.post(new URL(`/api/rooms/${code}/join`, apiOrigin).href, { headers, data: { name: `Guest ${index + 1}` } });
      expect(joined.status()).toBe(201);
      return connect((await joined.json()).token);
    }));
    const players = [host, ...connected.slice(0, 7)];
    for (const [seat, player] of players.entries()) player.send({ type: 'seat', seat });
    await expect.poll(() => host.latest.players.filter(p => p.seat !== null).length).toBe(8);
    const spectator = connected[7];
    spectator.send({ type: 'seat', seat: 0 });
    await expect.poll(() => spectator.error).toMatch(/occupied/);
    for (const player of players) player.send({ type: 'buyin', amount: 200 });
    await expect.poll(() => host.latest.players.filter(p => p.stack === 200).length).toBe(8);
    await expect.poll(() => spectator.latest.hand?.players.length, { timeout: 9000 }).toBe(8);
    expect(spectator.latest.hand.players.every(p => p.cards.length === 0)).toBe(true);
    await expect.poll(() => host.latest.hand?.players.filter(p => p.cards.length > 0).length).toBe(1);
    host.send({ type: 'act', action: 'fold', hand: host.latest.number, revision: host.latest.revision });
    await expect.poll(() => host.error).toMatch(/turn/);
    for (let i = 0; i < 7; i++) {
      const revision = spectator.latest.revision;
      const actor = players[spectator.latest.hand.currentSeat];
      actor.send({ type: 'act', action: 'fold', hand: 1, revision });
      await expect.poll(() => spectator.latest.revision).toBeGreaterThan(revision);
    }
    expect(spectator.latest.hand.phase).toBe('complete');
    expect(spectator.latest.nextDealAt).toBeGreaterThan(Date.now());
    await expect.poll(() => spectator.latest.number, { timeout: 9000 }).toBe(2);
    expect(spectator.latest.hand.phase).toBe('preflop');
  } finally {
    for (const socket of sockets) socket.close();
  }
});

test('a late guest sees an already-running camera before choosing a seat and after reconnecting', async ({ browser, baseURL }) => {
  const hostContext = await browser.newContext({ permissions: ['camera'] });
  const guestContext = await browser.newContext();
  try {
    const host = await hostContext.newPage();
    await host.goto(baseURL);
    await host.getByLabel('Nickname').fill('Camera host');
    await host.getByRole('button', { name: 'Create table' }).click();
    await host.getByRole('button', { name: 'Choose seat', exact: true }).click();
    await host.getByRole('button', { name: 'Take seat 1' }).click();
    await host.getByRole('button', { name: 'Camera off' }).click();
    await expect(host.getByRole('button', { name: 'Camera on' })).toBeVisible();

    const join = await guestContext.newPage();
    await join.goto(host.url());
    await expect(join.getByRole('heading', { name: 'Join the table' })).toBeVisible();
    await join.getByLabel('Nickname').fill('Late guest');
    await join.getByRole('button', { name: 'Join table' }).click();
    await expect(join.getByRole('heading', { name: 'Friends table' })).toBeVisible();
    const remote = join.getByRole('button', { name: 'Enlarge camera for Camera host' });
    const hasFrames = page => page.locator('.seat-camera video').evaluateAll(videos =>
      videos.some(video => video.videoWidth > 0 && video.currentTime > 0));
    await expect.poll(() => hasFrames(join), { timeout: 8000 }).toBe(true);
    await expect(remote).toBeVisible();
    await expect(join.getByRole('button', { name: 'Choose seat' })).toBeVisible();

    // Exercise a replacement socket while the publisher still has the old peer.
    const reconnect = await guestContext.newPage();
    await reconnect.goto(host.url());
    await expect(reconnect.getByRole('heading', { name: 'Friends table' })).toBeVisible();
    await expect.poll(() => hasFrames(reconnect), { timeout: 8000 }).toBe(true);
    await reconnect.getByRole('button', { name: 'Choose seat' }).click();
    await reconnect.getByRole('button', { name: 'Take seat 2' }).click();
    await expect.poll(() => hasFrames(reconnect), { timeout: 8000 }).toBe(true);
    await expect(host.getByRole('button', { name: 'Camera on' })).toBeVisible();
  } finally {
    await hostContext.close();
    await guestContext.close();
  }
});
