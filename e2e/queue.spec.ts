import { expect, row, session, STAFF, test } from './helpers.ts';

test('a visit moves from check-in to finished, live on three separate screens', async ({ browser }) => {
  const reception = await session(browser, STAFF.reception);
  const doctor = await session(browser, STAFF.kavita);
  const patient = await session(browser, STAFF.patient, { mobile: true });
  await reception.goto('/reception');
  await doctor.goto('/consulting');
  await patient.goto('/visits');
  await reception.getByRole('radio', { name: /Dr Kavita Iyer/ }).check();

  await reception.getByRole('button', { name: 'Check in Arjun Menon' }).click();
  await expect(row(doctor, 'Waiting patients', 'Arjun Menon')).toBeVisible();
  const ticket = patient.getByRole('article', { name: /Token A-/ });
  await expect(ticket).toBeVisible();
  const token = (await ticket.getAttribute('aria-label'))!.replace('Token ', '');

  // Reception moves the patient to the front, and the doctor sees the new order.
  await reception.getByRole('button', { name: `Manage ${token}` }).click();
  await reception.getByRole('button', { name: 'Move', exact: true }).click();
  await reception.getByLabel('Reason').fill('Agreed with the doctor');
  await reception.getByRole('button', { name: 'Move patient' }).click();
  await expect(doctor.getByRole('list', { name: 'Waiting patients' }).getByRole('listitem').first()).toContainText(
    token,
  );
  await expect(ticket).toContainText('You’re next');

  await doctor.getByRole('button', { name: 'Finish and call next' }).click();
  await expect(ticket).toContainText('It’s your turn. Go to Room 1.');
  await expect(reception.getByText('Called', { exact: false }).first()).toBeVisible();
  await doctor.getByRole('button', { name: 'Start consultation' }).click();
  await expect(ticket).toContainText('You’re with the doctor');
  await doctor.getByRole('button', { name: 'Finish without calling' }).click();
  await expect(patient.getByText('Completed')).toBeVisible();
  await expect(doctor.getByRole('button', { name: 'Call next patient' })).toBeEnabled();
});

test('reception handles walk-ins, an emergency, a no-show and a return', async ({ browser }) => {
  const reception = await session(browser, STAFF.reception);
  const doctor = await session(browser, STAFF.sameer);
  await reception.goto('/reception');
  await doctor.goto('/consulting');
  await reception.getByRole('radio', { name: /Dr Sameer Khan/ }).check();

  await reception.getByRole('button', { name: 'Add walk-in' }).click();
  await expect(reception.getByLabel('Patient name')).toBeFocused();
  await reception.keyboard.type('Walk In Person');
  // An impatient double click must still add one patient, with a key that makes a network retry safe.
  const sent: (string | undefined)[] = [];
  reception.on('request', (r) => {
    if (r.url().endsWith('/api/queue/walk-ins')) sent.push(r.headers()['idempotency-key']);
  });
  await reception.getByRole('button', { name: 'Add to queue' }).dblclick();
  await expect(reception.getByRole('img', { name: /QR code to track token B-/ })).toBeVisible();
  const heading = await reception.getByRole('heading', { name: /^Token B-/ }).textContent();
  const token = heading!.replace('Token ', '');
  await reception.getByRole('button', { name: 'Done' }).click();
  const last = row(doctor, 'Waiting patients', 'Walk In Person');
  await expect(last).toHaveCount(1);
  expect(sent).toEqual([expect.stringMatching(/^[0-9a-f]{32}$/)]);

  // The walk-in's own phone, with no account.
  const link = await reception.request.get('/api/queues').then((r) => r.json());
  const entry = link.flatMap((q: any) => q.waiting).find((e: any) => e.token === token);
  const { url } = await (await reception.request.get(`/api/queue/${entry.id}/tracking-link`)).json();
  const phone = await session(browser, null, { mobile: true });
  await phone.goto(new URL(url).pathname);
  await expect(phone.getByRole('article', { name: `Token ${token}` })).toBeVisible();

  const manage = (action: string) => async () => {
    const button = reception.getByRole('button', { name: `Manage ${token}` });
    if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
    await reception.getByRole('button', { name: action, exact: true }).click();
  };
  await manage('Emergency')();
  // Typing straight away and pressing Enter must work, without clicking into the field first.
  await expect(reception.getByLabel('Reason')).toBeFocused();
  await reception.keyboard.type('Severe allergic reaction');
  await reception.keyboard.press('Enter');
  await expect(doctor.getByRole('list', { name: 'Waiting patients' }).getByRole('listitem').first()).toContainText(
    'Emergency',
  );
  await expect(phone.getByText('You’re next')).toBeVisible();

  await manage('No-show')();
  await expect(reception.getByRole('button', { name: 'Keep in queue' })).toBeFocused();
  await reception.getByRole('button', { name: 'Mark no-show' }).click();
  await expect(phone.getByText('You missed your turn')).toBeVisible();
  await reception.getByText(/^Finished today/).click();
  await reception.getByRole('button', { name: 'Bring back Walk In Person' }).click();
  await expect(last).toBeVisible();
});

