import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * WS-3.1 — the stated invariant, enforced.
 *
 * > *A single runtime input service owns keyboard state for a mounted Aura3D application, and adapters do
 * > not independently interpret the same event stream.*
 *
 * The PRD is explicit that this is **service ownership, not a grep count**, because multiple low-level
 * listeners are legitimate: an editor iframe, an application shell, a WebXR session, a standalone-package
 * adapter, a test harness. Requiring exactly one repo-wide `keydown` would force awkward architecture.
 *
 * So this asserts the thing that actually matters — that no single mounted application wires two competing
 * keyboard services — and enumerates every legitimate independent listener with its justification. An
 * unlisted new one fails, which is the point: the list is the review, not the count.
 */

const ROOT = process.cwd();

/**
 * Files allowed to attach their own keyboard listener, each with the reason.
 *
 * A file appears here because it owns a *distinct* event stream, not because it happens to listen. Adding
 * an entry is a claim that the stream is genuinely separate from the mounted app's.
 */
const LEGITIMATE_KEYBOARD_OWNERS: Readonly<Record<string, string>> = {
  "packages/engine/src/agent-api/GameRuntimeCore.ts":
    "THE runtime input service. `createGameInput` owns keyboard state for a mounted Aura3D application: action mapping, buffering, combos, axes, pointer, gamepad, replay. (5.0 moved the implementation from GameRuntime.ts, now a compatibility entry that re-exports this core.)",
  "packages/engine/src/agent-api/nodes/viewGizmo.ts":
    "The focused orientation canvas owns X/Y/Z axis shortcuts only while visible. It reserves those presses from game capture and stops propagation to worker bridges, releasing the reservation on disposal.",
  "packages/engine/src/agent-api/app/workerRuntime.ts":
    "Worker-renderer page bridge. A worker has no DOM, so the page side forwards raw key phases/codes to the worker over the input channel without interpreting them; the worker-hosted app's runtime input service is still the only interpreter.",
  "packages/engine/src/agent-api/controls/TouchControls.ts":
    "On-screen touch overlay auto-hide: any keyboard press hides the touch buttons (capture phase, never consumed or mapped to an action). Presentation of the overlay, not gameplay input.",
  "packages/engine/src/devtools/AuraTuneOverlay.ts":
    "Devtools live feel-tuning overlay chrome (`toggleKey`, `false` disables it): capture-phase Backquote toggles the dev panel and panel-scoped stopPropagation keeps typing inside the overlay out of gameplay.",
  "packages/audio/src/synth/SynthCueBank.ts":
    "Opt-in audio mute shortcut on the audio host (`muteKey`, `false` disables it). It toggles master mute only, ignores modified keys and form fields, and never feeds an action map.",
  "packages/game/src/components.ts":
    "Results-menu roving focus: the listener is scoped to the menu element and stops propagation, so menu navigation keys never reach the gameplay stream while the menu is open.",
  "packages/game/src/session/lifecycle.ts":
    "Game session pause/resume keys (`pauseKeys`). Lifecycle control of the session itself, outside any action map; it only pauses or releases the session and never interprets gameplay actions.",
  "packages/input/src/InputSystem.ts":
    "Standalone device layer for consumers that are NOT a mounted app. `packages/controls` (Orbit/Map/Drag/FirstPerson/Fly/PointerLock) and the camera-control apps consume `InputSnapshot` as a DATA TYPE rather than as a competing service. Verified by measurement: no file in packages/, apps/ or examples/ imports both this and game.input().",
  "packages/controls/src/OrbitControls.ts":
    "Opt-in `listenToKeyEvents(element)` of the standalone orbit camera control (three.js r187 OrbitControls parity, step s06). Nothing is attached unless the developer calls it. It applies only the four `keys` codes as discrete pan or rotate steps of this one camera, never feeds an action map, and is removed by `stopListenToKeyEvents()` and `dispose()`. An app whose runtime input service maps the same keys must not call it.",
  "packages/controls/src/FlyControls.ts":
    "Opt-in element binding of the standalone fly, first-person and pointer-lock camera controls (three.js r187 FlyControls and FirstPersonControls parity, step s06b). Nothing is attached unless the developer passes `element` or calls `connect(element)`; `disconnect()` and `dispose()` remove it. It only records which movement keys are held for this one camera control's `update(deltaSeconds)` and feeds no action map, so it does not compete with the runtime input service of a mounted app.",
  "packages/game/src/presentation/PresentationMode.ts":
    "Opt-in live-orbit presentation mode (`?present=1`). Any keydown only marks user activity so the auto-orbit camera yields; it never reads the key, consumes the event or feeds an action map, and the listener is removed on dispose.",
  "packages/game/src/replay/DeterministicReplay.ts":
    "Replay recorder: an opt-in passive observer (`attachDom`, `keyTarget`) that records raw key phases/codes for deterministic replay. It never interprets them as actions or consumes the event, so the runtime input service stays the only interpreter; listeners are removed on stop/dispose.",
  "packages/editor-runtime/src/TimelineUI.ts":
    "Editor timeline scrubbing shortcuts. Editor chrome, not the hosted scene: the two must not share an action map or a spacebar would both play the timeline and jump the character.",
  "packages/create-aura3d/templates/character-controller/src/main.ts":
    "Scaffold template, shipped for a developer to copy and own. Deliberately plain listeners so the generated project is readable without first learning the input service.",
  "packages/create-aura3d/templates/animation-studio/studio/src/App.tsx":
    "As above: scaffold template source, owned by the developer once generated."
};

