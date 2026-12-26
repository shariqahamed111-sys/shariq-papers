import { createClient } from "npm:@supabase/supabase-js@2";
import bcrypt from "npm:bcryptjs@3";

const SITE = "https://shariqahamed111-sys.github.io"; // no path, no trailing slash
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
  return row;
}

// deno-lint-ignore no-explicit-any
const toPaper = (r: any) => ({
  id: r.id, title: r.title, subject: r.subject, grade: r.grade, year: String(r.paper_year),
  type: r.paper_type, stream: r.stream, medium: r.medium, source: r.source, fileName: r.file_name,
  downloadUrl: !r.file_ref ? "" : r.file_ref.startsWith("https://") ? r.file_ref
    : `${FILES}${r.file_ref}?download=${encodeURIComponent(r.file_name || "paper.pdf")}`,
});

async function listPapers() {
  const all = [];
  for (let from = 0; ; from += 1000) {
    const rows = await run(db.from("papers").select("*")
      .order("paper_year", { ascending: false }).order("id").range(from, from + 999));
    all.push(...rows.map(toPaper));
    if (rows.length < 1000) return all;
  }
}

async function login(req: Request) {
  const body = await req.json().catch(() => ({}));
  const email = String(body?.email ?? "").trim();
  const password = String(body?.password ?? "");
  const user = await run(db.from("users").select("*").eq("email", email).maybeSingle());
  if (user?.locked_until && new Date(user.locked_until) > new Date()) {
    throw new HttpError(429, "Too many attempts. Try again in 15 minutes.");
  }
  const match = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !user.is_active || !match) {
    if (user) {
      const fails = user.failed_login_attempts + 1;
      await run(db.from("users").update({
        failed_login_attempts: fails >= 5 ? 0 : fails,
        locked_until: fails >= 5 ? new Date(Date.now() + 15 * 60_000).toISOString() : null,
      }).eq("id", user.id));
    }
    throw new HttpError(401, "Invalid email or password.");
  }
  await run(db.from("users").update({ failed_login_attempts: 0, locked_until: null }).eq("id", user.id));
  await run(db.from("user_sessions").delete().lt("expires_at", new Date().toISOString()));
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const token_hash = await sha256(token);
  await run(db.from("user_sessions").insert({
    token_hash, csrf_token: token_hash, user_id: user.id,
    expires_at: new Date(Date.now() + 8 * 3600_000).toISOString(),
  }));
  // The site sends this value back in the X-CSRF-Token header; it is the session token.
  return { authenticated: true, role: user.role, csrfToken: token };
}

async function getSession(req: Request) {
  const token = req.headers.get("x-csrf-token") ?? "";
  if (!/^[0-9a-f]{64}$/.test(token)) throw new HttpError(401, "Please sign in.");
  const s = await run(db.from("user_sessions")
    .select("token_hash, expires_at, users(id, role, is_active)")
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

  if (route === "GET /papers") return json(await listPapers());
  if (route === "POST /auth/login") return json(await login(req));

  const session = await getSession(req);
  if (route === "GET /auth/me") {
    return json({ authenticated: true, role: session.user.role, csrfToken: session.token });
  }
  if (route === "POST /auth/logout") {
    await run(db.from("user_sessions").delete().eq("token_hash", session.hash));
    return json({ ok: true });
  }

  // Everything below is admin only.
  if (session.user.role !== "admin") throw new HttpError(403, "Access denied.");
  const audit = (action: string, paper_id: string | null, details = "") =>
    run(db.from("admin_audit_logs").insert({
      admin_id: session.user.id, action, paper_id, details: details.slice(0, 500),
    }));

  if (route === "POST /admin/papers") {
    const { row, file } = await readPaper(req);
    const id = crypto.randomUUID();
    const stored = file ? await upload(file) : {};
    await run(db.from("papers").insert({ id, ...row, ...stored, created_by: session.user.id }));
    await audit("CREATE", id, row.title);
    return json({ id }, 201);
  }

  if (route === "POST /admin/import") {
    const body = await req.json().catch(() => null);
    const list = body?.papers;
    if (!Array.isArray(list) || !list.length || list.length > 5000) {
      throw new HttpError(400, "Invalid backup.");
    }
    const rows = list.map((p) => {
      const url = String(p?.downloadUrl ?? "");
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(p?.id)) throw new HttpError(400, "Invalid paper ID.");
      if (url && !url.startsWith("https://")) throw new HttpError(400, "Invalid download link.");
      const file_ref = url.startsWith(FILES) ? url.slice(FILES.length).split("?")[0] : url;
      if (file_ref.length > 512) throw new HttpError(400, "Download link is too long.");
      return { id: p.id, ...toRow(p), file_ref, file_name: String(p.fileName ?? "").slice(0, 120) };
    });
    await run(db.from("papers").upsert(rows));
    await audit("IMPORT", null, `${rows.length} papers`);
    return json({ imported: rows.length });
  }

  const id = path.match(/^\/admin\/papers\/([A-Za-z0-9_-]{1,64})$/)?.[1];
  if (id && (req.method === "PUT" || req.method === "DELETE")) {
    const old = await run(db.from("papers").select("title, file_ref").eq("id", id).maybeSingle());
    if (!old) throw new HttpError(404, "Paper not found.");
    if (req.method === "DELETE") {
      await run(db.from("papers").delete().eq("id", id));
      await removeFile(old.file_ref);
      await audit("DELETE", id, old.title);
    } else {
      const { row, file } = await readPaper(req);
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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return json({ ok: true });
  try {
    return await handle(req);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: "Server error." }, 500);
  }
});
