-- Download counts, recycle bin, marking scheme links, editor role, student messages,
-- home page notice and two-step login. Run after 20261226000000. Safe to run more than once.
BEGIN;

-- Papers
ALTER TABLE papers ADD COLUMN IF NOT EXISTS downloads INT NOT NULL DEFAULT 0;
ALTER TABLE papers ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ NULL;
ALTER TABLE papers ADD COLUMN IF NOT EXISTS scheme_for VARCHAR(64) NULL REFERENCES papers(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_papers_scheme_for ON papers(scheme_for);

-- Papers in the recycle bin must not be readable with the anon key.
DROP POLICY IF EXISTS "Public read papers" ON papers;
CREATE POLICY "Public read papers" ON papers FOR SELECT
  TO anon, authenticated USING (status = 'published' AND deleted_at IS NULL);

CREATE OR REPLACE FUNCTION count_download(p_id TEXT) RETURNS VOID
LANGUAGE sql SET search_path = public AS $$
  UPDATE papers SET downloads = downloads + 1
  WHERE id = p_id AND status = 'published' AND deleted_at IS NULL;
$$;
REVOKE ALL ON FUNCTION count_download(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION count_download(TEXT) TO service_role;

-- Accounts: editor role and two-step login
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('student', 'editor', 'admin'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret VARCHAR(64) NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_pending VARCHAR(64) NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_last_step BIGINT NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_recovery JSONB NOT NULL DEFAULT '[]'; -- SHA-256 hashes

-- Activity history
ALTER TABLE admin_audit_logs DROP CONSTRAINT IF EXISTS admin_audit_logs_action_check;
ALTER TABLE admin_audit_logs ADD CONSTRAINT admin_audit_logs_action_check CHECK (
  action IN ('CREATE', 'UPDATE', 'DELETE', 'IMPORT', 'RESTORE', 'PURGE', 'TEAM', 'STUDENT', 'NOTICE', 'SECURITY')
);

-- Student requests, problem reports and feedback. No names or emails are collected.
CREATE TABLE IF NOT EXISTS messages (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind VARCHAR(16) NOT NULL CHECK (kind IN ('request', 'report', 'feedback')),
  message VARCHAR(1000) NOT NULL DEFAULT '',
  rating SMALLINT NULL CHECK (rating BETWEEN 1 AND 5),
  paper_id VARCHAR(64) NULL REFERENCES papers(id) ON DELETE SET NULL,
  is_done BOOLEAN NOT NULL DEFAULT FALSE,
  ip_hash CHAR(64) NULL, -- only used to limit spam, cleared after a day
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages(created_at);

-- One notice for the home page
CREATE TABLE IF NOT EXISTS site_notice (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  message VARCHAR(300) NOT NULL DEFAULT '',
  ends_on DATE NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_notice ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON messages, site_notice FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON messages, site_notice TO service_role;

COMMIT;
