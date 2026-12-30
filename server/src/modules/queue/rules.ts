import { addMinutes } from '../../core/time.ts';

/**
 * A booked patient keeps their slot time if they check in before the grace period ends. Anyone later,
 * and every walk-in, is placed by when they arrived.
 */
export function effectiveTime(input: { slotAt: Date | null; arrivedAt: Date; graceMinutes: number }): Date {
  const { slotAt, arrivedAt, graceMinutes } = input;
  if (slotAt && arrivedAt <= addMinutes(slotAt, graceMinutes)) return slotAt;
  return arrivedAt;
}

export interface Orderable {
  id: string;
  isEmergency: boolean;
  orderAt: Date;
  tokenNumber: number;
}

/** Emergencies first, then one merged list by time. The token breaks exact ties. */
export const compareQueue = (a: Orderable, b: Orderable): number =>
  Number(b.isEmergency) - Number(a.isEmergency) || +a.orderAt - +b.orderAt || a.tokenNumber - b.tokenNumber;

/**
 * Moves one entry before another (or to the end of its group) and returns the entries whose time changed.
 * The group's existing times are handed out again in the new order, so later arrivals still slot in
 * correctly and there is no separate rank to run out of or keep in step.
 */
export function reorder(
  sorted: Orderable[],
  id: string,
  beforeId: string | null,
): { id: string; orderAt: Date }[] | 'different_group' | 'not_found' {
  const moving = sorted.find((e) => e.id === id);
  const target = beforeId === null ? null : sorted.find((e) => e.id === beforeId);
  if (!moving || target === undefined) return 'not_found';
  if (target && target.isEmergency !== moving.isEmergency) return 'different_group';
  if (target === moving) return [];

  const group = sorted.filter((e) => e.isEmergency === moving.isEmergency);
  const next = group.filter((e) => e !== moving);
  next.splice(target ? next.indexOf(target) : next.length, 0, moving);
  const times = group.map((e) => e.orderAt.getTime());
  // Equal times would let the token number undo the move, so keep them strictly increasing.
  for (let i = 1; i < times.length; i++) times[i] = Math.max(times[i]!, times[i - 1]! + 1);
  return next
    .map((e, i) => ({ id: e.id, orderAt: new Date(times[i]!) }))
    .filter((e, i) => +e.orderAt !== +next[i]!.orderAt);
}
