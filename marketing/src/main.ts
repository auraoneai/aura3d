import "./styles.css";

// Shared page script. The homepage and every docs page load it; each block looks for its own markup and does
// nothing when that markup is absent. The header menu is not here: it lives in /site-chrome.js.

type DemoState = "idle" | "interactive";

const APP_BASE = (window as unknown as { APP_BASE?: string }).APP_BASE
  ?? window.location.origin;

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

function track(event: string, detail: Record<string, unknown> = {}): void {
  window.dispatchEvent(new CustomEvent("aura:analytics", {
    detail: { event, ...detail }
  }));
}

function plainClick(event: MouseEvent): boolean {
  return !(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey);
}

// ─────────────────────────────────────────────────────────────
// Click-to-play demos
// ─────────────────────────────────────────────────────────────
// Demos are poster-first. No iframe gets a src until a visitor presses Play; that same action enables pointer
// input. Page scroll is never captured before Play.

const demos = [...document.querySelectorAll<HTMLElement>("[data-demo]")];
const heroStage = demos.find((stage) => stage.dataset.demoKind === "hero") ?? null;
let activeDemo: HTMLElement | null = null;

function demoFrame(stage: HTMLElement): HTMLIFrameElement | null {
  return stage.querySelector<HTMLIFrameElement>("[data-demo-frame]");
}

function demoPlayButton(stage: HTMLElement): HTMLElement | null {
  return stage.querySelector<HTMLElement>("[data-demo-play]");
}

function setDemoState(stage: HTMLElement, state: DemoState): void {
  stage.dataset.demoState = state;
  const launch = stage.querySelector<HTMLElement>(".stage-launch");
  const controls = stage.querySelector<HTMLElement>("[data-demo-controls]");
  if (launch) launch.hidden = state !== "idle";
  if (controls) controls.hidden = state === "idle";
}

function demoUrl(route: string): string {
  const separator = route.includes("?") ? "&" : "?";
  return `${APP_BASE}${route}${separator}chrome=hidden`;
}

function playDemo(stage: HTMLElement): void {
  const frame = demoFrame(stage);
  const route = stage.dataset.demoRoute;
  if (!frame || !route) return;

  if (activeDemo && activeDemo !== stage) closeDemo(activeDemo, false);

  frame.allowFullscreen = true;
  frame.src = demoUrl(route);
  frame.tabIndex = 0;
  setDemoState(stage, "interactive");
  activeDemo = stage;
  if (stage === heroStage) mountClip();

  track("cta_play_game", {
    game: stage.dataset.demoName ?? "Aura3D demo",
    route,
    placement: stage.dataset.demoKind ?? "game-card"
  });

  window.requestAnimationFrame(() => {
    frame.focus();
  });
}

function closeDemo(stage: HTMLElement, returnFocus = true): void {
  if (stage.dataset.demoState !== "interactive") return;
  const frame = demoFrame(stage);
  if (frame) {
    // Replace the frame instead of clearing its src. Removing the element tears the game's document down at once,
    // so a game that takes focus back when it loses it cannot pull focus out of the page after it has closed.
    const fresh = frame.cloneNode(false) as HTMLIFrameElement;
    fresh.removeAttribute("src");
    fresh.tabIndex = -1;
    frame.replaceWith(fresh);
    watchDemoFrame(stage, fresh);
  }
  setDemoState(stage, "idle");
  if (activeDemo === stage) activeDemo = null;
  if (stage === heroStage) mountClip();
  track("demo_close", { game: stage.dataset.demoName ?? "Aura3D demo" });
  if (returnFocus) demoPlayButton(stage)?.focus();
}

/** Escape pressed inside a same-origin game closes it, the same as Escape pressed on the page. */
function watchDemoFrame(stage: HTMLElement, frame: HTMLIFrameElement): void {
  frame.addEventListener("load", () => {
    if (!frame.src) return;
    try {
      frame.contentWindow?.document.addEventListener("keydown", (event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        closeDemo(stage, true);
      });
    } catch {
      // Cross-origin demo: the visible Close game control remains available.
    }
  });
}

