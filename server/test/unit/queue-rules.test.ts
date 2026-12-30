import { describe, expect, it } from 'vitest';
import { compareQueue, effectiveTime, reorder, type Orderable } from '../../src/modules/queue/rules.ts';
import { checkInCode, isValidCheckInCode } from '../../src/modules/checkin/code.ts';

const at = (time: string) => new Date(`2027-01-04T${time}Z`);
const entry = (id: string, time: string, extra: Partial<Orderable> = {}): Orderable => ({
  id,
  isEmergency: false,
  orderAt: at(time.length === 5 ? `${time}:00` : time),
  tokenNumber: id.charCodeAt(0),
  ...extra,
});
const ids = (list: Orderable[]) =>
  [...list]
    .sort(compareQueue)
    .map((e) => e.id)
    .join('');

describe('effectiveTime', () => {
  const slotAt = at('10:00:00');
  const place = (arrived: string, slot: Date | null = slotAt) =>
    effectiveTime({ slotAt: slot, arrivedAt: at(arrived), graceMinutes: 10 })
      .toISOString()
      .slice(11, 19);

  it.each([
    ['early', '09:15:00', '10:00:00'],
    ['exactly on time', '10:00:00', '10:00:00'],
    ['late but inside the grace period', '10:09:59', '10:00:00'],
    ['exactly at the end of the grace period', '10:10:00', '10:00:00'],
    ['one second past the grace period', '10:10:01', '10:10:01'],
    ['very late', '11:30:00', '11:30:00'],
  ])('a booked patient who is %s', (_case, arrived, expected) => {
    expect(place(arrived)).toBe(expected);
  });
  it('a walk-in is always placed by arrival', () => {
    expect(place('09:15:00', null)).toBe('09:15:00');
  });
});

describe('queue order', () => {
  it('merges booked, late and walk-in patients into one list by effective time', () => {
    const grace = { graceMinutes: 10 };
    const place = (id: string, slot: string | null, arrived: string) =>
      entry(id, '00:00', {
        orderAt: effectiveTime({ slotAt: slot ? at(slot) : null, arrivedAt: at(arrived), ...grace }),
      });
    const list = [
      place('a', '10:00:00', '09:20:00'), // On time: 10:00
      place('b', null, '09:50:00'), // Walk-in: 09:50
      place('c', '09:30:00', '09:55:00'), // Late: 09:55
      place('d', '10:15:00', '09:10:00'), // Early arrival still waits for its 10:15 slot
      place('e', null, '10:05:00'), // Walk-in: 10:05
    ];
    expect(ids(list)).toBe('bcaed');
  });
  it('puts every emergency first, in the order they were raised', () => {
    expect(
      ids([
        entry('a', '09:00'),
        entry('b', '11:00', { isEmergency: true }),
        entry('c', '10:30', { isEmergency: true }),
      ]),
    ).toBe('cba');
  });
  it('breaks exact ties by token', () => {
    expect(ids([entry('b', '09:00', { tokenNumber: 2 }), entry('a', '09:00', { tokenNumber: 1 })])).toBe('ab');
  });
});

describe('reorder', () => {
  const list = [entry('a', '09:00'), entry('b', '09:10'), entry('c', '09:20'), entry('d', '09:30')];
  const apply = (from: Orderable[], id: string, beforeId: string | null) => {
    const changes = reorder([...from].sort(compareQueue), id, beforeId);
    if (typeof changes === 'string') return changes;
    return from.map((e) => ({ ...e, orderAt: changes.find((c) => c.id === e.id)?.orderAt ?? e.orderAt }));
  };
  const order = (result: Orderable[] | string) => (typeof result === 'string' ? result : ids(result));

  it('moves earlier, later and to the end', () => {
    expect(order(apply(list, 'd', 'b'))).toBe('adbc');
    expect(order(apply(list, 'a', 'd'))).toBe('bcad');
    expect(order(apply(list, 'b', null))).toBe('acdb');
  });
  it('does nothing when the place does not change', () => {
    expect(reorder(list, 'b', 'b')).toEqual([]);
    expect(reorder(list, 'b', 'c')).toEqual([]);
  });
  it('reuses the same times, so someone arriving later is still placed correctly', () => {
    const moved = apply(list, 'd', 'a') as Orderable[];
    expect(moved.map((e) => +e.orderAt).sort()).toEqual(list.map((e) => +e.orderAt).sort());
    expect(ids([...moved, entry('x', '09:15')])).toBe('daxbc');
  });
  it('works when patients share the same time', () => {
    const tied = [entry('a', '09:00'), entry('b', '09:00'), entry('c', '09:00')];
    expect(order(apply(tied, 'c', 'a'))).toBe('cab');
  });
  it('never mixes emergencies with other patients', () => {
    const mixed = [entry('e', '09:40', { isEmergency: true }), ...list];
    expect(reorder(mixed, 'a', 'e')).toBe('different_group');
    expect(order(apply(mixed, 'd', 'a'))).toBe('edabc');
    expect(order(apply(mixed, 'e', null))).toBe('eabcd');
  });
  it('reports entries that are no longer waiting', () => {
    expect(reorder(list, 'z', null)).toBe('not_found');
    expect(reorder(list, 'a', 'z')).toBe('not_found');
  });

  it('always produces exactly the requested order across 2,000 random moves', () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    let current = Array.from({ length: 12 }, (_, i) =>
      entry(String.fromCharCode(97 + i), `09:0${random(4)}`, { isEmergency: i % 4 === 0 }),
    );
    for (let step = 0; step < 2000; step++) {
      const sorted = [...current].sort(compareQueue);
      const moving = sorted[random(sorted.length)]!;
      const peers = sorted.filter((e) => e.isEmergency === moving.isEmergency && e !== moving);
      const target = peers[random(peers.length + 1)] ?? null;
      const expected = peers.map((e) => e.id);
      expected.splice(target ? expected.indexOf(target.id) : expected.length, 0, moving.id);

      current = apply(current, moving.id, target?.id ?? null) as Orderable[];
      const after = [...current].sort(compareQueue);
      expect(after.filter((e) => e.isEmergency === moving.isEmergency).map((e) => e.id)).toEqual(expected);
      expect(after.findIndex((e) => !e.isEmergency)).toBe(3);
    }
  });
});

describe('check-in code', () => {
  const secret = 'x'.repeat(40);
  const now = at('10:00:00');
  const later = (minutes: number) => new Date(+now + minutes * 60_000);
  it('works for at least five minutes, then expires', () => {
    const code = checkInCode(secret, now);
    expect(isValidCheckInCode(secret, code, later(9.9))).toBe(true);
    expect(isValidCheckInCode(secret, code, later(10))).toBe(false);
    expect(isValidCheckInCode(secret, code, later(-1))).toBe(false);
  });
  it('rejects forged, altered and malformed codes', () => {
    const code = checkInCode(secret, now);
    const [window, signature] = code.split('.');
    for (const bad of [
      checkInCode('y'.repeat(40), now),
      `${window}.${signature!.slice(1)}x`,
      `${window}.`,
      'nonsense',
      '.',
      '',
    ]) {
      expect(isValidCheckInCode(secret, bad, now)).toBe(false);
    }
  });
});
