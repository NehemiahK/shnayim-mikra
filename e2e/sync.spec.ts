import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * Two devices, as two browser contexts with separate storage, against the real
 * API and database running locally in Cloudflare's own runtime.
 */
test.use({ baseURL: 'http://localhost:4274' });
// Each test loads many pages, on two devices.
test.slow();

const counter = (page: Page) => page.getByText(/^\d+\/\d+$/u).first();
const sync = (page: Page) => page.getByRole('status');

async function newDevice(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ baseURL: 'http://localhost:4274' });
  return context.newPage();
}

async function markVerse(page: Page, index: number): Promise<void> {
  await page.goto('/p/noach');
  await page.locator('article[id^="unit-"]').nth(index)
    .getByRole('checkbox', { name: /Mark verse read/u }).click();
}

async function syncNow(page: Page): Promise<void> {
  await page.goto('/settings');
  await expect(sync(page)).toHaveText('Up to date');
  // The status alone could still be the one from before the click.
  const asked = page.waitForResponse((r) => r.url().includes('/api/sync?since='));
  await page.getByRole('button', { name: 'Sync now' }).click();
  await asked;
  await expect(sync(page)).toHaveText('Up to date');
}

async function turnOn(page: Page): Promise<string> {
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Turn on' }).click();
  await expect(sync(page)).toHaveText('Up to date');
  return (await page.locator('code').textContent()) ?? '';
}

async function connect(page: Page, code: string): Promise<void> {
  await page.goto('/settings');
  await page.getByRole('textbox', { name: /Enter a code/u }).fill(code);
  await page.getByRole('button', { name: 'Connect' }).click();
  await expect(sync(page)).toHaveText('Up to date');
}

test('progress is combined, and unmarking carries over', async ({ page: phone, browser }) => {
  const laptop = await newDevice(browser);
  await markVerse(phone, 0);
  await markVerse(laptop, 1);

  await connect(laptop, await turnOn(phone));
  await laptop.goto('/p/noach');
  await expect(counter(laptop)).toHaveText(/^6\//u);
  await syncNow(phone);
  await phone.goto('/p/noach');
  await expect(counter(phone)).toHaveText(/^6\//u);

  // Unmarked on one device: gone from the other, not brought back by it.
  await markVerse(phone, 0);
  await expect(counter(phone)).toHaveText(/^3\//u);
  await syncNow(phone);
  await syncNow(laptop);
  await laptop.goto('/p/noach');
  await expect(counter(laptop)).toHaveText(/^3\//u);
  await laptop.context().close();
});

test('a reset carries over', async ({ page: phone, browser }) => {
  const laptop = await newDevice(browser);
  await markVerse(phone, 0);
  await connect(laptop, await turnOn(phone));

  await laptop.getByRole('button', { name: 'Reset progress' }).click();
  await syncNow(laptop);
  await syncNow(phone);
  await phone.goto('/p/noach');
  await expect(counter(phone)).toHaveText(/^0\//u);
  await laptop.context().close();
});

test('what is read offline is sent once back online', async ({ page: phone, browser }) => {
  const laptop = await newDevice(browser);
  await connect(laptop, await turnOn(phone));

  await phone.goto('/p/noach');
  await expect(counter(phone)).toHaveText(/^0\//u);
  await phone.context().setOffline(true);
  await phone.locator('article[id^="unit-"]').first()
    .getByRole('checkbox', { name: /Mark verse read/u }).click();
  const sent = phone.waitForResponse(
    (r) => r.url().endsWith('/api/sync') && r.request().method() === 'POST',
  );
  await phone.context().setOffline(false);
  await sent;

  await syncNow(laptop);
  await laptop.goto('/p/noach');
  await expect(counter(laptop)).toHaveText(/^3\//u);
  await laptop.context().close();
});

test('a link offers its code, hides it, and waits to be accepted', async ({ page: phone, browser }) => {
  const code = await turnOn(phone);
  await expect(phone.getByRole('img', { name: /QR code/u })).toBeVisible();

  const laptop = await newDevice(browser);
  const requests: string[] = [];
  laptop.on('request', (r) => { if (r.url().includes('/api/')) requests.push(r.url()); });
  await laptop.goto(`/settings#sync=${code.replace(/-/gu, '')}`);
  await expect(laptop.getByRole('textbox', { name: /Enter a code/u })).toHaveValue(code);
  expect(laptop.url()).toBe('http://localhost:4274/settings');
  expect(requests).toEqual([]);

  await laptop.getByRole('button', { name: 'Connect' }).click();
  await expect(sync(laptop)).toHaveText('Up to date');
  await laptop.context().close();
});

test('deleting the synced copy turns sync off everywhere and keeps progress', async ({ page: phone, browser }) => {
  await markVerse(phone, 0);
  const laptop = await newDevice(browser);
  const code = await turnOn(phone);
  await connect(laptop, code);

  phone.on('dialog', (dialog) => { void dialog.accept(); });
  await phone.getByRole('button', { name: 'Delete' }).click();
  await expect(phone.getByRole('button', { name: 'Turn on' })).toBeVisible();

  await laptop.goto('/settings');
  await expect(sync(laptop)).toContainText('was deleted');
  await laptop.goto('/p/noach');
  await expect(counter(laptop)).toHaveText(/^3\//u);

  await laptop.goto('/settings');
  await laptop.getByRole('textbox', { name: /Enter a code/u }).fill(code);
  await laptop.getByRole('button', { name: 'Connect' }).click();
  await expect(sync(laptop)).toContainText('Nothing was found');
  await laptop.context().close();
});

test('nothing is sent while sync is off', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/')) requests.push(r.url()); });
  await markVerse(page, 0);
  await page.goto('/settings');
  await expect(page.getByRole('button', { name: 'Turn on' })).toBeVisible();
  expect(requests).toEqual([]);
});
