-- Each index serves a query that read a whole table at 100,000 visits. See docs/BACKEND_REVIEW.md.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- The clinic's latest consultations, used in estimates for a doctor with little history.
CREATE INDEX queue_entries_latest_idx ON queue_entries (finished_at DESC)
  WHERE status = 'completed' AND NOT auto_closed;
-- Visits left open on an earlier day, looked for every minute.
CREATE INDEX queue_entries_open_idx ON queue_entries (service_date)
  WHERE status IN ('waiting', 'called', 'in_consultation');
CREATE INDEX appointments_reschedule_idx ON appointments (start_at) WHERE needs_reschedule AND status = 'booked';
-- Old notifications, deleted every minute.
CREATE INDEX notifications_created_idx ON notifications (created_at);
-- Finds part of a name, email or phone number.
CREATE INDEX users_search_idx ON users USING gin (full_name gin_trgm_ops, email gin_trgm_ops, phone gin_trgm_ops);
