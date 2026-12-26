(function () {
  "use strict";

  const S = window.ShariqShared;
  const $ = (id) => document.getElementById(id);
  const token = S.studentSession.get();
  const toast = (message) => S.showToast($("toast"), message, 2600);
  const send = (path, method, data) =>
    S.apiFetch(
      path,
      data ? { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) } : { method },
      token
    );

  $("yearNow").textContent = String(new Date().getFullYear());

  let papers = [];
  let savedIds = [];

  function show(state, title, status) {
    $("title").textContent = title;
    $("status").textContent = status;
    $("account").classList.toggle("hidden", state !== "ready");
    $("signOut").classList.toggle("hidden", state !== "ready");
    $("signIn").classList.toggle("hidden", state !== "signedOut");
    $("retry").classList.toggle("hidden", state !== "error");
  }

  function signedOut(status) {
    S.studentSession.set("");
    // Nothing private stays in the page after signing out.
    for (const form of document.forms) form.reset();
    $("savedList").replaceChildren();
    show("signedOut", "My account", status);
    $("content").focus();
  }
  const sessionEnded = () => signedOut("Your session ended. Please sign in again.");

  async function load() {
    if (!token) {
      show("signedOut", "My account", "Sign in to see your saved papers and details.");
      return;
    }
    show("loading", "My account", "Loading your account...");
    const [account, list] = await Promise.all([send("/api/account", "GET"), S.apiFetch("/api/papers", { method: "GET" })]);
    if (account.status === 401) {
      sessionEnded();
      return;
    }
    if (!account.ok || !account.data || !list.ok || !Array.isArray(list.data)) {
      show("error", "My account", S.errorText(account.ok ? list : account) || "Could not load your account.");
      return;
    }
    papers = list.data.map((item) => S.normalizePaperRecord(item, { strict: false })).filter(Boolean);
    savedIds = account.data.saved;
    $("profileName").value = account.data.name;
    $("profileGrade").value = account.data.grade;
    renderSaved();
    show("ready", account.data.name || "My account", account.data.email);
  }

  /* Saved papers, last saved first */
  function renderSaved() {
    const found = savedIds.map((id) => papers.find((p) => p.id === id)).filter(Boolean);
    const missing = savedIds.length - found.length;
    $("savedTitle").textContent = found.length ? `Saved papers (${found.length})` : "Saved papers";
    const note = !found.length
      ? "Choose the bookmark on a paper to keep it here."
      : missing
        ? `${missing} more ${missing === 1 ? "is" : "are"} not in the library right now.`
        : "";
    $("savedNote").textContent = note;
    $("savedNote").classList.toggle("hidden", !note);
    $("savedList").replaceChildren(...found.map(createSaved));
  }

  function createSaved(paper) {
    const row = document.createElement("li");
    const text = document.createElement("div");
    const title = document.createElement("b");
    title.textContent = paper.title;
    const about = document.createElement("small");
    about.textContent = [paper.subject, paper.year, paper.type, `${paper.medium} medium`].join(", ");
    text.append(title, about);
    row.append(text);

    if (S.canDownload(paper)) {
      const link = S.createDownloadLink(paper, "Download PDF");
      link.setAttribute("aria-label", `Download ${paper.title}`);
      row.append(link);
    }
    for (const scheme of papers.filter((p) => p.schemeFor === paper.id && S.canDownload(p))) {
      const link = S.createDownloadLink(scheme, "Marking scheme");
      link.classList.add("scheme-link");
      link.setAttribute("aria-label", `Marking scheme for ${paper.title}`);
      row.append(link);
    }

    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Remove";
    remove.setAttribute("aria-label", `Remove ${paper.title}`);
    remove.addEventListener("click", async () => {
      remove.disabled = true;
      const res = await send(`/api/account/saved/${encodeURIComponent(paper.id)}`, "DELETE");
      remove.disabled = false;
      if (res.status === 401) {
        sessionEnded();
      } else if (!res.ok) {
        toast(S.errorText(res));
      } else {
        savedIds = savedIds.filter((id) => id !== paper.id);
        const next = row.nextElementSibling || row.previousElementSibling;
        const place = next ? [...$("savedList").children].filter((r) => r !== row).indexOf(next) : -1;
        renderSaved();
        // Keep keyboard users in the list instead of at the top of the page.
        ($("savedList").children[place]?.querySelector("button") || $("content")).focus();
        toast("Removed from your saved papers.");
      }
    });
    row.append(remove);
    return row;
  }

  /* Forms */
  function onSubmit(formId, errorId, path, method, read, done) {
    $(formId).addEventListener("submit", async (e) => {
      e.preventDefault();
      const button = e.target.querySelector('[type="submit"]');
      const { problem, ...data } = read();
      $(errorId).textContent = problem || "";
      if (problem) return;
      button.disabled = true;
      const res = await send(path, method, data);
      button.disabled = false;
      button.focus(); // turning a button off drops the keyboard focus
      if (res.status === 401) sessionEnded();
      else if (!res.ok) $(errorId).textContent = S.errorText(res);
      else done(data);
    });
  }

  onSubmit(
    "profileForm",
    "profileError",
    "/api/account",
    "PUT",
    () => {
      const name = S.cleanText($("profileName").value, 60);
      return { name, grade: $("profileGrade").value, problem: name.length < 2 && "Enter your name." };
    },
    ({ name }) => {
      $("title").textContent = name;
      toast("Changes saved.");
    }
  );
  onSubmit(
    "passwordForm",
    "passwordError",
    "/api/account/password",
    "POST",
    () => {
      const currentPassword = $("passwordOld").value;
      const newPassword = $("passwordNew").value;
      const problem = !currentPassword
        ? "Enter your current password."
        : newPassword.length < 8 && "The new password needs at least 8 characters.";
      return { currentPassword, newPassword, problem };
    },
    () => {
      $("passwordForm").reset();
      toast("Password changed. Other devices were signed out.");
    }
  );
  onSubmit(
    "deleteForm",
    "deleteError",
    "/api/account",
    "DELETE",
    () => ({ password: $("deletePassword").value, problem: !$("deletePassword").value && "Enter your password." }),
    () => signedOut("Your account was deleted.")
  );

  $("signOut").addEventListener("click", async () => {
    await send("/api/auth/logout", "POST");
    signedOut("You are signed out.");
  });
  $("retry").addEventListener("click", load);
  // The browser's Back button can show an old copy of this page after signing out.
  window.addEventListener("pageshow", (e) => {
    if (e.persisted && S.studentSession.get() !== token) location.reload();
  });

  load();
})();
