/** An expected failure with a message that is safe to show to the user. */
export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const notFound = (what: string) => new AppError(404, 'not_found', `${what} was not found.`);
export const conflict = (code: string, message: string, details?: unknown) => new AppError(409, code, message, details);
export const forbidden = (message = 'You do not have permission to do that.') =>
  new AppError(403, 'forbidden', message);
/** For actions that would shut other visitors out of the shared demo accounts. Use it when config.publicDemo is set. */
export const offInDemo = (what: string) =>
  new AppError(403, 'public_demo', `${what} is turned off in the public demo, because visitors share its accounts.`);
export const invalid = (code: string, message: string) => new AppError(422, code, message);

const CONSTRAINT_ERRORS: Record<string, () => AppError> = {
  users_email_key: () => conflict('email_taken', 'An account with this email already exists.'),
  doctors_token_prefix_key: () => conflict('prefix_taken', 'Another doctor already uses this token prefix.'),
  appointments_doctor_no_overlap: () => conflict('slot_taken', 'That slot has just been taken. Please choose another.'),
  appointments_patient_no_overlap: () => conflict('patient_overlap', 'You already have an appointment at that time.'),
  appointments_one_per_doctor_day: () =>
    conflict('already_booked', 'You already have an appointment with this doctor on that day.'),
  availability_no_overlap: () => conflict('hours_overlap', 'Working hours on the same day must not overlap.'),
  queue_one_active: () => conflict('doctor_busy', 'This doctor already has a patient called or in consultation.'),
};

/** Values that pass our checks but PostgreSQL cannot store, such as a NUL character or a date in the year 0. */
const UNSTORABLE = new Set(['22007', '22008', '22009', '22021', '22P02', '22P05']);
const CONNECTION_LOST = new Set(['ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN']);

/** Turns a database error into the message the user should see, or null when it is a fault of ours. */
export function fromDatabase(error: unknown): AppError | null {
  if (!(error instanceof Error)) return null;
  const { code = '', constraint = '' } = error as Error & { code?: string; constraint?: string };
  if (UNSTORABLE.has(code)) {
    return new AppError(400, 'invalid_input', 'Part of what you entered cannot be used. Check it and try again.');
  }
  // 08 and 57P0 are PostgreSQL's codes for a lost connection and a restart. The driver's own errors have no code.
  if (
    /^(08|57P0)/.test(code) ||
    CONNECTION_LOST.has(code) ||
    /^Connection terminated|^timeout exceeded when trying to connect/.test(error.message)
  ) {
    return new AppError(503, 'unavailable', 'The clinic’s system is briefly unavailable. Please try again.');
  }
  return CONSTRAINT_ERRORS[constraint]?.() ?? null;
}