for (const stage of demos) {
  const frame = demoFrame(stage);
  if (frame) watchDemoFrame(stage, frame);

  demoPlayButton(stage)?.addEventListener("click", (event) => {
    if (!plainClick(event)) return;
    event.preventDefault();
    playDemo(stage);
  });

  stage.querySelector<HTMLButtonElement>("[data-demo-close]")?.addEventListener("click", () => {
    closeDemo(stage);
  });

  for (const link of stage.querySelectorAll<HTMLAnchorElement>("[data-demo-open]")) {
    link.addEventListener("click", () => {
      track("demo_fullscreen", {
        game: stage.dataset.demoName ?? "Aura3D demo",
        route: stage.dataset.demoRoute ?? ""
      });
    });
  }
}

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  const openStages = demos.filter((stage) => stage.dataset.demoState === "interactive");
  if (openStages.length === 0) return;
  event.preventDefault();
  for (const stage of openStages) closeDemo(stage, false);
  demoPlayButton(openStages[0])?.focus();
});

// "Play a game" in the hero copy: scroll the stage into view and start the selected game.
for (const starter of document.querySelectorAll<HTMLElement>("[data-demo-start]")) {
  starter.addEventListener("click", (event) => {
    if (!heroStage || !plainClick(event)) return;
    event.preventDefault();
    heroStage.scrollIntoView({ block: "center", behavior: reducedMotion.matches ? "auto" : "smooth" });
    playDemo(heroStage);
  });
}

// ─────────────────────────────────────────────────────────────
// Hero rail and motion preview
// ─────────────────────────────────────────────────────────────
// The rail swaps which game the stage offers. A game with a data-clip gets a muted, looping preview over its
// poster: created after the page has loaded, only while the stage is on screen, and never when the visitor asks
// for reduced motion or reduced data. "Pause preview" stops it for the rest of the visit.

const railButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-rail]")];
const stagePoster = heroStage?.querySelector<HTMLImageElement>(".stage-poster") ?? null;
const stageTitle = heroStage?.querySelector<HTMLElement>("[data-stage-title]") ?? null;
const stageSummary = heroStage?.querySelector<HTMLElement>("[data-stage-summary]") ?? null;
const stageGuide = document.querySelector<HTMLAnchorElement>("[data-stage-guide]");
const clipToggle = heroStage?.querySelector<HTMLButtonElement>("[data-clip-toggle]") ?? null;

// The build stamps each rail button with a content hash of its game's posters and clip (data-media-version).
// Every URL built here carries it, so a re-shot poster or clip is never served from a week-old cache.
function mediaQuery(button: HTMLButtonElement | undefined): string {
  const version = button?.dataset.mediaVersion;
  return version ? `?v=${version}` : "";
}

const pressedRail = railButtons.find((button) => button.getAttribute("aria-pressed") === "true");
let clipBase = pressedRail?.dataset.clip ?? "";
let clipQuery = mediaQuery(pressedRail);
let clipVideo: HTMLVideoElement | null = null;
let clipHeld = false;
let clipReady = false;
let stageInView = false;

function motionAllowed(): boolean {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return !reducedMotion.matches && connection?.saveData !== true;
}

function clipOffered(): boolean {
  return clipBase !== "" && motionAllowed() && heroStage?.dataset.demoState !== "interactive";
}

function removeClip(): void {
  if (!clipVideo) return;
  clipVideo.pause();
  clipVideo.remove();
  clipVideo = null;
}

function mountClip(): void {
  removeClip();
  if (clipToggle) {
    clipToggle.hidden = !clipOffered();
    clipToggle.textContent = clipHeld ? "Play preview" : "Pause preview";
  }
  if (!stagePoster || !clipReady || clipHeld || !stageInView || !clipOffered()) return;

  const video = document.createElement("video");
  video.className = "stage-clip";
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = "auto";
  video.tabIndex = -1;
  video.setAttribute("aria-hidden", "true");
  video.src = `${clipBase}.mp4${clipQuery}`;
  video.addEventListener("playing", () => video.classList.add("is-playing"), { once: true });
  stagePoster.after(video);
  clipVideo = video;
  void video.play().catch(() => {
    // Autoplay refused: the poster stays.
  });
}

