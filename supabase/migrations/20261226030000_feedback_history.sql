-- Who handled each feedback, and when. Run after 20261226020000. Safe to run more than once.
BEGIN;

ALTER TABLE messages ADD COLUMN IF NOT EXISTS done_at TIMESTAMPTZ NULL;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS done_by BIGINT NULL REFERENCES users(id) ON DELETE SET NULL;

COMMIT;
