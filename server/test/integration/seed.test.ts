import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { seedDemo } from '../../src/db/seed.ts';
import { createHarness, type Harness } from '../harness.ts';

let h: Harness;
beforeAll(async () => void (h = await createHarness()));
afterAll(() => h.close());

// The demo must work whenever someone starts it, including just around midnight.
describe('demo data', () => {
  it.each(['00:05', '02:30', '10:07', '18:40', '23:50'])('is valid when seeded at %s clinic time', async (time) => {
    const now = new Date(`2027-01-06T${time}:00+05:30`);
    h.setNow(now.toISOString());
    await h.ctx.db.transaction().execute(async (trx) => {
      await sql`TRUNCATE users, rate_limits, idempotency_keys CASCADE`.execute(trx);
      await seedDemo(trx, now);
    });
    const as = await h.login('reception@demo.test', 'queueless-demo');
    const queues = (await h.call('GET', '/api/queues', { as })).body;
    expect(queues).toHaveLength(5);
    expect(queues.find((q: any) => q.doctor.tokenPrefix === 'A').current.status).toBe('in_consultation');
    const { count } = await h.ctx.db
      .selectFrom('queue_entries')
      .select(sql<number>`count(*)::int`.as('count'))
      .where('status', '=', 'completed')
      .executeTakeFirstOrThrow();
    expect(count).toBeGreaterThan(3000);
    if (time !== '23:50') {
      const patient = await h.login('patient@demo.test', 'queueless-demo');
      const visits = (await h.call('GET', '/api/appointments/mine', { as: patient })).body;
      expect(visits.filter((v: any) => v.status === 'booked')).toHaveLength(1);
    }
  });
});
