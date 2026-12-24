(function () {
  "use strict";

  const S = window.ShariqShared;
  const $ = (id) => document.getElementById(id);

  // All auth & paper state stays strictly in memory (no hardcoded password, no sessionStorage auth flag).
  let papers = [];
  let csrfToken = "";
  let isAdminAuthenticated = false;

  S.fillSelectSafe($("paperGrade"), S.GRADES, "Select A/L year");
  S.fillSelectSafe($("paperSubject"), S.SUBJECTS, "Select A/L subject");
  S.fillSelectSafe($("paperYear"), S.YEARS, "Select paper year");

  function toast(message) {
    S.showToast($("toast"), message, 2800);
  }

  function showView() {
    $("loginView").classList.toggle("hidden", isAdminAuthenticated);
    $("dashboard").classList.toggle("hidden", !isAdminAuthenticated);
    $("logout").classList.toggle("hidden", !isAdminAuthenticated);
  }

  function handleUnauthorized() {
    isAdminAuthenticated = false;
    csrfToken = "";
    papers = [];
    resetForm();
    showView();
    $("loginError").textContent = "Your admin session expired. Please sign in again.";
  }

  async function loadPapers() {
    const res = await S.apiFetch("/api/papers", { method: "GET" });
    if (res.status === 401 || res.status === 403) {
      handleUnauthorized();
      return;
    }
    if (!res.ok || !res.data) {
      toast(res.error || "Could not load papers from the server.");
      return;
    }
    const rawList = Array.isArray(res.data)
      ? res.data
      : Array.isArray(res.data.papers)
      ? res.data.papers
      : [];
    papers = rawList
      .map((item) => S.normalizePaperRecord(item, { strict: false }))
      .filter(Boolean);
    refresh();
  }

  async function checkSession() {
    const res = await S.apiFetch("/api/auth/me", { method: "GET" });
    $("backendNotice").classList.toggle("hidden", !(res.offline || res.status === 404));

    if (res.ok && res.data && res.data.authenticated === true && res.data.role === "admin") {
      isAdminAuthenticated = true;
      csrfToken = typeof res.data.csrfToken === "string" ? res.data.csrfToken : "";
      $("sStatus").textContent = "Verified";
      showView();
      await loadPapers();
      return;
    }

    isAdminAuthenticated = false;
    csrfToken = "";
    showView();
  }

  function createPaperRow(paper) {
    const row = document.createElement("div");
    row.className = "admin-paper-row";

    const info = document.createElement("div");
    const titleEl = document.createElement("b");
    titleEl.textContent = paper.title;

    const meta = document.createElement("small");
    meta.append(
      document.createTextNode(
        `A/L ${paper.grade} · ${paper.year} · ${paper.stream || "Common"} · ${paper.type} · ${paper.medium || "English"} · `
      )
    );

    const hasPdf = Boolean(paper.downloadUrl && S.isSafeDownloadUrl(paper.downloadUrl));
    const pdfTag = document.createElement("span");
    pdfTag.className = hasPdf ? "pdf-tag" : "pdf-tag none";
    pdfTag.textContent = hasPdf ? "PDF attached" : "No PDF";
    meta.appendChild(pdfTag);

    info.append(titleEl, meta);

    const actions = document.createElement("div");
    actions.className = "row-actions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.dataset.edit = paper.id;
    editBtn.textContent = "Edit";

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "delete-btn";
    delBtn.dataset.del = paper.id;
    delBtn.textContent = "Delete";

    actions.append(editBtn, delBtn);
    row.append(info, actions);
    return row;
  }

  function refresh() {
    const withPdf = papers.filter((p) => p.downloadUrl && S.isSafeDownloadUrl(p.downloadUrl)).length;
    S.animateCount($("sTotal"), papers.length, { duration: 600 });
    S.animateCount($("sPdf"), withPdf, { duration: 650 });
    S.animateCount($("sNoPdf"), papers.length - withPdf, { duration: 700 });

    const q = $("listSearch").value.trim().toLowerCase();
    const list = papers.filter((p) => {
      if (!q) return true;
      const hay = [p.title, p.subject, p.year, "grade " + p.grade, p.type, p.stream, p.medium, p.source]
        .map((v) => String(v || ""))
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });

    $("listCount").textContent = `(${list.length})`;

    const container = $("adminPaperList");
    if (list.length === 0) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = "No papers yet. Add your first paper using the form.";
      container.replaceChildren(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const item of list) {
      frag.appendChild(createPaperRow(item));
    }
    container.replaceChildren(frag);
  }

  function editPaper(id) {
    const p = papers.find((x) => x.id === id);
    if (!p) return;

    $("editId").value = p.id;
    $("paperTitle").value = p.title;
    $("paperSubject").value = p.subject;
    $("paperGrade").value = p.grade;
    $("paperYear").value = p.year;
    $("paperType").value = p.type;
    $("paperMedium").value = p.medium || "English";
    $("paperStream").value = p.stream || "Common";
    $("paperSource").value = p.source || "";
    $("formHeading").textContent = "Edit paper";
    $("cancelEdit").classList.remove("hidden");
    $("paperForm").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function deletePaper(id) {
    if (!confirm("Delete this paper permanently from the database? This cannot be undone.")) return;

    const res = await S.apiFetch(
      `/api/admin/papers/${encodeURIComponent(id)}`,
      { method: "DELETE" },
      csrfToken
    );

    if (res.status === 401 || res.status === 403) {
      handleUnauthorized();
      return;
    }
    if (!res.ok) {
      toast(res.error || "Could not delete paper.");
      return;
    }

    if ($("editId").value === id) resetForm();
    await loadPapers();
    toast("Paper deleted.");
  }

  function resetForm() {
    $("paperForm").reset();
    $("editId").value = "";
    $("formHeading").textContent = "Add a new A/L paper";
    $("cancelEdit").classList.add("hidden");
    $("uploadError").textContent = "";
  }

  $("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = S.cleanText($("adminEmail").value, S.MAX_LENGTHS.email);
    const password = $("pw").value;
    const errorEl = $("loginError");
    const submitBtn = $("loginSubmit");

    if (!email || !password) {
      errorEl.textContent = "Please enter both email and password.";
      return;
    }

    errorEl.textContent = "";
    submitBtn.disabled = true;

    const res = await S.apiFetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password })
    });

    $("pw").value = "";
    submitBtn.disabled = false;

    if (res.offline || res.status === 404) {
      $("backendNotice").classList.remove("hidden");
      errorEl.textContent = "SQL backend API is not connected yet.";
      return;
    }

    if (!res.ok || !res.data || res.data.authenticated !== true) {
      errorEl.textContent = res.error || "Invalid email or password.";
      return;
    }

    const token = typeof res.data.csrfToken === "string" ? res.data.csrfToken : "";
    if (res.data.role !== "admin") {
      await S.apiFetch("/api/auth/logout", { method: "POST" }, token);
      errorEl.textContent = "Admin privileges are required to access this portal.";
      return;
    }

    isAdminAuthenticated = true;
    csrfToken = token;
    $("backendNotice").classList.add("hidden");
    $("loginForm").reset();
    showView();
    await loadPapers();
    toast("Signed in as administrator.");
  });

  $("logout").addEventListener("click", async () => {
    await S.apiFetch("/api/auth/logout", { method: "POST" }, csrfToken);
    isAdminAuthenticated = false;
    csrfToken = "";
    papers = [];
    resetForm();
    showView();
    toast("Signed out.");
  });

  $("listSearch").addEventListener("input", refresh);

  $("adminPaperList").addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    if (btn.dataset.edit) editPaper(btn.dataset.edit);
    if (btn.dataset.del) deletePaper(btn.dataset.del);
  });

  $("cancelEdit").addEventListener("click", resetForm);

  $("paperForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errorEl = $("uploadError");
    const saveBtn = $("saveBtn");
    errorEl.textContent = "";

    const title = S.cleanText($("paperTitle").value, S.MAX_LENGTHS.title);
    const subject = $("paperSubject").value;
    const grade = $("paperGrade").value;
    const year = $("paperYear").value;
    const type = $("paperType").value;
    const stream = $("paperStream").value;
    const medium = $("paperMedium").value;
    const source = S.cleanText($("paperSource").value, S.MAX_LENGTHS.source) || "School resource";

    if (!title || !subject || !grade || !year) {
      errorEl.textContent = "Please fill in all required fields.";
      return;
    }

    const file = $("paperFile").files[0] || null;
    if (file) {
      const check = await S.validatePdfFile(file, S.MAX_PDF_BYTES);
      if (!check.ok) {
        errorEl.textContent = check.error;
        return;
      }
    }

    const editId = S.cleanText($("editId").value, S.MAX_LENGTHS.id);
    const endpoint = editId
      ? `/api/admin/papers/${encodeURIComponent(editId)}`
      : "/api/admin/papers";
    const method = editId ? "PUT" : "POST";

    let fetchOptions;
    if (file) {
      const formData = new FormData();
      formData.append("title", title);
      formData.append("subject", subject);
      formData.append("grade", grade);
      formData.append("year", year);
      formData.append("type", type);
      formData.append("stream", stream);
      formData.append("medium", medium);
      formData.append("source", source);
      formData.append("file", file, S.sanitizeFileName(file.name));
      fetchOptions = { method, body: formData };
    } else {
      fetchOptions = {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, subject, grade, year, type, stream, medium, source })
      };
    }

    saveBtn.disabled = true;
    const res = await S.apiFetch(endpoint, fetchOptions, csrfToken);
    saveBtn.disabled = false;

    if (res.status === 401 || res.status === 403) {
      handleUnauthorized();
      return;
    }
    if (!res.ok) {
      errorEl.textContent = res.error || "Could not save paper.";
      return;
    }

    resetForm();
    await loadPapers();
    toast("Paper saved successfully.");
  });

  $("exportBtn").addEventListener("click", () => {
    const safeExport = papers.map((p) => ({
      id: p.id,
      title: p.title,
      subject: p.subject,
      grade: p.grade,
      year: p.year,
      type: p.type,
      medium: p.medium,
      stream: p.stream,
      source: p.source,
      fileName: p.fileName,
      downloadUrl: S.isSafeDownloadUrl(p.downloadUrl) ? p.downloadUrl : ""
    }));
    const blob = new Blob([JSON.stringify(safeExport, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `shariq-papers-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  $("importFile").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;

    if (file.size > S.MAX_IMPORT_BYTES) {
      toast("Backup file exceeds the 2 MB metadata limit.");
      return;
    }

    let parsed;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      toast("Backup file is not valid JSON.");
      return;
    }

    const validation = S.validateImportBatch(parsed);
    if (!validation.ok) {
      toast(validation.error);
      return;
    }

    if (!confirm(`Import ${validation.records.length} validated papers into the SQL database?`)) {
      return;
    }

    const res = await S.apiFetch(
      "/api/admin/import",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ papers: validation.records })
      },
      csrfToken
    );

    if (res.status === 401 || res.status === 403) {
      handleUnauthorized();
      return;
    }
    if (!res.ok) {
      toast(res.error || "Backup import failed.");
      return;
    }

    await loadPapers();
    toast("Validated backup imported.");
  });

  checkSession();
})();
