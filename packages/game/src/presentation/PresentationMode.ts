/**
 * Interactive Live Orbit Presentation Mode for `@aura3d/game` (`@aura3d/engine/game`).
 *
 * Opt-in via `?present=1` or `?presentation=true`. Drives smooth camera orbit around a target,
 * yields immediately to user pointer/wheel/keyboard input, resumes smoothly after idle, and
 * optionally renders a self-contained dark-glassmorphic live AI activity HUD pill.
 */

/** Window CustomEvent name used by external tools / Vite HMR plugins to push live activity items. */
export const PRESENTATION_ACTIVITY_EVENT = "aura3d:ai-activity" as const;

export type PresentationActivityStatus = "running" | "pass" | "warn" | "error";

export interface PresentationActivityInput {
  readonly agent?: string;
  readonly tool: string;
  readonly summary: string;
  readonly status?: PresentationActivityStatus;
  readonly durationMs?: number;
}

export interface PresentationActivityItem extends PresentationActivityInput {
  readonly id: string;
  readonly timestamp: number;
  readonly status: PresentationActivityStatus;
}

export interface PresentationCameraPose {
  readonly position: [number, number, number];
  readonly target: [number, number, number];
  readonly yaw: number;
  readonly pitch: number;
}

export interface PresentationAppLike {
  readonly canvas?: HTMLCanvasElement | EventTarget;
  readonly camera?: {
    setPose?(pose: {
      readonly position: readonly [number, number, number];
      readonly target: readonly [number, number, number];
      readonly fov?: number;
    }): void;
  };
  onFrame(callback: (frame: { readonly dt: number; readonly time?: number; readonly frame?: number }) => void): () => void;
}

export type PresentationHudPosition = "bottom-left" | "top-right";

export interface PresentationModeOptions {
  readonly target?: readonly [number, number, number];
  readonly radius?: number;
  readonly height?: number;
  readonly fov?: number;
  /** Angular orbit speed in radians per second (default `0.24`). */
  readonly speedRadPerSec?: number;
  /** Gentle vertical sinusoidal breathing amplitude in meters (default `0.15`). */
  readonly elevationAmplitude?: number;
  /** Idle duration in milliseconds before orbit auto-resumes after user interaction (default `4000`). */
  readonly autoResumeIdleMs?: number;
  /** Render dark-glassmorphic live activity HUD pill when DOM is available (default `true`). */
  readonly showFeed?: boolean;
  /** HUD title (default `"Aura3D Live Session"`). */
  readonly title?: string;
  /** HUD status badge (default `"LIVE · AI BUILD"`). */
  readonly badge?: string;
  /** Maximum number of recent activity items displayed/retained (default `5`). */
  readonly maxFeedItems?: number;
  /** Optional container element to mount the HUD inside (defaults to `document.body`). */
  readonly container?: HTMLElement | null;
  /** Corner placement for the HUD pill (default `"bottom-left"`). */
  readonly position?: PresentationHudPosition;
  /** Starting orbit yaw angle in radians (default `0`). */
  readonly initialYaw?: number;
  /** Custom pose consumer. When omitted, calls `app.camera.setPose(...)`. */
  readonly onPose?: (pose: PresentationCameraPose) => void;
  /** Optional monotonic clock in ms (defaults to `Date.now`). */
  readonly now?: () => number;
  /** Optional explicit interaction target (defaults to `app.canvas` + `window`). */
  readonly interactionTarget?: EventTarget | null;
}

export interface PresentationModeController {
  start(): void;
  pause(): void;
  resume(): void;
  toggle(): void;
  setFeedVisible(visible: boolean): void;
  pushActivity(item: PresentationActivityInput): PresentationActivityItem;
  isOrbiting(): boolean;
  getActivities(): readonly PresentationActivityItem[];
  dispose(): void;
}

const DEFAULT_SPEED_RAD_PER_SEC = 0.24;
const DEFAULT_ELEVATION_AMPLITUDE = 0.15;
const DEFAULT_AUTO_RESUME_IDLE_MS = 4000;
const DEFAULT_MAX_FEED_ITEMS = 5;
const DEFAULT_TITLE = "Aura3D Live Session";
const DEFAULT_BADGE = "LIVE · AI BUILD";
const ELEVATION_FREQ_RAD_PER_SEC = 0.65;

