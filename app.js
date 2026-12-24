(function () {
  "use strict";

  const S = window.ShariqShared;
  const $ = (id) => document.getElementById(id);

  let papers = [];
  let csrfToken = "";
  let isAuthenticated = false;
  let isSampleMode = false;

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
    $("studentLogout").classList.toggle("hidden", !isAuthenticated);
  }

  function createPaperCard(paper, index) {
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
    if (paper.downloadUrl && S.isSafeDownloadUrl(paper.downloadUrl)) {
      const link = document.createElement("a");
      link.className = "download-link";
      link.href = paper.downloadUrl;
      link.download = S.sanitizeFileName(paper.fileName);
      link.rel = "noopener noreferrer";
      link.textContent = "↓ Download PDF";
      bottom.appendChild(link);
    } else {
      const noFile = document.createElement("span");
      noFile.className = "no-file";
      noFile.textContent = "PDF not uploaded";
      bottom.appendChild(noFile);
    }

    article.append(meta, heading, detail, bottom);
    return article;
  }

  function render() {
    const q = $("searchInput").value.trim().toLowerCase();
    const g = $("gradeFilter").value;
    const s = $("subjectFilter").value;
    const y = $("yearFilter").value;
    const t = $("typeFilter").value;
    const stream = $("streamFilter").value;
    const sort = $("sortFilter").value;

    const list = papers.filter((p) => {
      const hay = [p.title, p.subject, p.source, p.medium, p.year, p.stream]
        .map((v) => String(v || ""))
        .join(" ")
        .toLowerCase();
      return (
        (!q || hay.includes(q)) &&
        (!g || p.grade === g) &&
        (!s || p.subject === s) &&
        (!y || p.year === y) &&
        (!t || p.type === t) &&
        (!stream || p.stream === stream)
      );
    });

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
      frag.appendChild(createPaperCard(item, index));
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
        render();
        return;
      }
    }

    // Fallback to read-only sample papers while backend API is not running locally.
    isSampleMode = true;
    papers = S.STARTER_PAPERS.map((p) => ({ ...p }));
    render();
  }

  async function checkStudentSession() {
    const res = await S.apiFetch("/api/auth/me", { method: "GET" });
    if (res.ok && res.data && res.data.authenticated === true) {
      isAuthenticated = true;
      csrfToken = typeof res.data.csrfToken === "string" ? res.data.csrfToken : "";
    } else {
      isAuthenticated = false;
      csrfToken = "";
    }
    updateAuthUI();
  }

  function resetFilters() {
    ["searchInput", "gradeFilter", "subjectFilter", "yearFilter", "typeFilter", "streamFilter"].forEach((id) => {
      $(id).value = "";
    });
    $("sortFilter").value = "newest";
    render();
  }

  function openModal(id) {
    $(id).classList.remove("hidden");
  }

  function closeModal(el) {
    if (!el || el.classList.contains("hidden")) return;
    el.classList.add("hidden");
    if (el.id === "loginModal" && !isAuthenticated) {
      $("loginOpen").focus();
    }
  }

  ["searchInput", "gradeFilter", "subjectFilter", "yearFilter", "typeFilter", "streamFilter", "sortFilter"].forEach((id) => {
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

  $("loginOpen").addEventListener("click", () => {
    $("loginError").textContent = "";
    openModal("loginModal");
    $("loginEmail").focus();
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
      closeModal($("loginModal"));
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

  $("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = S.cleanText($("loginEmail").value, S.MAX_LENGTHS.email);
    const password = $("loginPassword").value;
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

    $("loginPassword").value = "";
    submitBtn.disabled = false;

    if (res.ok && res.data && res.data.authenticated === true) {
      isAuthenticated = true;
      csrfToken = typeof res.data.csrfToken === "string" ? res.data.csrfToken : "";
      updateAuthUI();
      $("loginForm").reset();
      closeModal($("loginModal"));
      toast("Signed in successfully.");
      await loadPapers();
      return;
    }

    if (res.offline || res.status === 404) {
      errorEl.textContent = "Student sign-in will activate once the SQL backend API is connected.";
      return;
    }

    errorEl.textContent = res.error || "Invalid email or password.";
  });

  $("studentLogout").addEventListener("click", async () => {
    await S.apiFetch("/api/auth/logout", { method: "POST" }, csrfToken);
    isAuthenticated = false;
    csrfToken = "";
    updateAuthUI();
    toast("Signed out.");
  });

  function initHeroCounters() {
    const counters = document.querySelectorAll(".hero-stats [data-count]");
    counters.forEach((el, idx) => {
      const target = Number(el.dataset.count);
      if (!Number.isFinite(target)) return;
      S.animateCount(el, target, { from: 0, duration: 750 + idx * 120 });
    });
  }

  function initScrollReveal() {
    const targets = document.querySelectorAll(".section-heading, .filter-panel, .results-line, .study-banner, footer");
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
      doc.style.setProperty("--hero-shift", `${Math.min(window.scrollY, 500) * 0.12}px`);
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
  initHeroCounters();
  initScrollReveal();
  initScrollEffects();
  checkStudentSession();
  loadPapers();
})();
