-- Student accounts, saved papers and student management. Run after 20261226010000.
-- Safe to run more than once.
BEGIN;

ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name VARCHAR(60) NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS grade VARCHAR(4) NULL;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_grade_check;
ALTER TABLE users ADD CONSTRAINT users_grade_check CHECK (grade IN ('12', '13'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS signup_ip_hash CHAR(64) NULL; -- only used to limit fake accounts, cleared after a day
CREATE INDEX IF NOT EXISTS idx_users_role_created ON users(role, created_at);

CREATE TABLE IF NOT EXISTS saved_papers (
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  paper_id VARCHAR(64) NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, paper_id)
);
ALTER TABLE saved_papers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON saved_papers FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON saved_papers TO service_role;

ALTER TABLE admin_audit_logs DROP CONSTRAINT IF EXISTS admin_audit_logs_action_check;
ALTER TABLE admin_audit_logs ADD CONSTRAINT admin_audit_logs_action_check CHECK (
  action IN ('CREATE', 'UPDATE', 'DELETE', 'IMPORT', 'RESTORE', 'PURGE', 'TEAM', 'STUDENT', 'NOTICE', 'SECURITY')
);

COMMIT;
