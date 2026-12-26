(function () {
  "use strict";

  const S = window.ShariqShared;
  const $ = (id) => document.getElementById(id);

  let papers = [];
  let csrfToken = "";
  let isAuthenticated = false;
  let isSampleMode = false;
  const saved = new Set();

  // Populate filter dropdowns using safe DOM APIs (no innerHTML).
  S.fillSelectSafe($("gradeFilter"), S.GRADES, "Both years");
  S.fillSelectSafe($("subjectFilter"), S.SUBJECTS, "All A/L subjects");
  S.fillSelectSafe($("yearFilter"), S.YEARS, "All years");

  $("yearNow").textContent = String(new Date().getFullYear());

  function toast(message) {
    S.showToast($("toast"), message, 2600);
  }

  function updateAuthUI() {
    $("loginOpen").classList.toggle("hidden", isAuthenticated);
    $("signupOpen").classList.toggle("hidden", isAuthenticated);
    $("joinBtn").textContent = isAuthenticated ? "Open my account" : "Create account";
    $("accountOpen").classList.toggle("hidden", !isAuthenticated);
    $("savedToggle").classList.toggle("hidden", !isAuthenticated);
    if (!isAuthenticated) $("savedOnly").checked = false;
  }

  // Outline when not saved, filled when saved (see .save-link in home.css).
  function createBookmark() {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", "M6 4h12v16l-6-4.5L6 20z");
    svg.appendChild(path);
    return svg;
  }

  function createPaperCard(paper, index, schemes) {
    const article = document.createElement("article");
    article.className = "paper-item";
    article.style.setProperty("--stagger", String(Math.min(index, 8)));

    const meta = document.createElement("div");
    meta.className = "paper-meta";

    const iconDiv = document.createElement("div");
    iconDiv.className = "subject-icon";
    iconDiv.textContent = S.getSubjectIcon(paper.subject);

    const typeChip = document.createElement("span");
    typeChip.className = "type-chip";
    typeChip.textContent = paper.type;

    meta.append(iconDiv, typeChip);

    const heading = document.createElement("h3");
    heading.textContent = paper.title;

    const detail = document.createElement("div");
    detail.className = "paper-detail";
    detail.textContent = `A/L ${paper.grade} · ${paper.year} · ${paper.stream || "Common"} · ${paper.medium || "English"} medium`;

    const bottom = document.createElement("div");
    bottom.className = "paper-bottom";

    const sourceSpan = document.createElement("span");
    sourceSpan.className = "paper-source";
    sourceSpan.textContent = paper.source || "School resource";
    bottom.appendChild(sourceSpan);

    // Only render a download link when the URL passes strict scheme & path validation.
    if (S.canDownload(paper)) {
      bottom.appendChild(S.createDownloadLink(paper, "↓ Download PDF", !isSampleMode));
    } else {
      const noFile = document.createElement("span");
      noFile.className = "no-file";
      noFile.textContent = "PDF not uploaded";
      bottom.appendChild(noFile);
    }

    const extras = document.createElement("div");
    extras.className = "paper-extras";
    for (const scheme of schemes) {
      const link = S.createDownloadLink(scheme, "Marking scheme", !isSampleMode);
      link.className = "scheme-link";
      if (schemes.length > 1) link.textContent += ` (${scheme.medium})`;
      extras.appendChild(link);
    }
    if (!isSampleMode) {
      const isSaved = saved.has(paper.id);
      const save = document.createElement("button");
      save.type = "button";
      save.className = "save-link";
      save.appendChild(createBookmark());
      save.title = isSaved ? "Remove from saved papers" : "Save paper";
      save.dataset.save = paper.id;
      save.setAttribute("aria-pressed", String(isSaved));
      save.setAttribute("aria-label", `Save ${paper.title}`);
      save.addEventListener("click", () => toggleSaved(paper, save));
      extras.appendChild(save);

      const report = document.createElement("button");
      report.type = "button";
      report.className = "report-link";
      report.textContent = "Report a problem";
      report.setAttribute("aria-label", `Report a problem with ${paper.title}`);
      report.addEventListener("click", () => openMessage("report", report, paper));
      extras.appendChild(report);
    }

    article.append(meta, heading, detail, bottom, extras);
    return article;
  }

  function render() {
    const q = $("searchInput").value.trim().toLowerCase();
    const g = $("gradeFilter").value;
    const s = $("subjectFilter").value;
    const y = $("yearFilter").value;
    const t = $("typeFilter").value;
    const stream = $("streamFilter").value;
    const medium = $("mediumFilter").value;
    const onlySaved = $("savedOnly").checked;
    const sort = $("sortFilter").value;

    const matches = papers.filter((p) => {
      const hay = [p.title, p.subject, p.source, p.medium, p.year, p.stream, p.type]
        .map((v) => String(v || ""))
        .join(" ")
        .toLowerCase();
      return (
        (!q || q.split(/\s+/).every((word) => hay.includes(word))) &&
        (!g || p.grade === g) &&
        (!s || p.subject === s) &&
        (!y || p.year === y) &&
        (!t || p.type === t) &&
        (!stream || p.stream === stream) &&
        (!medium || p.medium === medium) &&
        (!onlySaved || saved.has(p.id))
      );
    });

    // A linked marking scheme shows on its paper's card, so it needs no card of its own there.
    const shown = new Set(matches.map((p) => p.id));
    const onCard = (p) => p.schemeFor && shown.has(p.schemeFor) && S.canDownload(p);
    const list = matches.filter((p) => !onCard(p));
    const schemes = new Map();
    for (const p of papers) {
      if (p.schemeFor && S.canDownload(p)) schemes.set(p.schemeFor, [...(schemes.get(p.schemeFor) || []), p]);
    }

    list.sort((a, b) => {
      if (sort === "oldest") return Number(a.year || 0) - Number(b.year || 0);
      if (sort === "az") return String(a.subject || "").localeCompare(String(b.subject || ""));
      return Number(b.year || 0) - Number(a.year || 0);
    });

    const countLabel = `Showing ${list.length} ${list.length === 1 ? "paper" : "papers"}`;
    $("resultsCount").textContent = isSampleMode
      ? `${countLabel} (sample library — connect backend for live papers)`
      : countLabel;

    const grid = $("paperGrid");
    const frag = document.createDocumentFragment();
    list.forEach((item, index) => {
      frag.appendChild(createPaperCard(item, index, schemes.get(item.id) || []));
    });
    grid.replaceChildren(frag);

    $("emptyState").classList.toggle("hidden", list.length !== 0);
    grid.classList.toggle("hidden", list.length === 0);
  }

  async function loadPapers() {
    const res = await S.apiFetch("/api/papers", { method: "GET" });
    if (res.ok && res.data) {
      const rawList = Array.isArray(res.data)
        ? res.data
        : Array.isArray(res.data.papers)
        ? res.data.papers
        : null;
      if (rawList) {
        isSampleMode = false;
        papers = rawList
          .map((item) => S.normalizePaperRecord(item, { strict: false }))
          .filter(Boolean);
        showStreamCounts();
        render();
        return;
      }
    }

    // Fallback to read-only sample papers while backend API is not running locally.
    isSampleMode = true;
    papers = S.STARTER_PAPERS.map((p) => ({ ...p }));
    render();
  }

  function signOutLocally() {
    isAuthenticated = false;
    csrfToken = "";
    saved.clear();
    S.studentSession.set("");
    updateAuthUI();
    render();
  }

  async function startStudentSession(data) {
    isAuthenticated = true;
    csrfToken = data.csrfToken;
    S.studentSession.set(csrfToken);
    updateAuthUI();
    await loadSaved();
  }

  async function loadSaved() {
    const res = await S.apiFetch("/api/account", { method: "GET" }, csrfToken);
    if (res.status === 401) {
      signOutLocally();
      return;
    }
    if (!res.ok || !res.data) return;
    saved.clear();
    for (const id of res.data.saved) saved.add(id);
    render();
  }

  async function checkStudentSession() {
    const token = S.studentSession.get();
    if (!token) return;
    const res = await S.apiFetch("/api/auth/me", { method: "GET" }, token);
    if (res.ok && res.data && res.data.authenticated === true) await startStudentSession(res.data);
    else if (res.status === 401) S.studentSession.set("");
  }

  async function toggleSaved(paper, button) {
    if (!isAuthenticated) {
      openAuth("signup");
      return;
    }
    const add = !saved.has(paper.id);
    button.disabled = true;
    const res = await S.apiFetch(`/api/account/saved/${encodeURIComponent(paper.id)}`, { method: add ? "PUT" : "DELETE" }, csrfToken);
    button.disabled = false;
    button.focus({ preventScroll: true });
    if (res.status === 401) {
      signOutLocally();
      openAuth("login");
      $("authError").textContent = "Your session ended. Please sign in again.";
      return;
    }
    if (!res.ok) {
      toast(res.offline ? "Could not save. Check your internet connection." : res.error);
      return;
    }
    if (add) saved.add(paper.id);
    else saved.delete(paper.id);
    if ($("savedOnly").checked) {
      render();
    } else {
      button.title = add ? "Remove from saved papers" : "Save paper";
      button.setAttribute("aria-pressed", String(add));
    }
    toast(add ? "Added to your saved papers." : "Removed from your saved papers.");
  }

  function resetFilters() {
    ["searchInput", "gradeFilter", "subjectFilter", "yearFilter", "typeFilter", "streamFilter", "mediumFilter"].forEach((id) => {
      $(id).value = "";
    });
    $("savedOnly").checked = false;
    $("sortFilter").value = "newest";
    render();
  }

  function openModal(id) {
    $(id).classList.remove("hidden");
  }

  function closeModal(el) {
    if (!el || el.classList.contains("hidden")) return;
    el.classList.add("hidden");
    if (el.id === "messageModal" && messageOpener) {
      messageOpener.focus();
    }
  }

  ["searchInput", "gradeFilter", "subjectFilter", "yearFilter", "typeFilter", "streamFilter", "mediumFilter", "savedOnly", "sortFilter"].forEach((id) => {
    $(id).addEventListener(id === "searchInput" ? "input" : "change", render);
  });

  $("resetFilters").addEventListener("click", resetFilters);
  $("emptyReset").addEventListener("click", resetFilters);

  $("menuToggle").addEventListener("click", () => {
    const nav = $("mainNav");
    const open = nav.classList.toggle("open");
    $("menuToggle").setAttribute("aria-expanded", String(open));
  });

  document.querySelectorAll("#mainNav a").forEach((anchor) => {
    anchor.addEventListener("click", () => {
      $("mainNav").classList.remove("open");
      $("menuToggle").setAttribute("aria-expanded", "false");
    });
  });

  /* Shortcuts into the library */
  function showInLibrary(id, value) {
    resetFilters();
    $(id).value = value;
    render();
    $("papers").scrollIntoView();
  }

  $("quickSearch").addEventListener("submit", (e) => {
    e.preventDefault();
    showInLibrary("searchInput", $("quickInput").value.trim());
  });
  document.querySelectorAll("[data-stream]").forEach((btn) => {
    btn.addEventListener("click", () => showInLibrary("streamFilter", btn.dataset.stream));
  });
  document.querySelectorAll("[data-medium]").forEach((btn) => {
    btn.addEventListener("click", () => showInLibrary("mediumFilter", btn.dataset.medium));
  });

  function showStreamCounts() {
    if (isSampleMode) return;
    document.querySelectorAll("[data-stream]").forEach((btn) => {
      const count = papers.filter((p) => p.stream === btn.dataset.stream).length;
      btn.querySelector("em").textContent = count ? `${count} ${count === 1 ? "paper" : "papers"}` : "No papers yet";
    });
  }

  /* Sign in and create account */
  let authMode = "login";
  // The account page sends signed-out students here, and gets them back afterwards.
  const fromAccountPage = location.hash === "#sign-in";

  function openAuth(mode) {
    authMode = mode;
    const isSignup = mode === "signup";
    $("authForm").reset();
    $("authError").textContent = "";
    $("authHeading").textContent = isSignup ? "Create your account" : "Sign in";
    $("authSubmit").textContent = isSignup ? "Create account" : "Sign in";
    $("authSwitchText").textContent = isSignup ? "Already have an account?" : "New here?";
    $("authSwitch").textContent = isSignup ? "Sign in" : "Create account";
    $("authPassword").autocomplete = isSignup ? "new-password" : "current-password";
    document.querySelectorAll("[data-signup]").forEach((node) => node.classList.toggle("hidden", !isSignup));
    if (!$("authDialog").open) $("authDialog").showModal();
    $(isSignup ? "authName" : "authEmail").focus();
  }

  $("loginOpen").addEventListener("click", () => openAuth("login"));
  $("signupOpen").addEventListener("click", () => openAuth("signup"));
  $("authSwitch").addEventListener("click", () => openAuth(authMode === "signup" ? "login" : "signup"));
  $("joinBtn").addEventListener("click", () => (isAuthenticated ? location.assign("account.html") : openAuth("signup")));
  document.querySelectorAll("[data-close-dialog]").forEach((btn) => {
    btn.addEventListener("click", () => btn.closest("dialog").close());
  });

  const sendJson = (path, method, data) =>
    S.apiFetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }, csrfToken);

  $("authForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const isSignup = authMode === "signup";
    const name = S.cleanText($("authName").value, 60);
    const email = S.cleanText($("authEmail").value, S.MAX_LENGTHS.email);
    const password = $("authPassword").value;
    const errorEl = $("authError");
    errorEl.textContent = "";
    if (isSignup && name.length < 2) errorEl.textContent = "Enter your name.";
    else if (!email || !password) errorEl.textContent = "Enter your email and password.";
    else if (isSignup && password.length < 8) errorEl.textContent = "The password needs at least 8 characters.";
    if (errorEl.textContent) return;

    $("authSubmit").disabled = true;
    const res = isSignup
      ? await sendJson("/api/auth/signup", "POST", { name, email, password, grade: $("authGrade").value, website: $("authWebsite").value })
      : await sendJson("/api/auth/login", "POST", { email, password });
    $("authSubmit").disabled = false;

    if (res.ok && res.data && (res.data.needCode || res.data.role !== "student")) {
      if (res.data.csrfToken) S.apiFetch("/api/auth/logout", { method: "POST" }, res.data.csrfToken);
      errorEl.textContent = "This is a staff account. Sign in on the admin page.";
      return;
    }
    if (!res.ok || !res.data || res.data.authenticated !== true) {
      errorEl.textContent = S.errorText(res) || "Could not sign in.";
      return;
    }
    $("authForm").reset();
    $("authDialog").close();
    if (fromAccountPage) {
      S.studentSession.set(res.data.csrfToken);
      location.assign("account.html");
      return;
    }
    await startStudentSession(res.data);
    toast(isSignup ? "Your account is ready." : "You are signed in.");
  });

  document.querySelectorAll("[data-close]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.closest(".modal-backdrop")));
  });

  document.querySelectorAll(".modal-backdrop").forEach((modal) => {
    modal.addEventListener("click", (e) => {
      if (e.target === modal) closeModal(modal);
    });
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeModal($("messageModal"));
      return;
    }
    if (
      e.key === "/" &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)
    ) {
      e.preventDefault();
      $("searchInput").focus();
    }
  });

  /* Paper requests, problem reports and feedback */
  const MESSAGE_TYPES = {
    request: ["Request a paper", "We read every request. Papers are added when we can find them.", "Which paper do you need? Include the subject, year and medium."],
    report: ["Report a problem", "", "Anything else we should know? (optional)"],
    feedback: ["Give feedback", "Your answer helps us improve the website.", "What should we improve? (optional)"]
  };
  let messageKind = "";
  let messagePaper = null;
  let messageOpener = null;

  function openMessage(kind, opener, paper = null) {
    const [heading, intro, label] = MESSAGE_TYPES[kind];
    messageKind = kind;
    messagePaper = paper;
    messageOpener = opener;
    $("messageForm").reset();
    $("messageError").textContent = "";
    $("messageHeading").textContent = heading;
    $("messageIntro").textContent = paper ? paper.title : intro;
    $("messageLabel").textContent = label;
    $("ratingField").classList.toggle("hidden", kind !== "feedback");
    $("problemField").classList.toggle("hidden", kind !== "report");
    openModal("messageModal");
    if (kind === "feedback") document.querySelector('input[name="rating"]').focus();
    else $(kind === "report" ? "problem" : "messageText").focus();
  }

  document.querySelectorAll("[data-message]").forEach((btn) => {
    btn.addEventListener("click", () => openMessage(btn.dataset.message, btn));
  });

  $("messageForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errorEl = $("messageError");
    const text = $("messageText").value.trim();
    const rating = document.querySelector('input[name="rating"]:checked');
    errorEl.textContent = "";
    if (messageKind === "feedback" && !rating) {
      errorEl.textContent = "Choose a number from 1 to 5.";
      return;
    }
    if (messageKind === "request" && text.length < 3) {
      errorEl.textContent = "Tell us which paper you need.";
      return;
    }
    const body = { kind: messageKind, message: text, website: $("website").value };
    if (messageKind === "feedback") body.rating = Number(rating.value);
    if (messageKind === "report") {
      body.paperId = messagePaper.id;
      body.message = [$("problem").value, text].filter(Boolean).join(". ");
    }
    $("messageSubmit").disabled = true;
    const res = await S.apiFetch("/api/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    $("messageSubmit").disabled = false;
    if (!res.ok) {
      errorEl.textContent = res.offline ? "Could not send. Check your internet connection and try again." : res.error;
      return;
    }
    closeModal($("messageModal"));
    toast("Thank you. Your message was sent.");
  });

  async function loadNotice() {
    const res = await S.apiFetch("/api/notice", { method: "GET" });
    const message = res.ok && res.data && typeof res.data.message === "string" ? res.data.message : "";
    $("siteNotice").textContent = message;
    $("siteNotice").classList.toggle("hidden", !message);
  }

  function initScrollReveal() {
    const targets = document.querySelectorAll(".section-heading, .filter-panel, .streams h2, .shelf, .sides .wrap > *, .medium-list, .join .wrap > *, .faq .wrap, footer");
    if (!targets.length) return;

    const prefersReduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced || typeof IntersectionObserver === "undefined") {
      return;
    }

    targets.forEach((el, idx) => {
      el.classList.add("reveal");
      el.style.setProperty("--reveal-delay", `${Math.min(idx % 3, 2) * 70}ms`);
    });

    const observer = new IntersectionObserver(
      (entries, obs) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            obs.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.1 }
    );
    targets.forEach((el) => observer.observe(el));
  }

  function initScrollEffects() {
    const prefersReduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) return;

    let ticking = false;
    function updateScrollVars() {
      ticking = false;
      const doc = document.documentElement;
      const maxScroll = Math.max(doc.scrollHeight - window.innerHeight, 1);
      const progress = Math.min(Math.max(window.scrollY / maxScroll, 0), 1);
      doc.style.setProperty("--scroll-progress", progress.toFixed(4));
    }

    window.addEventListener(
      "scroll",
      () => {
        if (!ticking) {
          ticking = true;
          requestAnimationFrame(updateScrollVars);
        }
      },
      { passive: true }
    );
    updateScrollVars();
  }

  updateAuthUI();
  initScrollReveal();
  initScrollEffects();
  checkStudentSession().then(() => {
    if (fromAccountPage && !isAuthenticated) openAuth("login");
  });
  loadPapers();
  loadNotice();
})();
