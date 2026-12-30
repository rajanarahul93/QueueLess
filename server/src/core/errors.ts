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
export const conflict = (code: string, message: string, details?: unknown) =>
  new AppError(409, code, message, details);
export const forbidden = (message = 'You do not have permission to do that.') =>
  new AppError(403, 'forbidden', message);
export const invalid = (code: string, message: string) => new AppError(422, code, message);

const CONSTRAINT_ERRORS: Record<string, () => AppError> = {
  users_email_key: () => conflict('email_taken', 'An account with this email already exists.'),
  doctors_token_prefix_key: () => conflict('prefix_taken', 'Another doctor already uses this token prefix.'),
  appointments_doctor_no_overlap: () => conflict('slot_taken', 'That slot has just been taken. Please choose another.'),
  appointments_patient_no_overlap: () =>
    conflict('patient_overlap', 'You already have an appointment at that time.'),
  appointments_one_per_doctor_day: () =>
    conflict('already_booked', 'You already have an appointment with this doctor on that day.'),
  availability_no_overlap: () => conflict('hours_overlap', 'Working hours on the same day must not overlap.'),
  queue_one_active: () => conflict('doctor_busy', 'This doctor already has a patient called or in consultation.'),
};

/** Turns a violated database constraint into the message the user should see. */
export function fromDatabase(error: unknown): AppError | null {
  if (typeof error !== 'object' || error === null || !('constraint' in error)) return null;
  return CONSTRAINT_ERRORS[String(error.constraint)]?.() ?? null;
}