function walk(directory: string, out: string[] = []): string[] {
  for (const entry of readdirSync(directory)) {
    if (entry === "node_modules" || entry === "dist") continue;
    const child = join(directory, entry);
    if (statSync(child).isDirectory()) walk(child, out);
    else if (/\.tsx?$/.test(entry)) out.push(child);
  }
  return out;
}

/**
 * Attaching a keyboard listener, i.e. claiming ownership of the keyboard stream.
 *
 * Two shapes, because a literal-only pattern misses the interesting case. `packages/input`'s `InputSystem`
 * attaches from a **table** of `[type, listener]` pairs, so `addEventListener("keydown"` never appears in
 * its source — my first version of this test therefore reported it as not attaching, and would have let a
 * new table-driven service in silently. A declared `"keydown"` string is the signal that survives both
 * spellings.
 */
const ATTACH_PATTERN = /addEventListener\(\s*["'`]key(?:down|up)["'`]|\[\s*["'`]key(?:down|up)["'`]\s*,/;

/**
 * The source with its comment lines removed: lines that start with `*`, `/*` or `//`. A JSDoc `@example` that
 * shows an app calling `window.addEventListener("keydown", ...)` attaches nothing, and six such examples made
 * this test name files that own no listener. Only whole comment lines are dropped, so code is never hidden:
 * a listener attached on a line that also carries a trailing comment is still seen.
 */
function withoutCommentLines(source: string): string {
  return source.split("\n").filter((line) => !/^\s*(?:\*|\/\*|\/\/)/.test(line)).join("\n");
}

function attachesKeyboardListener(source: string): boolean {
  return ATTACH_PATTERN.test(withoutCommentLines(source));
}

describe("input service ownership (WS-3.1)", () => {
  it("only enumerated owners attach a keyboard listener inside packages/", () => {
    const offenders: string[] = [];
    for (const file of walk(join(ROOT, "packages"))) {
      const relative = file.slice(ROOT.length + 1);
      const source = readFileSync(file, "utf8");
      if (!attachesKeyboardListener(source)) continue;
      if (LEGITIMATE_KEYBOARD_OWNERS[relative] === undefined) offenders.push(relative);
    }
    expect(
      offenders,
      "a new keyboard listener must be justified in LEGITIMATE_KEYBOARD_OWNERS, or routed through the runtime input service"
    ).toEqual([]);
  });

  it("sees a listener in code and ignores one that appears only in a documentation comment", () => {
    const example = [
      "/**",
      " * @example",
      ' * window.addEventListener("keydown", (ev) => shell.keydown(ev));',
      " */",
      "export function mount(): void {}"
    ].join("\n");
    expect(attachesKeyboardListener(example)).toBe(false);
    expect(attachesKeyboardListener('// window.addEventListener("keyup", stop);')).toBe(false);
    // Code is still seen: a plain call, a call with a trailing comment, and the table-driven spelling.
    expect(attachesKeyboardListener('window.addEventListener("keydown", onKey);')).toBe(true);
    expect(attachesKeyboardListener('  target.addEventListener("keyup", onKey); // released')).toBe(true);
    expect(attachesKeyboardListener('const table = [\n  ["keydown", onKey],\n];')).toBe(true);
    expect(attachesKeyboardListener(`${example}\nwindow.addEventListener("keydown", onKey);`)).toBe(true);
  });

  it("every enumerated owner still exists and still attaches, so the list cannot rot", () => {
    /*
     * The inverse check, and the one that keeps an allowlist honest. Without it, entries survive after the
     * code moves and the list slowly becomes a record of what used to be true — which is how a governance
     * artifact turns into decoration.
     */
    for (const [relative, justification] of Object.entries(LEGITIMATE_KEYBOARD_OWNERS)) {
      const source = readFileSync(join(ROOT, relative), "utf8");
      expect(attachesKeyboardListener(source), `${relative} no longer attaches a keyboard listener; remove its entry`).toBe(true);
      expect(justification.length, `${relative} needs a real justification`).toBeGreaterThan(40);
    }
  });

  it("no consumer wires both input services, which is what makes them non-duplicate", () => {
    /*
     * The measurement behind WS-3.1's decision. `packages/input` and `createGameInput` are not two
     * implementations of one capability competing for the same consumer — they serve disjoint sets:
     *
     *   createGameInput  -> game routes (turbo-drift, skyline-runner, orbital-defense, aura-clash)
     *   packages/input   -> packages/controls + camera-control apps, as a DATA TYPE (InputSnapshot)
     *
     * If a file ever imports both, they have started competing and the consolidation question reopens.
     */
    const both: string[] = [];
    for (const root of ["apps", "examples", "packages"]) {
      for (const file of walk(join(ROOT, root))) {
        const source = readFileSync(file, "utf8");
        const usesPackage = /from\s+["'`]@aura3d\/input["'`]/.test(source);
        const usesEngine = /\bgame\.input\(|createGameInput\(/.test(source);
        // GameRuntime defines the engine one; the engine barrel re-exports both. Neither is a consumer.
        if (file.endsWith("GameRuntime.ts") || file.endsWith("agent-api/index.ts")) continue;
        if (usesPackage && usesEngine) both.push(file.slice(ROOT.length + 1));
      }
    }
    expect(both, "a file using both input services means they now compete for the same consumer").toEqual([]);
  });
});
