-- Holds only what the current conversation needs to continue. What the patient typed is never stored.
CREATE TABLE chat_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users ON DELETE CASCADE,
  state jsonb NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX chat_sessions_expiry_idx ON chat_sessions (expires_at);
