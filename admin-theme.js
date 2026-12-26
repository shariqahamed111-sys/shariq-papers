// Loaded in <head> so the saved look is applied before the page is drawn.
// Only display choices are stored in the browser, never anything about the account.
(function () {
  "use strict";

  const root = document.documentElement;
  const COLORS = { dark: "#050805", light: "#ffffff" };

  function read(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function save(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Private browsing can block storage. The choice then lasts until the page is closed.
    }
  }

  function apply(theme) {
    root.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]').content = COLORS[theme];
    document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
      const label = theme === "dark" ? "Light mode" : "Dark mode";
      btn.querySelector("use").setAttribute("href", theme === "dark" ? "#i-sun" : "#i-moon");
      btn.querySelector("span").textContent = label;
      btn.title = label;
    });
  }

  function applyNav(mini) {
    root.dataset.nav = mini ? "mini" : "full";
    const btn = document.getElementById("navToggle");
    if (!btn) return;
    const label = mini ? "Expand menu" : "Collapse menu";
    btn.setAttribute("aria-expanded", String(!mini));
    btn.querySelector("span").textContent = label;
    btn.title = label;
  }

  apply(read("admin-theme") === "light" ? "light" : "dark");
  applyNav(read("admin-nav") === "mini");

  document.addEventListener("DOMContentLoaded", () => {
    apply(root.dataset.theme);
    applyNav(root.dataset.nav === "mini");
    document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        apply(root.dataset.theme === "dark" ? "light" : "dark");
        save("admin-theme", root.dataset.theme);
      });
    });
    document.getElementById("navToggle").addEventListener("click", () => {
      applyNav(root.dataset.nav !== "mini");
      save("admin-nav", root.dataset.nav);
    });
  });
})();
