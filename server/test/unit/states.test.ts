import {
  APPOINTMENT_STATUSES,
  APPOINTMENT_TRANSITIONS,
  canTransition,
  QUEUE_STATUSES,
  QUEUE_TRANSITIONS,
} from '@queueless/shared';
import { describe, expect, it } from 'vitest';

/** Lists every allowed move, so an accidental new transition fails this test. */
const allowed = <S extends string>(states: readonly S[], machine: Record<S, readonly S[]>) =>
  states.flatMap((from) => states.filter((to) => canTransition(machine, from, to)).map((to) => `${from}>${to}`)).sort();

describe('state machines', () => {
  it('allows only the documented appointment transitions', () => {
    expect(allowed(APPOINTMENT_STATUSES, APPOINTMENT_TRANSITIONS)).toEqual(
      [
        'booked>checked_in',
        'booked>cancelled',
        'booked>no_show',
        'checked_in>completed',
        'checked_in>cancelled',
        'checked_in>no_show',
        'no_show>checked_in',
      ].sort(),
    );
  });

  it('allows only the documented queue transitions', () => {
    expect(allowed(QUEUE_STATUSES, QUEUE_TRANSITIONS)).toEqual(
      [
        'waiting>called',
        'waiting>no_show',
        'waiting>left',
        'called>in_consultation',
        'called>waiting',
        'called>no_show',
        'called>left',
        'in_consultation>completed',
        'no_show>waiting',
      ].sort(),
    );
  });
});
