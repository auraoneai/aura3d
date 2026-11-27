// Deep Recovery: salvage dive from the surface buoy into a dark wreck basin. Rules live in ./dive (pure, fixed-step,
// unit-tested over the salvaged reef/oxygen/sonar/salvage modules); the scene in ./scene (pure, audited). This module
// binds input, the fixed step, interpolated presentation, the rigged diver's clips, the searchlight, sonar returns,
// tethers and the buoy winch cable, HUD and QA hooks.
import { createFixedStepLoop, installQaHooks, type AuraCameraPose, type AuraCameraRig, type AuraRuntimeNodeHandle } from "@aura3d/engine";
import { installSafetyNet } from "@aura3d/debug";
import { createAutoplayHarness, createGame, lookManifest, mixNumber, readAutoplayFlag, sfxUrl } from "@aura3d/engine/game";
import { CONTRACTS } from "./gameplay/salvage";
import { BUOY_STATION } from "./gameplay/reef";
import { seabedHeightAt } from "./gameplay/seabed";
import {
  autopilotInput,
  createDive,
  depthMeters,
  drainDiveEvents,
  drainPerSecond,
  FIXED_DT,
  NO_DIVE_INPUT,
  resetDive,
  sonarReveal,
  stepDive,
  towedCount,
  towMassKg,
  WINCH_DELIVERY,
  winchLifting,
  zoneName,
  type Dive,
  type DiveInput
} from "./dive";
import { AMBIENT_CAPACITY, createAmbient, liveBubbles, stepAmbient, writeAmbientInstances, type AmbientVec3 } from "./ambient";
import { BEACON_LIFT, buildDeepScene, CAMERA_FOV, CREATURE_LOOP, contactId, DIVER_HEIGHT, LOOK_ID, SONAR_CONTACT_POOL, sonarRingScale, SUB_LENGTH } from "./scene";
import { createDivePresenter, type Shown } from "./present-motion";

const dive: Dive = createDive();
const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : new URLSearchParams();
const reducedMotion = params.has("reducedMotion") || (typeof window !== "undefined" && (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false));
const ambient = createAmbient(dive.sub.position, { reducedMotion });
const ambientMatrices = new Float32Array(AMBIENT_CAPACITY * 16);
const ambientRgba = new Float32Array(AMBIENT_CAPACITY * 4);
let diverHead: AmbientVec3 | null = null;
let lastThrust = 0;
let autoplayEnabled = params.get("autorun") === "1" || params.get("autorun") === "true" || readAutoplayFlag(params);

