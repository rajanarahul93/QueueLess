import { expect, newPatient, session, STAFF, test } from './helpers.ts';

test('a patient hears that their turn is near without touching the page', async ({ browser }) => {
  const reception = await session(browser, STAFF.reception);
  const patient = await session(browser, null, { mobile: true });
  await newPatient(patient, 'Nadia Quresh');
  const me = (await (await patient.request.get('/api/auth/me')).json()).user as { id: string };
  const doctors = (await (await reception.request.get('/api/doctors')).json()) as { id: string; fullName: string }[];
  const doctorId = doctors.find((d) => d.fullName === 'Dr Leela Thomas')!.id;
  const [today] = (await (await reception.request.get(`/api/doctors/${doctorId}/slots?days=1`)).json()) as {
    slots: { startAt: string; available: boolean }[];
  }[];
  const slot = today!.slots.find((s) => s.available);
  expect(slot, 'the demo doctor has a free slot today').toBeTruthy();
  const visit = await (
    await reception.request.post('/api/appointments/for-patient', {
      data: { doctorId, patientId: me.id, startAt: slot!.startAt },
    })
  ).json();

  await patient.goto('/visits');
  await expect(patient.getByRole('button', { name: 'Notifications' })).toBeVisible();
  await reception.request.post(`/api/appointments/${visit.id}/check-in`);
  await expect(patient.getByRole('article', { name: /Token C-/ })).toContainText('Estimated wait');

  // An emergency for another patient moves everyone back, so the estimate changes.
  const emergency = { doctorId, patientName: 'Urgent Person', emergencyReason: 'Severe pain' };
  await reception.request.post('/api/queue/walk-ins', { data: emergency });
  await expect(patient.getByRole('button', { name: /unread/ })).toBeVisible();
  await patient.getByRole('button', { name: /unread/ }).click();
  await expect(patient.getByRole('dialog', { name: 'Notifications' }).getByRole('listitem').first()).toBeVisible();
  await patient.getByRole('button', { name: 'Close' }).click();
  await expect(patient.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible();
});
