import { createClient } from "npm:@supabase/supabase-js@2";
import bcrypt from "npm:bcryptjs@3";
import qrcode from "npm:qrcode-generator@1";

const SITE = "https://shariqahamed111-sys.github.io"; // no path, no trailing slash
// Addresses allowed to call this API. The local ones are for testing with VS Code Live Server.
const ORIGINS = [SITE, "http://localhost:5500", "http://127.0.0.1:5500"];
const URL_BASE = Deno.env.get("SUPABASE_URL")!;
const KEY = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default ??
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(URL_BASE, KEY, { auth: { persistSession: false } });
const bucket = db.storage.from("papers");
const FILES = `${URL_BASE}/storage/v1/object/public/papers/`;
const MAX_PDF = 10 * 1024 * 1024;
const DUMMY_HASH = bcrypt.hashSync("unused", 4).replace("$04$", "$12$");

const TYPES = ["Past Paper", "Term Test", "Unit Test", "Model Paper", "School Paper", "Marking Scheme", "Short Notes"];
const STREAMS = ["Physical Science", "Biological Science", "Commerce", "Arts", "Technology", "Common"];
const MEDIUMS = ["English", "Sinhala", "Tamil"];
const STATUSES = ["draft", "published"];
const STAFF = ["admin", "editor"];
const KINDS = ["request", "report", "feedback"];
const MIN_PASSWORD = 12; // staff
const MIN_STUDENT_PASSWORD = 8;
const minPassword = (role: string) => STAFF.includes(role) ? MIN_PASSWORD : MIN_STUDENT_PASSWORD;
const HOUR = 3600_000;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Vary": "Origin",
      "Access-Control-Allow-Origin": SITE,
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Headers": "content-type, x-csrf-token, x-requested-with",
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    },
  });

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha256 = async (s: string) =>
  hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))));

// deno-lint-ignore no-explicit-any
async function run(query: PromiseLike<{ data: any; error: any }>) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

// deno-lint-ignore no-explicit-any
function toRow(p: any) {
  const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
  const row = {
    title: text(p?.title, 160),
    subject: text(p?.subject, 80),
    grade: text(p?.grade, 4),
    paper_year: Number(p?.year),
    paper_type: text(p?.type, 40),
    stream: text(p?.stream || "Common", 40),
    medium: text(p?.medium || "English", 20),
    source: text(p?.source, 120) || "School resource",
  };
  const ok = row.title && row.subject && ["12", "13"].includes(row.grade) &&
    Number.isInteger(row.paper_year) && row.paper_year >= 1980 &&
    row.paper_year <= new Date().getFullYear() + 1 && TYPES.includes(row.paper_type) &&
    STREAMS.includes(row.stream) && MEDIUMS.includes(row.medium);
  if (!ok) throw new HttpError(400, "Invalid paper details.");
  const link = row.paper_type === "Marking Scheme" && p.schemeFor ? String(p.schemeFor) : null;
  if (link && !ID.test(link)) throw new HttpError(400, "Invalid linked paper.");
  const full = { ...row, scheme_for: link };
  if (p.status === undefined) return full; // new papers default to published, edits keep their status
  if (!STATUSES.includes(p.status)) throw new HttpError(400, "Invalid status.");
  return { ...full, status: p.status as string };
}

// deno-lint-ignore no-explicit-any
const toPaper = (r: any) => ({
  id: r.id, title: r.title, subject: r.subject, grade: r.grade, year: String(r.paper_year),
  type: r.paper_type, stream: r.stream, medium: r.medium, source: r.source, fileName: r.file_name,
  schemeFor: r.scheme_for ?? "",
  downloadUrl: !r.file_ref ? "" : r.file_ref.startsWith("https://") ? r.file_ref
    : `${FILES}${r.file_ref}?download=${encodeURIComponent(r.file_name || "paper.pdf")}`,
});

async function listPapers(view: "public" | "admin" | "bin") {
  const all = [];
  for (let from = 0; ; from += 1000) {
    let query = db.from("papers").select("*");
    query = view === "bin" ? query.not("deleted_at", "is", null) : query.is("deleted_at", null);
    if (view === "public") query = query.eq("status", "published");
    const sort = { public: "paper_year", admin: "created_at", bin: "deleted_at" }[view];
    const rows = await run(query.order(sort, { ascending: false })
      .order("id").range(from, from + 999));
    // deno-lint-ignore no-explicit-any
    all.push(...rows.map((r: any) => view === "public" ? toPaper(r) : {
      ...toPaper(r), status: r.status, downloads: r.downloads, deletedAt: r.deleted_at,
    }));
    if (rows.length < 1000) return all;
  }
}

