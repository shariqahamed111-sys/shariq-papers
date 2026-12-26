(function () {
  "use strict";

  const S = window.ShariqShared;
  const $ = (id) => document.getElementById(id);
  const PAGE_SIZE = 25;
  const STATUS_BATCH = 100; // server limit per request
  const VIEWS = ["dashboard", "papers", "upload", "messages", "students", "bin", "activity", "team", "settings"];
  const ADMIN_VIEWS = ["students", "bin", "activity", "team"];

  // Auth and paper state stays in memory only.
  let papers = [];
  let csrfToken = "";
  let signedIn = false;
  let role = "";
  let twoStep = false;
  let messages = [];
  let page = 1;
  let editing = null;
  let uploading = false;
  let queue = [];
  const selected = new Set();

  const toast = (message) => S.showToast($("toast"), message, 3200);
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const hasPdf = (p) => Boolean(p.downloadUrl && S.isSafeDownloadUrl(p.downloadUrl));

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  function linkButton(label, about, onClick, danger = false) {
    const btn = el("button", { type: "button", className: danger ? "link-btn danger" : "link-btn", textContent: label });
    btn.setAttribute("aria-label", `${label}: ${about}`);
    btn.addEventListener("click", onClick);
    return btn;
  }

  /* ---------- Paper detail fields, shared by Upload and Edit ---------- */

  const FIELDS = [
    ["subject", "Subject", S.SUBJECTS, "Select subject"],
    ["grade", "Grade", S.GRADES, "Select grade"],
    ["year", "Paper year", S.YEARS, "Select year"],
    ["type", "Paper type", S.PAPER_TYPES, ""],
    ["stream", "Stream", S.STREAMS, ""],
    ["medium", "Medium", S.MEDIUMS, ""],
    ["source", "School or province", null, ""]
  ];
  const DEFAULTS = { type: "Past Paper", stream: "Common", medium: "English" };

  function fillSelect(select, items, placeholder) {
    S.fillSelectSafe(select, items, placeholder);
    if (!placeholder) select.options[0].remove();
  }

  function setSelect(select, value) {
    // Older papers can hold a value that is not in the list, such as a year before the range.
    if (value && ![...select.options].some((o) => o.value === value)) {
      select.append(el("option", { value, textContent: value }));
    }
    select.value = value;
  }

  document.querySelectorAll("[data-fields]").forEach((grid) => {
    for (const [name, label, items, placeholder] of FIELDS) {
      const input = el(items ? "select" : "input", { id: `${grid.dataset.fields}-${name}` });
      if (items) fillSelect(input, items, placeholder);
      else input.maxLength = S.MAX_LENGTHS.source;
      grid.append(el("label", { textContent: label }, input));
    }
  });

  function setFields(prefix, values) {
    for (const [name, , items] of FIELDS) {
      const input = $(`${prefix}-${name}`);
      const value = values[name] || "";
      if (items) setSelect(input, value);
      else input.value = value;
    }
  }

  function readFields(prefix) {
    const out = {};
    for (const [name] of FIELDS) out[name] = $(`${prefix}-${name}`).value;
    out.source = S.cleanText(out.source, S.MAX_LENGTHS.source) || "School resource";
    return out;
  }

  const isAdmin = () => role === "admin";
  const api = (path, method = "GET") => S.apiFetch(path, { method }, csrfToken);
  const formatDate = (value) => new Date(value).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });

  // Same subject, grade, year, type and medium as a paper already in the library.
  function findDuplicate(d, ownId = "") {
    return papers.find(
      (p) =>
        p.id !== ownId &&
        p.subject === d.subject &&
        p.grade === d.grade &&
        p.year === d.year &&
        p.type === d.type &&
        p.medium === d.medium
    );
  }

  function savePaper(id, details, file) {
    const path = id ? `/api/admin/papers/${encodeURIComponent(id)}` : "/api/admin/papers";
    const method = id ? "PUT" : "POST";
    if (!file) return sendJson(path, details, method);
    const body = new FormData();
    for (const [key, value] of Object.entries(details)) body.append(key, value);
    body.append("file", file, S.sanitizeFileName(file.name));
    return S.apiFetch(path, { method, body }, csrfToken);
  }

  function sendJson(path, data, method = "POST") {
    return S.apiFetch(
      path,
      { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) },
      csrfToken
    );
  }

  /* ---------- Session and navigation ---------- */

  function showView() {
    $("loginView").classList.toggle("hidden", signedIn);
    $("shell").classList.toggle("hidden", !signedIn);
    $("logout").classList.toggle("hidden", !signedIn);
    document.body.classList.toggle("signed-in", signedIn);
    $("accountEmail").textContent = signedIn ? $("pwUser").value : "";
    $("accountRole").textContent = signedIn ? (isAdmin() ? "Admin" : "Editor") : "";
    if (!signedIn) closeMenu();
    document.querySelectorAll("[data-admin]").forEach((node) => node.classList.toggle("hidden", !isAdmin()));
  }

  function showCodeStep(show) {
    $("codeStep").classList.toggle("hidden", !show);
    $("loginCode").value = "";
    if (show) $("loginCode").focus();
  }

  /* The sidebar slides in over the page on small screens. */
  const smallScreen = window.matchMedia("(max-width: 1100px)");

  function openMenu() {
    $("sidebar").classList.add("open");
    $("sideBackdrop").classList.remove("hidden");
    $("menuOpen").setAttribute("aria-expanded", "true");
    $("mainContent").inert = true;
    $("menuClose").focus();
  }

  function closeMenu(returnFocus = false) {
    $("sidebar").classList.remove("open");
    $("sideBackdrop").classList.add("hidden");
    $("menuOpen").setAttribute("aria-expanded", "false");
    $("mainContent").inert = false;
    if (returnFocus) $("menuOpen").focus();
  }

  $("menuOpen").addEventListener("click", openMenu);
  $("menuClose").addEventListener("click", () => closeMenu(true));
  $("sideBackdrop").addEventListener("click", () => closeMenu(true));
  $("sidebar").addEventListener("click", (e) => {
    if (e.target.closest('a[href^="#"]')) closeMenu();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && $("sidebar").classList.contains("open")) closeMenu(true);
  });
  smallScreen.addEventListener("change", () => closeMenu());
  // A plain #mainContent link would be read as a section name.
  $("skipLink").addEventListener("click", (e) => {
    e.preventDefault();
    $("mainContent").focus();
  });

  function showSection(moveFocus) {
    const hash = location.hash.slice(1);
    const allowed = VIEWS.includes(hash) && (isAdmin() || !ADMIN_VIEWS.includes(hash));
    const name = allowed ? hash : "dashboard";
    document.querySelectorAll("[data-view]").forEach((view) => {
      view.classList.toggle("hidden", view.dataset.view !== name);
    });
    document.querySelectorAll(".side-nav a").forEach((link) => {
      if (link.hash === `#${name}`) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    if (!signedIn) return;
    if (name === "messages") loadMessages();
    if (name === "students") loadStudents();
    if (name === "bin") loadBin();
    if (name === "activity") loadActivity();
    if (name === "team") loadTeam();
    if (name === "settings") loadSettings();
    if (moveFocus) {
      window.scrollTo(0, 0);
      document.querySelector(`[data-view="${name}"] h1`).focus({ preventScroll: true });
    }
  }

  function endSession(message = "") {
    signedIn = false;
    csrfToken = "";
    role = "";
    papers = [];
    messages = [];
    selected.clear();
    showCodeStep(false);
    resetTwoStep();
    $("teamForm").reset();
    for (const id of ["messageList", "studentList", "binList", "activityList", "teamList"]) $(id).replaceChildren();
    document.querySelectorAll("dialog[open]").forEach((d) => d.close());
    $("passwordForm").reset();
    showView();
    $("loginError").textContent = message;
  }

  // Returns true when the session ended. Files waiting in Upload are kept.
  function sessionLost(res) {
    if (res.status !== 401) return false;
    endSession("Your session ended. Please sign in again.");
    return true;
  }

  async function loadPapers() {
    const res = await S.apiFetch("/api/admin/papers", { method: "GET" }, csrfToken);
    if (sessionLost(res)) return;
    if (!res.ok || !Array.isArray(res.data)) {
      toast(res.error || "Could not load papers.");
      return;
    }
    papers = res.data.map((item) => S.normalizePaperRecord(item)).filter(Boolean);
    const ids = new Set(papers.map((p) => p.id));
    for (const id of selected) if (!ids.has(id)) selected.delete(id);
    render();
  }

  $("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = S.cleanText($("adminEmail").value, S.MAX_LENGTHS.email);
    const password = $("pw").value;
    const errorEl = $("loginError");
    if (!email || !password) {
      errorEl.textContent = "Enter your email and password.";
      return;
    }
    errorEl.textContent = "";
    $("loginSubmit").disabled = true;
    const res = await sendJson("/api/auth/login", { email, password, code: $("loginCode").value });
    const needCode = Boolean(res.data && res.data.needCode);
    if (!needCode) $("pw").value = "";
    $("loginSubmit").disabled = false;
    showCodeStep(needCode);
    $("backendNotice").classList.toggle("hidden", !res.offline);
    if (res.offline || (res.ok && needCode)) return;
    if (!res.ok || !res.data || res.data.authenticated !== true) {
      errorEl.textContent = res.error || "Invalid email or password.";
      return;
    }
    csrfToken = typeof res.data.csrfToken === "string" ? res.data.csrfToken : "";
    if (res.data.role !== "admin" && res.data.role !== "editor") {
      await S.apiFetch("/api/auth/logout", { method: "POST" }, csrfToken);
      csrfToken = "";
      errorEl.textContent = "This account can't use the admin portal.";
      return;
    }
    signedIn = true;
    role = res.data.role;
    twoStep = res.data.twoStep === true;
    $("pwUser").value = email;
    showView();
    showSection(true);
    await Promise.all([loadPapers(), loadMessages()]);
  });
  // Changing the account restarts sign-in, so a code is never sent for the wrong one.
  $("adminEmail").addEventListener("input", () => showCodeStep(false));

  $("logout").addEventListener("click", async () => {
    const waiting = queue.length;
    if (waiting && !confirm(`${plural(waiting, "file")} not uploaded yet. Sign out anyway?`)) return;
    await S.apiFetch("/api/auth/logout", { method: "POST" }, csrfToken);
    if (!uploading) queue = [];
    renderQueue();
    endSession();
    toast("Signed out.");
  });

  window.addEventListener("hashchange", () => showSection(true));
  window.addEventListener("beforeunload", (e) => {
    if (queue.length) e.preventDefault();
  });

  /* ---------- Dashboard ---------- */

  function render() {
    const drafts = papers.filter((p) => p.status === "draft");
    const missing = papers.filter((p) => !hasPdf(p));
    $("sTotal").textContent = papers.length;
    $("sPublished").textContent = papers.length - drafts.length;
    $("sDraft").textContent = drafts.length;
    $("sNoPdf").textContent = missing.length;
    renderTodo($("draftList"), drafts, "draft", "No drafts waiting.");
    renderTodo($("noPdfList"), missing, "nopdf", "Every paper has a PDF.");
    renderPopular();
    renderMessages(); // problem reports show the paper's title
    renderTable();
  }

  function renderPopular() {
    const downloads = (n) => el("span", { className: "count", textContent: n.toLocaleString("en") });
    const row = (title, about, n) =>
      el("li", {}, el("div", {}, el("b", { textContent: title }), el("small", { textContent: about })), downloads(n));
    const none = () => el("li", { className: "muted", textContent: "No downloads counted yet." });

    const top = papers.filter((p) => p.downloads).sort((a, b) => b.downloads - a.downloads).slice(0, 5);
    $("topPapers").replaceChildren(...(top.length ? top.map((p) => row(p.title, `${p.subject}, ${p.year}`, p.downloads)) : [none()]));

    const subjects = new Map();
    for (const p of papers) {
      const s = subjects.get(p.subject) || { downloads: 0, papers: 0 };
      s.downloads += p.downloads;
      s.papers++;
      subjects.set(p.subject, s);
    }
    const best = [...subjects].filter(([, s]) => s.downloads).sort((a, b) => b[1].downloads - a[1].downloads).slice(0, 5);
    $("topSubjects").replaceChildren(...(best.length ? best.map(([name, s]) => row(name, plural(s.papers, "paper"), s.downloads)) : [none()]));
  }

  function renderTodo(list, items, show, emptyText) {
    const rows = items.slice(0, 5).map((p) =>
      el(
        "li",
        {},
        el("div", {}, el("b", { textContent: p.title }), el("small", { textContent: `${p.subject}, ${p.year}, ${p.type}` })),
        ...(show === "draft" && hasPdf(p) ? [linkButton("Preview", p.title, () => previewPaper(p))] : []),
        ...(show === "draft" ? [linkButton("Publish", p.title, () => setStatus([p.id], "published"))] : []),
        ...(show === "nopdf" ? [linkButton("Add PDF", p.title, () => openEditor(p))] : [])
      )
    );
    if (!rows.length) rows.push(el("li", { className: "muted", textContent: emptyText }));
    if (items.length > 5) {
      rows.push(el("li", {}, linkButton(`Show all ${items.length}`, show === "draft" ? "drafts" : "papers without a PDF", () => showOnly(show))));
    }
    list.replaceChildren(...rows);
  }

  function showOnly(show) {
    resetFilters();
    if (show === "draft" || show === "published") $("fStatus").value = show;
    if (show === "nopdf") $("fPdf").value = "no";
    filtersChanged();
    location.hash = "papers";
  }

  $("totals").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-show]");
    if (btn) showOnly(btn.dataset.show);
  });

  /* ---------- Papers list ---------- */

  const FILTERS = ["fSearch", "fSubject", "fYear", "fType", "fStatus", "fPdf"];
  const SORTS = {
    downloads: (a, b) => b.downloads - a.downloads,
    newest: (a, b) => Number(b.year) - Number(a.year),
    oldest: (a, b) => Number(a.year) - Number(b.year),
    title: (a, b) => a.title.localeCompare(b.title),
    subject: (a, b) => a.subject.localeCompare(b.subject) || a.title.localeCompare(b.title)
  };

  fillSelect($("fSubject"), S.SUBJECTS, "All");
  fillSelect($("fYear"), S.YEARS, "All");
  fillSelect($("fType"), S.PAPER_TYPES, "All");

  function filteredPapers() {
    const words = $("fSearch").value.toLowerCase().split(/\s+/).filter(Boolean);
    const [subject, year, type, status, pdf] = FILTERS.slice(1).map((id) => $(id).value);
    const list = papers.filter((p) => {
      const text = `${p.title} ${p.source} ${p.subject} ${p.year} ${p.type} ${p.stream} ${p.medium}`.toLowerCase();
      return (
        words.every((w) => text.includes(w)) &&
        (!subject || p.subject === subject) &&
        (!year || p.year === year) &&
        (!type || p.type === type) &&
        (!status || p.status === status) &&
        (!pdf || hasPdf(p) === (pdf === "yes"))
      );
    });
    const sort = SORTS[$("fSort").value]; // the server already sends recently added first
    return sort ? list.sort(sort) : list;
  }

  function resetFilters() {
    FILTERS.forEach((id) => ($(id).value = ""));
  }

  function filtersChanged() {
    page = 1;
    selected.clear(); // never act on papers that are no longer in the list
    renderTable();
  }

  function pageOf(list) {
    return list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  }

  function renderTable() {
    const list = filteredPapers();
    const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    page = Math.min(page, pages);
    const filtering = FILTERS.some((id) => $(id).value);

    $("paperRows").replaceChildren(...pageOf(list).map(createRow));
    $("listCount").textContent = filtering
      ? `${list.length} of ${plural(papers.length, "paper")}`
      : plural(papers.length, "paper");
    $("clearFilters").classList.toggle("hidden", !filtering);
    $("paperTable").classList.toggle("hidden", !list.length);
    $("listEmpty").classList.toggle("hidden", Boolean(list.length));
    $("listEmpty").textContent = filtering ? "No papers match these filters." : "No papers yet. Upload your first PDFs.";
    $("pager").classList.toggle("hidden", pages === 1);
    $("pageInfo").textContent = `Page ${page} of ${pages}`;
    $("prevPage").disabled = page === 1;
    $("nextPage").disabled = page === pages;
    renderSelection(pageOf(list));
  }

  function renderSelection(visible = pageOf(filteredPapers())) {
    const count = visible.filter((p) => selected.has(p.id)).length;
    $("checkPage").checked = Boolean(count) && count === visible.length;
    $("checkPage").indeterminate = Boolean(count) && count < visible.length;
    $("bulkBar").classList.toggle("hidden", !selected.size);
    $("bulkCount").textContent = `${selected.size} selected`;
  }

  function createRow(p) {
    const check = el("input", { type: "checkbox", checked: selected.has(p.id) });
    check.setAttribute("aria-label", `Select ${p.title}`);
    check.addEventListener("change", () => {
      if (check.checked) selected.add(p.id);
      else selected.delete(p.id);
      renderSelection();
    });

    const about = el("small", { textContent: `Grade ${p.grade}, ${p.stream}, ${p.medium}, ${p.source}, ${plural(p.downloads, "download")}` });
    const paperCell = el("td", { className: "c-paper" }, el("b", { textContent: p.title }), about);
    if (!hasPdf(p)) paperCell.append(el("small", { className: "no-pdf", textContent: " No PDF" }));

    const parent = p.schemeFor && papers.find((x) => x.id === p.schemeFor);
    if (parent) paperCell.append(el("small", { className: "linked", textContent: `Marking scheme for ${parent.title}` }));

    const actions = el("td", { className: "c-actions" });
    if (hasPdf(p)) actions.append(linkButton("Preview", p.title, () => previewPaper(p)));
    actions.append(linkButton("Edit", p.title, () => openEditor(p)));
    if (isAdmin()) actions.append(linkButton("Delete", p.title, () => deletePaper(p), true));

    return el(
      "tr",
      {},
      el("td", { className: "c-check" }, check),
      paperCell,
      el("td", { className: "c-subject", textContent: p.subject }),
      el("td", { textContent: p.year }),
      el("td", { textContent: p.type }),
      el("td", { className: p.status === "draft" ? "is-draft" : "", textContent: p.status === "draft" ? "Draft" : "Published" }),
      actions
    );
  }

  $("filterBar").addEventListener("input", filtersChanged);
  $("clearFilters").addEventListener("click", () => {
    resetFilters();
    filtersChanged();
    $("fSearch").focus();
  });
  $("checkPage").addEventListener("change", (e) => {
    for (const p of pageOf(filteredPapers())) {
      if (e.target.checked) selected.add(p.id);
      else selected.delete(p.id);
    }
    renderTable();
  });
  function turnPage(step) {
    page += step;
    renderTable();
    $("filterBar").scrollIntoView({ block: "center" });
  }
  $("prevPage").addEventListener("click", () => turnPage(-1));
  $("nextPage").addEventListener("click", () => turnPage(1));

  async function setStatus(ids, status) {
    const buttons = document.querySelectorAll("[data-bulk]");
    buttons.forEach((b) => (b.disabled = true));
    let done = 0;
    let error = "";
    for (let i = 0; i < ids.length && !error; i += STATUS_BATCH) {
      const batch = ids.slice(i, i + STATUS_BATCH);
      const res = await sendJson("/api/admin/status", { ids: batch, status });
      if (sessionLost(res)) error = "session";
      else if (!res.ok) error = res.error || "Could not change the status.";
      else done += batch.length;
    }
    buttons.forEach((b) => (b.disabled = false));
    if (error === "session") return;
    if (!error) selected.clear();
    await loadPapers();
    toast(error || `${plural(done, "paper")} ${status === "draft" ? "moved to drafts" : "published"}.`);
  }

  $("bulkBar").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-bulk]");
    if (btn) setStatus([...selected], btn.dataset.bulk);
  });

  async function deletePaper(p) {
    if (!confirm(`Move "${p.title}" to the recycle bin?`)) return;
    const res = await S.apiFetch(`/api/admin/papers/${encodeURIComponent(p.id)}`, { method: "DELETE" }, csrfToken);
    if (sessionLost(res)) return;
    if (!res.ok) {
      toast(res.error || "Could not delete the paper.");
      return;
    }
    await loadPapers();
    toast("Moved to the recycle bin.");
  }

  /* ---------- Add and edit dialog ---------- */

  document.querySelectorAll("[data-close]").forEach((btn) => {
    btn.addEventListener("click", () => btn.closest("dialog").close());
  });

  let warnedAbout = "";

  // Lists papers of the chosen subject that a marking scheme can belong to, best matches first.
  function fillSchemes(chosen) {
    const isScheme = $("e-type").value === "Marking Scheme";
    $("schemeLabel").classList.toggle("hidden", !isScheme);
    if (!isScheme) return;
    const d = readFields("e");
    const same = (p) => (p.year === d.year) + (p.grade === d.grade) + (p.medium === d.medium);
    const options = papers
      .filter((p) => p.type !== "Marking Scheme" && p.subject === d.subject && p.id !== (editing && editing.id))
      .sort((a, b) => same(b) - same(a) || Number(b.year) - Number(a.year));
    $("eScheme").replaceChildren(
      el("option", { value: "", textContent: "Not linked" }),
      ...options.map((p) => el("option", { value: p.id, textContent: `${p.title} (${p.year}, ${p.type}, ${p.medium})` }))
    );
    $("eScheme").value = options.some((p) => p.id === chosen) ? chosen : "";
  }

  $("editDialog").addEventListener("change", (e) => {
    if (e.target.closest("[data-fields]")) fillSchemes($("eScheme").value);
  });

  function openEditor(p) {
    editing = p;
    warnedAbout = "";
    $("editWarning").classList.add("hidden");
    $("saveBtn").textContent = "Save";
    $("paperForm").reset();
    $("editError").textContent = "";
    $("formHeading").textContent = p ? "Edit paper" : "Add a paper without a PDF";
    $("eTitle").value = p ? p.title : "";
    $("eStatus").value = p ? p.status : "draft";
    setFields("e", p || DEFAULTS);
    fillSchemes(p ? p.schemeFor : "");
    $("eFileNote").textContent = p && hasPdf(p)
      ? `Now: ${p.fileName || "PDF attached"}. Choose a file only to replace it.`
      : "Optional. You can add it later.";
    $("editDialog").showModal();
  }

  $("addBlank").addEventListener("click", () => openEditor(null));

  $("paperForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errorEl = $("editError");
    const details = { title: S.cleanText($("eTitle").value, S.MAX_LENGTHS.title), status: $("eStatus").value, ...readFields("e") };
    details.schemeFor = details.type === "Marking Scheme" ? $("eScheme").value : "";
    errorEl.textContent = "";
    if (!details.title || !details.subject || !details.grade || !details.year) {
      errorEl.textContent = "Fill in the title, subject, grade and paper year.";
      return;
    }
    const file = $("eFile").files[0] || null;
    if (file) {
      const check = await S.validatePdfFile(file, S.MAX_PDF_BYTES);
      if (!check.ok) {
        errorEl.textContent = check.error;
        return;
      }
    }
    // Warn once for a new match. Edits that don't touch these details stay quiet.
    const unchanged = editing && findDuplicate(editing, editing.id) === findDuplicate(details, editing.id);
    const twin = unchanged ? null : findDuplicate(details, editing ? editing.id : "");
    if (twin && warnedAbout !== twin.id) {
      warnedAbout = twin.id;
      $("editWarning").textContent = `"${twin.title}" already has the same subject, grade, year, type and medium. Save again if this is a different paper.`;
      $("editWarning").classList.remove("hidden");
      $("saveBtn").textContent = "Save anyway";
      return;
    }
    $("saveBtn").disabled = true;
    const res = await savePaper(editing && editing.id, details, file);
    $("saveBtn").disabled = false;
    if (sessionLost(res)) return;
    if (!res.ok) {
      errorEl.textContent = res.offline ? "The server can't be reached. Try again." : res.error;
      return;
    }
    $("editDialog").close();
    await loadPapers();
    toast("Paper saved.");
  });

  /* ---------- PDF preview ---------- */

  let previewUrl = "";
  let previewRun = 0;

  // The PDF is loaded as a blob so the page never frames another website.
  async function openPreview(title, getBlob, openUrl) {
    const run = ++previewRun;
    $("previewTitle").textContent = title;
    $("previewNote").textContent = "Loading PDF";
    $("previewOpen").classList.toggle("hidden", !openUrl);
    if (openUrl) $("previewOpen").href = openUrl;
    $("previewDialog").showModal();
    try {
      const blob = await getBlob();
      if (run !== previewRun) return;
      previewUrl = URL.createObjectURL(new Blob([blob], { type: "application/pdf" }));
      $("previewFrame").src = previewUrl;
      $("previewFrame").classList.remove("hidden");
      $("previewNote").textContent = "";
    } catch {
      if (run !== previewRun) return;
      $("previewNote").textContent = openUrl
        ? "This PDF can't be shown here. Use Open in new tab."
        : "This PDF can't be shown.";
    }
  }

  $("previewDialog").addEventListener("close", () => {
    previewRun++;
    $("previewFrame").removeAttribute("src");
    $("previewFrame").classList.add("hidden");
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = "";
  });

  function previewPaper(p) {
    const url = new URL(p.downloadUrl, location.href);
    url.searchParams.delete("download"); // that option forces a download instead of opening
    openPreview(
      p.title,
      async () => {
        const res = await fetch(url, { credentials: "omit" });
        if (!res.ok) throw new Error("PDF not available");
        return res.blob();
      },
      url.href
    );
  }

  /* ---------- Bulk upload ---------- */

  setFields("u", DEFAULTS);

  function titleFromFile(name) {
    const title = name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ");
    return S.cleanText(title, S.MAX_LENGTHS.title);
  }

  function yearFromFile(name) {
    const found = name.match(/(?<!\d)(?:19|20)\d{2}(?!\d)/g) || [];
    const years = [...new Set(found)].filter((y) => S.YEARS.includes(y));
    return years.length === 1 ? years[0] : "";
  }

  async function addFiles(files) {
    const problems = [];
    for (const file of files) {
      if (queue.some((q) => q.file.name === file.name && q.file.size === file.size)) continue;
      const check = await S.validatePdfFile(file, S.MAX_PDF_BYTES);
      if (!check.ok) {
        problems.push(`${file.name}: ${check.error}`);
        continue;
      }
      queue.push({ file, title: titleFromFile(file.name), year: yearFromFile(file.name), type: "", state: "", bad: false });
    }
    $("bulkError").textContent = problems.join(" ");
    renderQueue();
  }

  function renderQueue() {
    $("queueWrap").classList.toggle("hidden", !queue.length);
    $("queueInfo").textContent = queue.length ? `(${queue.length})` : "";
    $("queueCount").textContent = queue.length || "";
    $("queueCount").classList.toggle("hidden", !queue.length);
    $("queue").replaceChildren(...queue.map(createQueueRow));
    lockUpload();
  }

  function createQueueRow(q) {
    const title = el("input", { value: q.title, maxLength: S.MAX_LENGTHS.title });
    title.addEventListener("input", () => (q.title = title.value));

    const year = el("select");
    fillSelect(year, S.YEARS, "Same as above");
    year.value = q.year;
    year.addEventListener("change", () => (q.year = year.value));

    const type = el("select");
    fillSelect(type, S.PAPER_TYPES, "Same as above");
    type.value = q.type;
    type.addEventListener("change", () => (q.type = type.value));

    const actions = el(
      "div",
      { className: "q-actions" },
      linkButton("Preview", q.file.name, () => openPreview(q.title || q.file.name, async () => q.file, "")),
      linkButton("Remove", q.file.name, () => {
        queue = queue.filter((x) => x !== q);
        renderQueue();
      }, true)
    );
    q.stateEl = el("p", { className: "q-state" });
    showState(q);
    return el(
      "li",
      {},
      el("label", { className: "q-title", textContent: "Title" }, title),
      el("label", { textContent: "Year" }, year),
      el("label", { textContent: "Type" }, type),
      actions,
      q.stateEl
    );
  }

  function showState(q, state = q.state, bad = q.bad) {
    q.state = state;
    q.bad = bad;
    const kb = Math.max(1, Math.round(q.file.size / 1024));
    const size = kb < 1024 ? `${kb} KB` : `${(kb / 1024).toFixed(1)} MB`;
    q.stateEl.textContent = `${q.file.name}, ${size}${state ? `. ${state}` : ""}`;
    q.stateEl.classList.toggle("bad", bad);
  }

  function lockUpload() {
    $("uploadForm").querySelectorAll("input, select, .q-actions button").forEach((c) => (c.disabled = uploading));
    $("saveDrafts").disabled = $("savePublished").disabled = uploading || !queue.length;
  }

  $("bulkFiles").addEventListener("change", async (e) => {
    const files = [...e.target.files];
    e.target.value = "";
    await addFiles(files);
  });

  const drop = $("dropZone");
  for (const type of ["dragenter", "dragover"]) {
    drop.addEventListener(type, (e) => {
      e.preventDefault();
      if (!uploading) drop.classList.add("over");
    });
  }
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    drop.classList.remove("over");
    if (!uploading) addFiles([...e.dataTransfer.files]);
  });

  $("uploadForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (uploading || !queue.length) return;
    const status = e.submitter && e.submitter.value === "published" ? "published" : "draft";
    const shared = readFields("u");
    const errorEl = $("bulkError");
    if (!shared.subject || !shared.grade) {
      errorEl.textContent = "Select the subject and grade.";
      return;
    }
    if (queue.some((q) => !S.cleanText(q.title, S.MAX_LENGTHS.title))) {
      errorEl.textContent = "Every file needs a title.";
      return;
    }
    if (!shared.year && queue.some((q) => !q.year)) {
      errorEl.textContent = "Select a paper year, or set one on each file.";
      return;
    }
    errorEl.textContent = "";

    const twins = queue
      .map((q) => [q, findDuplicate({ ...shared, year: q.year || shared.year, type: q.type || shared.type })])
      .filter(([, twin]) => twin);
    if (twins.length) {
      const names = twins.slice(0, 5).map(([q, twin]) => `${q.title}: same details as "${twin.title}"`);
      if (twins.length > 5) names.push(`and ${twins.length - 5} more`);
      if (!confirm(`These may already be in the library:\n\n${names.join("\n")}\n\nUpload anyway?`)) return;
    }

    uploading = true;
    lockUpload();
    const total = queue.length;
    const waiting = [...queue];
    const saved = new Set();
    let stop = false;
    let finished = 0;
    waiting.forEach((q) => showState(q, "Waiting", false));
    $("bulkProgress").textContent = `0 of ${total} uploaded`;

    async function worker() {
      while (waiting.length && !stop) {
        const q = waiting.shift();
        showState(q, "Uploading", false);
        const details = {
          ...shared,
          title: S.cleanText(q.title, S.MAX_LENGTHS.title),
          year: q.year || shared.year,
          type: q.type || shared.type,
          status
        };
        const res = await savePaper("", details, q.file);
        if (res.ok) {
          saved.add(q);
          finished++;
          showState(q, "Saved", false);
          $("bulkProgress").textContent = `${finished} of ${total} uploaded`;
        } else {
          if (res.status === 401) stop = true;
          showState(q, res.offline ? "Not confirmed. Check Papers before trying again." : res.error, true);
        }
      }
    }
    await Promise.all([worker(), worker()]);

    uploading = false;
    queue = queue.filter((q) => !saved.has(q));
    queue.forEach((q) => {
      if (!q.bad) q.state = "";
    });
    renderQueue();
    $("bulkProgress").textContent = "";
    if (stop) {
      endSession("Your session ended. Sign in again to upload the remaining files.");
      return;
    }
    if (!signedIn) return;
    await loadPapers();
    if (queue.length) {
      errorEl.textContent = `${plural(queue.length, "file")} not saved. The reason is shown under each file.`;
      return;
    }
    toast(`${plural(finished, "paper")} ${status === "draft" ? "saved as drafts" : "published"}.`);
    showOnly(status);
  });

  /* ---------- Feedbacks from students ---------- */

  const KIND_NAMES = { request: "Paper request", report: "Problem report", feedback: "Rating" };
  const HISTORY_LIMIT = 500; // the API sends the latest ones only
  let showHistory = false;

  async function loadMessages() {
    const res = await api("/api/admin/messages");
    if (sessionLost(res)) return;
    if (!res.ok || !Array.isArray(res.data)) {
      toast("Could not load the feedbacks.");
      return;
    }
    messages = res.data;
    renderMessages();
  }

  function renderMessages() {
    const fresh = messages.filter((m) => !m.is_done).length;
    const handled = messages.length - fresh;
    $("messageCount").textContent = fresh || "";
    $("messageCount").classList.toggle("hidden", !fresh);
    $("mNew").textContent = `New (${fresh})`;
    $("mHistory").textContent = `History (${handled})`;
    $("mNew").setAttribute("aria-pressed", String(!showHistory));
    $("mHistory").setAttribute("aria-pressed", String(showHistory));

    const kind = $("mKind").value;
    const search = $("mSearch").value.trim().toLowerCase();
    const list = messages.filter(
      (m) =>
        m.is_done === showHistory &&
        (!kind || m.kind === kind) &&
        (!search || `${m.message} ${paperOf(m)?.title || ""}`.toLowerCase().includes(search))
    );
    if (showHistory) list.sort((a, b) => new Date(b.done_at || b.created_at) - new Date(a.done_at || a.created_at));

    const ratings = messages.filter((m) => m.rating).map((m) => m.rating);
    const average = ratings.reduce((sum, n) => sum + n, 0) / ratings.length;
    $("messageInfo").textContent =
      plural(list.length, "feedback") +
      (ratings.length ? `. Average rating ${average.toFixed(1)} out of 5 from ${plural(ratings.length, "rating")}.` : "") +
      (showHistory && handled >= HISTORY_LIMIT ? ` Only the latest ${HISTORY_LIMIT} are shown.` : "");

    const empty = kind || search ? "Nothing matches." : showHistory ? "Feedbacks you mark as done are kept here." : "No new feedbacks.";
    $("messageList").replaceChildren(...(list.length ? list.map(createMessage) : [el("li", { className: "muted", textContent: empty })]));
  }

  const paperOf = (m) => (m.paper_id ? papers.find((p) => p.id === m.paper_id) : undefined);

  function createMessage(m) {
    const paper = paperOf(m);
    const title = m.rating ? `${KIND_NAMES[m.kind]}: ${m.rating} out of 5` : KIND_NAMES[m.kind];
    const text = el(
      "div",
      {},
      el("b", { textContent: title }),
      el("p", { className: "message", textContent: m.message || "No comment" })
    );
    if (m.kind === "report") {
      text.append(el("small", { className: "line", textContent: paper ? `Paper: ${paper.title}` : "Paper no longer in the library" }));
    }
    text.append(el("small", { className: "line", textContent: `Sent ${formatDate(m.created_at)}` }));
    if (m.done_at) {
      text.append(el("small", { className: "line", textContent: `Done ${formatDate(m.done_at)}${m.done_by ? ` by ${m.done_by}` : ""}` }));
    }
    const name = `${KIND_NAMES[m.kind]} ${m.id}`;
    const row = el("li", {}, text);
    if (paper) row.append(linkButton("Edit paper", paper.title, () => openEditor(paper)));
    row.append(linkButton(m.is_done ? "Move back to New" : "Mark done", name, () => changeMessage(m, "PUT")));
    if (isAdmin()) {
      row.append(linkButton("Delete", name, () => confirm("Delete this feedback for good?") && changeMessage(m, "DELETE"), true));
    }
    return row;
  }

  async function changeMessage(m, method) {
    const path = `/api/admin/messages/${m.id}`;
    const res = method === "PUT" ? await sendJson(path, { done: !m.is_done }, "PUT") : await api(path, method);
    if (sessionLost(res)) return;
    toast(!res.ok ? res.error : method === "DELETE" ? "Feedback deleted." : m.is_done ? "Moved back to New." : "Moved to History.");
    await loadMessages();
  }

  function showMessages(history) {
    showHistory = history;
    renderMessages();
  }
  $("mNew").addEventListener("click", () => showMessages(false));
  $("mHistory").addEventListener("click", () => showMessages(true));
  $("messageFilters").addEventListener("input", renderMessages);

  /* ---------- Student accounts ---------- */

  const STUDENTS_PER_PAGE = 50;
  let studentPage = 1;
  let studentRequest = 0;

  async function loadStudents() {
    const request = ++studentRequest;
    const query = new URLSearchParams({ q: $("stSearch").value, state: $("stState").value, page: studentPage });
    const res = await api(`/api/admin/students?${query}`);
    if (request !== studentRequest || sessionLost(res)) return; // a newer search replaced this one
    if (!res.ok || !res.data || !Array.isArray(res.data.students)) {
      toast("Could not load the student accounts.");
      return;
    }
    const { total, students } = res.data;
    const pages = Math.max(1, Math.ceil(total / STUDENTS_PER_PAGE));
    if (studentPage > pages) {
      studentPage = pages;
      loadStudents();
      return;
    }
    $("studentInfo").textContent = plural(total, "student");
    $("studentList").replaceChildren(
      ...(students.length ? students.map(createStudent) : [el("li", { className: "muted", textContent: "No students found." })])
    );
    $("studentPager").classList.toggle("hidden", pages === 1);
    $("stPage").textContent = `Page ${studentPage} of ${pages}`;
    $("stPrev").disabled = studentPage === 1;
    $("stNext").disabled = studentPage === pages;
  }

  function createStudent(u) {
    const about = [u.email];
    if (u.grade) about.push(`Grade ${u.grade}`);
    about.push(`joined ${formatDate(u.joined)}`, u.lastLogin ? `last sign-in ${formatDate(u.lastLogin)}` : "never signed in");
    const text = el("div", {}, el("b", { textContent: u.name || "No name" }), el("small", { textContent: about.join(", ") }));
    if (!u.isActive) text.append(el("small", { className: "no-pdf", textContent: " Access removed" }));
    return el(
      "li",
      {},
      text,
      linkButton("Reset password", u.email, () => {
        const password = prompt(`New password for ${u.email} (at least 8 characters):`);
        if (password) changeStudent(u, { password }, "Password reset. Tell the student the new one.");
      }),
      u.isActive
        ? linkButton("Remove access", u.email, () => confirm(`Stop ${u.email} from signing in? You can undo this.`) && changeStudent(u, { isActive: false }, "Access removed."), true)
        : linkButton("Restore access", u.email, () => changeStudent(u, { isActive: true }, "Access restored.")),
      linkButton("Delete", u.email, () => confirm(`Delete the account of ${u.email} and their saved papers? This cannot be undone.`) && changeStudent(u, null, "Account deleted."), true)
    );
  }

  async function changeStudent(u, data, done) {
    const path = `/api/admin/users/${u.id}`;
    const res = data ? await sendJson(path, data, "PUT") : await api(path, "DELETE");
    if (sessionLost(res)) return;
    toast(res.ok ? done : res.error);
    await loadStudents();
  }

  let studentTimer = 0;
  $("studentFilters").addEventListener("input", () => {
    clearTimeout(studentTimer);
    studentPage = 1;
    studentTimer = setTimeout(loadStudents, 250);
  });
  $("studentFilters").addEventListener("submit", (e) => e.preventDefault());
  $("stPrev").addEventListener("click", () => {
    studentPage--;
    loadStudents();
  });
  $("stNext").addEventListener("click", () => {
    studentPage++;
    loadStudents();
  });

  /* ---------- Recycle bin ---------- */

  async function loadBin() {
    const res = await api("/api/admin/bin");
    if (sessionLost(res)) return;
    if (!res.ok || !Array.isArray(res.data)) {
      toast("Could not load the recycle bin.");
      return;
    }
    const rows = res.data.map((raw) => {
      const p = S.normalizePaperRecord(raw);
      return el(
        "li",
        {},
        el("div", {}, el("b", { textContent: p.title }), el("small", { textContent: `${p.subject}, ${p.year}, ${p.type}. Deleted ${formatDate(raw.deletedAt)}` })),
        ...(hasPdf(p) ? [linkButton("Preview", p.title, () => previewPaper(p))] : []),
        linkButton("Restore", p.title, () => changeBin(p, "POST")),
        linkButton("Delete for good", p.title, () => confirm(`Delete "${p.title}" and its PDF for good? This cannot be undone.`) && changeBin(p, "DELETE"), true)
      );
    });
    $("binList").replaceChildren(...(rows.length ? rows : [el("li", { className: "muted", textContent: "The recycle bin is empty." })]));
  }

  async function changeBin(p, method) {
    const res = await api(`/api/admin/bin/${encodeURIComponent(p.id)}`, method);
    if (sessionLost(res)) return;
    toast(!res.ok ? res.error : method === "POST" ? "Paper restored." : "Paper deleted for good.");
    await Promise.all([loadBin(), loadPapers()]);
  }

  /* ---------- Activity ---------- */

  const ACTIONS = {
    CREATE: "added",
    UPDATE: "edited",
    DELETE: "moved to the recycle bin",
    RESTORE: "restored",
    PURGE: "deleted for good",
    IMPORT: "imported a backup",
    TEAM: "changed the team",
    STUDENT: "managed a student account",
    NOTICE: "changed the notice",
    SECURITY: "changed security"
  };
  let oldestActivity = 0;

  async function loadActivity(before = 0) {
    const res = await api(`/api/admin/activity${before ? `?before=${before}` : ""}`);
    if (sessionLost(res)) return;
    if (!res.ok || !Array.isArray(res.data)) {
      toast("Could not load the activity.");
      return;
    }
    const rows = res.data.map((a) =>
      el(
        "li",
        {},
        el("div", {}, el("b", { textContent: a.details || "No details" }), el("small", { textContent: `${a.who} ${ACTIONS[a.action] || a.action}` })),
        el("small", { textContent: formatDate(a.at) })
      )
    );
    if (!before) $("activityList").replaceChildren();
    $("activityList").append(...rows);
    if (!before && !rows.length) $("activityList").append(el("li", { className: "muted", textContent: "Nothing recorded yet." }));
    if (rows.length) oldestActivity = res.data[res.data.length - 1].id;
    $("moreActivity").classList.toggle("hidden", rows.length < 50);
  }

  $("moreActivity").addEventListener("click", () => loadActivity(oldestActivity));

  /* ---------- Team ---------- */

  async function loadTeam() {
    const res = await api("/api/admin/users");
    if (sessionLost(res)) return;
    if (!res.ok || !Array.isArray(res.data)) {
      toast("Could not load the team.");
      return;
    }
    $("teamList").replaceChildren(...res.data.map(createPerson));
  }

  function createPerson(u) {
    const about = [u.role === "admin" ? "Admin" : "Editor", u.twoStep ? "two-step login on" : "two-step login off"];
    if (u.isMe) about.push("you");
    if (!u.isActive) about.push("no access");
    const row = el("li", {}, el("div", {}, el("b", { textContent: u.email }), el("small", { textContent: about.join(", ") })));
    if (u.isMe) return row;
    const other = u.role === "admin" ? "editor" : "admin";
    const change = (label, question, data, danger) =>
      linkButton(label, u.email, () => confirm(question) && changePerson(u, data), danger);
    row.append(
      change(`Make ${other}`, `Make ${u.email} an ${other}?`, { role: other }),
      linkButton("Reset password", u.email, () => {
        const password = prompt(`New password for ${u.email} (at least 12 characters):`);
        if (password) changePerson(u, { password });
      })
    );
    if (u.twoStep) row.append(change("Turn off two-step", `Turn off two-step login for ${u.email}?`, { resetTwoStep: true }));
    row.append(
      u.isActive
        ? change("Remove access", `Remove access for ${u.email}? You can restore it later.`, { isActive: false }, true)
        : change("Restore access", `Let ${u.email} sign in again?`, { isActive: true })
    );
    return row;
  }

  async function changePerson(u, data) {
    const res = await sendJson(`/api/admin/users/${u.id}`, data, "PUT");
    if (sessionLost(res)) return;
    toast(res.ok ? `${u.email} updated and signed out.` : res.error);
    await loadTeam();
  }

  $("teamForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("teamError").textContent = "";
    $("teamSubmit").disabled = true;
    const res = await sendJson("/api/admin/users", { email: $("tEmail").value, role: $("tRole").value, password: $("tPassword").value });
    $("teamSubmit").disabled = false;
    if (sessionLost(res)) return;
    if (!res.ok) {
      $("teamError").textContent = res.error;
      return;
    }
    $("teamForm").reset();
    toast("Person added.");
    await loadTeam();
  });

  /* ---------- Settings ---------- */

  async function loadSettings() {
    renderTwoStep();
    if (!isAdmin()) return;
    const res = await api("/api/admin/notice");
    if (sessionLost(res) || !res.ok) return;
    $("nMessage").value = res.data.message;
    $("nEnds").value = res.data.endsOn;
  }

  $("noticeForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("noticeError").textContent = "";
    $("noticeSubmit").disabled = true;
    const message = $("nMessage").value.trim();
    const res = await sendJson("/api/admin/notice", { message, endsOn: $("nEnds").value }, "PUT");
    $("noticeSubmit").disabled = false;
    if (sessionLost(res)) return;
    if (res.ok) toast(message ? "Notice saved." : "Notice removed.");
    else $("noticeError").textContent = res.error;
  });

  function renderTwoStep() {
    $("twoStepText").textContent = twoStep
      ? "On. Signing in needs your password and a code from your phone."
      : "Off. Turn it on so a stolen password is not enough to sign in.";
    $("sCodeLabel").classList.toggle("hidden", !twoStep);
    $("twoStepSubmit").textContent = twoStep ? "Turn off" : "Turn on";
  }

  // Back to the first step, with every secret removed from the page.
  function resetTwoStep() {
    $("twoStepForm").reset();
    $("twoStepSetup").reset();
    $("twoStepError").textContent = $("setupError").textContent = "";
    $("qrKey").textContent = $("recoveryCodes").textContent = "";
    $("qrLink").removeAttribute("href");
    $("qr").width = 0;
    $("twoStepForm").classList.remove("hidden");
    $("twoStepSetup").classList.add("hidden");
    $("recovery").classList.add("hidden");
    renderTwoStep();
  }

  function drawQr(rows) {
    const scale = 5;
    const margin = 4;
    const canvas = $("qr");
    canvas.width = canvas.height = (rows.length + margin * 2) * scale;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#000";
    rows.forEach((row, y) => {
      [...row].forEach((dark, x) => {
        if (dark === "1") ctx.fillRect((x + margin) * scale, (y + margin) * scale, scale, scale);
      });
    });
  }

  $("twoStepForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("twoStepError").textContent = "";
    $("twoStepSubmit").disabled = true;
    const path = twoStep ? "/api/admin/two-step/off" : "/api/admin/two-step/start";
    const res = await sendJson(path, { password: $("sPassword").value, code: $("sCode").value });
    $("twoStepSubmit").disabled = false;
    if (sessionLost(res)) return;
    if (!res.ok) {
      $("twoStepError").textContent = res.error;
      return;
    }
    if (twoStep) {
      twoStep = false;
      resetTwoStep();
      toast("Two-step login is off.");
      return;
    }
    $("twoStepForm").reset();
    $("twoStepForm").classList.add("hidden");
    $("twoStepSetup").classList.remove("hidden");
    drawQr(res.data.qr);
    $("qrKey").textContent = res.data.secret.match(/.{4}/g).join(" ");
    $("qrLink").href = res.data.uri;
    $("setupCode").focus();
  });

  $("twoStepSetup").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("setupError").textContent = "";
    $("setupSubmit").disabled = true;
    const res = await sendJson("/api/admin/two-step/confirm", { code: $("setupCode").value });
    $("setupSubmit").disabled = false;
    if (sessionLost(res)) return;
    if (!res.ok) {
      $("setupError").textContent = res.error;
      return;
    }
    twoStep = true;
    resetTwoStep();
    $("twoStepForm").classList.add("hidden");
    $("recovery").classList.remove("hidden");
    $("recoveryCodes").textContent = res.data.recoveryCodes.join("\n");
  });

  $("recoveryDone").addEventListener("click", resetTwoStep);

  $("passwordForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errorEl = $("pwError");
    const currentPassword = $("pwCurrent").value;
    const newPassword = $("pwNew").value;
    errorEl.textContent = "";
    if (!currentPassword) errorEl.textContent = "Enter your current password.";
    else if (newPassword.length < 12) errorEl.textContent = "The new password needs at least 12 characters.";
    else if (newPassword === currentPassword) errorEl.textContent = "Choose a password you are not using now.";
    else if (newPassword !== $("pwAgain").value) errorEl.textContent = "The new passwords do not match.";
    if (errorEl.textContent) return;

    $("pwSubmit").disabled = true;
    const res = await sendJson("/api/account/password", { currentPassword, newPassword });
    $("pwSubmit").disabled = false;
    if (sessionLost(res)) return;
    if (!res.ok) {
      errorEl.textContent = res.offline ? "The server can't be reached. Try again." : res.error;
      return;
    }
    const email = $("pwUser").value;
    $("passwordForm").reset();
    $("pwUser").value = email;
    toast("Password changed. Other devices were signed out.");
  });

  $("exportBtn").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(papers, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    el("a", { href: url, download: `shariq-papers-backup-${new Date().toISOString().slice(0, 10)}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  $("importBtn").addEventListener("click", () => $("importFile").click());
  $("importFile").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > S.MAX_IMPORT_BYTES) {
      toast("The backup file is larger than 2 MB.");
      return;
    }
    let parsed;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      toast("This file is not a valid backup.");
      return;
    }
    const check = S.validateImportBatch(parsed);
    if (!check.ok) {
      toast(check.error);
      return;
    }
    if (!confirm(`Import ${plural(check.records.length, "paper")}? Papers with the same ID will be replaced.`)) return;
    const res = await sendJson("/api/admin/import", { papers: check.records });
    if (sessionLost(res)) return;
    if (!res.ok) {
      toast(res.error || "Import failed.");
      return;
    }
    await loadPapers();
    toast(`${plural(check.records.length, "paper")} imported.`);
  });

  renderQueue();
  showSection(false);
  showView();
})();