function resumeClip(): void {
  if (!clipReady || clipHeld || !stageInView || document.hidden) return;
  if (clipVideo) {
    void clipVideo.play().catch(() => undefined);
  } else {
    mountClip();
  }
}

function selectRailGame(button: HTMLButtonElement): void {
  if (!heroStage) return;
  const { play, title, summary, guide, poster, clip } = button.dataset;
  if (!play || !title || !poster) return;

  const query = mediaQuery(button);
  closeDemo(heroStage, false);
  for (const other of railButtons) other.setAttribute("aria-pressed", String(other === button));
  heroStage.dataset.demoRoute = play;
  heroStage.dataset.demoName = title;
  if (stagePoster) {
    stagePoster.srcset = `${poster}-480.webp${query} 480w, ${poster}.webp${query} 960w, ${poster}@2x.webp${query} 1440w`;
    stagePoster.src = `${poster}.webp${query}`;
    stagePoster.alt = `${title} gameplay`;
  }
  if (stageTitle) stageTitle.textContent = title;
  if (stageSummary) stageSummary.textContent = summary ?? "";
  for (const link of heroStage.querySelectorAll<HTMLAnchorElement>("[data-demo-play], [data-demo-open]")) {
    link.href = play;
  }
  const frame = demoFrame(heroStage);
  if (frame) frame.title = `${title}, playable in this page`;
  if (stageGuide && guide) stageGuide.href = guide;
  clipBase = clip ?? "";
  clipQuery = query;
  mountClip();
  track("hero_rail_select", { game: title });
}

for (const [index, button] of railButtons.entries()) {
  button.addEventListener("click", () => selectRailGame(button));
  button.addEventListener("keydown", (event) => {
    const last = railButtons.length - 1;
    let next = -1;
    if (event.key === "ArrowRight") next = index === last ? 0 : index + 1;
    else if (event.key === "ArrowLeft") next = index === 0 ? last : index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    if (next < 0) return;
    event.preventDefault();
    railButtons[next].focus();
  });
}

clipToggle?.addEventListener("click", () => {
  clipHeld = !clipHeld;
  mountClip();
  track("hero_preview_toggle", { paused: clipHeld });
});

if (heroStage && stagePoster && "IntersectionObserver" in window) {
  new IntersectionObserver((entries) => {
    stageInView = entries[entries.length - 1]?.isIntersecting ?? false;
    if (stageInView) resumeClip();
    else clipVideo?.pause();
  }, { threshold: 0.35 }).observe(heroStage);

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) clipVideo?.pause();
    else resumeClip();
  });
  reducedMotion.addEventListener("change", mountClip);

  const startPreview = (): void => {
    clipReady = true;
    mountClip();
  };
  const whenIdle = (): void => {
    if ("requestIdleCallback" in window) window.requestIdleCallback(startPreview, { timeout: 2000 });
    else setTimeout(startPreview, 600);
  };
  if (document.readyState === "complete") whenIdle();
  else window.addEventListener("load", whenIdle, { once: true });
}

// ─────────────────────────────────────────────────────────────
// Game wall genre filter
// ─────────────────────────────────────────────────────────────

const wallFilters = [...document.querySelectorAll<HTMLButtonElement>("[data-wall-filter]")];
const wallCards = [...document.querySelectorAll<HTMLElement>(".wall-card[data-genre]")];
const wallStatus = document.querySelector<HTMLElement>("[data-wall-status]");

for (const button of wallFilters) {
  button.addEventListener("click", () => {
    const genre = button.dataset.wallFilter ?? "all";
    let shown = 0;
    for (const card of wallCards) {
      const match = genre === "all" || card.dataset.genre === genre;
      card.hidden = !match;
      if (match) shown += 1;
    }
    for (const other of wallFilters) other.setAttribute("aria-pressed", String(other === button));
    if (wallStatus) wallStatus.textContent = `${(button.textContent ?? "").trim()}: ${shown} shown`;
    track("wall_filter", { genre, shown });
  });
}

// ─────────────────────────────────────────────────────────────
// Before/after comparison slider (pointer + touch + keyboard)
// ─────────────────────────────────────────────────────────────

