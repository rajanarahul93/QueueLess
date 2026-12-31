import AxeBuilder from '@axe-core/playwright';
import { expect, session, STAFF, test } from './helpers.ts';

const PAGES: [string | null, string[]][] = [
  [null, ['/', '/doctors', '/login', '/signup', '/reset#example', '/display', '/nowhere']],
  [STAFF.patient, ['/visits', '/doctors', '/doctors/:first', '/check-in', '/reception']],
  [STAFF.reception, ['/reception']],
  [STAFF.sameer, ['/consulting', '/schedule']],
  [STAFF.admin, ['/admin', '/admin/doctors', '/admin/staff', '/admin/settings', '/admin/audit']],
];

for (const [email, paths] of PAGES) {
  for (const mobile of [false, true]) {
    test(`${email ?? 'guest'} pages meet WCAG 2.2 AA checks and fit the screen, ${mobile ? 'mobile' : 'desktop'}`, async ({
      browser,
    }) => {
      const page = await session(browser, email, { mobile });
      // Measure colours at rest, not halfway through a fade.
      await page.emulateMedia({ reducedMotion: 'reduce' });
      if (mobile) await page.setViewportSize({ width: 360, height: 780 });
      const { user } = (await (await page.request.get('/api/auth/me')).json()) as { user: { fullName: string } | null };
      const [doctor] = (await (await page.request.get('/api/doctors')).json()) as { id: string }[];
      for (const path of paths) {
        await page.goto(path.replace(':first', doctor!.id));
        await expect(page.getByRole('heading', { level: 1 }).or(page.getByText('Scan the code in'))).toBeVisible();
        if (path.endsWith(':first')) await expect(page.getByRole('group', { name: 'Day', exact: true })).toBeVisible();
        await expect(page.locator('[aria-busy=true]')).toHaveCount(0);
        if (user)
          await expect(page.getByText(user.fullName, { exact: true }).first(), `${path} names them`).toBeVisible();
        const { violations } = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(violations.map((v) => `${path} ${v.id}: ${v.nodes.map((n) => n.target).join(' | ')}`)).toEqual([]);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, `${path} scrolls sideways`).toBeLessThanOrEqual(0);
      }
      if (email === STAFF.patient || email === null) {
        await page.goto('/doctors');
        await page.getByRole('button', { name: 'Clinic assistant' }).click();
        const { violations } = await new AxeBuilder({ page }).include('[role=dialog]').analyze();
        expect(violations.map((v) => `assistant ${v.id}: ${v.nodes.map((n) => n.target).join(' | ')}`)).toEqual([]);
      }
    });
  }
}
