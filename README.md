# SHARIQ PAPERS — A/L Exam Resource Website

A responsive front-end website for Sri Lankan G.C.E. Advanced Level students, built with HTML, CSS and vanilla JavaScript, hardened for integration with a standard SQL backend API.

## Project Structure
- `index.html`, `app.js`, `style.css` — Public student paper library (read-only; contains zero admin UI, zero admin code, and zero hardcoded credentials).
- `admin.html`, `admin.js`, `admin.css` — Isolated admin portal (server-verified sessions + CSRF protection; not linked from the student site).
- `shared.js` — Shared constants, allowlist validators, `%PDF-` magic-byte file verification, safe download URL validator, and API client.
- `schema.sql` — Standard SQL schema (`users`, `user_sessions`, `papers`, `admin_audit_logs`) for MySQL 8+ / PostgreSQL 14+.
- `BACKEND_SECURITY_SPEC.md` — API contract, SQL injection prevention, password hashing, `HttpOnly` cookie/CSRF, RBAC, and HTTP security header guide for the backend developer.
- `DEPLOYMENT_GITHUB_PAGES_SUPABASE.md` — Step-by-step guide for hosting the frontend on GitHub Pages with Supabase (PostgreSQL, RLS, Storage, and Edge Functions).

## Running Locally
1. Open the folder in VS Code and serve with a local HTTP server (e.g., Live Server) or mount behind your SQL backend server so `/api/*` endpoints share the same origin.
2. Without a connected backend, `index.html` displays read-only sample papers while `admin.html` stays locked until `/api/auth/login` and `/api/auth/me` are connected.

## Security Highlights
- **No Admin Exposure on Public Page:** Admin button, embedded admin modal, admin scripts, and admin styles are completely removed from the student page.
- **No Hardcoded Credentials or Client-Side Auth:** All plaintext demo passwords and `sessionStorage` auth flags have been removed. Authentication is enforced strictly by the SQL backend via `HttpOnly; Secure; SameSite=Strict` cookies and CSRF tokens.
- **XSS & Injection Protection:** Dynamic UI rendering uses safe DOM APIs (`createElement` / `textContent`) with zero `innerHTML`, strict download URL scheme validation, prototype-safe icon lookup (`Map`), and strict allowlist validation on JSON backup imports.
- **Content Security Policy & Upload Pre-Checks:** Strict CSP meta tags on both pages plus `%PDF-` magic-byte inspection before PDF submission.