export const deepGame = createGame({
  id: "showcase-deep-recovery",
  target: typeof document !== "undefined" ? (document.getElementById("app") ?? document.body) : "#app",
  layout: "full-bleed",
  scene: buildDeepScene,
  diagnostics: { overlay: false, performancePanel: false },
  input: {
    actions: {
      thrustForward: ["KeyW", "ArrowUp"],
      thrustReverse: ["KeyS", "ArrowDown"],
      steerLeft: ["KeyA", "ArrowLeft"],
      steerRight: ["KeyD", "ArrowRight"],
      ascend: ["KeyE"],
      descend: ["KeyQ", "KeyC"],
      sprint: ["ShiftLeft", "ShiftRight"],
      grapple: ["KeyF", "Enter"],
      winch: ["KeyV"],
      release: ["KeyG"],
      sonar: ["Space", "KeyR"],
      patch: ["KeyX"],
      reset: ["Backspace"],
      pause: ["KeyP", "Escape"]
    },
    bufferMs: 90
  },
  touch: {
    preset: "dpad-2btn",
    bindings: {
      "stick.up": "thrustForward", "stick.down": "thrustReverse",
      "stick.left": "steerLeft", "stick.right": "steerRight",
      left: "descend", right: "ascend", dash: "winch",
      jump: "grapple", attack: "sonar"
    }
  },
  hud: {
    theme: "sci-fi-telemetry",
    maxScreenFraction: 0.15,
    widgets: [
      { id: "oxygen", kind: "meter", max: 100, anchor: "top-left", label: "O2 RESERVE" },
      { id: "credits", kind: "score", anchor: "top-left", label: "SALVAGE" },
      { id: "hull", kind: "meter", max: 100, anchor: "top-right", label: "HULL" },
      { id: "objective", kind: "objective", anchor: "bottom", label: "CONTRACT" }
    ]
  } as import("@aura3d/engine").HudMountOptions,
  sound: {
    cues: {
      "pelagic-bed": { id: "pelagic-bed", asset: { url: sfxUrl("ambience.interior-hum") }, volume: 0.22, loop: true },
      "sonar-ping": { id: "sonar-ping", asset: { url: sfxUrl("ui.toggle.00") }, volume: 0.55 },
      "tether-latch": { id: "tether-latch", asset: { url: sfxUrl("pickup.coin.00") }, volume: 0.65 },
      "tether-release": { id: "tether-release", asset: { url: sfxUrl("impact.rubber-ball.light.00") }, volume: 0.5 },
      "crate-bank": { id: "crate-bank", asset: { url: sfxUrl("stinger.win.00") }, volume: 0.75 },
      "hull-impact": { id: "hull-impact", asset: { url: sfxUrl("impact.metal.medium.00") }, volume: 0.7 },
      "breach-patch": { id: "breach-patch", asset: { url: sfxUrl("pickup.coin.00") }, volume: 0.6 }
    }
  },
  juice: {
    "tether-latch": { flash: { color: "#38f2e4", peak: 0.16, ms: 180 } },
    "crate-bank": { flash: { color: "#f5b82e", peak: 0.22, ms: 240 }, shake: 0.12 },
    "hull-impact": { hitStop: 0.05, flash: { color: "#ff6b2b", peak: 0.28, ms: 320 }, shake: 0.3 }
  },
  evidence: {
    schema: 1,
    sections: {
      deepRecovery: () => evidencePayload(),
      salvage: () => evidencePayload().salvage,
      oxygen: () => evidencePayload().oxygen,
      sonar: () => evidencePayload().sonar,
      contracts: () => evidencePayload().contracts
    }
  }
});

const app = deepGame.app;
const input = deepGame.input;
if (!input) throw new Error("showcase-deep-recovery failed to create runtime-owned input.");

const appliedLook: Record<string, unknown> = Object.freeze({ ...lookManifest(deepGame.lookSource()), id: LOOK_ID, rig: "deep-recovery.chase" });

// ---------------------------------------------------------------- handles --
const handles = new Map<string, AuraRuntimeNodeHandle | undefined>();
function handle(name: string): AuraRuntimeNodeHandle | undefined {
  if (!handles.has(name)) {
    let resolved: AuraRuntimeNodeHandle | undefined;
    try { resolved = app.nodes.get(name) ?? undefined; } catch { resolved = undefined; }
    if (resolved) handles.set(name, resolved);
    return resolved;
  }
  return handles.get(name);
}

// ---------------------------------------------------------------- interpolation --
const presenter = createDivePresenter(dive);

// ---------------------------------------------------------------- loop --
const autoplayHarness = createAutoplayHarness({
  enabled: autoplayEnabled,
  isFinished: () => dive.phase !== "diving",
  restartDelay: 3,
  onRestart: () => restart()
});

const pending = { grapple: false, winch: false, release: false, sonar: false, patch: false };
function captureEdges(): void {
  if (input!.pressed("grapple")) pending.grapple = true;
  if (input!.pressed("winch")) pending.winch = true;
  if (input!.pressed("release")) pending.release = true;
  if (input!.pressed("sonar")) pending.sonar = true;
  if (input!.pressed("patch")) pending.patch = true;
}

function playerInput(): DiveInput {
  const out: DiveInput = {
    throttle: (input!.held("thrustForward") ? 1 : 0) - (input!.held("thrustReverse") ? 1 : 0),
    steer: (input!.held("steerRight") ? 1 : 0) - (input!.held("steerLeft") ? 1 : 0),
    ascend: input!.held("ascend") ? 1 : 0,
    descend: input!.held("descend") ? 1 : 0,
    sprint: input!.held("sprint"),
    ...pending
  };
  pending.grapple = pending.winch = pending.release = pending.sonar = pending.patch = false;
  return out;
}

function stepWater(): void {
  stepAmbient(ambient, { sub: dive.sub, thrust: lastThrust, waveRadius: dive.sonar.pulseWaveRadius, diverHead, diving: dive.phase === "diving" }, FIXED_DT);
}

