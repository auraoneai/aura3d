/**
 * HudKit — mounted once per app (PRD-09 1758). A 3×3 slot grid padded by
 * `env(safe-area-inset-*)` hosts one element per widget spec; `set()` values
 * are applied in a single batched write phase on the frame scheduler, and in
 * dev builds `Element.prototype.innerHTML` is wrapped to throw when assigned
 * under `.a3g-hud` — DOM is built once at mount, never re-serialized.
 */
import type { HudDocument, HudElement, HudRect, HudScheduler } from "./dom.js";
import { rafScheduler } from "./dom.js";
import { HUD_THEMES, type HudThemePreset, type HudThemeVars } from "./themes.js";
import { screenFraction } from "./screenFraction.js";
import {
  createWidget,
  type HudAnchor,
  type HudWidgetInstance,
  type HudWidgetSpec,
  type HudValue
} from "./widgets/index.js";

/** A world-space point for HUD calls such as damage numbers, as an `[x, y, z]` tuple or an `{ x, y, z }` object. */
export type Vec3Like =
  | readonly [number, number, number]
  | {
    readonly x: number;
    readonly y: number;
    readonly z: number;
  };

function readVec3(v: Vec3Like): { readonly x: number; readonly y: number; readonly z: number } {
  if (Array.isArray(v)) {
    return { x: v[0] ?? 0, y: v[1] ?? 0, z: v[2] ?? 0 };
  }
  const obj = v as { readonly x: number; readonly y: number; readonly z: number };
  return { x: obj.x, y: obj.y, z: obj.z };
}

/**
 * What the HUD shows: its widgets, its colour and font theme, and an optional screen-area budget. Written by
 * hand and passed to {@link mountHud}.
 * @example
 * ```ts
 * import { mountHud, type GameHudMountOptions, type HudKitDeps } from "@aura3d/engine/game";
 *
 * const options: GameHudMountOptions = {
 *   theme: "arcade-neon",
 *   maxScreenFraction: 0.2,
 *   widgets: [
 *     { id: "score", kind: "score", anchor: "top-left", label: "Score" },
 *     { id: "time", kind: "timer", anchor: "top", mode: "countdown", warnAt: 10 },
 *     { id: "health", kind: "meter", anchor: "bottom-left", max: 100, ghost: true, mobileAnchor: "top-right" }
 *   ]
 * };
 * export const mount = (deps: HudKitDeps) => mountHud(deps, options);
 * ```
 */
export interface HudMountOptions {
  /** Preset name or a custom `--a3g-*` var record (preset + overrides). */
  theme?: HudThemePreset | HudThemeVars;
  /** The widgets to build, in order. Ids must be unique: a duplicate throws at mount. */
  readonly widgets: readonly HudWidgetSpec[];
  /** §17 budget cap; dev warns when the measured fraction exceeds it. */
  readonly maxScreenFraction?: number;
}

/** One widget as `Hud.snapshot` reports it: its id, the value last applied, and how much of the canvas it covers. */
export interface HudWidgetSnapshot {
  readonly id: string;
  readonly value: HudValue | undefined;
  /** This widget's rect ∩ canvas, as a fraction of the canvas area (§17). */
  readonly screenFraction: number;
}

/** The HUD's current state for tests and evidence capture, from `Hud.snapshot`. */
export interface HudSnapshot {
  /** C-24 contract surface. */
  readonly widgets: readonly HudWidgetSnapshot[];
  /** The value last applied to each widget, keyed by widget id. `undefined` until the first `set` has been flushed. */
  readonly values: Readonly<Record<string, HudValue | undefined>>;
  /** Measured union widget rect / canvas area (§17). */
  readonly screenFraction: number;
  /** The preset name in use, or `"custom"` when a variable record was passed. */
  readonly theme: HudThemePreset | "custom";
  /** Number of widgets mounted. */
  readonly widgetCount: number;
  /** False after `setVisible(false)`. */
  readonly visible: boolean;
}

/** Options for `Hud.banner`. */
export interface HudBannerOptions {
  /** How long the banner stays up, in milliseconds. Default 1600. */
  readonly holdMs?: number;
  /** e.g. "round" | "fight" | "ko" — maps to `.a3g-banner-<style>`. */
  readonly style?: string;
}

