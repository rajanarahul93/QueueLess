CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE clinic_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  name text NOT NULL,
  address text NOT NULL,
  phone text NOT NULL,
  emergency_number text NOT NULL,
  timezone text NOT NULL,
  opening_hours text NOT NULL,
  parking_info text NOT NULL,
  payment_info text NOT NULL,
  what_to_bring text NOT NULL,
  min_notice_minutes int NOT NULL CHECK (min_notice_minutes >= 0),
  max_days_ahead int NOT NULL CHECK (max_days_ahead > 0),
  cancel_cutoff_minutes int NOT NULL CHECK (cancel_cutoff_minutes >= 0),
  grace_minutes int NOT NULL CHECK (grace_minutes >= 0),
  checkin_opens_minutes int NOT NULL CHECK (checkin_opens_minutes > 0),
  max_upcoming int NOT NULL CHECK (max_upcoming > 0),
  display_key uuid NOT NULL DEFAULT gen_random_uuid()
);

INSERT INTO clinic_settings VALUES (
  1, 'Asha Family Clinic', '14 Lakeview Road, Indiranagar, Bengaluru 560038', '+91 80 5550 0142', '112',
  'Asia/Kolkata', 'Monday to Saturday, 9:00 am to 6:00 pm. Sunday, 10:00 am to 1:00 pm.',
  'Free two-wheeler parking at the entrance. Car parking is available on Lakeview Road.',
  'Pay at reception by cash, card or UPI after your visit. This app does not take payments.',
  'Bring a photo ID, any previous prescriptions and recent test reports.',
  30, 30, 60, 10, 60, 3
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text,
  role text NOT NULL CHECK (role IN ('patient', 'receptionist', 'doctor', 'admin')),
  full_name text NOT NULL,
  phone text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX users_role_name_idx ON users (role, full_name);

-- Only hashes of session and reset tokens are stored, so a database leak does not expose live sessions.
CREATE TABLE sessions (
  token_hash bytea PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expiry_idx ON sessions (expires_at);

CREATE TABLE password_resets (
  token_hash bytea PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE INDEX password_resets_user_idx ON password_resets (user_id);

CREATE TABLE rate_limits (
  bucket text NOT NULL,
  window_start timestamptz NOT NULL,
  hits int NOT NULL,
  PRIMARY KEY (bucket, window_start)
);

CREATE TABLE idempotency_keys (
  scope text NOT NULL,
  key text NOT NULL,
  request_hash text NOT NULL,
  status_code int,
  response jsonb,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (scope, key)
);
CREATE INDEX idempotency_created_idx ON idempotency_keys (created_at);

CREATE TABLE audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL,
  actor_id uuid REFERENCES users,
  actor_role text NOT NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  from_status text,
  to_status text,
  details jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX audit_entity_idx ON audit_log (entity_type, entity_id);

CREATE FUNCTION reject_audit_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END $$;
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION reject_audit_change();
