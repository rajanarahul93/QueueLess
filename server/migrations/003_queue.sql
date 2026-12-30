-- One row per doctor per clinic day. Locking it serialises every change to that queue.
CREATE TABLE queue_days (
  doctor_id uuid NOT NULL REFERENCES doctors,
  service_date date NOT NULL,
  last_token int NOT NULL DEFAULT 0,
  version int NOT NULL DEFAULT 0,
  PRIMARY KEY (doctor_id, service_date)
);

CREATE TABLE queue_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL,
  service_date date NOT NULL,
  token_number int NOT NULL,
  appointment_id uuid UNIQUE REFERENCES appointments,
  patient_id uuid REFERENCES users,
  patient_name text NOT NULL,
  patient_phone text,
  reason text NOT NULL DEFAULT '',
  status text NOT NULL CHECK (status IN ('waiting', 'called', 'in_consultation', 'completed', 'no_show', 'left')),
  is_emergency boolean NOT NULL DEFAULT false,
  emergency_reason text,
  effective_at timestamptz NOT NULL,
  order_at timestamptz NOT NULL,
  moved_manually boolean NOT NULL DEFAULT false,
  checked_in_at timestamptz NOT NULL,
  called_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  auto_closed boolean NOT NULL DEFAULT false,
  announced_start_at timestamptz,
  FOREIGN KEY (doctor_id, service_date) REFERENCES queue_days,
  CONSTRAINT queue_token_unique UNIQUE (doctor_id, service_date, token_number),
  CHECK (NOT is_emergency OR emergency_reason IS NOT NULL),
  CHECK (status NOT IN ('called', 'in_consultation') OR called_at IS NOT NULL),
  CHECK (status <> 'in_consultation' OR started_at IS NOT NULL),
  CHECK (status <> 'completed' OR (started_at IS NOT NULL AND finished_at >= started_at))
);
-- A doctor can have only one patient called or in the room.
CREATE UNIQUE INDEX queue_one_active ON queue_entries (doctor_id, service_date)
  WHERE status IN ('called', 'in_consultation');
CREATE INDEX queue_entries_patient_idx ON queue_entries (patient_id, service_date) WHERE patient_id IS NOT NULL;
-- Recent consultation lengths for the wait-time engine.
CREATE INDEX queue_entries_finished_idx ON queue_entries (doctor_id, finished_at DESC)
  WHERE status = 'completed' AND NOT auto_closed;
CREATE INDEX queue_entries_day_idx ON queue_entries (service_date);
