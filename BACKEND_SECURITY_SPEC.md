# SHARIQ PAPERS — Backend & SQL Security Handover Specification

This document defines the exact REST API contract and security controls required for the **normal SQL backend** (MySQL / PostgreSQL) so the hardened frontend (`index.html`, `app.js`, `admin.html`, `admin.js`, `shared.js`) connects cleanly and securely.

> **Scope Note:** File storage architecture is intentionally left flexible for your backend implementation. The SQL `papers` table stores only `file_name` and an opaque `file_ref`, and the API returns a safe `downloadUrl` (e.g., `/api/papers/<id>/download` or an HTTPS URL).

---

## 1. REST API Contract

### Public / Student Endpoints
| Method | Path | Response / Behavior |
| :--- | :--- | :--- |
| `GET` | `/api/papers` | Returns JSON array (or `{ "papers": [...] }`) of paper objects: `{ id, title, subject, grade, year, type, medium, stream, source, fileName, downloadUrl }`. Never return internal DB columns or user emails/hashes. |
| `POST` | `/api/auth/login` | Body: `{ "email": "...", "password": "..." }`. Rate-limited. Verifies Argon2id/bcrypt hash. Sets `HttpOnly; Secure; SameSite=Strict` session cookie. Returns `{ "authenticated": true, "role": "student" \| "admin", "csrfToken": "<random-64-hex>" }`. |
| `GET` | `/api/auth/me` | Reads session cookie. Returns `{ "authenticated": true, "role": "student" \| "admin", "csrfToken": "..." }` or `401`. |
| `POST` | `/api/auth/logout` | Requires valid `X-CSRF-Token`. Deletes session row from `user_sessions` and clears cookie. |

### Admin-Only Endpoints (Require Verified Session + `role === 'admin'` + `X-CSRF-Token`)
| Method | Path | Body / Behavior |
| :--- | :--- | :--- |
| `GET` | `/api/admin/papers` | Returns every paper, drafts included, with a `status` of `draft` or `published`. The public `GET /api/papers` returns published papers only. |
| `POST` | `/api/admin/status` | Body: `{ "ids": [...], "status": "draft" \| "published" }`, up to 100 IDs. Logs `UPDATE`. |
| `POST` | `/api/account/password` | Body: `{ "currentPassword": "...", "newPassword": "..." }`. New password is 12 to 72 characters. Wrong attempts count toward the account lockout. Ends all other sessions. |
| `POST` | `/api/admin/papers` | Accepts `application/json` or `multipart/form-data` (when a PDF `file` is attached). Re-validates all fields & PDF `%PDF-` magic bytes server-side, inserts into `papers`, logs to `admin_audit_logs`. |
| `PUT` | `/api/admin/papers/:id` | Accepts `application/json` or `multipart/form-data`. Updates paper record in `papers` and logs `UPDATE` to `admin_audit_logs`. |
| `DELETE` | `/api/admin/papers/:id` | Moves the paper to the recycle bin and logs `DELETE` to `admin_audit_logs`. |
| `POST` | `/api/admin/import` | Body: `{ "papers": [...] }`. Re-validates every record against strict schema allowlists inside a SQL transaction and logs `IMPORT` to `admin_audit_logs`. |

Roles: `admin` can do everything. `editor` can list, add, edit and publish papers, read messages and mark them done, and manage their own password and two-step login. All other admin routes return `403` to editors.

