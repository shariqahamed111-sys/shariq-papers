# Hosting SHARIQ PAPERS on GitHub Pages + Supabase

This guide walks through deploying the **SHARIQ PAPERS** static frontend on **GitHub Pages** and connecting it to **Supabase** (PostgreSQL database + PDF Storage + Auth / Edge Functions).

---

## Architecture Overview

- **Frontend (GitHub Pages):** Serves `index.html`, `admin.html`, `style.css`, `admin.css`, `shared.js`, `app.js`, `admin.js`, and `img/*` as static files over HTTPS.
- **Database & File Storage (Supabase):**
  - **Supabase PostgreSQL:** Stores `papers`, `users`, `user_sessions`, and `admin_audit_logs` (adapted from `schema.sql`).
  - **Supabase Storage:** Stores uploaded exam PDFs in a `papers` bucket (10 MB max, `application/pdf` only).
  - **Backend API (Supabase Edge Functions or external Node/Express API):** GitHub Pages does not run server code, so your `/api/*` endpoints from `BACKEND_SECURITY_SPEC.md` run on **Supabase Edge Functions** (or a Node host like Render/Cloudflare Workers connected to Supabase).

> **Important Note on Relative Paths:** All assets in `index.html` and `admin.html` use relative paths (`./img/...`, `style.css`, `app.js`), so the site works both on a custom domain (`https://shariqpapers.com/`) and a GitHub Pages project URL (`https://<username>.github.io/<repo>/`).

---

## Step 1: Create the Supabase Project & Database Schema

