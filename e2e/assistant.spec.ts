import { expect, newPatient, session, test } from './helpers.ts';

test('a patient books and cancels through the assistant, and the page behind it updates', async ({ browser }) => {
  const page = await session(browser, null, { mobile: true });
  await newPatient(page, 'Chat Patient');
  await page.goto('/visits');
  await expect(page.getByText('No upcoming visits')).toBeVisible();
  await page.getByRole('button', { name: 'Clinic assistant' }).click();
  const chat = page.getByRole('dialog', { name: 'Clinic assistant' });
  const say = async (text: string) => {
    await chat.getByLabel('Message').fill(text);
    await page.keyboard.press('Enter');
  };
  await say('i want to bok an apointment with dr fernandes');
  await expect(chat.getByText('Which day would you like to see Dr Grace Fernandes?')).toBeVisible();
  await chat
    .getByRole('button', { name: /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) / })
    .nth(1)
    .click();
  await expect(chat.getByText(/^Assistant: What time on/)).toBeVisible();
  await chat
    .getByRole('button', { name: /(am|pm)$/ })
    .first()
    .click();
  await chat.getByRole('button', { name: 'Yes, book it' }).click();
  await expect(chat.getByText(/Booked\. You will see Dr Grace Fernandes/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(chat).toBeHidden();
  await expect(page.getByRole('button', { name: 'Clinic assistant' })).toBeFocused();
  await expect(page.getByRole('main').getByText('Dr Grace Fernandes')).toBeVisible();

  await page.getByRole('button', { name: 'Clinic assistant' }).click();
  await say('cancel my appointment');
  await chat.getByRole('button', { name: 'Yes, cancel it' }).click();
  await expect(chat.getByText(/is cancelled/)).toBeVisible();
  await expect(page.getByText('No upcoming visits')).toBeVisible();
});

test('a guest gets answers, a login prompt and an emergency warning', async ({ browser }) => {
  const page = await session(browser, null, { mobile: true });
  await page.goto('/');
  await page.getByRole('button', { name: 'Clinic assistant' }).click();
  const chat = page.getByRole('dialog', { name: 'Clinic assistant' });
  await chat.getByRole('button', { name: 'Opening hours' }).click();
  await expect(chat.getByText(/is open Monday to Saturday/)).toBeVisible();
  await chat.getByLabel('Message').fill('book dr khan tomorrow');
  await chat.getByRole('button', { name: 'Send' }).click();
  await expect(chat.getByText(/Please log in first/)).toBeVisible();
  await chat.getByLabel('Message').fill('i have chest pain');
  await chat.getByRole('button', { name: 'Send' }).click();
  await expect(chat.getByText(/This may be an emergency\. Call 112 now/)).toBeVisible();
  await chat.getByLabel('Message').fill('i want to die');
  await chat.getByRole('button', { name: 'Send' }).click();
  await expect(chat.getByText(/calling Tele-MANAS on 14416/)).toBeInViewport();

  // Nothing may float over the emergency number at the bottom of the page.
  await page.keyboard.press('Escape');
  const number = page.getByText(/In an emergency call 112/);
  await number.scrollIntoViewIfNeeded();
  const uncovered = await number.evaluate((el) =>
    [...el.getClientRects()].every((line) =>
      [0.02, 0.5, 0.98].every((at) => {
        const top = document.elementFromPoint(line.left + line.width * at, line.top + line.height / 2);
        return top !== null && (el.contains(top) || top.contains(el));
      }),
    ),
  );
  expect(uncovered).toBe(true);
});
