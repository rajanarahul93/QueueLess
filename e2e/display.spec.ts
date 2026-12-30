import type { Analytics } from '@queueless/shared';
import { expect, session, STAFF, test } from './helpers.ts';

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