// 5 wrong passwords or codes lock the account for 15 minutes.
// deno-lint-ignore no-explicit-any
async function countFailure(user: any) {
  const fails = user.failed_login_attempts + 1;
  await run(db.from("users").update({
    failed_login_attempts: fails >= 5 ? 0 : fails,
    locked_until: fails >= 5 ? new Date(Date.now() + HOUR / 4).toISOString() : null,
  }).eq("id", user.id));
}

// deno-lint-ignore no-explicit-any
async function checkPassword(user: any, password: string) {
  if (user?.locked_until && new Date(user.locked_until) > new Date()) {
    throw new HttpError(429, "Too many attempts. Try again in 15 minutes.");
  }
  const match = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
  if (user && user.is_active && match) return true;
  if (user) await countFailure(user);
  return false;
}

function checkNewPassword(value: unknown, min = MIN_PASSWORD) {
  const next = String(value ?? "");
  // bcrypt ignores everything after 72 bytes, so longer passwords are refused.
  if (next.length < min || new TextEncoder().encode(next).length > 72) {
    throw new HttpError(400, `Use ${min} to 72 characters for the new password.`);
  }
  return next;
}

/* ---------- Two-step login: 6-digit codes from an authenticator app (RFC 6238) ---------- */

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const newSecret = () =>
  [...crypto.getRandomValues(new Uint8Array(32))].map((b) => BASE32[b % 32]).join("");