1. Sign in at [supabase.com](https://supabase.com) and click **New project**.
2. Choose an organization, project name (e.g. `shariq-papers`), a strong database password, and a region close to Sri Lanka (e.g. **Singapore `ap-southeast-1`** or **Mumbai `ap-south-1`**).
3. Wait for the database to provision, then open **SQL Editor → New query**.
4. Run the PostgreSQL-ready version of `schema.sql` below (adds `GENERATED ALWAYS AS IDENTITY` for auto-incrementing IDs):

```sql
-- 1. Users table (Students & Administrators)
CREATE TABLE IF NOT EXISTS users (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email VARCHAR(254) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL, -- Argon2id or bcrypt (cost >= 12) ONLY
  role VARCHAR(16) NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'admin')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  failed_login_attempts INT NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Server-side Sessions table (store SHA-256 hash of session token, never raw token)
CREATE TABLE IF NOT EXISTS user_sessions (
  token_hash CHAR(64) PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token CHAR(64) NOT NULL,
  ip_address VARCHAR(45) NULL,
  user_agent VARCHAR(255) NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON user_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON user_sessions(expires_at);

-- 3. Exam Papers metadata table
CREATE TABLE IF NOT EXISTS papers (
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
  file_ref VARCHAR(512) NOT NULL DEFAULT '',
  created_by BIGINT NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_papers_filters
  ON papers(grade, stream, subject, paper_year, paper_type);

-- 4. Admin Audit Log
CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  action VARCHAR(20) NOT NULL CHECK (action IN ('CREATE', 'UPDATE', 'DELETE', 'IMPORT')),
  paper_id VARCHAR(64) NULL,
  ip_address VARCHAR(45) NULL,
  details VARCHAR(500) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_created_at ON admin_audit_logs(created_at);
```

### Enable Row Level Security (RLS)
Because Supabase exposes a public PostgREST API on your project URL, **enable RLS on every table** so the public `anon` key cannot read `users`, `user_sessions`, or `admin_audit_logs`, and cannot modify `papers`:

```sql
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE papers ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_audit_logs ENABLE ROW LEVEL SECURITY;

-- Public visitors can read paper metadata only (no write access via anon key)
CREATE POLICY "Public read papers"
  ON papers FOR SELECT
  TO anon, authenticated
  USING (status = 'published');
```

> Your Edge Functions / backend use the **Supabase `service_role` key** (which bypasses RLS on the server only — **never** put `service_role` in frontend JS).

### Run the Later Database Updates
Run every file in `supabase/migrations/` in the SQL Editor, in name order. They are safe to run again. If you change the schema, add a new file there and run it **before** deploying the API.

### Create Your First Admin Account
Never store a plaintext password. You can generate a standard **bcrypt (cost 12)** hash directly inside Supabase's **SQL Editor** using PostgreSQL's built-in `pgcrypto` extension:
```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;

INSERT INTO users (email, password_hash, role, is_active)
VALUES (
  'admin@yourdomain.com',
  crypt('YOUR_STRONG_PASSWORD', gen_salt('bf', 12)),
  'admin',
  TRUE
);
```

*(Alternatively, if you prefer to generate the hash locally in Node without installing dependencies into this repo:)*
```powershell
npx -p bcryptjs node -e "const bcrypt=require('bcryptjs'); console.log(bcrypt.hashSync('YOUR_STRONG_PASSWORD', 12));"
```

---

## Step 2: Set Up Supabase Storage for PDFs

1. In Supabase Dashboard, go to **Storage → New bucket**.
2. Name it **`papers`**.
3. Configure:
   - **Public bucket:** Enable if students can download PDFs without signing in (or keep **Private** and have your backend issue short-lived signed URLs via `storage.from('papers').createSignedUrl(path, 60)`).
   - **File size limit:** `10 MB` (`10485760` bytes — matches `MAX_PDF_BYTES` in `shared.js`).
   - **Allowed MIME types:** `application/pdf`.
4. Ensure your backend verifies the `%PDF-` magic bytes (`0x25 0x50 0x44 0x46 0x2D`) before uploading to `papers/<paper-id>.pdf`, and stores `file_ref` in the `papers` table.

---

## Step 3: Connect the Backend API to GitHub Pages

Currently, `shared.js` calls relative paths (`/api/papers`, `/api/auth/login`, `/api/auth/me`, `/api/auth/logout`, `/api/admin/papers`, `/api/admin/import`).

### Recommended: Supabase Edge Functions (or Node/Express API)
1. Deploy your API routes (matching `BACKEND_SECURITY_SPEC.md`) to **Supabase Edge Functions** (`https://<project-ref>.supabase.co/functions/v1/api/...`) or a Node host (e.g. Render / Railway / Fly.io) connected to your Supabase Postgres `DATABASE_URL`.
2. In `shared.js`, prefix `apiFetch` URLs with your API base URL when hosted on GitHub Pages:
   ```js
   const API_BASE = "https://<project-ref>.supabase.co/functions/v1"; // or your API domain
   ```
   And pass `API_BASE + url` inside `apiFetch` (keeping `credentials: "include"` if using cookies).
3. **Update Content Security Policy (CSP):**
   In both `index.html` and `admin.html`, update `connect-src 'self'` in `<meta http-equiv="Content-Security-Policy" ...>` to include your API origin (and Supabase Storage URL if downloading directly):
   ```html
   connect-src 'self' https://<project-ref>.supabase.co;
   ```
4. **CORS & Cookies (Cross-Origin vs Same-Origin):**
   - If GitHub Pages (`https://<user>.github.io`) calls a different origin (`https://<project-ref>.supabase.co`), your API must return:
     ```http
     Access-Control-Allow-Origin: https://<user>.github.io
     Access-Control-Allow-Credentials: true
     Access-Control-Allow-Headers: Content-Type, X-CSRF-Token
     Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS
     ```
     And session cookies must use `SameSite=None; Secure; HttpOnly` (browsers block `SameSite=Strict` cookies on cross-origin requests).
   - **Pro Tip (Same-Origin Custom Domain):** Put **Cloudflare** in front of a custom domain (e.g. `shariqpapers.com` → GitHub Pages, and `shariqpapers.com/api/*` → routed via Cloudflare Worker/Rules to your API). That keeps everything same-origin so `SameSite=Strict` cookies and `connect-src 'self'` work out of the box.

---

## Step 4: Deploy Frontend to GitHub Pages

1. Initialize Git in the project folder and push to GitHub:
   ```bash
   git init
   git add .
   git commit -m "Deploy SHARIQ PAPERS frontend"
   git branch -M main
   git remote add origin https://github.com/<your-username>/shariq-papers-website.git
   git push -u origin main
   ```
   > **Check:** Never commit `.env` files, `service_role` keys, or database passwords.
2. On GitHub, open your repository → **Settings → Pages**.
3. Under **Build and deployment**:
   - **Source:** `Deploy from a branch`
   - **Branch:** `main` / `/ (root)`
   - Click **Save**.
4. Wait ~1–2 minutes for the GitHub Pages workflow to finish. Your live site will be available at:
   - `https://<your-username>.github.io/shariq-papers-website/`
   - Admin portal: `https://<your-username>.github.io/shariq-papers-website/admin.html`

*(Optional)* To use a custom domain, add a `CNAME` file in the repo root containing `yourdomain.com` and configure your DNS `CNAME` / `A` records to GitHub Pages.

---

## Step 5: Post-Deployment Verification Checklist

1. **Assets & Console:** Open the live GitHub Pages URL and check DevTools Console — confirm zero CSP errors and that `./img/shariq-papers-logo.webp` and `./img/shariq-papers-icon.webp` load with `200 OK`.
2. **Public Library:** Verify `GET /api/papers` returns papers from Supabase and the `(sample library)` label disappears.
3. **Admin Auth:** Open `admin.html`, confirm unauthenticated `POST /api/admin/papers` returns `401`, then sign in with the admin account you inserted into `users`.
4. **PDF Upload & Download:** Upload a test PDF (< 10 MB, valid `%PDF-` header), confirm it appears in Supabase Storage (`papers` bucket) and `papers` table, and test downloading it from `index.html`.
5. **Audit Trail:** Confirm `CREATE` / `UPDATE` / `DELETE` actions are recorded in `admin_audit_logs`.