function step(): void {
  if (dive.phase !== "diving") {
    autoplayHarness.enabled = autoplayEnabled;
    if (autoplayEnabled) autoplayHarness.tick(FIXED_DT);
    lastThrust = 0;
    stepWater();
    presenter.afterStep();
    return;
  }
  const sample = autoplayEnabled ? autopilotInput(dive) : playerInput();
  lastThrust = Math.min(1, Math.hypot(sample.throttle, sample.ascend - sample.descend));
  stepDive(dive, sample);
  stepWater();
  for (const event of drainDiveEvents(dive)) onDiveEvent(event.type, event.label);
  presenter.afterStep();
}

const loop = createFixedStepLoop({ stepSeconds: FIXED_DT, step: () => step() });
let loopClockMs = 0;
let sonarFlash = 0;

function restart(): void {
  resetDive(dive);
  drainDiveEvents(dive);
  presenter.reset();
}

function onDiveEvent(type: string, _label: string): void {
  switch (type) {
    case "sonar": sonarFlash = 1; void deepGame.sound?.cue("sonar-ping"); break;
    case "latch": case "winch": void deepGame.sound?.cue("tether-latch"); deepGame.juice.fire("tether-latch"); break;
    case "release": void deepGame.sound?.cue("tether-release"); break;
    case "bank":
      void deepGame.sound?.cue("crate-bank"); deepGame.juice.fire("crate-bank");
      deepGame.fx.burst("spark", [BUOY_STATION.x, -2.4, BUOY_STATION.z], { count: 28, color: "#f5b82e" });
      break;
    case "impact":
      void deepGame.sound?.cue("hull-impact"); deepGame.juice.fire("hull-impact");
      deepGame.fx.burst("spark", [dive.sub.position.x, dive.sub.position.y, dive.sub.position.z], { count: 20, color: "#ff6b2b" });
      break;
    case "patch": void deepGame.sound?.cue("breach-patch"); break;
  }
}

// ---------------------------------------------------------------- camera --
let cameraPose: AuraCameraPose = { position: [0.8, -2.9, 2.8], target: [-0.4, -5.2, -6.4], up: [0, 1, 0], roll: 0, fov: CAMERA_FOV, near: 0.1, far: 180 };
function chasePose(s: Shown): AuraCameraPose {
  // Chase behind the sub (its forward is -Z rotated by yaw), above and slightly back, looking ahead into the murk.
  // 9.5 m back / 3.2 m up keeps the 3.4 m hull near the art-direction subject fraction (0.15-0.30); 6.2 m filled ~45%.
  // The eye never enters the seabed: it pulls in along the boom past any terrace or wall behind the sub and stays
  // above the ground under it (seabed.ts, the boxes scene.ts draws).
  const sin = Math.sin(s.yaw);
  const cos = Math.cos(s.yaw);
  const eyeAt = (d: number): [number, number, number] => [s.x + sin * d, s.y + 3.2 * (d / 9.5), s.z + cos * d];
  const clearOf = (p: [number, number, number]): boolean => p[1] >= seabedHeightAt(p[0], p[2]) + 0.6;
  let back = 0;
  for (let d = 0.5; d <= 9.5 + 1e-6; d += 0.5) { if (!clearOf(eyeAt(d))) break; back = d; }
  const eye = eyeAt(Math.max(back, 0.5));
  eye[1] = Math.max(eye[1], seabedHeightAt(eye[0], eye[2]) + 0.6);
  cameraPose = {
    position: eye,
    target: [s.x - sin * 4, s.y - 0.6 + s.pitch * 0.9, s.z - cos * 4],
    up: [0, 1, 0],
    roll: s.roll * 0.15,
    fov: CAMERA_FOV,
    near: 0.1,
    far: 180
  };
  return cameraPose;
}
const chaseRig: AuraCameraRig = { id: "deep-recovery.chase", reset: () => undefined, update: () => cameraPose };

// ---------------------------------------------------------------- presentation --
type DiverClip = "idle" | "swim" | "swimFast" | "tether" | "salvage" | "celebrate";
let diverClip: DiverClip | "" = "";
let diverOut = 0;

