// Motion for the landing page. Everything here is decoration: the page works without it.
(function () {
  "use strict";

  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  const mouse = window.matchMedia("(hover: hover) and (pointer: fine)");
  const $ = (id) => document.getElementById(id);

  /* The sheet with the question and its marking scheme */
  const flip = $("flip");
  $("flipBtn").addEventListener("click", () => {
    const turned = flip.classList.toggle("turned");
    $("flipBtn").textContent = turned ? "Show the question" : "Show the marking scheme";
    $("faceFront").setAttribute("aria-hidden", String(turned));
    $("faceBack").setAttribute("aria-hidden", String(!turned));
  });

  /* The paper stack follows the pointer and fans out while you scroll past it */
  const intro = $("intro");
  const stack = $("stack");
  let visible = true;
  let frame = 0;
  const now = { x: 0, y: 0, spread: 0 };
  const goal = { x: 0, y: 0, spread: 0 };

  function draw() {
    frame = 0;
    let moving = false;
    for (const key of Object.keys(now)) {
      const gap = goal[key] - now[key];
      if (Math.abs(gap) > 0.002) {
        now[key] += gap * 0.12;
        moving = true;
      } else {
        now[key] = goal[key];
      }
    }
    stack.style.setProperty("--tilt-x", `${(now.y * -9).toFixed(2)}deg`);
    stack.style.setProperty("--tilt-y", `${(now.x * 13).toFixed(2)}deg`);
    stack.style.setProperty("--spread", now.spread.toFixed(3));
    if (moving) request();
  }

  function request() {
    if (!frame && visible && !calm.matches) frame = requestAnimationFrame(draw);
  }

  intro.addEventListener("pointermove", (e) => {
    if (!mouse.matches) return;
    const box = intro.getBoundingClientRect();
    goal.x = ((e.clientX - box.left) / box.width) * 2 - 1;
    goal.y = ((e.clientY - box.top) / box.height) * 2 - 1;
    request();
  });
  intro.addEventListener("pointerleave", () => {
    goal.x = goal.y = 0;
    request();
  });
  window.addEventListener(
    "scroll",
    () => {
      goal.spread = Math.min(1, Math.max(0, window.scrollY / Math.max(intro.offsetHeight, 1)));
      request();
    },
    { passive: true }
  );
  new IntersectionObserver((entries) => {
    visible = entries[0].isIntersecting;
    document.querySelector(".float").style.animationPlayState = visible ? "running" : "paused";
    request();
  }).observe(intro);

  /* Paper cards lean towards the pointer */
  $("paperGrid").addEventListener("pointermove", (e) => {
    if (!mouse.matches || calm.matches) return;
    const card = e.target.closest(".paper-item");
    if (!card) return;
    const box = card.getBoundingClientRect();
    card.style.setProperty("--card-y", `${(((e.clientX - box.left) / box.width - 0.5) * 12).toFixed(1)}deg`);
    card.style.setProperty("--card-x", `${(((e.clientY - box.top) / box.height - 0.5) * -10).toFixed(1)}deg`);
  });
})();
