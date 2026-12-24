import { expect, test } from '@playwright/test';

test('room API and WebSocket reject missing and untrusted browser origins', async ({ request, baseURL }) => {
  const apiOrigin = process.env.FELT_HOUSE_TEST_API_URL || baseURL;
  const create = new URL('/api/rooms', apiOrigin).href;
  const trusted = new URL(baseURL).origin;
  const untrusted = 'https://untrusted.invalid';

  for (const headers of [{}, { Origin: untrusted }, { Origin: 'null' }]) {
    const result = await request.post(create, { headers, data: { nickname: 'Guest' } });
    expect(result.status()).toBe(403);
    expect(result.headers()['access-control-allow-origin']).toBeUndefined();
  }
  const preflight = await request.fetch(create, {
    method: 'OPTIONS', headers: { Origin: untrusted, 'Access-Control-Request-Method': 'POST' }
  });
  expect(preflight.status()).toBe(403);

  const wrongMediaType = await request.post(create, { headers: { Origin: trusted }, form: { nickname: 'Guest' } });
  expect(wrongMediaType.status()).toBe(415);
  const created = await request.post(create, { headers: { Origin: trusted }, data: { nickname: 'Guest' } });
  expect(created.status()).toBe(201);
  if (new URL(apiOrigin).origin !== trusted) {
    expect(created.headers()['access-control-allow-origin']).toBe(trusted);
  }

  const { code } = await created.json();
  const socket = new URL(`/api/rooms/${code}/socket`, apiOrigin).href;
  for (const headers of [{}, { Origin: untrusted }]) {
    const upgrade = await request.get(socket, { headers: {
      Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13',
      'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', ...headers
    } });
    expect(upgrade.status()).toBe(403);
  }
});

test('room text stays literal in the UI and CSP blocks inline scripts', async ({ page, baseURL }) => {
  const response = await page.goto(baseURL);
  const policy = response.headers()['content-security-policy'] ??
    await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(policy).toContain("script-src 'self'");
  expect(policy).not.toContain("'unsafe-inline'");

  const title = "<b>Room</b> ' --";
  const nickname = "<b>O'Neil</b>";
  await page.getByLabel('Table name').fill(title);
  await page.getByLabel('Nickname').fill(nickname);
  await page.getByRole('button', { name: 'Create table' }).click();
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();

  const inlineBlocked = await page.evaluate(() => new Promise(resolve => {
    const timer = setTimeout(() => resolve(false), 2000);
    document.addEventListener('securitypolicyviolation', event => {
      if (event.effectiveDirective === 'script-src-elem' && event.blockedURI === 'inline') {
        clearTimeout(timer);
        resolve(!document.body.hasAttribute('data-inline-csp-check'));
      }
    });
    const element = document.createElement('script');
    element.textContent = "document.body.setAttribute('data-inline-csp-check', 'ran')";
    document.head.append(element);
  }));
  expect(inlineBlocked).toBe(true);

  await page.getByRole('button', { name: 'Choose seat', exact: true }).click();
  await page.getByRole('button', { name: 'Take seat 1' }).click();
  await page.getByRole('button', { name: 'Buy in', exact: true }).last().click();
  await page.getByRole('button', { name: 'Record buy-in' }).click();
  await expect(page.locator('.roster')).toContainText(nickname);
  await expect(page.locator('.roster-name b b')).toHaveCount(0);

  const message = "<b>Literal</b> '); --";
  await page.getByRole('textbox', { name: 'Chat message' }).fill(message);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('log')).toContainText(message);
  await expect(page.getByRole('log').locator('p b')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('log')).toContainText(message);
  await page.getByRole('button', { name: 'Ledger', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText(nickname);
  await expect(page.getByRole('dialog').locator('td b')).toHaveCount(0);
});
