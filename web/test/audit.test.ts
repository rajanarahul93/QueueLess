import { expect, it } from 'vitest';
import { describeDetails } from '../src/lib/audit.ts';

it('describes audit details in plain words, and says nothing when there are none', () => {
  expect(describeDetails({ kind: 'appointment' })).toBe('Booked visit');
  expect(describeDetails({ kind: 'walk_in' })).toBe('Walk-in');
  expect(describeDetails({ kind: 'off' })).toBe('Time off');
  expect(describeDetails({ reason: 'Feeling faint' })).toBe('Reason: Feeling faint');
  expect(describeDetails({})).toBe('');
});
