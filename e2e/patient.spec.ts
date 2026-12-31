import { expect, newPatient, PASSWORD, session, STAFF, test } from './helpers.ts';

test('a new patient signs up, books, moves and cancels a visit', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/doctors');
  // A page opened from far down a list still starts at the top.
  await page
    .getByRole('link', { name: /^See times for/ })
    .last()
    .click();
  await expect(page.getByRole('heading', { level: 1, name: /^Book Dr/ })).toBeInViewport();
  await page.goBack();
  await page.getByLabel('Search').fill('paediatrics');
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(1);
  await page.getByRole('link', { name: 'See times for Dr Sameer Khan' }).click();
  await page.getByRole('link', { name: 'Log in to book' }).click();
  await page.getByRole('link', { name: 'Create an account' }).click();
  await page.getByLabel('Full name').fill('Meera Nair');
  await page.getByLabel('Email').fill(`meera.${Date.now()}@example.test`);
  await page.getByLabel('Phone').fill('+91 98450 00001');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();

  // Signing up returns to the doctor they were booking.
  await expect(page.getByRole('heading', { name: 'Book Dr Sameer Khan' })).toBeVisible();
  const days = page.getByRole('group', { name: 'Day', exact: true }).getByRole('radio').and(page.locator(':enabled'));
  const slots = page
    .getByRole('group', { name: /^Time on/ })
    .getByRole('radio')
    .and(page.locator(':enabled'));
  await days.nth(2).check();
  await slots.nth(1).check();
  await page.getByLabel('Reason for visit').fill('Vaccination');
  await page.getByRole('button', { name: 'Book visit' }).click();
  await expect(page.getByText(/^Booked for/)).toBeVisible();
  await expect(page.getByText('Vaccination')).toBeVisible();

  await page.getByRole('link', { name: 'Move', exact: true }).click();
  await days.nth(3).check();
  await slots.first().check();
  await page.getByRole('button', { name: 'Move visit' }).click();
  await expect(page.getByText(/^Moved to/)).toBeVisible();

  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Keep it' })).toBeFocused();
  await page.getByRole('button', { name: 'Cancel visit' }).click();
  await expect(page.getByText('No upcoming visits')).toBeVisible();
  await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
});

test('a slot taken by someone else is explained and refreshed', async ({ browser }) => {
  const [first, second] = [await session(browser, null), await session(browser, null)];
  await newPatient(first);
  await newPatient(second);
  const doctors = (await (await first.request.get('/api/doctors')).json()) as { id: string; fullName: string }[];
  const id = doctors.find((d) => d.fullName === 'Dr Grace Fernandes')!.id;
  const slot = (page: typeof first) =>
    page
      .getByRole('group', { name: /^Time on/ })
      .getByRole('radio')
      .and(page.locator(':enabled'))
      .last();
  // Without live updates, the second patient's page is out of date when they press Book.
  await second.routeWebSocket('**/api/live', () => undefined);
  await second.goto(`/doctors/${id}`);
  const name = await slot(second).getAttribute('aria-label');
  await slot(second).check();
  // The first patient books it over the API, after the second has already chosen it.
  const chosen = (await (await first.request.get(`/api/doctors/${id}/slots?days=31`)).json()) as {
    slots: { startAt: string; available: boolean }[];
  }[];
  const startAt = chosen
    .find((d) => d.slots.some((s) => s.available))!
    .slots.filter((s) => s.available)
    .at(-1)!.startAt;
  expect((await first.request.post('/api/appointments', { data: { doctorId: id, startAt } })).status()).toBe(201);
  await second.getByRole('button', { name: 'Book visit' }).click();
  await expect(second.getByRole('alert')).toHaveText('That slot has just been taken. Please choose another.');
  await expect(second.getByRole('radio', { name: `${name}, taken`, exact: true })).toBeVisible();
  await expect(second.getByRole('heading', { name: 'Book Dr Grace Fernandes' })).toBeVisible();
});

test('pages for other roles are refused, and guests are sent to log in and back', async ({ browser }) => {
  const patient = await session(browser, STAFF.patient);
  await patient.goto('/reception');
  await expect(patient.getByRole('heading', { name: 'This page is for a different role' })).toBeVisible();

  const guest = await session(browser, null);
  await guest.goto('/visits');
  await expect(guest).toHaveURL(/\/login$/);
  await guest.getByLabel('Email').fill(STAFF.patient);
  await guest.getByLabel('Password').fill('wrong password');
  await guest.getByRole('button', { name: 'Log in' }).click();
  await expect(guest.getByRole('alert')).toHaveText('Email or password is incorrect.');
  await guest.getByLabel('Password').fill(PASSWORD);
  const live = guest.waitForEvent('websocket');
  await guest.getByRole('button', { name: 'Log in' }).click();
  await expect(guest).toHaveURL(/\/visits$/);

  // Without a reload, the header belongs to the patient and the live connection is opened again as them.
  const header = guest.getByRole('banner');
  await expect(header.getByRole('button', { name: 'Log out' })).toBeVisible();
  await expect(header.getByRole('button', { name: /^Notifications/ })).toBeVisible();
  await expect(header.getByRole('link', { name: 'My visits' })).toBeVisible();
  await expect(header.getByRole('link', { name: 'Log in' })).toBeHidden();
  await live;

  await header.getByRole('button', { name: 'Log out' }).click();
  await expect(header.getByRole('link', { name: 'Log in' })).toBeVisible();
  await expect(header.getByRole('button', { name: 'Log out' })).toBeHidden();
});