async function totp(secret: string, step: number) {
  const bits = [...secret].map((c) => BASE32.indexOf(c).toString(2).padStart(5, "0")).join("");
  const bytes = new Uint8Array(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const key = await crypto.subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const counter = new DataView(new ArrayBuffer(8));
  counter.setBigUint64(0, BigInt(step));
  const mac = new DataView(await crypto.subtle.sign("HMAC", key, counter.buffer));
  const number = mac.getUint32(mac.getUint8(19) & 15) & 0x7fffffff;
  return String(number % 1_000_000).padStart(6, "0");
}

// Returns the 30-second step a code belongs to, or 0. One step either way allows for slow clocks.
async function findStep(secret: string, code: string, after = 0) {
  const now = Math.floor(Date.now() / 30_000);
  for (const step of [now - 1, now, now + 1]) {
    if (step > after && await totp(secret, step) === code) return step;
  }
  return 0;
}

const cleanCode = (value: unknown) => String(value ?? "").toLowerCase().replace(/[\s-]/g, "");

// Accepts an app code or a recovery code. Each works once.
// deno-lint-ignore no-explicit-any
async function useCode(user: any, value: unknown) {
  const code = cleanCode(value);
  if (/^\d{6}$/.test(code)) {
    const step = await findStep(user.totp_secret, code, Number(user.totp_last_step));
    if (!step) return false;
    const rows = await run(db.from("users").update({ totp_last_step: step })
      .eq("id", user.id).lt("totp_last_step", step).select("id"));
    return rows.length === 1;
  }
  const hash = await sha256(code);
  if (!/^[0-9a-f]{10}$/.test(code) || !user.totp_recovery.includes(hash)) return false;
  await run(db.from("users")
    .update({ totp_recovery: user.totp_recovery.filter((h: string) => h !== hash) }).eq("id", user.id));
  return true;
}

const TWO_STEP_OFF = { totp_secret: null, totp_pending: null, totp_recovery: [] };

async function login(req: Request) {
  const body = await req.json().catch(() => ({}));
  const email = String(body?.email ?? "").trim();
  const password = String(body?.password ?? "");
  const find = (value: string) => run(db.from("users").select("*").eq("email", value).maybeSingle());
  const user = await find(email) ?? await find(email.toLowerCase());
  if (!await checkPassword(user, password)) throw new HttpError(401, "Invalid email or password.");
  if (user.totp_secret) {
    if (!body?.code) return json({ authenticated: false, needCode: true });
    if (!await useCode(user, body.code)) {
      await countFailure(user);
      return json({ error: "That code is wrong or already used.", needCode: true }, 401);
    }
  }
  return await startSession(user);
}

// deno-lint-ignore no-explicit-any
async function startSession(user: any) {
  await run(db.from("users").update({
    failed_login_attempts: 0, locked_until: null, last_login_at: new Date().toISOString(),
  }).eq("id", user.id));
  await run(db.from("user_sessions").delete().lt("expires_at", new Date().toISOString()));
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const token_hash = await sha256(token);
  await run(db.from("user_sessions").insert({
    token_hash, csrf_token: token_hash, user_id: user.id,
    expires_at: new Date(Date.now() + 8 * 3600_000).toISOString(),
  }));
  // The site sends this value back in the X-CSRF-Token header; it is the session token.
  return json({
    authenticated: true, role: user.role, csrfToken: token, twoStep: Boolean(user.totp_secret),
    name: user.display_name,
  });
}

/* ---------- Student accounts ---------- */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// deno-lint-ignore no-explicit-any
function readProfile(body: any) {
  const display_name = String(body?.name ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  const grade = String(body?.grade ?? "") || null;
  if (display_name.length < 2) throw new HttpError(400, "Enter your name.");
  if (grade && !["12", "13"].includes(grade)) throw new HttpError(400, "Choose Grade 12 or 13.");
  return { display_name, grade };
}

async function signup(req: Request) {
  const body = await req.json().catch(() => ({}));
  if (body?.website) throw new HttpError(400, "Could not create the account."); // hidden field that only bots fill in
  const profile = readProfile(body);
  const email = String(body?.email ?? "").trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) throw new HttpError(400, "Enter a valid email.");
  const password = checkNewPassword(body?.password, MIN_STUDENT_PASSWORD);

  const signup_ip_hash = await hashIp(req);
  // A class can sign up together from one school connection.
  if (await countRecent("users", "signup_ip_hash", signup_ip_hash) >= 40 || await countRecent("users") >= 300) {
    throw new HttpError(429, "Too many new accounts right now. Please try again in an hour.");
  }
  await run(db.from("users").update({ signup_ip_hash: null })
    .lt("created_at", new Date(Date.now() - 24 * HOUR).toISOString()).not("signup_ip_hash", "is", null));
  const { error } = await db.from("users").insert({
    ...profile, email, signup_ip_hash, role: "student", password_hash: await bcrypt.hash(password, 12),
  });
  if (error?.code === "23505") throw new HttpError(409, "An account with this email already exists. Sign in instead.");
  if (error) throw error;
  return await startSession(await run(db.from("users").select("*").eq("email", email).single()));
}

/* ---------- Public: student messages and the home page notice ---------- */

async function hashIp(req: Request) {
  const ip = req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "";
  return await sha256(KEY + ip.trim());
}

// Rows added in the last hour, in total or from one address.
async function countRecent(table: string, column?: string, ipHash?: string) {
  let query = db.from(table).select("id", { count: "exact", head: true })
    .gte("created_at", new Date(Date.now() - HOUR).toISOString());
  if (column) query = query.eq(column, ipHash!);
  const { count, error } = await query;
  if (error) throw error;
  return count ?? 0;
}

async function addMessage(req: Request) {
  const body = await req.json().catch(() => ({}));
  if (body?.website) return { ok: true }; // hidden field that only bots fill in
  const kind = String(body?.kind ?? "");
  const message = String(body?.message ?? "").trim().slice(0, 1000);
  const rating = kind === "feedback" ? Number(body?.rating) : null;
  const paper_id = kind === "report" ? String(body?.paperId ?? "") : null;
  if (!KINDS.includes(kind)) throw new HttpError(400, "Invalid message.");
  if (rating !== null && !(Number.isInteger(rating) && rating >= 1 && rating <= 5)) {
    throw new HttpError(400, "Choose a rating from 1 to 5.");
  }
  if (kind !== "feedback" && message.length < 3) throw new HttpError(400, "Write a short message.");
  if (paper_id !== null && !ID.test(paper_id)) throw new HttpError(400, "Invalid paper.");

  const ip_hash = await hashIp(req);
  // Whole schools can share one address, so the limit per address is not too strict.
  if (await countRecent("messages", "ip_hash", ip_hash) >= 10 || await countRecent("messages") >= 300) {
    throw new HttpError(429, "Too many messages right now. Please try again in an hour.");
  }
  await run(db.from("messages").update({ ip_hash: null })
    .lt("created_at", new Date(Date.now() - 24 * HOUR).toISOString()).not("ip_hash", "is", null));
  await run(db.from("messages").insert({ kind, message, rating, paper_id, ip_hash }));
  return { ok: true };
}

const getNotice = async () =>
  await run(db.from("site_notice").select("message, ends_on").eq("id", 1).maybeSingle()) ??
    { message: "", ends_on: null };

async function publicNotice() {
  const notice = await getNotice();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date());
  return { message: notice.ends_on && notice.ends_on < today ? "" : notice.message };
}

