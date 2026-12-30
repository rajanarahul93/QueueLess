import type { Analytics } from '@queueless/shared';
import { expect, PASSWORD, session, STAFF, test } from './helpers.ts';

test('the waiting-room screen follows the queue live, and its code checks a patient in', async ({ browser }) => {
  const admin = await session(browser, STAFF.admin);
  await admin.goto('/admin/settings');
  const url = (await admin.getByRole('link', { name: 'Open display' }).getAttribute('href'))!;
  const screen = await session(browser, null);
  await screen.goto(new URL(url).pathname + new URL(url).hash);
  await expect(screen.getByRole('img', { name: 'QR code to check in' })).toBeVisible();

  const doctor = await session(browser, 'desai@demo.test');
  const reception = await session(browser, STAFF.reception);
  const doctors = (await (await reception.request.get('/api/doctors')).json()) as { id: string; fullName: string }[];
  const doctorId = doctors.find((d) => d.fullName === 'Dr Rohan Desai')!.id;
  const added = await reception.request.post('/api/queue/walk-ins', {
    data: { doctorId, patientName: 'Display Person' },
  });
  const token = (await added.json()).entry.token as string;
  const row = screen.getByRole('listitem').filter({ hasText: 'Dr Rohan Desai' });
  await expect(row).toContainText(token);
  await expect(row).not.toContainText('Please go in now');
  await doctor.goto('/consulting');
  await doctor.getByRole('button', { name: 'Call next patient' }).click();
  await expect(row).toContainText('Please go in now');
  await expect(screen.getByText('Display Person')).toHaveCount(0);

  // Without the key, the same page shows the board but not the check-in code.
  const outsider = await session(browser, null);
  await outsider.goto('/display');
  await expect(outsider.getByText('Dr Rohan Desai')).toBeVisible();
  await expect(outsider.getByRole('img', { name: 'QR code to check in' })).toHaveCount(0);
});

test('the overview shows the figures the API reports, for each period', async ({ browser }) => {
  const admin = await session(browser, STAFF.admin);
  await admin.goto('/admin');
  for (const days of [60, 7]) {
    await admin.getByText(`${days} days`, { exact: true }).click();
    const data = (await (await admin.request.get(`/api/analytics?days=${days}`)).json()) as Analytics;
    await expect(admin.getByText(`${data.noShows} of ${data.bookedTotal} booked visits`)).toBeVisible();
  }
  const chart = admin.getByRole('img', { name: /Average wait by day/ });
  await chart.focus();
  await admin.keyboard.press('ArrowLeft');
  await expect(admin.getByText(/: \d+ min, \d+ seen/)).toBeVisible();
});

test('a booked patient checks in by scanning the waiting-room code', async ({ browser }) => {
  const [admin, reception, phone] = [
    await session(browser, STAFF.admin),
    await session(browser, STAFF.reception),
    await session(browser, null, { mobile: true }),
  ];
  const email = `scan.${Date.now()}@example.test`;
  const signup = { fullName: 'Scan Patient', email, phone: '+91 98450 00012', password: PASSWORD };
  const { id: patientId } = await (await phone.request.post('/api/auth/signup', { data: signup })).json();
  // Reception books the next slot today with whichever doctor has one, inside the check-in window.
  const doctors = (await (await reception.request.get('/api/doctors')).json()) as { id: string }[];
  let booked = false;
  for (const { id: doctorId } of doctors) {
    const [today] = (await (await reception.request.get(`/api/doctors/${doctorId}/slots?days=1`)).json()) as {
      slots: { startAt: string; available: boolean }[];
    }[];
    const slot = today?.slots.find((s) => s.available && Date.parse(s.startAt) < Date.now() + 55 * 60_000);
    if (!slot || booked) continue;
    booked =
      (
        await reception.request.post('/api/appointments/for-patient', {
          data: { doctorId, patientId, startAt: slot.startAt },
        })
      ).status() === 201;
  }
  expect(booked, 'a slot within the next hour').toBe(true);

  const { url } = await (await admin.request.get('/api/display/link')).json();
  const board = await (
    await phone.request.get('/api/display', { headers: { 'X-Display-Key': url.split('#')[1] } })
  ).json();
  const scanned = new URL(board.checkInUrl);
  await phone.context().clearCookies();
  await phone.goto(scanned.pathname + scanned.hash);
  // Not logged in yet, so the code must survive the login page.
  await phone.getByLabel('Email').fill(email);
  await phone.getByLabel('Password').fill(PASSWORD);
  await phone.getByRole('button', { name: 'Log in' }).click();
  const checkIn = phone.getByRole('button', { name: 'I’m here, check me in' });
  await checkIn.click();
  await expect(phone.getByRole('article', { name: /^Token [A-E]-/ })).toBeVisible();

  // An old or invented code is refused.
  const forged = await phone.request.post('/api/check-in', {
    data: { code: '1.aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', appointmentId: patientId },
  });
  expect(forged.status()).toBeGreaterThanOrEqual(400);
});