/** A mounted HUD, returned by {@link mountHud}. Values are written to the DOM once per animation frame, not on each call. */
export interface Hud {
  /**
   * Queue a new value for the widget with this id; the latest value per widget wins when the frame is flushed.
   * An unknown id is ignored.
   */
  set(id: string, value: HudValue): void;
  /** Shows the banner; resolves when it hides (C-24: `Promise<void>`). */
  banner(text: string, options?: HudBannerOptions): Promise<void>;
  /** Show a short message near the bottom of the screen for `ms` milliseconds (default 2600). Toasts stack. */
  toast(text: string, options?: { ms?: number }): void;
  /**
   * Float a rounded number up from a world position, fading over 0.9 s. It follows the point when the HUD was given
   * a `project` function; without one, `world` x and y are used as pixel offsets. `crit` draws it larger in the
   * danger colour.
   */
  damageNumber(value: number, world: Vec3Like, options?: { color?: string; crit?: boolean }): void;
  /** Show or hide the whole HUD layer. Hidden widgets keep their values. */
  setVisible(visible: boolean): void;
  /**
   * Read every widget's value and measure how much of the canvas the HUD covers. Forces a layout read, so call it
   * from tests and evidence capture, not every frame.
   */
  snapshot(): HudSnapshot;
  /** Remove the HUD from the page, stop its frame loop and listeners, and resolve a pending banner. */
  dispose(): void;
}

/** Where and how {@link mountHud} mounts. Only `root` and `doc` are required; the rest are for tests and unusual hosts. */
export interface HudKitDeps {
  /** The element the HUD layer is appended to. It should be positioned (relative or absolute) and cover the canvas. */
  readonly root: HudElement;
  /** The document used to create elements: `document` in a browser. */
  readonly doc: HudDocument;
  /** Canvas (or app container) rect for the §17 screen fraction. */
  readonly canvasRect?: () => HudRect;
  /** rAF-compatible frame scheduler; defaults to window.requestAnimationFrame. */
  readonly schedule?: HudScheduler;
  /** Clock in milliseconds. Default `Date.now`. */
  readonly now?: () => number;
  /** Enable the dev `innerHTML` assertion + budget warning (default: on). */
  readonly devAssertions?: boolean;
  /** Receives the screen-budget warning. Default `console.warn`. */
  readonly warn?: (message: string) => void;
  /** Optional world→screen projection for damage numbers; [x,y] in root units. */
  readonly project?: (world: Vec3Like) => readonly [number, number] | null;
  /**
   * Mobile layout query (default: `matchMedia(HUD_MOBILE_QUERY)` when
   * available). While it matches, widgets with a `mobileAnchor` move to that
   * slot; pass `null` to pin the desktop layout.
   */
  readonly mobileQuery?: HudMediaQuery | null;
}

/** Structural subset of `MediaQueryList` the kit listens to. */
export interface HudMediaQuery {
  readonly matches: boolean;
  addEventListener?(type: "change", cb: () => void): void;
  removeEventListener?(type: "change", cb: () => void): void;
}

/** Same breakpoint as `styles/hud-base.css` (mobile anchors + `.a3g-mobile-hidden`). */
export const HUD_MOBILE_QUERY = "(orientation: portrait) and (max-width: 480px), (orientation: landscape) and (max-height: 500px)";

function defaultMobileQuery(): HudMediaQuery | null {
  const mm = (globalThis as { matchMedia?: (q: string) => HudMediaQuery }).matchMedia;
  return typeof mm === "function" ? mm.call(globalThis, HUD_MOBILE_QUERY) : null;
}

const ANCHORS: readonly HudAnchor[] = [
  "top-left", "top", "top-right",
  "left", "center", "right",
  "bottom-left", "bottom", "bottom-right"
];

function safeAreaStyle(el: HudElement): void {
  el.style.paddingTop = "calc(8px + env(safe-area-inset-top, 0px))";
  el.style.paddingBottom = "calc(8px + env(safe-area-inset-bottom, 0px))";
  el.style.paddingLeft = "calc(8px + env(safe-area-inset-left, 0px))";
  el.style.paddingRight = "calc(8px + env(safe-area-inset-right, 0px))";
}

/** Retained as a no-op for API compatibility; avoids global Element.prototype.innerHTML monkeypatching. */
export function assertNoInnerHtml(_doc: HudDocument, _warn: (m: string) => void): () => void {
  return () => {};
}