function present(alpha: number, live: boolean, dt: number): void {
  const s = presenter.present(alpha, live);
  const sin = Math.sin(s.yaw);
  const cos = Math.cos(s.yaw);
  // Model forward is +Z; the sub flies toward -Z at yaw 0, so the hull node turns by yaw + PI.
  handle("player-submersible")?.setPosition(s.x, s.y - SUB_LENGTH * 0.42, s.z).setRotation(-s.pitch, s.yaw + Math.PI, -s.roll);
  handle("searchlight")?.setPosition(s.x - sin * 1.6, s.y + 0.1, s.z - cos * 1.6);
  handle("searchlight")?.setLight?.({ position: [s.x - sin * 1.6, s.y + 0.1, s.z - cos * 1.6], direction: [-sin * 0.9, -0.38 + s.pitch, -cos * 0.9] });

  // Diver: rides the sub's rear hatch, swims out along the winch cable while attaching, celebrates the win.
  const winch = dive.winch;
  const targetOut = winch?.stage === "attach" ? 1 : 0;
  diverOut += (targetOut - diverOut) * Math.min(1, dt * 3);
  const crate = winch ? dive.crates.find((c) => c.id === winch.crateId) : undefined;
  const dockX = s.x + sin * 1.4;
  const dockZ = s.z + cos * 1.4;
  const dx = crate ? mixNumber(dockX, crate.x, diverOut * 0.85) : dockX;
  const dy = crate ? mixNumber(s.y + 0.2, crate.y + 0.6, diverOut * 0.85) : s.y + 0.2;
  const dz = crate ? mixNumber(dockZ, crate.z, diverOut * 0.85) : dockZ;
  const diver = handle("diver");
  diverHead = { x: dx, y: dy + DIVER_HEIGHT * 0.85, z: dz };
  diver?.setPosition(dx, dy, dz).setRotation(0.25, crate && diverOut > 0.1 ? Math.atan2(crate.x - dockX, crate.z - dockZ) : s.yaw + Math.PI, 0);
  const speed = Math.hypot(dive.sub.velocity.x, dive.sub.velocity.y, dive.sub.velocity.z);
  const nextClip: DiverClip = dive.phase === "won" ? "celebrate"
    : winch?.stage === "attach" ? (diverOut > 0.85 ? "tether" : "swimFast")
    : winch?.stage === "hoist" ? "salvage"
    : speed > 2.6 ? "swimFast" : speed > 0.4 ? "swim" : "idle";
  if (nextClip !== diverClip) {
    diverClip = nextClip;
    diver?.play(nextClip, { loop: nextClip !== "celebrate", crossfade: 0.2 } as never);
  }

  // Crates, beacons, tethers and the winch cable.
  dive.crates.forEach((c, i) => {
    const p = s.crates[i] ?? c;
    const crateNode = handle(c.id);
    const beacon = handle(`${c.id}-beacon`);
    const tether = handle(`${c.id}-tether`);
    if (c.banked) {
      crateNode?.setVisible(false);
      beacon?.setVisible(false);
      tether?.setVisible(false);
      return;
    }
    crateNode?.setVisible(true).setPosition(p.x, p.y, p.z);
    const pulse = 1 + Math.sin(dive.elapsed * 3.4 + i) * 0.2;
    beacon?.setVisible(true).setPosition(p.x, p.y + BEACON_LIFT, p.z).setScale(0.26 * pulse);
    const hoisting = winch?.crateId === c.id;
    // While the winch lifts a crate clear of the terraces its cable hangs straight down from the surface.
    const hoistFrom = winchLifting(dive) ? { x: p.x, y: 0, z: p.z } : { x: WINCH_DELIVERY.x, y: 0, z: WINCH_DELIVERY.z };
    const from = hoisting ? (winch!.stage === "attach" ? { x: dx, y: dy, z: dz } : hoistFrom) : c.tethered ? { x: s.x, y: s.y, z: s.z } : null;
    if (!from || !tether) { tether?.setVisible(false); return; }
    const vx = p.x - from.x;
    const vy = p.y + 0.5 - from.y;
    const vz = p.z - from.z;
    const len = Math.max(0.2, Math.hypot(vx, vy, vz));
    // Cylinder axis is +Y: pitch it onto the segment direction.
    const yaw = Math.atan2(vx, vz);
    const pitch = Math.acos(Math.max(-1, Math.min(1, vy / len)));
    tether.setVisible(true).setPosition((p.x + from.x) / 2, (p.y + 0.5 + from.y) / 2, (p.z + from.z) / 2).setRotation(pitch, yaw, 0).setScale([0.06, len, 0.06]);
  });

  // Sonar: expanding ring and pooled return markers that fade with contact age.
  sonarFlash = Math.max(0, sonarFlash - dt * 0.6);
  const ring = handle("sonar-wave-ring");
  const wave = dive.sonar.pulseWaveRadius;
  // Drawn centreline radius == dive.sonar.pulseWaveRadius (sonarRingScale), the radius sonarReveal counts against.
  if (wave > 0) ring?.setVisible(true).setPosition(s.x, s.y, s.z).setScale(sonarRingScale(wave));
  else ring?.setVisible(false);
  for (let i = 0; i < SONAR_CONTACT_POOL; i += 1) {
    const c = dive.sonar.contacts[i];
    const node = handle(contactId(i));
    if (!c || c.kind === "buoy") { node?.setVisible(false); continue; }
    node?.setVisible(true).setPosition(c.position.x, c.position.y + 0.4, c.position.z).setScale(0.18 + 0.32 * c.intensity);
  }

  // Creature drifts on a slow loop around the basin wrecks.
  const t = dive.elapsed * 0.12;
  handle("creature")?.setPosition(CREATURE_LOOP.x + Math.cos(t) * CREATURE_LOOP.rx, CREATURE_LOOP.y + Math.sin(t * 1.7) * CREATURE_LOOP.ry, CREATURE_LOOP.z + Math.sin(t) * CREATURE_LOOP.rz).setRotation(0, -t + Math.PI / 2, 0);

  chasePose(s);
  // Water life around the presented hull (interpolated pose so the flecks stream past without step jitter).
  const eye = cameraPose.position;
  writeAmbientInstances(ambient, { position: { x: s.x, y: s.y, z: s.z }, velocity: dive.sub.velocity, yaw: s.yaw, pitch: s.pitch }, { x: eye[0], y: eye[1], z: eye[2] }, ambientMatrices, ambientRgba);
  handle("ambient-water-life")?.setInstanceMatrices?.(ambientMatrices, AMBIENT_CAPACITY, ambientRgba);
  hud();
}

