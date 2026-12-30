CREATE TABLE doctors (
  id uuid PRIMARY KEY REFERENCES users,
  specialty text NOT NULL,
  bio text NOT NULL DEFAULT '',
  room text NOT NULL,
  token_prefix text NOT NULL UNIQUE CHECK (token_prefix ~ '^[A-Z]{1,2}$'),
  slot_minutes int NOT NULL CHECK (slot_minutes BETWEEN 5 AND 120),
  fee_inr int NOT NULL CHECK (fee_inr >= 0)
);

-- Weekly hours in clinic-local minutes after midnight, because "9 am" is a wall-clock rule, not an instant.
CREATE TABLE availability_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES doctors ON DELETE CASCADE,
  weekday int NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_minute int NOT NULL CHECK (start_minute >= 0),
  end_minute int NOT NULL CHECK (end_minute <= 1440),
  CHECK (start_minute < end_minute),
  CONSTRAINT availability_no_overlap
    EXCLUDE USING gist (doctor_id WITH =, weekday WITH =, int4range(start_minute, end_minute) WITH &&)
);

-- One-off changes: breaks and leave ('off') or additional hours ('extra').
CREATE TABLE schedule_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES doctors ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('off', 'extra')),
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  reason text NOT NULL DEFAULT '',
  CHECK (start_at < end_at)
);
CREATE INDEX schedule_exceptions_doctor_idx ON schedule_exceptions (doctor_id, end_at);

CREATE TABLE appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES doctors,
  patient_id uuid NOT NULL REFERENCES users,
  service_date date NOT NULL,
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  status text NOT NULL CHECK (status IN ('booked', 'checked_in', 'completed', 'cancelled', 'no_show')),
  reason text NOT NULL DEFAULT '',
  needs_reschedule boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CHECK (start_at < end_at),
  -- The database itself refuses a double booking, whatever the application does.
  CONSTRAINT appointments_doctor_no_overlap
    EXCLUDE USING gist (doctor_id WITH =, tstzrange(start_at, end_at) WITH &&)
    WHERE (status IN ('booked', 'checked_in', 'completed')),
  CONSTRAINT appointments_patient_no_overlap
    EXCLUDE USING gist (patient_id WITH =, tstzrange(start_at, end_at) WITH &&)
    WHERE (status IN ('booked', 'checked_in'))
);
CREATE UNIQUE INDEX appointments_one_per_doctor_day ON appointments (patient_id, doctor_id, service_date)
  WHERE status IN ('booked', 'checked_in');
CREATE INDEX appointments_doctor_day_idx ON appointments (doctor_id, service_date);
CREATE INDEX appointments_patient_idx ON appointments (patient_id, start_at DESC);
CREATE INDEX appointments_open_idx ON appointments (service_date) WHERE status = 'booked';
