import type { Analytics } from '@queueless/shared';
import { expect, test } from 'vitest';
import { concerns } from '../src/lib/attention.ts';

const doctor = (doctorId: string, averageWaitMinutes: number | null, noShowRate: number | null) => ({
  doctorId,
  doctorName: doctorId,
  averageWaitMinutes,
  noShowRate,
});
const figures = (averageWaitMinutes: number | null, noShowRate: number | null, doctors: ReturnType<typeof doctor>[]) =>
  ({ averageWaitMinutes, noShowRate, doctors }) as unknown as Analytics;
const found = (data: Analytics) => concerns(data).map((c) => `${c.doctorId} ${c.kind}`);

test('only doctors clearly above the clinic average are reported, worst first', () => {
  const data = figures(20, 0.08, [
    doctor('slow', 26, 0.08),
    doctor('missed', 20, 0.16),
    doctor('close', 24, 0.1),
    doctor('new', null, null),
  ]);
  expect(found(data)).toEqual(['missed no-show', 'slow wait']);
});

test('a large ratio on a tiny average is not a problem, and no data is no problem', () => {
  expect(found(figures(2, 0.01, [doctor('a', 5, 0.03)]))).toEqual([]);
  expect(found(figures(null, null, [doctor('a', 50, 1)]))).toEqual([]);
});