async function emailsOf(ids: (number | null)[]): Promise<Map<number | null, string>> {
  const unique = [...new Set(ids.filter((id) => id !== null))];
  const people = unique.length ? await run(db.from("users").select("id, email").in("id", unique)) : [];
  // deno-lint-ignore no-explicit-any
  return new Map(people.map((u: any) => [u.id, u.email]));
}

async function getSession(req: Request) {
  const token = req.headers.get("x-csrf-token") ?? "";
  if (!/^[0-9a-f]{64}$/.test(token)) throw new HttpError(401, "Please sign in.");
  const s = await run(db.from("user_sessions")
    .select("token_hash, expires_at, users(id, email, role, is_active, display_name)")
    .eq("token_hash", await sha256(token)).maybeSingle());
  if (!s || !s.users?.is_active || new Date(s.expires_at) <= new Date()) {
    throw new HttpError(401, "Please sign in.");
  }
  return { token, hash: s.token_hash, user: s.users };
}

async function readPaper(req: Request) {
  if (!(req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    return { row: toRow(await req.json().catch(() => null)), file: null };
  }
  const form = await req.formData();
  const row = toRow(Object.fromEntries(form));
  const file = form.get("file");
  if (!(file instanceof File)) return { row, file: null };
  const head = new TextDecoder().decode(await file.slice(0, 5).arrayBuffer());
  if (file.size > MAX_PDF || head !== "%PDF-") throw new HttpError(400, "Upload a real PDF under 10 MB.");
  return { row, file };
}

async function upload(file: File) {
  const file_ref = `${crypto.randomUUID()}.pdf`;
  await run(bucket.upload(file_ref, file, { contentType: "application/pdf" }));
  return { file_ref, file_name: file.name.slice(-120) };
}
const removeFile = async (ref: string) => {
  if (ref && !ref.startsWith("https://")) await bucket.remove([ref]);
};

async function handle(req: Request) {
  const path = new URL(req.url).pathname.replace(/^(\/functions\/v1)?\/api/, "");
  const route = `${req.method} ${path}`;

  if (route === "GET /papers") return json(await listPapers("public"));
  if (route === "GET /notice") return json(await publicNotice());
  if (route === "POST /messages") return json(await addMessage(req), 201);
  if (route === "POST /auth/login") return await login(req);
  if (route === "POST /auth/signup") return await signup(req);
  const counted = route.match(/^POST \/papers\/([A-Za-z0-9_-]{1,64})\/download$/)?.[1];
  if (counted) {
    await run(db.rpc("count_download", { p_id: counted }));
    return json({ ok: true });
  }

  const session = await getSession(req);
  if (route === "GET /auth/me") {
    return json({
      authenticated: true, role: session.user.role, csrfToken: session.token, name: session.user.display_name,
    });
  }
  if (route === "POST /auth/logout") {
    await run(db.from("user_sessions").delete().eq("token_hash", session.hash));
    return json({ ok: true });
  }

  const me = () => run(db.from("users").select("*").eq("id", session.user.id).single());
  const endSessions = (userId: number) =>
    run(db.from("user_sessions").delete().eq("user_id", userId).neq("token_hash", session.hash));

  // Your own account, for every role.
  if (route === "POST /account/password") {
    const body = await req.json().catch(() => ({}));
    const next = checkNewPassword(body?.newPassword, minPassword(session.user.role));
    const user = await me();
    if (!await checkPassword(user, String(body?.currentPassword ?? ""))) {
      throw new HttpError(400, "Current password is wrong.");
    }
    await run(db.from("users").update({
      password_hash: await bcrypt.hash(next, 12),
      failed_login_attempts: 0,
      locked_until: null,
      updated_at: new Date().toISOString(),
    }).eq("id", user.id));
    await endSessions(user.id);
    if (STAFF.includes(user.role)) {
      await run(db.from("admin_audit_logs").insert({
        admin_id: user.id, action: "SECURITY", details: "Changed own password",
      }));
    }
    return json({ ok: true });
  }
  if (route === "GET /account") {
    const user = await me();
    const saved = await run(db.from("saved_papers").select("paper_id").eq("user_id", user.id)
      .order("created_at", { ascending: false }).limit(1000));
    return json({
      name: user.display_name, email: user.email, grade: user.grade ?? "",
      // deno-lint-ignore no-explicit-any
      saved: saved.map((s: any) => s.paper_id),
    });
  }
  if (route === "PUT /account") {
    const profile = readProfile(await req.json().catch(() => ({})));
    await run(db.from("users").update({ ...profile, updated_at: new Date().toISOString() }).eq("id", session.user.id));
    return json({ ok: true });
  }
  if (route === "DELETE /account") {
    // Staff accounts stay, because the activity history points to them.
    if (session.user.role !== "student") throw new HttpError(403, "Ask an admin to remove a staff account.");
    const body = await req.json().catch(() => ({}));
    if (!await checkPassword(await me(), String(body?.password ?? ""))) throw new HttpError(400, "Password is wrong.");
    await run(db.from("users").delete().eq("id", session.user.id));
    return json({ ok: true });
  }
  const savedId = path.match(/^\/account\/saved\/([A-Za-z0-9_-]{1,64})$/)?.[1];
  if (savedId && req.method === "PUT") {
    const { count, error } = await db.from("saved_papers").select("paper_id", { count: "exact", head: true })
      .eq("user_id", session.user.id);
    if (error) throw error;
    if ((count ?? 0) >= 1000) throw new HttpError(400, "You can save up to 1000 papers.");
    await run(db.from("saved_papers").upsert({ user_id: session.user.id, paper_id: savedId }));
    return json({ ok: true });
  }
  if (savedId && req.method === "DELETE") {
    await run(db.from("saved_papers").delete().eq("user_id", session.user.id).eq("paper_id", savedId));
    return json({ ok: true });
  }

  // Everything below is for staff. Editors can add and edit papers and answer messages;
  // adminOnly() guards the rest.
  if (!STAFF.includes(session.user.role)) throw new HttpError(403, "Access denied.");
  const adminOnly = () => {
    if (session.user.role !== "admin") throw new HttpError(403, "Only an admin can do this.");
  };
  const audit = (action: string, paper_id: string | null, details = "") =>
    run(db.from("admin_audit_logs").insert({
      admin_id: session.user.id, action, paper_id, details: details.slice(0, 500),
    }));

  if (route === "GET /admin/papers") return json(await listPapers("admin"));
  if (route === "GET /admin/bin") {
    adminOnly();
    return json(await listPapers("bin"));
  }

  if (route === "POST /admin/two-step/start") {
    const body = await req.json().catch(() => ({}));
    const user = await me();
    if (!await checkPassword(user, String(body?.password ?? ""))) throw new HttpError(400, "Password is wrong.");
    if (user.totp_secret) throw new HttpError(400, "Two-step login is already on.");
    const secret = newSecret();
    await run(db.from("users").update({ totp_pending: secret }).eq("id", user.id));
    const label = encodeURIComponent(`SHARIQ PAPERS:${user.email}`);
    const uri = `otpauth://totp/${label}?secret=${secret}&issuer=SHARIQ%20PAPERS`;
    const qr = qrcode(0, "M");
    qr.addData(uri);
    qr.make();
    const size = qr.getModuleCount();
    const rows = Array.from({ length: size }, (_, y) =>
      Array.from({ length: size }, (_, x) => qr.isDark(y, x) ? "1" : "0").join(""));
    return json({ secret, uri, qr: rows });
  }

  if (route === "POST /admin/two-step/confirm") {
    const body = await req.json().catch(() => ({}));
    const user = await me();
    if (!user.totp_pending) throw new HttpError(400, "Start the setup again.");
    const step = await findStep(user.totp_pending, cleanCode(body?.code));
    if (!step) throw new HttpError(400, "That code is wrong. Enter the newest code from your app.");
    const codes = Array.from({ length: 8 }, () => hex(crypto.getRandomValues(new Uint8Array(5))));
    await run(db.from("users").update({
      totp_secret: user.totp_pending,
      totp_pending: null,
      totp_last_step: step,
      totp_recovery: await Promise.all(codes.map(sha256)),
    }).eq("id", user.id));
    await endSessions(user.id);
    await audit("SECURITY", null, "Turned on two-step login");
    return json({ recoveryCodes: codes.map((c) => `${c.slice(0, 5)}-${c.slice(5)}`) });
  }

  if (route === "POST /admin/two-step/off") {
    const body = await req.json().catch(() => ({}));
    const user = await me();
    if (!await checkPassword(user, String(body?.password ?? ""))) throw new HttpError(400, "Password is wrong.");
    if (user.totp_secret && !await useCode(user, body?.code)) {
      await countFailure(user);
      throw new HttpError(400, "That code is wrong or already used.");
    }
    await run(db.from("users").update(TWO_STEP_OFF).eq("id", user.id));
    await audit("SECURITY", null, "Turned off two-step login");
    return json({ ok: true });
  }

  if (route === "GET /admin/messages") {
    // New ones and the history are read apart, so a long history can't push out new ones.
    const read = (done: boolean) =>
      run(db.from("messages").select("id, kind, message, rating, paper_id, is_done, created_at, done_at, done_by")
        .eq("is_done", done).order(done ? "done_at" : "id", { ascending: false, nullsFirst: false }).limit(500));
    const rows = (await Promise.all([read(false), read(true)])).flat();
    const emails = await emailsOf(rows.map((r) => r.done_by));
    return json(rows.map((r) => ({ ...r, done_by: emails.get(r.done_by) ?? "" })));
  }
  const messageId = path.match(/^\/admin\/messages\/(\d{1,15})$/)?.[1];
  if (messageId && req.method === "PUT") {
    const body = await req.json().catch(() => ({}));
    const is_done = body?.done === true;
    // Only a real change is recorded, so the history keeps who handled it first.
    await run(db.from("messages").update({
      is_done, done_at: is_done ? new Date().toISOString() : null, done_by: is_done ? session.user.id : null,
    }).eq("id", messageId).eq("is_done", !is_done));
    return json({ ok: true });
  }
  if (messageId && req.method === "DELETE") {
    adminOnly();
    await run(db.from("messages").delete().eq("id", messageId));
    return json({ ok: true });
  }

  if (route === "GET /admin/activity") {
    adminOnly();
    const before = Number(new URL(req.url).searchParams.get("before"));
    let query = db.from("admin_audit_logs").select("id, admin_id, action, paper_id, details, created_at");
    if (Number.isSafeInteger(before) && before > 0) query = query.lt("id", before);
    const rows = await run(query.order("id", { ascending: false }).limit(50));
    // deno-lint-ignore no-explicit-any
    const emails = await emailsOf(rows.map((r: any) => r.admin_id));
    // deno-lint-ignore no-explicit-any
    return json(rows.map((r: any) => ({
      id: r.id, who: emails.get(r.admin_id) ?? "", action: r.action, details: r.details ?? "", at: r.created_at,
    })));
  }

  if (route === "GET /admin/notice") {
    adminOnly();
    const notice = await getNotice();
    return json({ message: notice.message, endsOn: notice.ends_on ?? "" });
  }
  if (route === "PUT /admin/notice") {
    adminOnly();
    const body = await req.json().catch(() => ({}));
    const message = String(body?.message ?? "").trim().slice(0, 300);
    const ends_on = String(body?.endsOn ?? "") || null;
    if (ends_on && (!/^\d{4}-\d{2}-\d{2}$/.test(ends_on) || Number.isNaN(Date.parse(ends_on)))) {
      throw new HttpError(400, "Invalid end date.");
    }
    await run(db.from("site_notice").upsert({ id: 1, message, ends_on, updated_at: new Date().toISOString() }));
    await audit("NOTICE", null, message || "Removed the notice");
    return json({ ok: true });
  }

  if (route === "GET /admin/users") {
    adminOnly();
    const rows = await run(db.from("users").select("id, email, role, is_active, totp_secret")
      .in("role", STAFF).order("id"));
    // deno-lint-ignore no-explicit-any
    return json(rows.map((u: any) => ({
      id: u.id, email: u.email, role: u.role, isActive: u.is_active,
      twoStep: Boolean(u.totp_secret), isMe: u.id === session.user.id,
    })));
  }
  if (route === "POST /admin/users") {
    adminOnly();
    const body = await req.json().catch(() => ({}));
    const email = String(body?.email ?? "").trim().toLowerCase();
    if (!EMAIL.test(email) || email.length > 254) throw new HttpError(400, "Enter a valid email.");
    if (!STAFF.includes(body?.role)) throw new HttpError(400, "Invalid role.");
    const password_hash = await bcrypt.hash(checkNewPassword(body?.password), 12);
    const { error } = await db.from("users").insert({ email, password_hash, role: body.role });
    if (error?.code === "23505") throw new HttpError(409, "An account with this email already exists.");
    if (error) throw error;
    await audit("TEAM", null, `Added ${email} as ${body.role}`);
    return json({ ok: true }, 201);
  }
  if (route === "GET /admin/students") {
    adminOnly();
    const params = new URL(req.url).searchParams;
    const page = Math.min(Math.max(Math.trunc(Number(params.get("page"))) || 1, 1), 100_000);
    const state = params.get("state");
    // These characters have a meaning in filters, so they are dropped from the search.
    const search = (params.get("q") ?? "").replace(/[,()"\\%*:]/g, " ").trim().slice(0, 100);
    let query = db.from("users")
      .select("id, email, display_name, grade, is_active, created_at, last_login_at", { count: "exact" })
      .eq("role", "student");
    if (state === "active" || state === "blocked") query = query.eq("is_active", state === "active");
    if (search) query = query.or(`email.ilike."%${search}%",display_name.ilike."%${search}%"`);
    const { data, count, error } = await query.order("id", { ascending: false })
      .range((page - 1) * 50, page * 50 - 1);
    if (error && error.code !== "PGRST103") throw error; // PGRST103: page is past the end
    return json({
      total: count ?? 0,
      // deno-lint-ignore no-explicit-any
      students: (data ?? []).map((u: any) => ({
        id: u.id, email: u.email, name: u.display_name, grade: u.grade ?? "", isActive: u.is_active,
        joined: u.created_at, lastLogin: u.last_login_at,
      })),
    });
  }
  const userId = path.match(/^\/admin\/users\/(\d{1,15})$/)?.[1];
  if (userId && req.method === "PUT") {
    adminOnly();
    // Not allowing changes to yourself means at least one admin always remains.
    if (Number(userId) === Number(session.user.id)) throw new HttpError(400, "You can't change your own account here.");
    const user = await run(db.from("users").select("id, email, role").eq("id", userId).maybeSingle());
    if (!user) throw new HttpError(404, "Account not found.");
    const isStudent = user.role === "student";
    const body = await req.json().catch(() => ({}));
    const changes: Record<string, unknown> = {};
    const notes: string[] = [];
    if (body?.role !== undefined) {
      if (isStudent) throw new HttpError(400, "Add staff in Team with their own account.");
      if (!STAFF.includes(body.role)) throw new HttpError(400, "Invalid role.");
      changes.role = body.role;
      notes.push(`role set to ${body.role}`);
    }
    if (body?.isActive !== undefined) {
      changes.is_active = body.isActive === true;
      notes.push(changes.is_active ? "access restored" : "access removed");
    }
    if (body?.password !== undefined) {
      changes.password_hash = await bcrypt.hash(checkNewPassword(body.password, minPassword(user.role)), 12);
      changes.failed_login_attempts = 0;
      changes.locked_until = null;
      notes.push("password reset");
    }
    if (body?.resetTwoStep === true) {
      Object.assign(changes, TWO_STEP_OFF);
      notes.push("two-step login turned off");
    }
    if (!notes.length) throw new HttpError(400, "Nothing to change.");
    await run(db.from("users").update({ ...changes, updated_at: new Date().toISOString() }).eq("id", user.id));
    await run(db.from("user_sessions").delete().eq("user_id", user.id));
    // Students are logged by number, so their email is not kept after they delete the account.
    if (isStudent) await audit("STUDENT", null, `Student ${user.id}: ${notes.join(", ")}`);
    else await audit("TEAM", null, `${user.email}: ${notes.join(", ")}`);
    return json({ ok: true });
  }
  if (userId && req.method === "DELETE") {
    adminOnly();
    const rows = await run(db.from("users").delete().eq("id", userId).eq("role", "student").select("id"));
    if (!rows.length) throw new HttpError(404, "Student account not found.");
    await audit("STUDENT", null, `Student ${userId}: account deleted`);
    return json({ ok: true });
  }

  if (route === "POST /admin/status") {
    const body = await req.json().catch(() => null);
    const ids = body?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > 100 || !STATUSES.includes(body.status) ||
      !ids.every((id) => typeof id === "string" && ID.test(id))) {
      throw new HttpError(400, "Invalid status change.");
    }
    await run(db.from("papers")
      .update({ status: body.status, updated_at: new Date().toISOString() })
      .in("id", ids).is("deleted_at", null));
    await audit("UPDATE", ids.length === 1 ? ids[0] : null, `${ids.length} set to ${body.status}`);
    return json({ ok: true });
  }

  if (route === "POST /admin/papers") {
    const { row, file } = await readPaper(req);
    const id = crypto.randomUUID();
    const stored = file ? await upload(file) : {};
    await run(db.from("papers").insert({ id, ...row, ...stored, created_by: session.user.id }));
    await audit("CREATE", id, row.title);
    return json({ id }, 201);
  }

  if (route === "POST /admin/import") {
    adminOnly();
    const body = await req.json().catch(() => null);
    const list = body?.papers;
    if (!Array.isArray(list) || !list.length || list.length > 5000) {
      throw new HttpError(400, "Invalid backup.");
    }
    const ids = new Set(list.map((p) => p?.id));
    const rows = list.map((p) => {
      const url = String(p?.downloadUrl ?? "");
      if (typeof p?.id !== "string" || !ID.test(p.id)) throw new HttpError(400, "Invalid paper ID.");
      if (url && !url.startsWith("https://")) throw new HttpError(400, "Invalid download link.");
      const file_ref = url.startsWith(FILES) ? url.slice(FILES.length).split("?")[0] : url;
      if (file_ref.length > 512) throw new HttpError(400, "Download link is too long.");
      const row = toRow(p);
      // Links only survive when the linked paper is in the same backup.
      const scheme_for = row.scheme_for !== p.id && ids.has(row.scheme_for) ? row.scheme_for : null;
      return {
        id: p.id, status: "published", ...row, scheme_for, file_ref,
        file_name: String(p.fileName ?? "").slice(0, 120), deleted_at: null,
      };
    });
    await run(db.from("papers").upsert(rows));
    await audit("IMPORT", null, `${rows.length} papers`);
    return json({ imported: rows.length });
  }

  const binned = path.match(/^\/admin\/bin\/([A-Za-z0-9_-]{1,64})$/)?.[1];
  if (binned && (req.method === "POST" || req.method === "DELETE")) {
    adminOnly();
    const old = await run(db.from("papers").select("title, file_ref").eq("id", binned)
      .not("deleted_at", "is", null).maybeSingle());
    if (!old) throw new HttpError(404, "Paper not found in the recycle bin.");
    if (req.method === "POST") {
      await run(db.from("papers").update({ deleted_at: null }).eq("id", binned));
      await audit("RESTORE", binned, old.title);
    } else {
      await run(db.from("papers").delete().eq("id", binned));
      await removeFile(old.file_ref);
      await audit("PURGE", binned, old.title);
    }
    return json({ ok: true });
  }

  const id = path.match(/^\/admin\/papers\/([A-Za-z0-9_-]{1,64})$/)?.[1];
  if (id && (req.method === "PUT" || req.method === "DELETE")) {
    if (req.method === "DELETE") adminOnly();
    const old = await run(db.from("papers").select("title, file_ref").eq("id", id)
      .is("deleted_at", null).maybeSingle());
    if (!old) throw new HttpError(404, "Paper not found.");
    if (req.method === "DELETE") {
      await run(db.from("papers").update({ deleted_at: new Date().toISOString() }).eq("id", id));
      await audit("DELETE", id, old.title);
    } else {
      const { row, file } = await readPaper(req);
      if (row.scheme_for === id) throw new HttpError(400, "A paper can't be its own marking scheme.");
      const stored = file ? await upload(file) : {};
      await run(db.from("papers")
        .update({ ...row, ...stored, updated_at: new Date().toISOString() }).eq("id", id));
      if (file) await removeFile(old.file_ref);
      await audit("UPDATE", id, row.title);
    }
    return json({ ok: true });
  }
  throw new HttpError(404, "Not found.");
}

async function respond(req: Request) {
  if (req.method === "OPTIONS") return json({ ok: true });
  try {
    return await handle(req);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    if ((e as { code?: string })?.code === "23503") return json({ error: "This paper no longer exists." }, 400);
    console.error(e);
    return json({ error: "Server error." }, 500);
  }
}

Deno.serve(async (req) => {
  const res = await respond(req);
  const origin = req.headers.get("origin") ?? "";
  if (ORIGINS.includes(origin)) res.headers.set("Access-Control-Allow-Origin", origin);
  return res;
});