| Method | Path | Who | Behavior |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/notice` | Public | Home page notice, empty after its end date (Sri Lanka time). |
| `POST` | `/api/messages` | Public | `{ kind: request \| report \| feedback, message, rating, paperId }`. 10 per hour per address, 300 per hour in total. |
| `POST` | `/api/papers/:id/download` | Public | Adds one to the download count. |
| `DELETE` | `/api/admin/papers/:id` | Admin | Moves a paper to the recycle bin. |
| `GET` | `/api/admin/bin` | Admin | Papers in the recycle bin. |
| `POST` / `DELETE` | `/api/admin/bin/:id` | Admin | Restores a paper, or deletes it and its PDF for good. |
| `GET` | `/api/admin/activity?before=` | Admin | 50 audit entries at a time. |
| `GET` / `PUT` | `/api/admin/notice` | Admin | Reads or sets the notice. |
| `GET` / `POST` | `/api/admin/users` | Admin | Lists or adds staff accounts. |
| `PUT` | `/api/admin/users/:id` | Admin | Changes role, access or password, or resets two-step login. Ends that user's sessions. Not allowed on your own account. |
| `POST` | `/api/auth/signup` | Public | `{ name, email, password, grade }`. Creates a student account and signs in. Passwords are 8 to 72 characters. 40 per hour per address, 300 per hour in total. Emails are not verified. |
| `GET` / `PUT` / `DELETE` | `/api/account` | Signed in | Own profile and saved papers. Only students can delete their account, with their password. |
| `POST` | `/api/account/password` | Signed in | Changes the own password and ends other sessions. Replaces `/api/admin/password`. |
| `PUT` / `DELETE` | `/api/account/saved/:paperId` | Signed in | Saves or removes a paper. |
| `GET` | `/api/admin/students?q=&state=&page=` | Admin | 50 students at a time. `PUT` and `DELETE` on `/api/admin/users/:id` manage them. |
| `GET` / `PUT` / `DELETE` | `/api/admin/messages/:id` | Staff, delete is admin only | Feedbacks. Lists the new ones and the latest 500 handled ones, with who handled them and when. Marks done, deletes. |
| `POST` | `/api/admin/two-step/start`, `/confirm`, `/off` | Staff | TOTP setup with 8 one-time recovery codes, stored as SHA-256 hashes. |

---

## 2. Mandatory SQL & Backend Security Controls

### A. SQL Injection Defense (Zero String Concatenation)
- **Always use parameterized queries / prepared statements** (`?` in MySQL, `$1, $2` in PostgreSQL) for every input (`email`, `title`, `subject`, `search`, `id`, etc.).
- **Dynamic `ORDER BY` Allowlist**: Parameters cannot bind column names. Never interpolate `?sort=` directly into SQL — map it via a strict allowlist:
  ```js
  const SORT_MAP = {
    newest: "paper_year DESC, created_at DESC",
    oldest: "paper_year ASC, created_at ASC",
    az: "subject ASC, title ASC"
  };
  const orderBy = SORT_MAP[req.query.sort] || SORT_MAP.newest;
  ```

### B. Password & Brute-Force Security
- Hash passwords with **Argon2id** or **bcrypt (cost ≥ 12)**. Never store plaintext, MD5, or SHA-256 hashes.
- Use **constant-time comparison** (built into Argon2/bcrypt verification).
- Return the **exact same generic error** (`401 { "error": "Invalid email or password." }`) for both unknown emails and wrong passwords to prevent account enumeration.
- Enforce **rate limiting** on `POST /api/auth/login` (e.g., max 5 failed attempts per 15 minutes per IP) plus per-account lockout via `users.failed_login_attempts` and `users.locked_until` (return `429 Too Many Requests`).

### C. Session Cookie & CSRF Protection
- Generate cryptographically random 32-byte session tokens (`crypto.randomBytes(32).toString("hex")`).
- Store **only `SHA-256(token)`** in `user_sessions.token_hash` so a database leak cannot hijack active sessions.
- Set cookie flags strictly:
  ```http
  Set-Cookie: shariq_sid=<token>; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800
  ```
- On every `POST`, `PUT`, `PATCH`, `DELETE` request, verify `req.headers["x-csrf-token"]` matches `user_sessions.csrf_token` using `crypto.timingSafeEqual`.
- Rotate/regenerate the session token on every login and expire idle/old sessions automatically.

### D. Strict Server-Side Authorization (RBAC)
- Never trust client-supplied roles or frontend checks.
- Put an `requireAdmin` middleware on **all** `/api/admin/*` routes that loads the session from `user_sessions` joined with `users`, checks `user.is_active === true && user.role === 'admin' && session.expires_at > NOW()`, and returns `401`/`403` otherwise.
- Do **not** expose `admin.html` links anywhere on the student site; optionally restrict `/admin.html` at the web server / reverse proxy layer (custom non-guessable URL path, IP allowlist, or HTTP Basic Auth layer in front of admin sign-in).

### E. Error & Output Hygiene
- Never send raw SQL errors, table names, or stack traces in HTTP responses. Log full errors server-side and return generic JSON error messages.
- Re-validate every field (`title`, `subject`, `grade`, `year`, `type`, `stream`, `medium`, `source`, `downloadUrl`) on the server — treat frontend validation strictly as UX.
- When serving PDF downloads, always set:
  ```http
  Content-Type: application/pdf
  Content-Disposition: attachment; filename="sanitized-name.pdf"
  X-Content-Type-Options: nosniff
  ```

---

## 3. Recommended HTTP Security Headers (Server / Reverse Proxy)

Add these headers at Nginx, Apache, or Express (`helmet`):

```nginx
# Applied to all routes
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "DENY" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none';" always;

# Additional headers for /admin.html and /api/admin/*
location ~ ^/(admin\.html|api/admin/) {
    add_header X-Robots-Tag "noindex, nofollow" always;
    add_header Cache-Control "no-store, no-cache, must-revalidate, private" always;
    add_header Referrer-Policy "no-referrer" always;
    # Optional: restrict admin access to known office/home IPs or VPN
    # allow <YOUR_IP>;
    # deny all;
}
```
