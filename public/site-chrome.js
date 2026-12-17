// Aura3D site chrome: the mobile menu in the shared header. Loaded with "defer" on every page family.
// Source: marketing/public/site-chrome.js (public/site-chrome.js is a mirror; see tools/site/site-chrome.mjs).
(() => {
  const header = document.querySelector(".site-header");
  const toggle = header && header.querySelector(".site-menu-toggle");
  const menu = header && header.querySelector(".site-nav-links");
  if (!header || !toggle || !menu) return;

  const desktop = window.matchMedia("(min-width: 861px)");
  let open = false;

  const track = (event, detail) => {
    window.dispatchEvent(new CustomEvent("aura:analytics", { detail: Object.assign({ event }, detail || {}) }));
  };
  const focusables = () =>
    Array.from(header.querySelectorAll("a[href], button:not([disabled])")).filter((node) => node.getClientRects().length > 0);

  function setMenu(next, returnFocus) {
    open = next;
    header.dataset.menu = next ? "open" : "closed";
    toggle.setAttribute("aria-expanded", String(next));
    toggle.setAttribute("aria-label", next ? "Close menu" : "Open menu");
    document.documentElement.classList.toggle("site-menu-open", next);
    if (next) {
      track("nav_open");
      window.requestAnimationFrame(() => {
        const first = menu.querySelector("a[href]");
        if (first) first.focus();
      });
    } else if (returnFocus) {
      toggle.focus();
    }
  }

  toggle.addEventListener("click", () => setMenu(!open, false));

  header.addEventListener("click", (event) => {
    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!link) return;
    track("nav_link_click", { label: (link.textContent || "").trim(), href: link.getAttribute("href") || "" });
    if (open) setMenu(false, false);
  });

  document.addEventListener("keydown", (event) => {
    if (!open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      setMenu(false, true);
      return;
    }
    if (event.key !== "Tab") return;
    const nodes = focusables();
    if (nodes.length === 0) return;
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    }
  });

  const onViewport = () => { if (open && desktop.matches) setMenu(false, false); };
  if (desktop.addEventListener) desktop.addEventListener("change", onViewport);
  else desktop.addListener(onViewport);
})();
