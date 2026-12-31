import { z } from 'zod';
import { APPOINTMENT_STATUSES, QUEUE_STATUSES } from './states.ts';

/** Plain wording for every rule below that has no message of its own. People see these next to the field. */
z.config({
  customError: (issue) => {
    switch (issue.code) {
      case 'invalid_type':
        if (issue.input === undefined || issue.input === null) return 'This is required';
        return issue.expected === 'number' || issue.expected === 'int' ? 'Enter a whole number' : 'This is not valid';
      case 'too_small':
        if (issue.origin !== 'string') return `Enter ${issue.minimum} or more`;
        return issue.minimum === 1 ? 'This is required' : `Enter at least ${issue.minimum} characters`;
      case 'too_big':
        return issue.origin === 'string' ? `Use at most ${issue.maximum} characters` : `Enter ${issue.maximum} or less`;
      case 'invalid_format':
        if (issue.format === 'datetime') return 'Choose a valid date and time';
        return issue.format === 'date' ? 'Choose a valid date' : 'This is not valid';
      case 'invalid_value':
        return 'Choose one of the options';
      default:
        return 'This is not valid';
    }
  },
});

export const ROLES = ['patient', 'receptionist', 'doctor', 'admin'] as const;
export type Role = (typeof ROLES)[number];

const isoDateTime = z.iso.datetime({ offset: true });
export const localDate = z.iso.date();
export const localTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');
export const id = z.uuid();

const name = z.string().trim().min(2, 'Enter at least 2 characters').max(80);
export const phone = z
  .string()
  .trim()
  .regex(/^\+?[0-9][0-9 -]{7,16}$/, 'Enter a valid phone number');
/** Short numbers such as 112 are allowed. People are told to call these, so nothing else is. */
const helpline = z
  .string()
  .trim()
  .max(20)
  .regex(/^\+?\d[\d ]+$/, 'Use only digits and spaces, with an optional + first');
const email = z.string().trim().toLowerCase().max(160).pipe(z.email('Enter a valid email address'));
const password = z.string().min(10, 'Use at least 10 characters').max(128, 'Use at most 128 characters');

export const ErrorBody = z.object({
  error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
});
export const Ok = z.object({ ok: z.literal(true) });

// ---- Auth and accounts ----
export const SignupBody = z.object({ fullName: name, email, phone, password });
export const LoginBody = z.object({ email, password: z.string().min(1, 'Enter your password').max(128) });
export const ResetBody = z.object({ token: z.string().min(20).max(200), password });
export const ChangePasswordBody = z.object({ currentPassword: z.string().min(1).max(128), newPassword: password });

export const User = z.object({
  id,
  fullName: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  role: z.enum(ROLES),
  isActive: z.boolean(),
});
export type User = z.infer<typeof User>;

export const CreateStaffBody = z.object({ fullName: name, email, phone, role: z.enum(['receptionist', 'admin']) });
export const UpdateUserBody = z.object({ fullName: name, phone, isActive: z.boolean() });
export const ResetLink = z.object({ url: z.string(), expiresAt: isoDateTime });
export const CreatedUser = z.object({ user: User, resetLink: ResetLink });
export type ResetLink = z.infer<typeof ResetLink>;

// ---- Clinic ----
export const Settings = z.object({
  name: name,
  address: z.string().trim().min(5).max(240),
  phone,
  emergencyNumber: helpline,
  mentalHealthNumber: helpline,
  timezone: z.string().refine((tz) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, 'Unknown timezone'),
  openingHours: z.string().trim().min(3).max(240),
  parkingInfo: z.string().trim().max(300),
  paymentInfo: z.string().trim().max(300),
  whatToBring: z.string().trim().max(300),
  minNoticeMinutes: z.int().min(0).max(1440),
  maxDaysAhead: z.int().min(1).max(180),
  cancelCutoffMinutes: z.int().min(0).max(2880),
  graceMinutes: z.int().min(0).max(120),
  checkinOpensMinutes: z.int().min(5).max(480),
  maxUpcoming: z.int().min(1).max(20),
});
export type Settings = z.infer<typeof Settings>;

/** What everyone may read. A public demo shows a notice and one-click logins. */
export const ClinicInfo = Settings.extend({ publicDemo: z.boolean() });
export type ClinicInfo = z.infer<typeof ClinicInfo>;

// ---- Doctors ----
export const Doctor = z.object({
  id,
  fullName: z.string(),
  specialty: z.string(),
  bio: z.string(),
  room: z.string(),
  tokenPrefix: z.string(),
  slotMinutes: z.int(),
  feeInr: z.int(),
  isActive: z.boolean(),
});
export type Doctor = z.infer<typeof Doctor>;
export const DoctorCard = Doctor.extend({ nextSlot: isoDateTime.nullable() });
export type DoctorCard = z.infer<typeof DoctorCard>;