for (const compare of document.querySelectorAll<HTMLElement>("[data-compare]")) {
  const handle = compare.querySelector<HTMLButtonElement>("[data-compare-handle]");
  let pct = 50;
  let dragging = false;

  const setSplit = (next: number): void => {
    pct = Math.max(0, Math.min(100, Math.round(next * 10) / 10));
    compare.style.setProperty("--split", `${pct}%`);
    if (handle) {
      handle.setAttribute("aria-valuenow", String(Math.round(pct)));
      handle.setAttribute("aria-valuetext", `${Math.round(pct)}% split`);
    }
  };

  const setFromClientX = (clientX: number): void => {
    const rect = compare.getBoundingClientRect();
    if (rect.width > 0) setSplit(((clientX - rect.left) / rect.width) * 100);
  };

  compare.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest("a, button:not([data-compare-handle])")) return;
    event.preventDefault();
    dragging = true;
    compare.setPointerCapture(event.pointerId);
    setFromClientX(event.clientX);
  });

  compare.addEventListener("pointermove", (event) => {
    if (!dragging) return;
    setFromClientX(event.clientX);
  });

  const endDrag = (): void => { dragging = false; };
  compare.addEventListener("pointerup", endDrag);
  compare.addEventListener("pointercancel", endDrag);
  compare.addEventListener("lostpointercapture", endDrag);

  handle?.addEventListener("keydown", (event) => {
    const step = event.shiftKey ? 10 : 2;
    if (event.key === "ArrowLeft") { event.preventDefault(); setSplit(pct - step); }
    else if (event.key === "ArrowRight") { event.preventDefault(); setSplit(pct + step); }
    else if (event.key === "Home") { event.preventDefault(); setSplit(0); }
    else if (event.key === "End") { event.preventDefault(); setSplit(100); }
  });
}

// ─────────────────────────────────────────────────────────────
// Copy buttons
// ─────────────────────────────────────────────────────────────

async function writeClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to the textarea fallback.
    }
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-1000px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  textarea.remove();
  return copied;
}

const copyButtons = [
  ...document.querySelectorAll<HTMLButtonElement>("[data-copy][data-copy-text]"),
  ...document.querySelectorAll<HTMLButtonElement>("[data-copy-target]")
];
for (const button of copyButtons) {
  let resetTimer: number | undefined;

  button.addEventListener("click", async () => {
    const targetSelector = button.dataset.copyTarget;
    const target = targetSelector ? document.querySelector<HTMLElement>(targetSelector) : null;
    const text = target
      ? (target.textContent ?? "").trim()
      : (button.dataset.copyText ?? "");
    const label = button.querySelector<HTMLElement>("[data-copy-label]");
    const originalLabel = button.dataset.copyLabel ?? label?.textContent ?? "Copy";
    button.dataset.copyLabel = originalLabel;

    const copied = await writeClipboard(text);
    if (label) label.textContent = copied ? "Copied" : "Copy failed";
    button.classList.toggle("is-copied", copied);

    if (copied) {
      if (button.classList.contains("copy-btn")) {
        track("cta_install_copy", { command: text });
      } else {
        track("code_copy", { target: targetSelector ?? "inline" });
      }
    }

    if (resetTimer) window.clearTimeout(resetTimer);
    resetTimer = window.setTimeout(() => {
      if (label) label.textContent = originalLabel;
      button.classList.remove("is-copied");
    }, 1800);
  });
}

// ─────────────────────────────────────────────────────────────
// Docs search — results appear only after typing
// ─────────────────────────────────────────────────────────────

const searchRoot = document.querySelector<HTMLElement>("[data-docs-search]");
const searchInput = searchRoot?.querySelector<HTMLInputElement>("[data-docs-search-input]");
const searchResults = searchRoot?.querySelector<HTMLElement>("[data-docs-search-results]");
const searchStatus = searchRoot?.querySelector<HTMLElement>("[data-docs-search-status]");
const searchEmpty = searchRoot?.querySelector<HTMLElement>("[data-docs-search-empty]");
const searchItems = searchRoot
  ? [...searchRoot.querySelectorAll<HTMLElement>("[data-search-item]")]
  : [];