const STATUS_STYLE: Readonly<Record<PresentationActivityStatus, { bg: string; color: string; label: string }>> = {
  running: { bg: "rgba(56, 189, 248, 0.18)", color: "#7dd3fc", label: "RUN" },
  pass: { bg: "rgba(52, 211, 153, 0.18)", color: "#6ee7b7", label: "PASS" },
  warn: { bg: "rgba(251, 191, 36, 0.18)", color: "#fcd34d", label: "WARN" },
  error: { bg: "rgba(248, 113, 113, 0.2)", color: "#fca5a5", label: "ERR" }
};

function hasListenerApi(target: unknown): target is EventTarget {
  return (
    typeof target === "object" &&
    target !== null &&
    typeof (target as EventTarget).addEventListener === "function" &&
    typeof (target as EventTarget).removeEventListener === "function"
  );
}

/**
 * Returns `true` when `?present=1` (or `?present=true`) or `?presentation=true` (or `?presentation=1`)
 * is set on the given URL (or `location.href` when omitted). Never throws on invalid URLs.
 */
export function shouldEnablePresentationMode(url?: URL | string): boolean {
  let parsed: URL | undefined;
  if (url instanceof URL) {
    parsed = url;
  } else if (typeof url === "string") {
    const trimmed = url.trim();
    if (!trimmed) return false;
    try {
      const normalized = trimmed.startsWith("?")
        ? `https://aura3d.local/${trimmed}`
        : trimmed.includes("://") || trimmed.startsWith("/")
          ? trimmed
          : `https://aura3d.local/?${trimmed}`;
      parsed = new URL(normalized, "https://aura3d.local");
    } catch {
      return false;
    }
  } else if (typeof location !== "undefined" && typeof location.href === "string") {
    try {
      parsed = new URL(location.href);
    } catch {
      return false;
    }
  }
  if (!parsed) return false;

  const present = parsed.searchParams.get("present")?.toLowerCase();
  if (present === "1" || present === "true") return true;
  const presentation = parsed.searchParams.get("presentation")?.toLowerCase();
  if (presentation === "true" || presentation === "1") return true;
  return false;
}

function isValidActivityDetail(detail: unknown): detail is PresentationActivityInput {
  if (typeof detail !== "object" || detail === null) return false;
  const item = detail as Record<string, unknown>;
  return typeof item.tool === "string" && item.tool.length > 0 && typeof item.summary === "string";
}

function normalizeStatus(status: unknown): PresentationActivityStatus {
  if (status === "running" || status === "pass" || status === "warn" || status === "error") {
    return status;
  }
  return "pass";
}

/**
 * Creates an interactive live-orbit presentation controller for any Aura3D app.
 *
 * Orbits smoothly via `app.onFrame`, yields immediately on user pointer/wheel/key input,
 * resumes smoothly after `autoResumeIdleMs` of idle time, and renders an optional scoped
 * dark-glassmorphic HUD showing live AI agent actions.
 */