const doctorFields = {
  specialty: z.string().trim().min(2).max(80),
  bio: z.string().trim().max(600),
  room: z.string().trim().min(1).max(30),
  tokenPrefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{1,2}$/, 'Use one or two letters'),
  slotMinutes: z.int().min(5).max(120),
  feeInr: z.int().min(0).max(100000),
};
export const CreateDoctorBody = z.object({ fullName: name, email, phone, ...doctorFields });
export const UpdateDoctorBody = z.object({ fullName: name, isActive: z.boolean(), ...doctorFields });

export const Slot = z.object({ startAt: isoDateTime, available: z.boolean() });
export type Slot = z.infer<typeof Slot>;
export const DaySlots = z.object({ date: localDate, slots: z.array(Slot) });
export type DaySlots = z.infer<typeof DaySlots>;

export const WeeklyRule = z
  .object({ weekday: z.int().min(1).max(7), start: localTime, end: localTime })
  .refine((r) => r.start < r.end, { message: 'End must be after start', path: ['end'] });
export type WeeklyRule = z.infer<typeof WeeklyRule>;
export const WeeklyRulesBody = z.object({ rules: z.array(WeeklyRule).max(42), confirm: z.boolean().default(false) });

export const ScheduleException = z.object({
  id,
  kind: z.enum(['off', 'extra']),
  startAt: isoDateTime,
  endAt: isoDateTime,
  reason: z.string(),
});
export type ScheduleException = z.infer<typeof ScheduleException>;
export const CreateExceptionBody = z
  .object({
    kind: z.enum(['off', 'extra']),
    date: localDate,
    start: localTime,
    end: localTime,
    reason: z.string().trim().max(120).default(''),
    confirm: z.boolean().default(false),
  })
  .refine((r) => r.start < r.end, { message: 'End must be after start', path: ['end'] });
export const DoctorSchedule = z.object({ rules: z.array(WeeklyRule), exceptions: z.array(ScheduleException) });
export type DoctorSchedule = z.infer<typeof DoctorSchedule>;

// ---- Appointments ----
export const Appointment = z.object({
  id,
  doctorId: id,
  doctorName: z.string(),
  specialty: z.string(),
  room: z.string(),
  patientId: id,
  patientName: z.string(),
  patientPhone: z.string().nullable(),
  startAt: isoDateTime,
  endAt: isoDateTime,
  serviceDate: localDate,
  status: z.enum(APPOINTMENT_STATUSES),
  reason: z.string(),
  needsReschedule: z.boolean(),
  queueEntryId: id.nullable(),
});
export type Appointment = z.infer<typeof Appointment>;

const visitReason = z.string().trim().max(200).default('');
export const BookBody = z.object({ doctorId: id, startAt: isoDateTime, reason: visitReason });
export const StaffBookBody = BookBody.extend({ patientId: id });
export const RescheduleBody = z.object({ startAt: isoDateTime });
export const Conflict = z.object({ id, patientName: z.string(), startAt: isoDateTime });

// ---- Queue ----
export const Estimate = z.object({
  startAt: isoDateTime,
  minMinutes: z.int(),
  maxMinutes: z.int(),
});
export type Estimate = z.infer<typeof Estimate>;

export const QueueEntry = z.object({
  id,
  doctorId: id,
  token: z.string(),
  kind: z.enum(['appointment', 'walk_in']),
  status: z.enum(QUEUE_STATUSES),
  patientName: z.string(),
  patientPhone: z.string().nullable(),
  reason: z.string(),
  isEmergency: z.boolean(),
  emergencyReason: z.string().nullable(),
  slotAt: isoDateTime.nullable(),
  effectiveAt: isoDateTime,
  checkedInAt: isoDateTime,
  calledAt: isoDateTime.nullable(),
  startedAt: isoDateTime.nullable(),
  finishedAt: isoDateTime.nullable(),
  movedManually: z.boolean(),
  position: z.int().nullable(),
  estimate: Estimate.nullable(),
});
export type QueueEntry = z.infer<typeof QueueEntry>;

export const DoctorQueue = z.object({
  doctor: Doctor,
  date: localDate,
  version: z.int(),
  serverTime: isoDateTime,
  averageMinutes: z.number(),
  current: QueueEntry.nullable(),
  waiting: z.array(QueueEntry),
  done: z.array(QueueEntry),
  expected: z.array(Appointment),
});
export type DoctorQueue = z.infer<typeof DoctorQueue>;