function objectiveText(): string {
  if (dive.phase === "won") return `All contracts done: ${dive.totalValue} salvage. Backspace restarts.`;
  if (dive.phase === "blackout") return "Blackout. Backspace restarts.";
  const next = CONTRACTS.find((c) => !dive.completedContracts.includes(c.id));
  const towing = towedCount(dive);
  const winchHint = dive.winch ? (dive.winch.stage === "attach" ? "Diver shackling the winch cable..." : "Winch hoisting to the buoy...") : towing > 0 ? "Tow it into the buoy ring." : "Sonar (Space), grapple (F) or winch (V) a crate.";
  return `${next ? `${next.title}: ${dive.totalValue}/${next.quotaValue}` : ""} · ${winchHint}`;
}

function hud(): void {
  deepGame.hud.set("oxygen", Math.round(dive.oxygen.oxygen));
  deepGame.hud.set("hull", Math.round(dive.oxygen.hull));
  deepGame.hud.set("credits", dive.totalValue);
  deepGame.hud.set("objective", objectiveText());
}

function evidencePayload() {
  const banked = dive.crates.filter((c) => c.banked);
  return {
    salvage: {
      grappled: towedCount(dive) + (dive.winch ? 1 : 0),
      tethered: towedCount(dive),
      winching: dive.winch?.crateId ?? null,
      banked: banked.length,
      bankedValue: dive.totalValue,
      cratesTotal: dive.crates.length,
      towMassKg: towMassKg(dive),
      grappleCount: dive.grappleCount
    },
    oxygen: {
      oxygen: Number(dive.oxygen.oxygen.toFixed(2)),
      hull: Number(dive.oxygen.hull.toFixed(2)),
      breached: dive.oxygen.breached,
      warningActive: dive.oxygen.warningActive,
      blackout: dive.oxygen.blackout,
      depthMeters: depthMeters(dive),
      zone: zoneName(dive),
      drainPerSec: Number(drainPerSecond(dive).toFixed(3))
    },
    sonar: {
      pingActive: dive.sonar.pulseWaveRadius > 0,
      waveRadius: Number(dive.sonar.pulseWaveRadius.toFixed(2)),
      contactsCount: dive.sonar.contacts.length,
      pingsTriggered: dive.sonar.pingCount,
      // Latest-ping returns the expanding wave has reached, split by kind (sonarReveal in ./dive).
      revealedWrecks: sonarReveal(dive).wrecks,
      revealedCrates: sonarReveal(dive).crates
    },
    sub: {
      position: [dive.sub.position.x, dive.sub.position.y, dive.sub.position.z].map((v) => Number(v.toFixed(3))),
      yaw: Number(dive.sub.yaw.toFixed(3)),
      distanceTraveled: Number(dive.sub.distanceTraveled.toFixed(2))
    },
    contracts: { completed: [...dive.completedContracts], total: CONTRACTS.length },
    phase: dive.phase,
    runComplete: dive.phase !== "diving",
    resets: dive.resets,
    frame: dive.step,
    diverClip,
    ambient: { steps: ambient.steps, bubbles: liveBubbles(ambient), reducedMotion: ambient.reducedMotion }
  };
}