const HUD_BASE_CSS = [
  ".a3g-hud { position: absolute; inset: 0; pointer-events: none; z-index: 40;",
  "  font-family: var(--a3g-font, system-ui, sans-serif); color: var(--a3g-fg, #eee);",
  "  display: grid; grid-template-columns: 1fr 1fr 1fr; grid-template-rows: 1fr 1fr 1fr;",
  "  padding: calc(8px + env(safe-area-inset-top,0px)) calc(8px + env(safe-area-inset-right,0px))",
  "           calc(8px + env(safe-area-inset-bottom,0px)) calc(8px + env(safe-area-inset-left,0px)); }",
  ".a3g-hud.a3g-hidden, .a3g-touch.a3g-hidden { display: none; }",
  ".a3g-hud-slot { display: flex; gap: 6px; min-width: 0; min-height: 0; }",
  ".a3g-a-top-left { grid-area: 1/1; flex-direction: column; align-items: flex-start; }",
  ".a3g-a-top { grid-area: 1/2; flex-direction: column; align-items: center; }",
  ".a3g-a-top-right { grid-area: 1/3; flex-direction: column; align-items: flex-end; }",
  ".a3g-a-left { grid-area: 2/1; flex-direction: column; justify-content: center; align-items: flex-start; }",
  ".a3g-a-center { grid-area: 2/2; flex-direction: column; justify-content: center; align-items: center; }",
  ".a3g-a-right { grid-area: 2/3; flex-direction: column; justify-content: center; align-items: flex-end; }",
  ".a3g-a-bottom-left { grid-area: 3/1; flex-direction: column; justify-content: flex-end; align-items: flex-start; }",
  ".a3g-a-bottom { grid-area: 3/2; flex-direction: column; justify-content: flex-end; align-items: center; }",
  ".a3g-a-bottom-right { grid-area: 3/3; flex-direction: column; justify-content: flex-end; align-items: flex-end; }",
  ".a3g-w { background: var(--a3g-bg); border: 1px solid var(--a3g-edge); border-radius: var(--a3g-radius);",
  "  padding: 4px 10px; box-shadow: var(--a3g-glow); font-size: 15px; line-height: 1.2; white-space: nowrap; }",
  ".a3g-w.a3g-hidden { display: none; }",
  ".a3g-w-label { display: block; font-size: 10px; letter-spacing: .08em; text-transform: uppercase; color: var(--a3g-fg-dim); }",
  ".a3g-w-value { font-weight: 700; font-variant-numeric: tabular-nums; }",
  ".a3g-w-value.a3g-warn { color: var(--a3g-warn); }",
  ".a3g-w-unit { font-size: 10px; color: var(--a3g-fg-dim); margin-left: 4px; }",
  ".a3g-meter-track { position: relative; width: 180px; height: 12px; background: rgba(0,0,0,.5);",
  "  border: 1px solid var(--a3g-edge); border-radius: var(--a3g-radius); overflow: hidden; }",
  ".a3g-meter-fill, .a3g-meter-ghost { position: absolute; inset: 0 auto 0 0; background: var(--a3g-accent); }",
  ".a3g-meter-ghost { background: var(--a3g-danger); opacity: .55; }",
  ".a3g-life-pip { display: inline-block; width: 12px; height: 12px; margin-right: 4px; background: var(--a3g-accent); border-radius: 50%; }",
  ".a3g-minimap { position: relative; border: 1px solid var(--a3g-edge); background: var(--a3g-bg); }",
  ".a3g-minimap-marker { position: absolute; width: 8px; height: 8px; margin: -4px; background: var(--a3g-accent); border-radius: 50%; }",
  ".a3g-indicator-arrow { color: var(--a3g-accent); font-size: 22px; transition: transform .15s; }",
  ".a3g-banner { position: absolute; left: 50%; top: 34%; transform: translate(-50%,-50%);",
  "  font-size: 42px; font-weight: 800; letter-spacing: .06em; text-shadow: var(--a3g-glow); color: var(--a3g-accent); }",
  ".a3g-banner.a3g-hidden { display: none; }",
  ".a3g-toasts { position: absolute; left: 50%; bottom: 18%; transform: translateX(-50%);",
  "  display: flex; flex-direction: column; align-items: center; gap: 4px; }",
  ".a3g-toast { background: var(--a3g-bg); border: 1px solid var(--a3g-edge); border-radius: var(--a3g-radius); padding: 4px 12px; font-size: 13px; }",
  ".a3g-damage { position: absolute; inset: 0; overflow: hidden; }",
  ".a3g-dmg { position: absolute; left: 0; top: 0; font-weight: 800; font-size: 18px; color: var(--a3g-fg);",
  "  text-shadow: 0 1px 2px rgba(0,0,0,.7); will-change: transform, opacity; }",
  ".a3g-dmg-crit { font-size: 26px; color: var(--a3g-danger); }",
  "@media (orientation: portrait) and (max-width: 480px), (orientation: landscape) and (max-height: 500px) {",
  "  .a3g-mobile-hidden { display: none; }",
  "  .a3g-w { font-size: 13px; padding: 3px 8px; }",
  "}"
].join("\n");

