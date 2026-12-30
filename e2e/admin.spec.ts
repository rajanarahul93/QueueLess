import { expect, PASSWORD, session, STAFF, test } from './helpers.ts';

test('an admin adds a receptionist, who sets a password and logs in', async ({ browser }) => {
  const admin = await session(browser, STAFF.admin);
  await admin.goto('/admin/staff');
  await admin.getByRole('button', { name: 'Add staff' }).click();
  const email = `desk.${Date.now()}@example.test`;
  await admin.getByLabel('Full name').fill('Leena Paul');
  await admin.getByLabel('Email').fill(email);
  await admin.getByLabel('Phone').fill('+91 98450 00009');
  await admin.getByRole('button', { name: 'Add and get password link' }).click();
  const link = await admin.getByText(/\/reset#/).textContent();

  const staff = await session(browser, null);
  await staff.goto(new URL(link!).pathname + new URL(link!).hash);
  await staff.getByLabel('New password').fill(PASSWORD);
  await staff.getByRole('button', { name: 'Save password' }).click();
  await staff.getByLabel('Email').fill(email);
  await staff.getByLabel('Password').fill(PASSWORD);
  await staff.getByRole('button', { name: 'Log in' }).click();
  await expect(staff.getByRole('heading', { name: 'Reception' })).toBeVisible();
});

test('an admin adds a doctor with working hours, who then appears to patients', async ({ browser }) => {
  const admin = await session(browser, STAFF.admin);
  await admin.goto('/admin/doctors');
  await admin.getByRole('button', { name: 'Add doctor' }).click();
  const name = `Dr Tessa ${Date.now()}`;
  await admin.getByLabel('Full name').fill(name);
  await admin.getByLabel('Email').fill(`tessa.${Date.now()}@example.test`);
  await admin.getByLabel('Phone').fill('+91 98450 00010');
  await admin.getByLabel('Specialty').fill('Cardiology');
  await admin.getByLabel('Room').fill('Room 9');
  await admin.getByLabel('Token letters').fill('T');
  await admin.getByRole('button', { name: 'Add and get password link' }).click();
  await admin.getByRole('button', { name: 'Done' }).click();
  await admin.getByRole('link', { name: `Working hours for ${name}` }).click();
  for (const day of ['Monday', 'Wednesday', 'Friday'])
    await admin.getByRole('button', { name: `Add hours on ${day}` }).click();
  await admin.getByRole('button', { name: 'Save weekly hours' }).click();
  await expect(admin.getByText('Schedule updated.')).toBeVisible();

  const guest = await session(browser, null);
  await guest.goto('/doctors');
  await guest.getByRole('link', { name: `See times for ${name}` }).click();
  await expect(guest.getByRole('group', { name: /^Time on (Monday|Wednesday|Friday)/ })).toBeVisible();
});

test('a doctor adds leave over bookings, and reception is asked to move them', async ({ browser }) => {
  const patient = await session(browser, null);
  const email = `leave.${Date.now()}@example.test`;
  await patient.request.post('/api/auth/signup', {
    data: { fullName: 'Leave Clash', email, phone: '+91 98450 00011', password: PASSWORD },
  });
  const doctors = (await (await patient.request.get('/api/doctors')).json()) as { id: string; fullName: string }[];
  const doctorId = doctors.find((d) => d.fullName === 'Dr Rohan Desai')!.id;
  const days = (await (await patient.request.get(`/api/doctors/${doctorId}/slots?days=31`)).json()) as {
    date: string;
    slots: { startAt: string; available: boolean }[];
  }[];
  const day = days.filter((d) => d.slots.some((s) => s.available)).at(-1)!;
  const booked = await patient.request.post('/api/appointments', {
    data: { doctorId, startAt: day.slots.find((s) => s.available)!.startAt },
  });
  expect(booked.status()).toBe(201);

  const doctor = await session(browser, 'desai@demo.test');
  await doctor.goto('/schedule');
  await doctor.getByLabel('Date').fill(day.date);
  await doctor.getByLabel('From', { exact: true }).fill('06:00');
  await doctor.getByLabel('To', { exact: true }).fill('22:00');
  await doctor.getByRole('button', { name: 'Add to schedule' }).click();
  await expect(doctor.getByRole('dialog')).toContainText('Leave Clash');
  await doctor.getByRole('button', { name: 'Change hours and flag visits' }).click();
  await expect(doctor.getByText('Schedule updated.')).toBeVisible();

  await patient.goto('/visits');
  await expect(patient.getByText('Please move your visit.')).toBeVisible();
  const reception = await session(browser, STAFF.reception);
  await reception.goto('/reception');
  await reception.getByRole('button', { name: 'Move or cancel visit for Leave Clash' }).click();
  await reception
    .getByRole('group', { name: /^Time on/ })
    .getByRole('radio')
    .and(reception.locator(':enabled'))
    .first()
    .check();
  await reception.getByRole('button', { name: 'Move visit' }).click();
  await expect(reception.getByText('Visit moved.')).toBeVisible();
  await expect(patient.getByText('Please move your visit.')).toBeHidden();
});