function publish(): void {
  if (typeof window === "undefined") return;
  const payload = evidencePayload();
  const w = window as unknown as { __AURA3D_GAME_EVIDENCE__?: Record<string, unknown>; __aura3dGameSnapshot?: () => Record<string, unknown> };
  w.__AURA3D_GAME_EVIDENCE__ = { ...(w.__AURA3D_GAME_EVIDENCE__ ?? {}), "showcase-deep-recovery": { routeId: "showcase-deep-recovery", elapsed: Number(dive.elapsed.toFixed(3)), paused: deepGame.session.paused, appliedLook, ...payload } };
  w.__aura3dGameSnapshot = () => ({ route: "showcase-deep-recovery", appliedLook, ...payload });
}

// ---------------------------------------------------------------- boot --
deepGame.start();
void deepGame.sound?.cue("pelagic-bed");
app.camera?.use?.(chaseRig);
let qaReady = false;
void deepGame.ready().then(() => {
  qaReady = true;
  handles.clear();
  app.camera?.use?.(chaseRig);
  present(1, false, 0);
  publish();
});

const safetyNet = installSafetyNet({
  safety: { selfHeal: true, panel: "query" },
  canvas: typeof document === "undefined" ? undefined : document.querySelector<HTMLCanvasElement>("#app canvas") ?? undefined,
  app
});

installQaHooks("deep-recovery", {
  ready: () => qaReady,
  state: () => ({ route: "showcase-deep-recovery", ...evidencePayload() }),
  input,
  stepFrames: (frames) => {
    const count = Math.max(1, Math.min(2400, Math.floor(frames)));
    for (let i = 0; i < count; i += 1) { captureEdges(); step(); }
    present(1, false, FIXED_DT * count);
    publish();
    return { route: "showcase-deep-recovery", ...evidencePayload() };
  },
  reset: () => {
    restart();
    present(1, false, 0);
    publish();
  },
  begin: () => {
    autoplayEnabled = true;
  },
  app: () => app,
  extras: {
    enableAutoplay: () => {
      autoplayEnabled = true;
    }
  }
});

// Black-frame watch reads the canvas right after the engine draws it (onRender); sampling in onFrame runs before the
// draw and reads a cleared buffer, which walks the self-heal ladder down on a healthy frame.
let renderedFrames = 0;
app.onRender?.(() => {
  renderedFrames += 1;
  safetyNet.sample(renderedFrames);
});

app.onFrame(({ dt: rawDt }) => {
  input.update(rawDt);
  const dt = Number.isFinite(rawDt) && rawDt > 0 ? Math.min(rawDt, 0.1) : FIXED_DT;
  if (input.pressed("pause")) {
    if (deepGame.session.paused) deepGame.sessionImpl.releasePause("user");
    else deepGame.session.pause("user");
  }
  if (input.pressed("reset")) restart();
  if (!deepGame.session.paused) {
    captureEdges();
    loopClockMs += dt * 1000;
    loop.tick(loopClockMs);
  }
  present(deepGame.session.paused ? 1 : loop.alpha, !deepGame.session.paused, dt);
  publish();
});

void NO_DIVE_INPUT;
