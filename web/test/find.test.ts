import type { DoctorQueue } from '@queueless/shared';
import { expect, test } from 'vitest';
import { findPatients } from '../src/lib/find.ts';
import { routeOf } from '../src/lib/route.ts';

const entry = (id: string, token: string, patientName: string, patientPhone: string | null = null) => ({
  id,
  token,
  patientName,
  patientPhone,
});
const queues = [
  {
    doctor: { id: 'd1', fullName: 'Dr Kavita Iyer' },
    current: entry('1', 'A-001', 'Isha Verma'),
    waiting: [entry('2', 'A-013', 'Arjun Menon', '+91 98450 12345')],
    done: [entry('3', 'A-113', 'Arun Rao')],
    expected: [{ id: '4', patientName: 'Arnav Shah', patientPhone: null, startAt: '2026-01-02T05:00:00.000Z' }],
  },
] as unknown as DoctorQueue[];
const ids = (query: string) => findPatients(queues, query).map((f) => f.id);

test('patients are found by name, token or phone, with those still to arrive first', () => {
  expect(ids('ar')).toEqual(['4', '2', '3']);
  expect(ids('a13')).toEqual(['2']);
  expect(ids('A-013')).toEqual(['2']);
  expect(ids('98450 123')).toEqual(['2']);
  expect(ids('9845012345')).toEqual(['2']);
  expect(ids('  ')).toEqual([]);
  // Two digits would match almost every phone number.
  expect(ids('98')).toEqual([]);
});

test('each of the first five token letters has its own colour', () => {
  expect(new Set(['A-001', 'B', 'C-1', 'D', 'E'].map(routeOf)).size).toBe(5);
  expect(routeOf('F')).toBe(routeOf('A'));
  expect(routeOf('')).toBe(0);
});