let searchTrackTimer: number | undefined;

function updateDocsSearch(): void {
  if (!searchInput || !searchResults || !searchStatus) return;
  const rawQuery = searchInput.value.trim();
  const query = rawQuery.toLowerCase();

  if (!query) {
    searchResults.hidden = true;
    searchStatus.textContent = "";
    if (searchEmpty) searchEmpty.hidden = true;
    for (const item of searchItems) item.hidden = false;
    if (searchTrackTimer) window.clearTimeout(searchTrackTimer);
    return;
  }

  let matches = 0;
  for (const item of searchItems) {
    const link = item.querySelector<HTMLAnchorElement>("a[href]");
    const haystack = `${link?.textContent ?? ""} ${link?.dataset.searchTerms ?? ""}`.toLowerCase();
    const match = haystack.includes(query);
    item.hidden = !match;
    if (match) matches += 1;
  }

  searchResults.hidden = false;
  if (searchEmpty) searchEmpty.hidden = matches > 0;
  searchStatus.textContent = matches === 0
    ? `No docs match “${rawQuery}”.`
    : `${matches} ${matches === 1 ? "doc matches" : "docs match"} “${rawQuery}”.`;

  if (searchTrackTimer) window.clearTimeout(searchTrackTimer);
  searchTrackTimer = window.setTimeout(() => {
    track("docs_search_query", { query: rawQuery, results: matches });
  }, 500);
}

searchInput?.addEventListener("input", updateDocsSearch);

// ─────────────────────────────────────────────────────────────
// Lightweight analytics bridge + scroll depth
// ─────────────────────────────────────────────────────────────

for (const element of document.querySelectorAll<HTMLElement>("[data-analytics]")) {
  element.addEventListener("click", () => {
    track(element.dataset.analytics ?? "interaction", {
      label: (element.textContent ?? "").trim()
    });
  });
}

document.addEventListener("click", (event) => {
  const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
  if (!anchor) return;
  const href = anchor.getAttribute("href") ?? "";
  if (!/^https?:\/\//.test(href)) return;
  try {
    const host = new URL(href, window.location.href).hostname;
    if (host === "github.com" || host === "www.npmjs.com" || host === "opensource.org") {
      track("outbound_click", {
        href,
        label: (anchor.textContent ?? "").trim()
      });
    }
  } catch {
    // Ignore malformed URLs.
  }
});

const scrollDepths = [25, 50, 75, 100];
const depthsReached = new Set<number>();
let scrollTicking = false;

function measureScrollDepth(): void {
  if (scrollTicking) return;
  scrollTicking = true;
  window.requestAnimationFrame(() => {
    scrollTicking = false;
    const scrollable = document.documentElement.scrollHeight - window.innerHeight;
    const percent = scrollable <= 0 ? 100 : Math.round((window.scrollY / scrollable) * 100);
    for (const depth of scrollDepths) {
      if (percent < depth || depthsReached.has(depth)) continue;
      depthsReached.add(depth);
      track("scroll_depth", { percent: depth });
    }
  });
}

window.addEventListener("scroll", measureScrollDepth, { passive: true });
measureScrollDepth();

// ─────────────────────────────────────────────────────────────
// Restrained reveal (skipped for reduced motion)
// ─────────────────────────────────────────────────────────────

const revealElements = [...document.querySelectorAll<HTMLElement>("[data-reveal]")];

if (!reducedMotion.matches && !navigator.webdriver && "IntersectionObserver" in window && revealElements.length > 0) {
  document.body.classList.add("reveal-ready");
  const revealObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add("is-in");
      revealObserver.unobserve(entry.target);
    }
  }, { rootMargin: "0px 0px -6% 0px", threshold: 0.04 });
  for (const element of revealElements) revealObserver.observe(element);
  // Guarantee non-scrolling crawlers/renderers never see below-the-fold content stuck at opacity: 0.
  window.setTimeout(() => {
    for (const element of revealElements) {
      element.classList.add("is-in");
      revealObserver.unobserve(element);
    }
  }, 600);
}