test('a screen that was offline catches up when it reconnects', async ({ browser }) => {
  const doctor = await session(browser, STAFF.leela);
  const reception = await session(browser, STAFF.reception);
  await doctor.goto('/consulting');
  await expect(doctor.getByRole('list', { name: 'Waiting patients' })).toBeVisible();
  await doctor.context().setOffline(true);
  await expect(doctor.getByText('Live updates are paused')).toBeVisible();

  const doctors = (await (await reception.request.get('/api/doctors')).json()) as { id: string; fullName: string }[];
  const doctorId = doctors.find((d) => d.fullName === 'Dr Leela Thomas')!.id;
  const added = await reception.request.post('/api/queue/walk-ins', {
    data: { doctorId, patientName: 'Missed While Offline' },
  });
  expect(added.status()).toBe(201);
  await expect(doctor.getByText('Missed While Offline')).toBeHidden();

  await doctor.context().setOffline(false);
  await expect(doctor.getByText('Missed While Offline')).toBeVisible();
  await expect(doctor.getByText('Live updates are paused')).toBeHidden();
});

test('repeat submits in one tick send one request, and a retry keeps its key until something changes', async ({
  browser,
}) => {
  const reception = await session(browser, STAFF.reception);
  await reception.goto('/reception');
  const sent: { key: string | undefined; name: string }[] = [];
  let failing = false;
  await reception.route('**/api/queue/walk-ins', async (route) => {
    const request = route.request();
    sent.push({ key: request.headers()['idempotency-key'], name: request.postDataJSON().patientName });
    if (!failing) return route.continue();
    // The clinic saves the walk-in, but the answer never reaches the phone.
    await route.fetch();
    await route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'The answer was lost.' } } });
  });
  const addButton = reception.getByRole('button', { name: 'Add to queue' });
  const submitThreeTimes = () =>
    addButton.evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
      button.click();
    });
  const inQueues = async (name: string) =>
    ((await (await reception.request.get('/api/queues')).json()) as { waiting: { patientName: string }[] }[])
      .flatMap((q) => q.waiting)
      .filter((e) => e.patientName === name).length;

  await reception.getByRole('button', { name: 'Add walk-in' }).click();
  await reception.getByLabel('Patient name').fill('Same Tick');
  await submitThreeTimes();
  await expect(reception.getByRole('heading', { name: /^Token / })).toBeVisible();
  expect(await inQueues('Same Tick')).toBe(1);
  expect(sent).toHaveLength(1);
  await reception.getByRole('button', { name: 'Done' }).click();

  // Same contents after success is a new patient with a new key.
  await reception.getByRole('button', { name: 'Add walk-in' }).click();
  await reception.getByLabel('Patient name').fill('Same Tick');
  failing = true;
  await addButton.click();
  await expect(reception.getByRole('alert')).toHaveText('The answer was lost.');
  // Pressing again after a lost answer repeats the same attempt, so nobody is added twice.
  await addButton.click();
  await expect.poll(() => sent.length).toBe(3);
  await expect(addButton).toBeEnabled();
  expect(await inQueues('Same Tick')).toBe(2);
  // Changed contents are a different attempt.
  failing = false;
  await reception.getByLabel('Patient name').fill('Someone Else');
  await addButton.click();
  await expect(reception.getByRole('heading', { name: /^Token / })).toBeVisible();
  expect(await inQueues('Someone Else')).toBe(1);

  const [first, second, retry, changed] = sent.map((s) => s.key);
  expect(first).toMatch(/^[0-9a-f]{32}$/);
  expect(second).not.toBe(first);
  expect(retry).toBe(second);
  expect(changed).not.toBe(second);
});
