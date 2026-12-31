import AxeBuilder from '@axe-core/playwright';
import { expect, newPatient, session, STAFF, test } from './helpers.ts';

test('a patient books from the list in two taps, and the confirmation stays only while it is true', async ({
  browser,
}) => {
  const page = await session(browser, null, { mobile: true });
  await newPatient(page, 'Two Taps');
  await page.goto('/doctors');
  const next = page.getByRole('link', { name: /^Book Dr Leela Thomas, / });
  await next.last().click();
  await expect(page.getByRole('group', { name: /^Time on/ }).getByRole('radio', { checked: true })).toHaveCount(1);
  await page.getByRole('button', { name: 'Book visit' }).click();
  const confirmation = page.getByRole('status').filter({ hasText: /^Booked for/ });
  await expect(confirmation).toContainText('Dr Leela Thomas');
  // The visit may be too soon for the patient to cancel, so reception does it.
  const [visit] = (await (await page.request.get('/api/appointments/mine')).json()) as { id: string }[];
  const reception = await session(browser, STAFF.reception);
  expect((await reception.request.post(`/api/appointments/${visit!.id}/cancel`)).status()).toBe(200);
  await expect(page.getByText('No upcoming visits')).toBeVisible();
  await expect(confirmation).toBeHidden();
});

test('reception works from the keyboard: find, choose, act, and switch the letters off', async ({ browser }) => {
  const page = await session(browser, STAFF.reception);
  await page.goto('/reception');
  await expect(page.getByRole('heading', { name: 'Reception' })).toBeVisible();
  const queues = (await (await page.request.get('/api/queues')).json()) as {
    doctor: { fullName: string };
    waiting: { token: string; patientName: string }[];
  }[];
  // Someone in the shortest line, so the search also has to change the doctor.
  const queue = queues.filter((q) => q.waiting.length > 0).sort((a, b) => a.waiting.length - b.waiting.length)[0]!;
  const patient = queue.waiting.at(-1)!;

  await page.keyboard.press('/');
  await expect(page.getByLabel('Find a patient')).toBeFocused();
  await page.keyboard.type(patient.token.replace('-', '').toLowerCase());
  await page.keyboard.press('ArrowDown');
  // A shortcut on a search result uses that patient's own queue, not the one open on the page.
  await page.keyboard.press('m');
  await expect(page.getByRole('heading', { name: `Move ${patient.token}` })).toBeVisible();
  const others = queue.waiting.filter((w) => w.token !== patient.token).map((w) => w.token);
  const offered = (await page.getByRole('dialog').getByRole('option').allTextContents()).join();
  for (const token of offered.match(/[A-Z]+-\d+/g) ?? []) expect(others).toContain(token);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: `Manage ${patient.token}` })).toBeFocused();
  await expect(page.getByRole('radio', { name: new RegExp(queue.doctor.fullName) })).toBeChecked();

  await page.keyboard.press('m');
  await expect(page.getByRole('heading', { name: `Move ${patient.token}` })).toBeVisible();
  await page.keyboard.press('Escape');
  // Closing a form gives the focus back to the same patient.
  await expect(page.getByRole('button', { name: `Manage ${patient.token}` })).toBeFocused();
  await page.keyboard.press('n');
  await expect(page.getByRole('button', { name: 'Keep in queue' })).toBeFocused();
  await page.keyboard.press('Escape');
  await page.keyboard.press('w');
  // The letter that opened the form must not be typed into it.
  await expect(page.getByLabel('Patient name')).toBeFocused();
  await expect(page.getByLabel('Patient name')).toHaveValue('');
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Shortcuts' }).click();
  await page.getByLabel('Use single-letter shortcuts').uncheck();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.keyboard.press('w');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await page.getByRole('button', { name: 'Shortcuts' }).click();
  await expect(page.getByLabel('Use single-letter shortcuts')).not.toBeChecked();
});

test('the home page counts the people behind the last named token', async ({ browser }) => {
  const page = await session(browser, null, { mobile: true });
  let behind = 3;
  await page.route('**/api/display', async (route) => {
    const response = await route.fetch();
    const board = (await response.json()) as { doctors: { next: string[]; waitingCount: number }[] };
    board.doctors = board.doctors.slice(0, 1);
    Object.assign(board.doctors[0]!, { next: ['A-901', 'A-902', 'A-903', 'A-904'], waitingCount: 4 + behind });
    await route.fulfill({ response, json: board });
  });
  await page.goto('/');
  await expect(page.getByText('A-904')).toBeAttached();
  await expect(page.getByText('+3 more')).toBeInViewport({ ratio: 1 });
  await expect(page.locator('[data-key]')).toHaveCount(4);
  behind = 0;
  await page.reload();
  await expect(page.getByText('A-904')).toBeAttached();
  await expect(page.getByText(/\+\d+ more/)).toHaveCount(0);
});

test('switching off a busy doctor and changing the timezone are refused, with what to do next', async ({ browser }) => {
  const admin = await session(browser, STAFF.admin);
  await admin.goto('/admin/doctors');
  await admin.getByRole('button', { name: 'Edit Dr Kavita Iyer' }).click();
  await admin.getByLabel('Accepting patients').uncheck();
  await admin.getByRole('button', { name: 'Save changes' }).click();
  const refused = admin.getByRole('alert');
  await expect(refused).toContainText('Dr Kavita Iyer is still accepting patients');
  await refused.getByRole('link', { name: 'working hours' }).click();
  await expect(admin.getByRole('heading', { name: 'Dr Kavita Iyer’s hours' })).toBeVisible();

  const zone = async () => (await (await admin.request.get('/api/clinic')).json()).timezone as string;
  const before = await zone();
  await admin.goto('/admin/settings');
  await admin.getByLabel('Timezone').selectOption('Europe/London');
  await admin.getByRole('button', { name: 'Save settings' }).click();
  await expect(admin.getByRole('alert')).toContainText('Settings were not saved');
  await expect(admin.getByRole('alert')).toContainText(`Choose ${before} again`);
  expect(await zone()).toBe(before);
});

test('a public demo says so on every page and logs each role in with one click', async ({ browser }) => {
  for (const [role, path] of [
    ['Patient', '/visits'],
    ['Reception', '/reception'],
    ['Doctor', '/consulting'],
    ['Admin', '/admin'],
  ] as const) {
    const page = await session(browser, null, { mobile: role === 'Patient' });
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible();
    await expect(page.getByText(/Public demo/)).toHaveCount(0);
    // The test clinic is not public, so its answer is changed here. The logins are real.
    await page.route('/api/clinic', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), publicDemo: true } });
    });
    await page.reload();
    await expect(page.getByText('Public demo, resets regularly. Don’t enter real details.')).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
    await page.getByRole('region', { name: 'Try the demo as' }).getByRole('button', { name: role }).click();
    await expect(page).toHaveURL(path);
    await expect(page.getByText(/Public demo/)).toBeVisible();
  }
});
