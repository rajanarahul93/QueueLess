import type { AppointmentStatus, QueueStatus, Role } from '@queueless/shared';
import type { ColumnType, Generated, Kysely } from 'kysely';

type Json<T> = ColumnType<T, string, string>;

export interface ClinicSettingsTable {
  id: Generated<number>;
  name: string;
  address: string;
  phone: string;
  emergency_number: string;
  mental_health_number: Generated<string>;
  timezone: string;
  opening_hours: string;
  parking_info: string;
  payment_info: string;
  what_to_bring: string;
  min_notice_minutes: number;
  max_days_ahead: number;
  cancel_cutoff_minutes: number;
  grace_minutes: number;
  checkin_opens_minutes: number;
  max_upcoming: number;
  display_key: Generated<string>;
}

export interface UsersTable {
  id: Generated<string>;
  email: string;
  password_hash: string | null;
  role: Role;
  full_name: string;
  phone: string | null;
  is_active: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface SessionsTable {
  token_hash: Buffer;
  user_id: string;
  created_at: Date;
  expires_at: Date;
}

export interface PasswordResetsTable {
  token_hash: Buffer;
  user_id: string;
  expires_at: Date;
  used_at: Date | null;
}

export interface RateLimitsTable {
  bucket: string;
  window_start: Date;
  hits: number;
}

export interface IdempotencyKeysTable {
  scope: string;
  key: string;
  request_hash: string;
  status_code: number | null;
  response: ColumnType<unknown, string | null, string | null>;
  created_at: Date;
}

export interface AuditLogTable {
  id: Generated<string>;
  at: Date;
  actor_id: string | null;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id: string;
  from_status: string | null;
  to_status: string | null;
  details: Json<Record<string, unknown>>;
}

export interface DoctorsTable {
  id: string;
  specialty: string;
  bio: string;
  room: string;
  token_prefix: string;
  slot_minutes: number;
  fee_inr: number;
}

export interface AvailabilityRulesTable {
  id: Generated<string>;
  doctor_id: string;
  weekday: number;
  start_minute: number;
  end_minute: number;
}

export interface ScheduleExceptionsTable {
  id: Generated<string>;
  doctor_id: string;
  kind: 'off' | 'extra';
  start_at: Date;
  end_at: Date;
  reason: string;
}

export interface AppointmentsTable {
  id: Generated<string>;
  doctor_id: string;
  patient_id: string;
  service_date: string;
  start_at: Date;
  end_at: Date;
  status: AppointmentStatus;
  reason: string;
  needs_reschedule: Generated<boolean>;
  created_at: Date;
  updated_at: Date;
}

export interface QueueDaysTable {
  doctor_id: string;
  service_date: string;
  last_token: Generated<number>;
  version: Generated<number>;
}

export interface QueueEntriesTable {
  id: Generated<string>;
  doctor_id: string;
  service_date: string;
  token_number: number;
  appointment_id: string | null;
  patient_id: string | null;
  patient_name: string;
  patient_phone: string | null;
  reason: string;
  status: QueueStatus;
  is_emergency: Generated<boolean>;
  emergency_reason: string | null;
  effective_at: Date;
  order_at: Date;
  moved_manually: Generated<boolean>;
  checked_in_at: Date;
  called_at: Date | null;
  started_at: Date | null;
  finished_at: Date | null;
  auto_closed: Generated<boolean>;
  announced_start_at: Date | null;
}

export interface NotificationsTable {
  id: Generated<string>;
  user_id: string;
  kind: string;
  title: string;
  body: string;
  dedupe_key: string;
  created_at: Date;
  read_at: Date | null;
}

export interface ChatSessionsTable {
  id: Generated<string>;
  user_id: string | null;
  state: Json<unknown>;
  expires_at: Date;
}

export interface Database {
  clinic_settings: ClinicSettingsTable;
  users: UsersTable;
  sessions: SessionsTable;
  password_resets: PasswordResetsTable;
  rate_limits: RateLimitsTable;
  idempotency_keys: IdempotencyKeysTable;
  audit_log: AuditLogTable;
  doctors: DoctorsTable;
  availability_rules: AvailabilityRulesTable;
  schedule_exceptions: ScheduleExceptionsTable;
  appointments: AppointmentsTable;
  queue_days: QueueDaysTable;
  queue_entries: QueueEntriesTable;
  notifications: NotificationsTable;
  chat_sessions: ChatSessionsTable;
}

export type Db = Kysely<Database>;
