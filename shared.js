(function (global) {
  "use strict";

  const SUBJECTS = Object.freeze([
    "Combined Mathematics",
    "Physics",
    "Chemistry",
    "Biology",
    "Agricultural Science",
    "ICT",
    "Engineering Technology",
    "Science for Technology",
    "Bio Systems Technology",
    "Accounting",
    "Business Studies",
    "Economics",
    "Business Statistics",
    "Logic and Scientific Method",
    "Political Science",
    "Geography",
    "History",
    "Buddhist Civilization",
    "Christian Civilization",
    "Islam",
    "Hindu Civilization",
    "Sinhala",
    "Tamil",
    "English",
    "Japanese",
    "Korean",
    "French",
    "German",
    "Art",
    "Dancing",
    "Music",
    "Drama and Theatre",
    "Home Economics",
    "Communication and Media Studies"
  ]);

  const GRADES = Object.freeze(["12", "13"]);
  const PAPER_TYPES = Object.freeze([
    "Past Paper",
    "Term Test",
    "Unit Test",
    "Model Paper",
    "School Paper",
    "Marking Scheme",
    "Short Notes"
  ]);
  const STREAMS = Object.freeze([
    "Physical Science",
    "Biological Science",
    "Commerce",
    "Arts",
    "Technology",
    "Common"
  ]);
  const MEDIUMS = Object.freeze(["English", "Sinhala", "Tamil"]);

  const CURRENT_YEAR = new Date().getFullYear();
  const YEARS = Object.freeze(
    Array.from({ length: 22 }, (_, i) => String(CURRENT_YEAR - i))
  );

  // Use a Map instead of a plain object to prevent prototype-property lookups (e.g. "toString").
  const SUBJECT_ICONS = new Map([
    ["Combined Mathematics", "∑"],
    ["Physics", "⚛"],
    ["Chemistry", "⚗"],
    ["Biology", "❀"],
    ["ICT", "⌘"],
    ["Accounting", "▧"],
    ["Economics", "↗"],
    ["English", "A"],
    ["History", "◷"],
    ["Geography", "◎"],
    ["Tamil", "அ"],
    ["Sinhala", "අ"]
  ]);

  const MAX_LENGTHS = Object.freeze({
    id: 64,
    title: 160,
    source: 120,
    fileName: 120,
    email: 254,
    password: 128
  });

  const MAX_IMPORT_BYTES = 2 * 1024 * 1024; // 2 MB JSON metadata limit
  const MAX_IMPORT_RECORDS = 1000;
  const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MB client-side pre-check
  const PDF_MAGIC = Object.freeze([0x25, 0x50, 0x44, 0x46, 0x2d]); // "%PDF-"

  const SUBJECT_SET = new Set(SUBJECTS);
  const GRADE_SET = new Set(GRADES);
  const TYPE_SET = new Set(PAPER_TYPES);
  const STREAM_SET = new Set(STREAMS);
  const MEDIUM_SET = new Set(MEDIUMS);

  // Read-only sample papers displayed only when the SQL backend API is not reachable yet.
  const STARTER_PAPERS = Object.freeze([
    Object.freeze({
      id: "al1",
      title: "Combined Mathematics – Grade 12",
      subject: "Combined Mathematics",
      grade: "12",
      year: "2025",
      type: "Past Paper",
      medium: "English",
      stream: "Physical Science",
      source: "Sample resource",
      fileName: "",
      downloadUrl: ""
    }),
    Object.freeze({
      id: "al2",
      title: "Biology – Grade 13",
      subject: "Biology",
      grade: "13",
      year: "2024",
      type: "Past Paper",
      medium: "Sinhala",
      stream: "Biological Science",
      source: "Sample resource",
      fileName: "",
      downloadUrl: ""
    }),
    Object.freeze({
      id: "al3",
      title: "Accounting – Grade 12",
      subject: "Accounting",
      grade: "12",
      year: "2025",
      type: "Model Paper",
      medium: "English",
      stream: "Commerce",
      source: "Sample resource",
      fileName: "",
      downloadUrl: ""
    }),
    Object.freeze({
      id: "al4",
      title: "Economics – Grade 13",
      subject: "Economics",
      grade: "13",
      year: "2023",
      type: "Term Test",
      medium: "Tamil",
      stream: "Commerce",
      source: "Sample resource",
      fileName: "",
      downloadUrl: ""
    }),
    Object.freeze({
      id: "al5",
      title: "ICT – Grade 12",
      subject: "ICT",
      grade: "12",
      year: "2024",
      type: "Marking Scheme",
      medium: "English",
      stream: "Technology",
      source: "Sample resource",
      fileName: "",
      downloadUrl: ""
    }),
    Object.freeze({
      id: "al6",
      title: "History – Grade 13",
      subject: "History",
      grade: "13",
      year: "2025",
      type: "School Paper",
      medium: "Sinhala",
      stream: "Arts",
      source: "Sample resource",
      fileName: "",
      downloadUrl: ""
    })
  ]);

  // Same-origin API base by default (override only if deploying API on another HTTPS origin).
  const API_BASE = "https://cecnbejedhjchiqnjgpp.supabase.co/functions/v1";

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function cleanText(value, maxLen) {
    if (typeof value !== "string" && typeof value !== "number") return "";
    return String(value)
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .trim()
      .slice(0, maxLen);
  }

  function sanitizeFileName(rawName) {
    const raw = cleanText(rawName, MAX_LENGTHS.fileName);
    if (!raw) return "al-exam-paper.pdf";
    const base = raw.split(/[\\/]/).pop() || "";
    const cleaned = base
      .replace(/[<>:"/\\|?*]/g, "-")
      .replace(/^\.+/, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_LENGTHS.fileName);
    if (!cleaned) return "al-exam-paper.pdf";
    return cleaned.toLowerCase().endsWith(".pdf") ? cleaned : `${cleaned}.pdf`;
  }

  // Strictly permit only same-origin /api/ download paths or valid HTTPS URLs.
  // Blocks javascript:, vbscript:, data:, file:, protocol-relative //, and traversal.
  function isSafeDownloadUrl(rawUrl) {
    if (typeof rawUrl !== "string") return false;
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.length > 2048) return false;
    if (/[\u0000-\u001f\u007f\s]/.test(trimmed)) return false;

    // Allow relative same-origin API paths like /api/papers/123/download
    if (trimmed.startsWith("/api/")) {
      if (trimmed.startsWith("//") || trimmed.includes("..") || trimmed.includes("\\")) {
        return false;
      }
      return true;
    }

    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === "https:";
    } catch {
      return false;
    }
  }

  function getSubjectIcon(subject) {
    return SUBJECT_ICONS.get(subject) || "▤";
  }

  function isValidYear(value) {
    const str = cleanText(value, 4);
    if (!/^\d{4}$/.test(str)) return false;
    const num = Number(str);
    return num >= 1980 && num <= CURRENT_YEAR + 1;
  }

  // Strict allowlist normalizer for API responses & JSON backup imports.
  // Prevents prototype pollution (__proto__, constructor) and malformed field injection.
  function normalizePaperRecord(raw, { strict = false } = {}) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;

    const rawId = hasOwn(raw, "id") ? cleanText(raw.id, MAX_LENGTHS.id) : "";
    if (!rawId || !/^[A-Za-z0-9_-]{1,64}$/.test(rawId)) return null;

    const title = hasOwn(raw, "title") ? cleanText(raw.title, MAX_LENGTHS.title) : "";
    if (!title) return null;

    const subject = hasOwn(raw, "subject") ? cleanText(raw.subject, 80) : "";
    if (strict && !SUBJECT_SET.has(subject)) return null;

    const grade = hasOwn(raw, "grade") ? cleanText(raw.grade, 4) : "";
    if (strict && !GRADE_SET.has(grade)) return null;

    const yearSource = hasOwn(raw, "year")
      ? raw.year
      : hasOwn(raw, "paper_year")
      ? raw.paper_year
      : "";
    const year = cleanText(yearSource, 4);
    if (strict && !isValidYear(year)) return null;

    const typeSource = hasOwn(raw, "type")
      ? raw.type
      : hasOwn(raw, "paper_type")
      ? raw.paper_type
      : "Past Paper";
    const type = cleanText(typeSource, 40);
    if (strict && !TYPE_SET.has(type)) return null;

    const stream = hasOwn(raw, "stream") ? cleanText(raw.stream, 40) : "Common";
    if (strict && !STREAM_SET.has(stream)) return null;

    const medium = hasOwn(raw, "medium") ? cleanText(raw.medium, 20) : "English";
    if (strict && !MEDIUM_SET.has(medium)) return null;

    const source = hasOwn(raw, "source")
      ? cleanText(raw.source, MAX_LENGTHS.source) || "School resource"
      : "School resource";

    const rawFileName = hasOwn(raw, "fileName")
      ? raw.fileName
      : hasOwn(raw, "file_name")
      ? raw.file_name
      : "";
    const fileName = rawFileName ? sanitizeFileName(rawFileName) : "";

    const rawUrl = hasOwn(raw, "downloadUrl")
      ? raw.downloadUrl
      : hasOwn(raw, "download_url")
      ? raw.download_url
      : hasOwn(raw, "file_ref")
      ? raw.file_ref
      : "";

    let downloadUrl = "";
    if (typeof rawUrl === "string" && rawUrl.trim() !== "") {
      if (!isSafeDownloadUrl(rawUrl)) {
        if (strict) return null;
      } else {
        downloadUrl = rawUrl.trim();
      }
    }

    const status = hasOwn(raw, "status") && raw.status === "draft" ? "draft" : "published";

    const rawLink = hasOwn(raw, "schemeFor") ? cleanText(raw.schemeFor, MAX_LENGTHS.id) : "";
    const schemeFor = /^[A-Za-z0-9_-]{1,64}$/.test(rawLink) ? rawLink : "";
    const downloads = hasOwn(raw, "downloads") && Number.isSafeInteger(raw.downloads) ? Math.max(0, raw.downloads) : 0;

    return {
      id: rawId,
      status,
      schemeFor,
      downloads,
      title,
      subject: SUBJECT_SET.has(subject) ? subject : "Other",
      grade: GRADE_SET.has(grade) ? grade : "12",
      year: isValidYear(year) ? year : String(CURRENT_YEAR),
      type: TYPE_SET.has(type) ? type : "Past Paper",
      medium: MEDIUM_SET.has(medium) ? medium : "English",
      stream: STREAM_SET.has(stream) ? stream : "Common",
      source,
      fileName,
      downloadUrl
    };
  }

  function validateImportBatch(parsed) {
    if (!Array.isArray(parsed)) {
      return { ok: false, records: [], error: "Backup must be a JSON array of papers." };
    }
    if (parsed.length === 0) {
      return { ok: false, records: [], error: "Backup file contains no paper records." };
    }
    if (parsed.length > MAX_IMPORT_RECORDS) {
      return {
        ok: false,
        records: [],
        error: `Backup exceeds maximum limit of ${MAX_IMPORT_RECORDS} records.`
      };
    }

    const seenIds = new Set();
    const records = [];
    for (let i = 0; i < parsed.length; i++) {
      const normalized = normalizePaperRecord(parsed[i], { strict: true });
      if (!normalized) {
        return {
          ok: false,
          records: [],
          error: `Record #${i + 1} failed strict schema or URL validation.`
        };
      }
      if (seenIds.has(normalized.id)) {
        return {
          ok: false,
          records: [],
          error: `Duplicate paper ID detected in backup ("${normalized.id}").`
        };
      }
      seenIds.add(normalized.id);
      records.push(normalized);
    }

    return { ok: true, records, error: "" };
  }

  // Client-side PDF pre-validation: checks extension, MIME, size, and actual %PDF- magic bytes.
  // Backend MUST still re-verify uploaded files server-side.
  async function validatePdfFile(file, maxBytes = MAX_PDF_BYTES) {
    if (!(file instanceof File)) {
      return { ok: false, error: "Invalid file selection." };
    }
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      return { ok: false, error: "Only .pdf files are allowed." };
    }
    if (file.type && file.type !== "application/pdf") {
      return { ok: false, error: "Invalid file type. Please choose a valid PDF." };
    }
    if (file.size <= 0) {
      return { ok: false, error: "The selected PDF file is empty." };
    }
    if (file.size > maxBytes) {
      const mb = Math.round(maxBytes / (1024 * 1024));
      return { ok: false, error: `PDF exceeds the ${mb} MB size limit.` };
    }

    try {
      const headerBuffer = await file.slice(0, PDF_MAGIC.length).arrayBuffer();
      const bytes = new Uint8Array(headerBuffer);
      if (bytes.length < PDF_MAGIC.length) {
        return { ok: false, error: "File is not a valid PDF document." };
      }
      for (let i = 0; i < PDF_MAGIC.length; i++) {
        if (bytes[i] !== PDF_MAGIC[i]) {
          return { ok: false, error: "File signature check failed. Only genuine PDF files are accepted." };
        }
      }
      return { ok: true, error: "", safeFileName: sanitizeFileName(file.name) };
    } catch {
      return { ok: false, error: "Could not inspect the selected PDF file." };
    }
  }

  // Safe DOM dropdown builder (never uses innerHTML).
  function fillSelectSafe(selectEl, items, placeholderText) {
    if (!selectEl) return;
    selectEl.replaceChildren();

    const firstOpt = document.createElement("option");
    firstOpt.value = "";
    firstOpt.textContent = placeholderText;
    selectEl.appendChild(firstOpt);

    for (const item of items) {
      const opt = document.createElement("option");
      opt.value = item;
      opt.textContent = item;
      selectEl.appendChild(opt);
    }
  }

  function showToast(toastEl, message, durationMs = 2800) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.classList.add("show");
    clearTimeout(toastEl._timer);
    toastEl._timer = setTimeout(() => toastEl.classList.remove("show"), durationMs);
  }

  async function apiFetch(path, options = {}, csrfToken = "") {
    const method = (options.method || "GET").toUpperCase();
    const headers = new Headers(options.headers || {});
    headers.set("Accept", "application/json");
    headers.set("X-Requested-With", "XMLHttpRequest");

    // This header carries the session token, so signed-in reads need it too.
    if (csrfToken) {
      headers.set("X-CSRF-Token", csrfToken);
    }

    try {
      const response = await fetch(`${API_BASE}${path}`, {
        ...options,
        method,
        headers,
        credentials: "include"
      });

      const contentType = response.headers.get("content-type") || "";
      let data = null;
      if (contentType.includes("application/json")) {
        data = await response.json().catch(() => null);
      }

      if (!response.ok) {
        const message =
          (data && typeof data.error === "string" && data.error) ||
          (response.status === 429
            ? "Too many attempts. Please wait a few minutes and try again."
            : response.status === 401
            ? "Authentication required. Please sign in."
            : response.status === 403
            ? "Access denied."
            : "Request could not be completed.");
        return { ok: false, status: response.status, data, error: message, offline: false };
      }

      return { ok: true, status: response.status, data, error: "", offline: false };
    } catch {
      return {
        ok: false,
        status: 0,
        data: null,
        error: "Backend API is not connected yet.",
        offline: true
      };
    }
  }

  const activeCountAnimations = new WeakMap();

  function animateCount(element, target, options = {}) {
    if (!element) return;
    const endValue = Number.isFinite(Number(target)) ? Math.round(Number(target)) : 0;
    const duration = typeof options.duration === "number" ? options.duration : 700;
    const startValue = typeof options.from === "number"
      ? Math.round(options.from)
      : Number.parseInt(String(element.textContent || "0").replace(/[^\d-]/g, ""), 10) || 0;

    const prevRaf = activeCountAnimations.get(element);
    if (prevRaf) {
      cancelAnimationFrame(prevRaf);
      activeCountAnimations.delete(element);
    }

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReduced || duration <= 0 || startValue === endValue) {
      element.textContent = String(endValue);
      return;
    }

    const startTime = performance.now();
    const diff = endValue - startValue;

    function tick(now) {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      element.textContent = String(Math.round(startValue + diff * eased));

      if (progress < 1) {
        activeCountAnimations.set(element, requestAnimationFrame(tick));
      } else {
        element.textContent = String(endValue);
        activeCountAnimations.delete(element);
      }
    }

    activeCountAnimations.set(element, requestAnimationFrame(tick));
  }

  // Only a student's session is kept, and only until the tab is closed, because many
  // students share a computer. Staff sessions stay in memory.
  const SESSION_KEY = "student-session";
  const studentSession = {
    get() {
      try {
        const token = sessionStorage.getItem(SESSION_KEY) || "";
        return /^[0-9a-f]{64}$/.test(token) ? token : "";
      } catch {
        return "";
      }
    },
    set(token) {
      try {
        if (token) sessionStorage.setItem(SESSION_KEY, token);
        else sessionStorage.removeItem(SESSION_KEY);
      } catch {
        // Storage can be blocked. The student then stays signed in until the page is reloaded.
      }
    }
  };

  const errorText = (res) => (res.offline ? "The server can't be reached. Check your internet connection and try again." : res.error);

  // Counts each paper once per visit. The download never waits for this.
  const countedDownloads = new Set();
  function countDownload(id) {
    if (countedDownloads.has(id)) return;
    countedDownloads.add(id);
    apiFetch(`/api/papers/${encodeURIComponent(id)}/download`, { method: "POST", keepalive: true });
  }

  function createDownloadLink(paper, label, count = true) {
    const link = document.createElement("a");
    link.className = "download-link";
    link.href = paper.downloadUrl;
    link.download = sanitizeFileName(paper.fileName);
    link.rel = "noopener noreferrer";
    link.textContent = label;
    if (count) link.addEventListener("click", () => countDownload(paper.id));
    return link;
  }

  const canDownload = (paper) => Boolean(paper.downloadUrl && isSafeDownloadUrl(paper.downloadUrl));

  global.ShariqShared = Object.freeze({
    SUBJECTS,
    GRADES,
    PAPER_TYPES,
    STREAMS,
    MEDIUMS,
    YEARS,
    MAX_LENGTHS,
    MAX_IMPORT_BYTES,
    MAX_IMPORT_RECORDS,
    MAX_PDF_BYTES,
    STARTER_PAPERS,
    cleanText,
    sanitizeFileName,
    isSafeDownloadUrl,
    getSubjectIcon,
    normalizePaperRecord,
    validateImportBatch,
    validatePdfFile,
    fillSelectSafe,
    showToast,
    apiFetch,
    errorText,
    studentSession,
    createDownloadLink,
    canDownload,
    animateCount
  });
})(window);