export const WalkInBody = z.object({
  doctorId: id,
  patientName: name,
  patientPhone: phone.or(z.literal('')).default(''),
  reason: visitReason,
  emergencyReason: z.string().trim().max(200).default(''),
});
export const TrackingLink = z.object({ url: z.string(), qr: z.string() });
export type TrackingLink = z.infer<typeof TrackingLink>;
export const WalkInResult = z.object({ entry: QueueEntry, tracking: TrackingLink });
export type WalkInResult = z.infer<typeof WalkInResult>;
export const MoveBody = z.object({
  /** Place the entry immediately before this one; null moves it to the end. */
  beforeId: id.nullable(),
  reason: z.string().trim().min(3, 'Give a short reason').max(200),
});
export const EmergencyBody = z.object({
  isEmergency: z.boolean(),
  reason: z.string().trim().min(3, 'Give a short reason').max(200),
});

/** What a patient may see about their own place. Contains nobody else's data. */
export const Tracking = z.object({
  entryId: id,
  token: z.string(),
  status: z.enum(QUEUE_STATUSES),
  doctorId: id,
  doctorName: z.string(),
  room: z.string(),
  position: z.int().nullable(),
  patientsAhead: z.int().nullable(),
  estimate: Estimate.nullable(),
  nowServing: z.string().nullable(),
  isEmergency: z.boolean(),
  serverTime: isoDateTime,
  version: z.int(),
});
export type Tracking = z.infer<typeof Tracking>;

export const CheckInBody = z.object({ code: z.string().min(8).max(200), appointmentId: id });

// ---- Display ----
export const DisplayBoard = z.object({
  clinicName: z.string(),
  timezone: z.string(),
  serverTime: isoDateTime,
  checkInUrl: z.string().nullable(),
  checkInQr: z.string().nullable(),
  doctors: z.array(
    z.object({
      doctorId: id,
      doctorName: z.string(),
      room: z.string(),
      current: z.object({ token: z.string(), status: z.enum(['called', 'in_consultation']) }).nullable(),
      next: z.array(z.string()),
      waitingCount: z.int(),
    }),
  ),
});
export type DisplayBoard = z.infer<typeof DisplayBoard>;
export const DisplayLink = z.object({ url: z.string() });
export type DisplayLink = z.infer<typeof DisplayLink>;

// ---- Notifications ----
export const Notification = z.object({
  id,
  kind: z.enum(['near', 'next', 'called', 'estimate_changed', 'schedule_conflict', 'rescheduled', 'cancelled']),
  title: z.string(),
  body: z.string(),
  createdAt: isoDateTime,
  readAt: isoDateTime.nullable(),
});
export type Notification = z.infer<typeof Notification>;

// ---- Chatbot ----
export const ChatBody = z.object({ sessionId: id.nullable(), text: z.string().trim().min(1).max(300) });
export const ChatReply = z.object({
  sessionId: id,
  messages: z.array(z.string()),
  quickReplies: z.array(z.object({ label: z.string(), text: z.string() })),
  tone: z.enum(['normal', 'urgent', 'success', 'error']),
  /** True when the reply changed data, so the client can refresh its screens. */
  changed: z.boolean(),
});
export type ChatReply = z.infer<typeof ChatReply>;

// ---- Analytics and audit ----
export const Analytics = z.object({
  from: localDate,
  to: localDate,
  seen: z.int(),
  averageWaitMinutes: z.number().nullable(),
  medianWaitMinutes: z.number().nullable(),
  averageConsultMinutes: z.number().nullable(),
  noShowRate: z.number().nullable(),
  noShows: z.int(),
  bookedTotal: z.int(),
  walkIns: z.int(),
  daily: z.array(z.object({ date: localDate, seen: z.int(), averageWaitMinutes: z.number().nullable() })),
  peak: z.array(z.object({ weekday: z.int(), hour: z.int(), arrivals: z.number() })),
  doctors: z.array(
    z.object({
      doctorId: id,
      doctorName: z.string(),
      seen: z.int(),
      averageWaitMinutes: z.number().nullable(),
      averageConsultMinutes: z.number().nullable(),
      noShowRate: z.number().nullable(),
    }),
  ),
});
export type Analytics = z.infer<typeof Analytics>;

export const AuditEntry = z.object({
  id: z.string(),
  at: isoDateTime,
  actorName: z.string(),
  actorRole: z.string(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  fromStatus: z.string().nullable(),
  toStatus: z.string().nullable(),
  details: z.record(z.string(), z.unknown()),
});
export type AuditEntry = z.infer<typeof AuditEntry>;

/** Live messages only say what changed. Clients refetch over the authorised REST API. */
export type LiveEvent =
  | { type: 'hello'; userId: string | null }
  | { type: 'ping' }
  | { type: 'resync' }
  | { type: 'queue'; doctorId: string; version: number }
  | { type: 'appointments'; doctorId: string }
  | { type: 'settings' }
  | { type: 'notifications' };
