import { expect, it } from 'vitest';
import { middayTimezone } from '../../../scripts/test-stack.ts';

it('finds a timezone where it is midday, at every hour', () => {
  for (let hour = 0; hour < 24; hour++) {
    const now = new Date(Date.UTC(2027, 0, 6, hour, 30));
    const local = now.toLocaleTimeString('en-GB', { timeZone: middayTimezone(now) });
    expect(local).toBe('12:30:00');
  }
});
