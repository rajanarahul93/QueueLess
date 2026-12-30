import { expect, test as base, type Browser, type Page } from '@playwright/test';

export const PASSWORD = 'queueless-demo';
export const STAFF = {
  admin: 'admin@demo.test',
  reception: 'reception@demo.test',
  kavita: 'doctor@demo.test',
  sameer: 'khan@demo.test',
  leela: 'thomas@demo.test',
  patient: 'patient@demo.test',
};

/** Opens a separate browser session, logged in through the real API. Fails on any unexpected page error. */
export async function session(
  browser: Browser,
  email: string | null,
  options: { mobile?: boolean } = {},
): Promise<Page> {
  const context = await browser.newContext(options.mobile ? { viewport: { width: 390, height: 844 } } : {});
  const page = await context.newPage();
  watch(page);
  if (email) {
    const res = await page.request.post('/api/auth/login', { data: { email, password: PASSWORD } });
    expect(res.status()).toBe(200);
  }
  return page;
}

const problems = new WeakMap<Page, string[]>();
const watched = new Set<Page>();
export function watch(page: Page): void {
  const list: string[] = [];
  problems.set(page, list);
  watched.add(page);
  page.on('pageerror', (e) => list.push(`page error: ${e.message}`));
  page.on('console', (m) => {
    // Chrome logs every 4xx response. Tests that expect a refusal check it on screen.
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) list.push(`console: ${m.text()}`);
  });
}

export const test = base.extend({
  page: async ({ page }, use) => {
    watch(page);
    await use(page);
  },
});
test.afterEach(() => {
  for (const page of watched) expect(problems.get(page), 'unexpected browser errors').toEqual([]);
  watched.clear();
});
export { expect };

let counter = 0;
export async function newPatient(page: Page, fullName = 'Test Patient') {
  const email = `e2e.${Date.now()}.${process.pid}.${counter++}@example.test`;
  const res = await page.request.post('/api/auth/signup', {
    data: { fullName, email, phone: '+91 98450 12345', password: PASSWORD },
  });
  expect(res.status()).toBe(201);
  return email;
}

export const row = (page: Page, list: string | RegExp, text: string | RegExp) =>
  page.getByRole('list', { name: list }).getByRole('listitem').filter({ hasText: text });
