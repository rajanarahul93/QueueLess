/** Explicit state machines for appointments and queue entries. Every status change goes through `canTransition`. */

export const APPOINTMENT_STATUSES = ['booked', 'checked_in', 'completed', 'cancelled', 'no_show'] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

export const QUEUE_STATUSES = ['waiting', 'called', 'in_consultation', 'completed', 'no_show', 'left'] as const;
export type QueueStatus = (typeof QUEUE_STATUSES)[number];

export const APPOINTMENT_TRANSITIONS: Record<AppointmentStatus, readonly AppointmentStatus[]> = {
  booked: ['checked_in', 'cancelled', 'no_show'],
  checked_in: ['completed', 'cancelled', 'no_show'],
  // Reception can restore a no-show who turns up later the same day.
  no_show: ['checked_in'],
  completed: [],
  cancelled: [],
};

export const QUEUE_TRANSITIONS: Record<QueueStatus, readonly QueueStatus[]> = {
  waiting: ['called', 'no_show', 'left'],
  // A called patient can be returned to the queue if they are briefly unavailable.
  called: ['in_consultation', 'waiting', 'no_show', 'left'],
  in_consultation: ['completed'],
  no_show: ['waiting'],
  completed: [],
  left: [],
};

export function canTransition<S extends string>(machine: Record<S, readonly S[]>, from: S, to: S): boolean {
  return machine[from].includes(to);
}

/** The demo accounts' password, public on purpose. Production refuses to create these accounts. */
export const DEMO_PASSWORD = 'queueless-demo';
