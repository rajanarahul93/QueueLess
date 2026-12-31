import type { Analytics } from '@queueless/shared';

export interface Concern {
  doctorId: string;
  doctorName: string;
  kind: 'wait' | 'no-show';
  value: number;
  clinic: number;
}

/**
 * Doctors well above the clinic's own average in this period, worst first. Both a ratio and an absolute gap are
 * needed, so small differences and tiny averages are not reported as problems.
 */
export function concerns(data: Analytics): Concern[] {
  const above = (
    kind: Concern['kind'],
    clinic: number | null,
    gap: number,
    of: (d: Analytics['doctors'][number]) => number | null,
  ) =>
    data.doctors.flatMap((d): Concern[] => {
      const value = of(d);
      return clinic !== null && value !== null && value >= clinic * 1.25 && value - clinic >= gap
        ? [{ doctorId: d.doctorId, doctorName: d.doctorName, kind, value, clinic }]
        : [];
    });
  return [
    ...above('wait', data.averageWaitMinutes, 5, (d) => d.averageWaitMinutes),
    ...above('no-show', data.noShowRate, 0.03, (d) => d.noShowRate),
  ].sort((a, b) => b.value / b.clinic - a.value / a.clinic);
}
