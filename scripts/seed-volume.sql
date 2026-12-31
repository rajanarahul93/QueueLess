-- Realistic volume for the benchmark, on top of the demo data: about 180 clinic days for 20 doctors.
-- Only ever run against the test database. See scripts/benchmark.ts.
SELECT setseed(0.42);
-- The same text always gives the same valid (version 4 style) id.
CREATE FUNCTION pg_temp.uid(name text) RETURNS uuid IMMUTABLE LANGUAGE sql AS
  $$ SELECT overlay(overlay(md5(name) PLACING '4' FROM 13) PLACING 'a' FROM 17)::uuid $$;

INSERT INTO users (id, email, role, full_name, phone, created_at)
SELECT pg_temp.uid('p' || g), 'volume' || g || '@example.test', 'patient',
  (ARRAY['Aarav','Diya','Kabir','Meera','Rohan','Anika','Vihaan','Sara','Ishaan','Tara'])[1 + g % 10] || ' ' ||
  (ARRAY['Iyer','Nair','Gupta','Reddy','Das','Khan','Bose','Shetty','Patil','Joshi','Kulkarni'])[1 + g % 11] || ' ' || g,
  '+91 90000 ' || lpad(g::text, 5, '0'), now() - interval '200 days'
FROM generate_series(1, 30000) g;

INSERT INTO users (id, email, role, full_name, phone)
SELECT pg_temp.uid('d' || g), 'volume.doctor' || g || '@example.test', 'doctor', 'Dr Volume ' || g, '+91 80 5550 0100'
FROM generate_series(1, 20) g;
-- The last doctor is new and has no history of their own.
INSERT INTO doctors SELECT pg_temp.uid('d' || g), 'General medicine', '', 'Room ' || (100 + g), 'Z' || chr(64 + g), 15, 500
FROM generate_series(1, 20) g;
INSERT INTO availability_rules (doctor_id, weekday, start_minute, end_minute)
SELECT pg_temp.uid('d' || g), w, 540, 1020 FROM generate_series(1, 20) g, generate_series(1, 7) w;

-- Past and future visits: 32 slots a day. Each slot number picks a different patient that day.
CREATE TEMP TABLE slots AS
SELECT pg_temp.uid('d' || d) AS doctor_id, day, d, s, random() AS r, random() AS r2,
  pg_temp.uid('p' || (1 + ((day - current_date) * 611 + d * 32 + s + 200000) % 30000)) AS patient_id,
  (day + time '09:00' + s * interval '15 min') AT TIME ZONE 'Asia/Kolkata' AS start_at,
  (now() AT TIME ZONE 'Asia/Kolkata')::date AS today
FROM generate_series(1, 20) d, generate_series(0, 31) s,
  LATERAL (SELECT ((now() AT TIME ZONE 'Asia/Kolkata')::date + n) AS day FROM generate_series(-180, 30) n) x
WHERE d < 20 OR day >= (now() AT TIME ZONE 'Asia/Kolkata')::date;

INSERT INTO appointments (id, doctor_id, patient_id, service_date, start_at, end_at, status, reason, created_at, updated_at)
SELECT pg_temp.uid('a' || day || '/' || d || '/' || s), doctor_id, patient_id, day, start_at, start_at + interval '15 min',
  CASE WHEN day > today THEN 'booked' WHEN r < 0.80 THEN 'completed' WHEN r < 0.89 THEN 'no_show' ELSE 'cancelled' END,
  'Follow-up', start_at - interval '3 days', start_at
FROM slots WHERE day < today OR (day > today AND r < 0.6)
ON CONFLICT DO NOTHING;

INSERT INTO queue_days (doctor_id, service_date, last_token, version)
SELECT DISTINCT doctor_id, day, 60, 100 FROM slots WHERE day <= today;

-- Seen patients: four in five came from a booking, the rest walked in.
INSERT INTO queue_entries (doctor_id, service_date, token_number, appointment_id, patient_id, patient_name, patient_phone,
  status, effective_at, order_at, checked_in_at, called_at, started_at, finished_at)