export function createPresentationMode(
  app: PresentationAppLike,
  options: PresentationModeOptions = {}
): PresentationModeController {
  const target: readonly [number, number, number] = options.target
    ? [options.target[0], options.target[1], options.target[2]]
    : [0, 0, 0];
  const radius = typeof options.radius === "number" && Number.isFinite(options.radius)
    ? Math.max(0.05, options.radius)
    : 4;
  const height = typeof options.height === "number" && Number.isFinite(options.height)
    ? options.height
    : 1.6;
  const fov = typeof options.fov === "number" && Number.isFinite(options.fov) ? options.fov : undefined;
  const speedRadPerSec = typeof options.speedRadPerSec === "number" && Number.isFinite(options.speedRadPerSec)
    ? options.speedRadPerSec
    : DEFAULT_SPEED_RAD_PER_SEC;
  const elevationAmplitude = typeof options.elevationAmplitude === "number" && Number.isFinite(options.elevationAmplitude)
    ? options.elevationAmplitude
    : DEFAULT_ELEVATION_AMPLITUDE;
  const autoResumeIdleMs = typeof options.autoResumeIdleMs === "number"
    ? options.autoResumeIdleMs
    : DEFAULT_AUTO_RESUME_IDLE_MS;
  const title = options.title ?? DEFAULT_TITLE;
  const badge = options.badge ?? DEFAULT_BADGE;
  const maxFeedItems = Math.max(1, Math.floor(options.maxFeedItems ?? DEFAULT_MAX_FEED_ITEMS));
  const hudPosition: PresentationHudPosition = options.position ?? "bottom-left";
  const now = options.now ?? (() => Date.now());

  let yaw = typeof options.initialYaw === "number" && Number.isFinite(options.initialYaw) ? options.initialYaw : 0;
  let elapsed = 0;
  let disposed = false;
  let started = false;
  let manualPaused = false;
  let userPaused = false;
  let lastInteractionAt = 0;
  let feedVisible = options.showFeed !== false;
  let activitySeq = 0;
  const activities: PresentationActivityItem[] = [];

  let detachFrame: (() => void) | undefined;
  const listenerCleanups: Array<() => void> = [];

  // DOM HUD handles (created only when document exists and feed is enabled).
  let hudRoot: HTMLElement | null = null;
  let hudDot: HTMLElement | null = null;
  let hudToggleBtn: HTMLButtonElement | null = null;
  let hudList: HTMLElement | null = null;

  const checkAutoResume = (): void => {
    if (!userPaused || manualPaused || disposed) return;
    if (autoResumeIdleMs > 0 && Number.isFinite(autoResumeIdleMs) && now() - lastInteractionAt >= autoResumeIdleMs) {
      userPaused = false;
      syncHudChrome();
    }
  };

  const isOrbitingNow = (): boolean => {
    if (disposed || !started || manualPaused) return false;
    checkAutoResume();
    return !userPaused;
  };

  const computePose = (): PresentationCameraPose => {
    const x = target[0] + Math.sin(yaw) * radius;
    const y = target[1] + height + Math.sin(elapsed * ELEVATION_FREQ_RAD_PER_SEC) * elevationAmplitude;
    const z = target[2] + Math.cos(yaw) * radius;
    const dx = target[0] - x;
    const dy = target[1] - y;
    const dz = target[2] - z;
    const pitch = Math.atan2(dy, Math.max(1e-6, Math.hypot(dx, dz)));
    return {
      position: [x, y, z],
      target: [target[0], target[1], target[2]],
      yaw,
      pitch
    };
  };

  const applyPose = (pose: PresentationCameraPose): void => {
    if (typeof options.onPose === "function") {
      options.onPose(pose);
    } else if (typeof app.camera?.setPose === "function") {
      app.camera.setPose({
        position: pose.position,
        target: pose.target,
        ...(fov !== undefined ? { fov } : {})
      });
    }
  };

  const syncHudChrome = (): void => {
    if (!hudRoot) return;
    const orbiting = !disposed && started && !manualPaused && !userPaused;
    if (hudDot) {
      hudDot.style.background = orbiting ? "#34d399" : "#fbbf24";
      hudDot.style.boxShadow = orbiting
        ? "0 0 8px rgba(52, 211, 153, 0.85)"
        : "0 0 8px rgba(251, 191, 36, 0.7)";
    }
    if (hudToggleBtn) {
      hudToggleBtn.textContent = orbiting ? "Pause" : "Orbit";
      hudToggleBtn.setAttribute("aria-pressed", orbiting ? "false" : "true");
    }
    hudRoot.dataset.orbitState = orbiting ? "orbiting" : userPaused ? "idle-paused" : "paused";
  };

  const renderHudActivities = (): void => {
    if (!hudList || typeof document === "undefined" || typeof document.createElement !== "function") return;
    hudList.textContent = "";
    if (activities.length === 0) {
      const empty = document.createElement("div");
      empty.style.cssText = "color:rgba(203,213,225,0.68);font-size:11px;padding:2px 0;";
      empty.textContent = "Waiting for live agent actions…";
      hudList.appendChild(empty);
      return;
    }
    for (let i = 0; i < activities.length; i += 1) {
      const item = activities[i]!;
      const row = document.createElement("div");
      row.dataset.activityId = item.id;
      row.style.cssText =
        "display:flex;align-items:center;gap:7px;padding:5px 7px;border-radius:7px;" +
        "background:rgba(255,255,255,0.045);border:1px solid rgba(255,255,255,0.06);";

      const st = STATUS_STYLE[item.status];
      const pill = document.createElement("span");
      pill.textContent = st.label;
      pill.style.cssText =
        `flex:none;font-size:9px;font-weight:700;letter-spacing:0.06em;padding:2px 5px;border-radius:4px;` +
        `background:${st.bg};color:${st.color};font-family:ui-monospace,SFMono-Regular,Menlo,monospace;`;

      const body = document.createElement("div");
      body.style.cssText = "min-width:0;flex:1;overflow:hidden;";

      const top = document.createElement("div");
      top.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:6px;";

      const toolEl = document.createElement("span");
      toolEl.textContent = item.tool;
      toolEl.style.cssText =
        "font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;font-weight:600;" +
        "color:#f8fafc;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;";
      top.appendChild(toolEl);

      if (typeof item.durationMs === "number" && Number.isFinite(item.durationMs)) {
        const dur = document.createElement("span");
        dur.textContent = `${Math.round(item.durationMs)}ms`;
        dur.style.cssText =
          "flex:none;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10px;color:rgba(148,163,184,0.88);";
        top.appendChild(dur);
      }

      const summaryEl = document.createElement("div");
      summaryEl.textContent = item.agent ? `${item.agent} · ${item.summary}` : item.summary;
      summaryEl.style.cssText =
        "font-size:11px;color:rgba(226,232,240,0.82);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;";

      body.appendChild(top);
      body.appendChild(summaryEl);
      row.appendChild(pill);
      row.appendChild(body);
      hudList.appendChild(row);
    }
  };

  const ensureHudMounted = (): void => {
    if (hudRoot !== null || disposed) return;
    if (typeof document === "undefined" || typeof document.createElement !== "function") return;
    const host = options.container ?? document.body;
    if (!host || typeof host.appendChild !== "function") return;

    const isBody = host === document.body;
    const positioning = hudPosition === "top-right"
      ? "top:16px;right:16px;"
      : "left:16px;bottom:16px;";

    const root = document.createElement("aside");
    root.dataset.auraPresentationHud = "true";
    root.setAttribute("aria-label", title);
    root.style.cssText =
      `position:${isBody ? "fixed" : "absolute"};${positioning}z-index:9999;` +
      "width:min(340px,calc(100% - 32px));padding:10px 12px;border-radius:12px;" +
      "background:rgba(11,16,22,0.8);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);" +
      "border:1px solid rgba(255,255,255,0.14);box-shadow:0 14px 36px rgba(0,0,0,0.42);" +
      "color:#f1f5f9;font-family:ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;" +
      "font-size:12px;line-height:1.35;pointer-events:auto;box-sizing:border-box;";

    const header = document.createElement("div");
    header.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;";

    const heading = document.createElement("div");
    heading.style.cssText = "display:flex;align-items:center;gap:7px;min-width:0;";

    const dot = document.createElement("span");
    dot.style.cssText = "width:7px;height:7px;border-radius:999px;flex:none;background:#34d399;";

    const meta = document.createElement("div");
    meta.style.cssText = "min-width:0;";

    const badgeEl = document.createElement("div");
    badgeEl.textContent = badge;
    badgeEl.style.cssText =
      "font-size:9px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#6ee7b7;";

    const titleEl = document.createElement("div");
    titleEl.textContent = title;
    titleEl.style.cssText =
      "font-size:12px;font-weight:600;color:#f8fafc;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;";

    meta.appendChild(badgeEl);
    meta.appendChild(titleEl);
    heading.appendChild(dot);
    heading.appendChild(meta);

    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.textContent = "Pause";
    toggleBtn.style.cssText =
      "flex:none;cursor:pointer;font-size:10px;font-weight:600;letter-spacing:0.04em;" +
      "padding:4px 9px;border-radius:999px;border:1px solid rgba(255,255,255,0.18);" +
      "background:rgba(255,255,255,0.08);color:#f8fafc;";
    toggleBtn.addEventListener("click", (event) => {
      event.stopPropagation?.();
      toggle();
    });

    header.appendChild(heading);
    header.appendChild(toggleBtn);

    const list = document.createElement("div");
    list.style.cssText = "display:flex;flex-direction:column;gap:5px;";

    root.appendChild(header);
    root.appendChild(list);
    if (!feedVisible) root.style.display = "none";

    host.appendChild(root);
    hudRoot = root;
    hudDot = dot;
    hudToggleBtn = toggleBtn;
    hudList = list;
    syncHudChrome();
    renderHudActivities();
  };

  const onUserInteraction = (event: Event): void => {
    if (disposed || manualPaused) return;
    if (
      hudRoot !== null &&
      typeof hudRoot.contains === "function" &&
      event.target !== null &&
      typeof event.target === "object"
    ) {
      try {
        if (hudRoot.contains(event.target as Node)) return;
      } catch {
        /* ignore non-Node mock targets */
      }
    }
    userPaused = true;
    lastInteractionAt = now();
    syncHudChrome();
  };

  const attachInteractionListeners = (): void => {
    const winTarget: EventTarget | undefined =
      typeof window !== "undefined" && hasListenerApi(window) ? window : undefined;
    const primaryTarget: EventTarget | undefined =
      options.interactionTarget !== undefined
        ? (hasListenerApi(options.interactionTarget) ? options.interactionTarget : undefined)
        : hasListenerApi(app.canvas)
          ? app.canvas
          : undefined;

    const pointerTargets: EventTarget[] = [];
    if (primaryTarget !== undefined) pointerTargets.push(primaryTarget);
    if (winTarget !== undefined && !pointerTargets.includes(winTarget)) pointerTargets.push(winTarget);

    for (const targetEl of pointerTargets) {
      targetEl.addEventListener("pointerdown", onUserInteraction, { passive: true });
      targetEl.addEventListener("wheel", onUserInteraction, { passive: true });
      listenerCleanups.push(() => {
        targetEl.removeEventListener("pointerdown", onUserInteraction);
        targetEl.removeEventListener("wheel", onUserInteraction);
      });
    }

    const keyTarget = winTarget ?? primaryTarget;
    if (keyTarget !== undefined) {
      keyTarget.addEventListener("keydown", onUserInteraction);
      listenerCleanups.push(() => {
        keyTarget.removeEventListener("keydown", onUserInteraction);
      });
    }

    if (winTarget !== undefined) {
      const onActivityEvent = (raw: Event): void => {
        if (disposed) return;
        const custom = raw as CustomEvent<unknown>;
        if (isValidActivityDetail(custom.detail)) {
          pushActivity(custom.detail);
        }
      };
      winTarget.addEventListener(PRESENTATION_ACTIVITY_EVENT, onActivityEvent);
      listenerCleanups.push(() => {
        winTarget.removeEventListener(PRESENTATION_ACTIVITY_EVENT, onActivityEvent);
      });
    }
  };

  const onAppFrame = (frame: { readonly dt: number }): void => {
    if (disposed || !started || manualPaused) return;
    checkAutoResume();
    if (userPaused) return;
    const safeDt = typeof frame.dt === "number" && Number.isFinite(frame.dt) && frame.dt > 0
      ? Math.min(frame.dt, 0.25)
      : 0;
    yaw += speedRadPerSec * safeDt;
    elapsed += safeDt;
    applyPose(computePose());
  };

  const start = (): void => {
    if (disposed) return;
    manualPaused = false;
    userPaused = false;
    if (!started) {
      started = true;
      if (typeof app.onFrame === "function") {
        detachFrame = app.onFrame(onAppFrame);
      }
    }
    syncHudChrome();
  };

  const pause = (): void => {
    if (disposed) return;
    manualPaused = true;
    syncHudChrome();
  };

  const resume = (): void => {
    if (disposed) return;
    manualPaused = false;
    userPaused = false;
    if (!started) {
      start();
      return;
    }
    syncHudChrome();
  };

  const toggle = (): void => {
    if (disposed) return;
    if (isOrbitingNow()) pause();
    else resume();
  };

  const setFeedVisible = (visible: boolean): void => {
    feedVisible = Boolean(visible);
    if (feedVisible && hudRoot === null) {
      ensureHudMounted();
    }
    if (hudRoot !== null) {
      hudRoot.style.display = feedVisible ? "" : "none";
    }
  };

  const pushActivity = (item: PresentationActivityInput): PresentationActivityItem => {
    activitySeq += 1;
    const entry: PresentationActivityItem = Object.freeze({
      id: `activity-${activitySeq}`,
      timestamp: now(),
      tool: item.tool,
      summary: item.summary,
      status: normalizeStatus(item.status),
      ...(item.agent !== undefined ? { agent: item.agent } : {}),
      ...(item.durationMs !== undefined ? { durationMs: item.durationMs } : {})
    });
    activities.push(entry);
    while (activities.length > maxFeedItems) {
      activities.shift();
    }
    renderHudActivities();
    return entry;
  };

  const getActivities = (): readonly PresentationActivityItem[] => Object.freeze([...activities]);

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    started = false;
    manualPaused = true;
    userPaused = false;
    if (detachFrame !== undefined) {
      const fn = detachFrame;
      detachFrame = undefined;
      try {
        fn();
      } catch {
        /* ignore */
      }
    }
    while (listenerCleanups.length > 0) {
      const fn = listenerCleanups.pop()!;
      try {
        fn();
      } catch {
        /* ignore */
      }
    }
    if (hudRoot !== null) {
      if (typeof hudRoot.remove === "function") {
        hudRoot.remove();
      } else {
        hudRoot.parentElement?.removeChild?.(hudRoot);
      }
      hudRoot = null;
      hudDot = null;
      hudToggleBtn = null;
      hudList = null;
    }
  };

  attachInteractionListeners();
  if (feedVisible) {
    ensureHudMounted();
  }
  start();

  return {
    start,
    pause,
    resume,
    toggle,
    setFeedVisible,
    pushActivity,
    isOrbiting: isOrbitingNow,
    getActivities,
    dispose
  };
}
