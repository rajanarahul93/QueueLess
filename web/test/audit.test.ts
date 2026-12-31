import { expect, it } from 'vitest';
import { describeDetails } from '../src/lib/audit.ts';

const tz = 'Asia/Kolkata';

it('describes audit details in plain words and clinic time, and says nothing when there are none', () => {
  expect(describeDetails({ kind: 'appointment' }, tz)).toBe('Booked visit');
  expect(describeDetails({ kind: 'walk_in' }, tz)).toBe('Walk-in');
  expect(describeDetails({ kind: 'off' }, tz)).toBe('Time off');
  expect(describeDetails({ reason: 'Feeling faint' }, tz)).toBe('Reason: Feeling faint');
  expect(describeDetails({ from: '2026-12-31T09:30:00.000Z', to: '2026-12-31T20:00:00.000Z' }, tz)).toBe(
    'From: Thu, 31 Dec, 3:00 pm, To: Fri, 1 Jan, 1:30 am',
  );
  expect(describeDetails({}, tz)).toBe('');
});