SELECT s.doctor_id, s.day, s.s + 1, a.id, a.patient_id, 'Volume Patient', '+91 90000 00000', 'completed',
  s.start_at, s.start_at, s.start_at - r2 * interval '20 min', s.start_at + r2 * interval '15 min',
  s.start_at + r2 * interval '16 min', s.start_at + r2 * interval '16 min' + (5 + r2 * 12) * interval '1 min'
FROM slots s LEFT JOIN appointments a ON a.id = pg_temp.uid('a' || s.day || '/' || s.d || '/' || s.s)
WHERE s.day < s.today AND s.r < 0.89 AND (a.status = 'completed' OR s.r >= 0.80);

-- Today, around the current time: 10 waiting and 12 expected per doctor, 8 seen (none for the new doctor).
INSERT INTO appointments (id, doctor_id, patient_id, service_date, start_at, end_at, status, created_at, updated_at)
SELECT pg_temp.uid('t' || d || '/' || s), pg_temp.uid('d' || d), pg_temp.uid('p' || (20000 + d * 40 + s)),
  (now() AT TIME ZONE 'Asia/Kolkata')::date, date_trunc('hour', now()) + s * interval '15 min',
  date_trunc('hour', now()) + (s + 1) * interval '15 min', CASE WHEN s < 10 THEN 'checked_in' ELSE 'booked' END, now(), now()
FROM generate_series(1, 20) d, generate_series(0, 21) s;
INSERT INTO queue_entries (doctor_id, service_date, token_number, appointment_id, patient_id, patient_name, patient_phone,
  status, effective_at, order_at, checked_in_at)
SELECT doctor_id, service_date, 40 + (extract(epoch FROM start_at - date_trunc('hour', now())) / 900)::int, id, patient_id,
  'Volume Patient', '+91 90000 00000', 'waiting', start_at, start_at, now() - interval '10 min'
FROM appointments WHERE status = 'checked_in' AND id IN (SELECT pg_temp.uid('t' || d || '/' || s) FROM generate_series(1, 20) d, generate_series(0, 21) s);
INSERT INTO queue_entries (doctor_id, service_date, token_number, patient_name, status, effective_at, order_at, checked_in_at,
  called_at, started_at, finished_at)
SELECT pg_temp.uid('d' || d), (now() AT TIME ZONE 'Asia/Kolkata')::date, s, 'Volume Walk-in', 'completed', t, t, t, t, t, t + interval '9 min'
FROM generate_series(1, 19) d, generate_series(1, 8) s, LATERAL (SELECT now() - s * interval '12 min' AS t) x;

INSERT INTO audit_log (at, actor_id, actor_role, action, entity_type, entity_id, from_status, to_status, details)
SELECT now() - (1000000 - g) * interval '15 sec', pg_temp.uid('p' || (1 + g % 30000)), 'patient',
  'appointment.booked', 'appointment', md5('a' || g), NULL, 'booked', '{"startAt": "2026-01-01T00:00:00.000Z"}'
FROM generate_series(1, 1000000) g;

INSERT INTO notifications (user_id, kind, title, body, dedupe_key, created_at, read_at)
SELECT pg_temp.uid('p' || (1 + g % 30000)), 'near', 'Your turn is near', '2 people are ahead of you for Dr Volume 1.',
  'near:' || g, now() - (300000 - g) * interval '50 sec', now()
FROM generate_series(1, 300000) g;

-- Sessions the benchmark can use without 1,000 password checks. The token is "volume-<n>".
INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
SELECT sha256(convert_to('volume-' || g, 'UTF8')), pg_temp.uid('p' || g), now(), now() + interval '1 day' FROM generate_series(1, 30000) g;
INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
SELECT sha256(convert_to('volume-doctor-' || g, 'UTF8')), pg_temp.uid('d' || g), now(), now() + interval '1 day' FROM generate_series(1, 20) g;
INSERT INTO idempotency_keys (scope, key, request_hash, response, created_at)
SELECT pg_temp.uid('p' || g), 'volume-' || g, 'x', '{"ok": true}', now() - g * interval '1 sec' FROM generate_series(1, 20000) g;
ANALYZE;
