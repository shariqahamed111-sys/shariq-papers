-- SHARIQ PAPERS — Standard SQL Schema (MySQL 8+ / PostgreSQL 14+ compatible)
-- This is the starting schema. Run the files in supabase/migrations/ after it, in name order.
-- Note: File storage internals are intentionally excluded; `file_ref` holds an
-- opaque identifier or safe download path managed by your backend/storage layer.

-- 1. Users table (Students & Administrators)
CREATE TABLE users (
  id BIGINT PRIMARY KEY, -- Use AUTO_INCREMENT (MySQL) or GENERATED ALWAYS AS IDENTITY (PostgreSQL)
  email VARCHAR(254) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL, -- Store Argon2id or bcrypt (cost >= 12) ONLY
  role VARCHAR(16) NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'admin')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  failed_login_attempts INT NOT NULL DEFAULT 0,
  locked_until TIMESTAMP NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 2. Server-side Sessions table (store SHA-256 hash of session token, never raw token)
CREATE TABLE user_sessions (
  token_hash CHAR(64) PRIMARY KEY,
  user_id BIGINT NOT NULL,
  csrf_token CHAR(64) NOT NULL,
  ip_address VARCHAR(45) NULL,
  user_agent VARCHAR(255) NULL,
  expires_at TIMESTAMP NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX idx_sessions_user_id ON user_sessions(user_id);
CREATE INDEX idx_sessions_expires_at ON user_sessions(expires_at);

-- 3. Exam Papers metadata table
CREATE TABLE papers (
  id VARCHAR(64) PRIMARY KEY,
  title VARCHAR(160) NOT NULL,
  subject VARCHAR(80) NOT NULL,
  grade VARCHAR(4) NOT NULL CHECK (grade IN ('12', '13')),
  paper_year SMALLINT NOT NULL CHECK (paper_year >= 1980 AND paper_year <= 2100),
  paper_type VARCHAR(40) NOT NULL CHECK (
    paper_type IN ('Past Paper', 'Term Test', 'Unit Test', 'Model Paper', 'School Paper', 'Marking Scheme', 'Short Notes')
  ),
  stream VARCHAR(40) NOT NULL DEFAULT 'Common' CHECK (
    stream IN ('Physical Science', 'Biological Science', 'Commerce', 'Arts', 'Technology', 'Common')
  ),
  medium VARCHAR(20) NOT NULL DEFAULT 'English' CHECK (
    medium IN ('English', 'Sinhala', 'Tamil')
  ),
  source VARCHAR(120) NOT NULL DEFAULT 'School resource',
  status VARCHAR(16) NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published')),
  file_name VARCHAR(120) NOT NULL DEFAULT '',
  file_ref VARCHAR(512) NOT NULL DEFAULT '', -- Opaque storage ref or safe /api/papers/:id/download path
  created_by BIGINT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_papers_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX idx_papers_filters ON papers(grade, stream, subject, paper_year, paper_type);

-- 4. Admin Audit Log (tracks every admin mutation)
CREATE TABLE admin_audit_logs (
  id BIGINT PRIMARY KEY, -- Use AUTO_INCREMENT (MySQL) or GENERATED ALWAYS AS IDENTITY (PostgreSQL)
  admin_id BIGINT NOT NULL,
  action VARCHAR(20) NOT NULL CHECK (action IN ('CREATE', 'UPDATE', 'DELETE', 'IMPORT')),
  paper_id VARCHAR(64) NULL,
  ip_address VARCHAR(45) NULL,
  details VARCHAR(500) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_audit_admin FOREIGN KEY (admin_id) REFERENCES users(id) ON DELETE RESTRICT
);

CREATE INDEX idx_audit_created_at ON admin_audit_logs(created_at);