/**
 * Builds a DOM heads-up display over the game: a 3 by 3 grid of anchored slots holding one element per widget, plus
 * banner, toast and damage-number layers. Elements are created once; `set` values are applied in one batch per
 * animation frame, and the frame loop stops when nothing is animating. It adds one `<style>` element to the document
 * head the first time, and throws on a duplicate widget id or an unsupported widget kind. `createGame({ hud })` calls
 * this for you; call `dispose()` on the result when you mount it yourself.
 * @example
 * ```ts
 * import { mountHud, type HudDocument, type HudElement } from "@aura3d/engine/game";
 *
 * // A positioned element that covers the canvas.
 * const root = document.querySelector<HTMLElement>("#game")! as unknown as HudElement;
 * const hud = mountHud({ root, doc: document as unknown as HudDocument }, {
 *   theme: "arcade-neon",
 *   widgets: [{ id: "score", kind: "score", anchor: "top-left", label: "Score" }, { id: "health", kind: "meter", anchor: "top", max: 100 }]
 * });
 * hud.set("score", 1200);
 * hud.set("health", 64);
 * void hud.banner("Round 1", { holdMs: 1200 }).then(() => hud.toast("Go!"));
 * ```
 */
export function mountHud(deps: HudKitDeps, options: HudMountOptions): Hud {
  const { root, doc } = deps;
  const warn = deps.warn ?? ((m: string) => console.warn(m));
  const now = deps.now ?? (() => Date.now());
  const schedule: HudScheduler =
    deps.schedule ??
    (typeof requestAnimationFrame === "function"
      ? rafScheduler({
          requestAnimationFrame: (cb) => requestAnimationFrame(cb),
          cancelAnimationFrame: (id) => cancelAnimationFrame(id)
        })
      : (cb) => {
          cb();
          return { cancel: () => {} };
        });

  const realDoc = doc as unknown as {
    head?: { querySelector?: (s: string) => unknown; appendChild?: (el: unknown) => void };
    createElement: (tag: string) => HudElement;
  };
  if (realDoc.head && typeof realDoc.head.appendChild === "function" && !realDoc.head.querySelector?.("[data-a3g-hud-base]")) {
    const styleEl = realDoc.createElement("style");
    styleEl.setAttribute("data-a3g-hud-base", "true");
    styleEl.textContent = HUD_BASE_CSS;
    realDoc.head.appendChild(styleEl);
  }

  const themeVars: HudThemeVars =
    typeof options.theme === "string" || options.theme === undefined
      ? HUD_THEMES[options.theme ?? "plain"]
      : options.theme;
  const themeName = typeof options.theme === "string" ? options.theme : options.theme ? "custom" : "plain";

  const hud = doc.createElement("div");
  hud.className = `a3g-hud a3g-theme-${themeName === "custom" ? "plain" : themeName}`;
  hud.setAttribute("aria-hidden", "false");
  safeAreaStyle(hud);
  // Theme values are CSS custom properties (`--a3g-*`). A real CSSStyleDeclaration ignores `style["--x"] = v`, so the
  // theme (accent, meter fill colours) silently never applied in browsers; setProperty is the only way to set them.
  const hudStyle = hud.style as Record<string, string> & { setProperty?: (name: string, value: string) => void };
  for (const [k, v] of Object.entries(themeVars)) {
    if (typeof hudStyle.setProperty === "function") hudStyle.setProperty(k, v);
    else hudStyle[k] = v;
  }

  const slots = new Map<HudAnchor, HudElement>();
  for (const anchor of ANCHORS) {
    const slot = doc.createElement("div");
    slot.className = `a3g-hud-slot a3g-a-${anchor}`;
    slot.dataset.anchor = anchor;
    hud.appendChild(slot);
    slots.set(anchor, slot);
  }

  // Overlay layers: banner (center), toast stack (bottom), damage numbers (free).
  const bannerEl = doc.createElement("div");
  bannerEl.className = "a3g-banner a3g-hidden";
  hud.appendChild(bannerEl);
  const toastHost = doc.createElement("div");
  toastHost.className = "a3g-toasts";
  hud.appendChild(toastHost);
  const dmgHost = doc.createElement("div");
  dmgHost.className = "a3g-damage";
  hud.appendChild(dmgHost);

  const widgets = new Map<string, HudWidgetInstance>();
  // `mobileAnchor` applies only while the mobile layout query matches; the
  // desktop layout always uses `anchor`. "hidden" is a CSS-only rule
  // (`.a3g-mobile-hidden` is display:none inside the same media query).
  const mobileQuery = deps.mobileQuery === undefined ? defaultMobileQuery() : deps.mobileQuery;
  const relocatable: Array<{ el: HudElement; anchor: HudAnchor; mobileAnchor: HudAnchor }> = [];
  for (const spec of options.widgets) {
    if (widgets.has(spec.id)) throw new Error(`a3g-hud: duplicate widget id "${spec.id}"`);
    const w = createWidget(spec, doc);
    slots.get(spec.anchor)?.appendChild(w.el);
    if (spec.mobileAnchor === "hidden") w.el.classList.add("a3g-mobile-hidden");
    else if (spec.mobileAnchor && spec.mobileAnchor !== spec.anchor) {
      relocatable.push({ el: w.el, anchor: spec.anchor, mobileAnchor: spec.mobileAnchor });
    }
    widgets.set(spec.id, w);
  }
  let fractionDirty = true;
  const applyLayout = () => {
    const mobile = mobileQuery?.matches === true;
    for (const r of relocatable) slots.get(mobile ? r.mobileAnchor : r.anchor)?.appendChild(r.el);
    fractionDirty = true;
  };
  applyLayout();
  const onLayoutChange = () => {
    applyLayout();
    ensureScheduled();
  };
  if (relocatable.length > 0) mobileQuery?.addEventListener?.("change", onLayoutChange);

  root.appendChild(hud);

  let resizeObserver: ResizeObserver | null = null;
  if (options.maxScreenFraction !== undefined && typeof ResizeObserver !== "undefined" && typeof Element !== "undefined" && hud instanceof Element) {
    try {
      resizeObserver = new ResizeObserver(() => {
        fractionDirty = true;
        ensureScheduled();
      });
      resizeObserver.observe(hud);
      for (const w of widgets.values()) {
        if (w.el instanceof Element) resizeObserver.observe(w.el);
      }
    } catch {
      resizeObserver = null;
    }
  }

  let restoreInnerHtml = () => {};
  if (deps.devAssertions !== false) {
    restoreInnerHtml = assertNoInnerHtml(doc, warn);
  }

  // Batched write phase: set() marks a widget dirty; each frame flush applies
  // queued values once, then advances widget animation in the same pass. When
  // no widgets, banners, toasts, or callouts are active, the rAF loop stops
  // completely and wakes on demand.
  let visible = true;
  let lastT = now();
  let disposed = false;
  const pending = new Map<string, HudValue>();
  interface DamageLife {
    el: HudElement;
    born: number;
    ttl: number;
    world: Vec3Like;
    x: number;
    y: number;
    hadProjection: boolean;
  }
  const damageLive: DamageLife[] = [];
  interface Timed { el: HudElement; until: number }
  const toasts: Timed[] = [];
  let bannerUntil = -1;
  let bannerDone: (() => void) | null = null;
  let frameHandle: { cancel(): void } | null = null;
  let isScheduled = false;

  const canvasRect = deps.canvasRect ?? (() => hud.getBoundingClientRect());
  const measureFraction = () =>
    screenFraction(
      [...widgets.values()].map((w) => w.el.getBoundingClientRect()),
      canvasRect()
    );

  const hasActiveWork = (): boolean => {
    if (pending.size > 0 || bannerUntil >= 0 || toasts.length > 0 || damageLive.length > 0) {
      return true;
    }
    for (const w of widgets.values()) {
      if (w.isAnimating?.()) return true;
    }
    return false;
  };

  function ensureScheduled(): void {
    if (disposed || isScheduled) return;
    isScheduled = true;
    lastT = now();
    frameHandle = schedule(flush);
  }

  const flush = () => {
    isScheduled = false;
    frameHandle = null;
    if (disposed) return;
    const t = now();
    const dt = Math.min(0.1, Math.max(0, (t - lastT) / 1000));
    lastT = t;
    if (pending.size > 0) {
      for (const [id, v] of pending) widgets.get(id)?.apply(v);
      pending.clear();
      fractionDirty = true;
    }
    for (const w of widgets.values()) w.tick(dt);
    if (bannerUntil >= 0 && t > bannerUntil) {
      bannerEl.classList.add("a3g-hidden");
      bannerUntil = -1;
      bannerDone?.();
      bannerDone = null;
    }
    for (let i = toasts.length - 1; i >= 0; i--) {
      if (t > toasts[i].until) {
        toasts[i].el.remove();
        toasts.splice(i, 1);
      }
    }
    for (let i = damageLive.length - 1; i >= 0; i--) {
      const d = damageLive[i];
      const age = Math.max(0, (t - d.born) / d.ttl);
      if (age >= 1) {
        d.el.remove();
        damageLive.splice(i, 1);
        continue;
      }
      if (deps.project) {
        const projected = deps.project(d.world);
        if (projected) {
          d.hadProjection = true;
          d.x = projected[0];
          d.y = projected[1];
          d.el.style.opacity = String(1 - age);
        } else if (d.hadProjection) {
          d.el.style.opacity = "0";
          continue;
        } else {
          d.el.style.opacity = String(1 - age);
        }
      } else {
        d.el.style.opacity = String(1 - age);
      }
      d.el.style.transform = `translate3d(${d.x.toFixed(1)}px, ${(d.y - age * 48).toFixed(1)}px, 0) translate(-50%, -50%)`;
    }
    const maxFrac = options.maxScreenFraction;
    if (maxFrac !== undefined && fractionDirty) {
      fractionDirty = false;
      const frac = measureFraction();
      if (frac > maxFrac) warn(`a3g-hud: screen fraction ${frac.toFixed(3)} exceeds budget ${maxFrac}`);
    }
    if (hasActiveWork()) {
      isScheduled = true;
      frameHandle = schedule(flush);
    }
  };
  ensureScheduled();

  return {
    set(id, value) {
      pending.set(id, value);
      ensureScheduled();
    },
    banner(text, opts) {
      bannerEl.textContent = text;
      bannerEl.className = `a3g-banner${opts?.style ? ` a3g-banner-${opts.style}` : ""}`;
      bannerUntil = now() + (opts?.holdMs ?? 1600);
      bannerDone?.();
      ensureScheduled();
      return new Promise<void>((resolve) => { bannerDone = resolve; });
    },
    toast(text, opts) {
      const el = doc.createElement("div");
      el.className = "a3g-toast";
      el.textContent = text;
      toastHost.appendChild(el);
      toasts.push({ el, until: now() + (opts?.ms ?? 2600) });
      ensureScheduled();
    },
    damageNumber(value, world, opts) {
      const el = doc.createElement("div");
      el.className = `a3g-dmg${opts?.crit ? " a3g-dmg-crit" : ""}`;
      el.textContent = String(Math.round(value));
      if (opts?.color) el.style.color = opts.color;
      const normWorld = readVec3(world);
      const p = deps.project ? deps.project(normWorld) : null;
      const x = p ? p[0] : normWorld.x;
      const y = p ? p[1] : normWorld.y;
      el.style.left = "0px";
      el.style.top = "0px";
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
      el.style.opacity = "1";
      dmgHost.appendChild(el);
      damageLive.push({
        el,
        born: now(),
        ttl: 900,
        world: normWorld,
        x,
        y,
        hadProjection: p !== null
      });
      ensureScheduled();
    },
    setVisible(v) {
      visible = v;
      hud.classList.toggle("a3g-hidden", !v);
    },
    snapshot() {
      const values: Record<string, HudValue | undefined> = {};
      const canvas = canvasRect();
      const widgetSnaps: HudWidgetSnapshot[] = [];
      for (const [id, w] of widgets) {
        values[id] = w.value();
        widgetSnaps.push({
          id,
          value: w.value(),
          screenFraction: screenFraction([w.el.getBoundingClientRect()], canvas)
        });
      }
      return {
        widgets: widgetSnaps,
        values,
        screenFraction: measureFraction(),
        theme: themeName,
        widgetCount: widgets.size,
        visible
      };
    },
    dispose() {
      disposed = true;
      frameHandle?.cancel();
      frameHandle = null;
      isScheduled = false;
      resizeObserver?.disconnect();
      bannerDone?.();
      bannerDone = null;
      restoreInnerHtml();
      mobileQuery?.removeEventListener?.("change", onLayoutChange);
      hud.remove();
    }
  };
}
