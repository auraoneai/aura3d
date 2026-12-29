import "../../showcase-port-shared/hud-tokens.css";
import "../../showcase-port-shared/quickbar.css";
import { readLabFlags, labAppOptions } from "../../showcase-port-shared/lab-flags";
import { createLoadingProgress } from "../../showcase-port-shared/loading-progress";
import { createAuraApp, createFixedStepLoop, effects, type AuraOutputOptions, type AuraRuntimeNodeHandle } from "@aura3d/engine";
import { installBlackFrameGuard } from "@aura3d/debug";
import {
  createAutoplayHarness,
  createGradingLut,
  createImpactRig,
  HUD_THEMES,
  hudThemeFontFaces,
  installGameBeacon,
  readAutoplayFlag,
  registerGameFonts,
  warmPrograms
} from "@aura3d/engine/game";
import { createThermalDriftAudio } from "./audio";
import { ChaseCamera, projectToScreen, type CameraShot, type ScreenPoint } from "./camera";
import { CIRCUITS, DRONE_ORDER, DRONE_SPECS, SCENERY_ANCHORS, TOTAL_LAPS, type CircuitId, type DroneId, type ModeId } from "./data";
import { createInputs } from "./input";
import { createHud } from "./hud";
import { CIRCUIT_LOOKS, circuitFromParam } from "./look";
import { HeatHazeController, hazeQaCrops, type GameQaCrop } from "./heatHaze";
import { createThermalSnapshotInterpolator, droneEulerZYX, InstanceWriter, slotRivals } from "./view";
import { exhaustNodeId, fanSpinAngle, IDOL_FANS, IDOL_NOZZLES } from "./art/idolModels";
import {
  anchorPosition,
  burstOptions,
  EXHAUST_PLUME,
  INCOMING_TRAIL,
  MISSILE_TRAIL,
  registerThermalDriftVfx,
  warmRaceGraphics,
  VfxLedger,
  vfxForEvent,
  type TdVfxKind,
  type VfxAnchor
} from "./vfx";
import {
  buildThermalDriftScene,
  CONTACT_SHADOW,
  GUTTER,
  HEADLIGHT,
  HEADLIGHT_DIRECTION,
  HEADLIGHT_ID,
  HEATSINK_FIN,
  IDS,
  INSTANCE_COUNTS,
  LAVA_POOL,
  LAVA_POOL_SCALE,
  localLightSpecs,
  MODEL_NODE_COUNT,
  RIG_IDS,
  ROAD_TILE_COUNT,
  ROAD_TILE_SPACING,
  ROTOR_DISC,
  SCENERY_BATCHES,
  SINGLE_SCENERY_ANCHORS,
  snapThermalVsm,
  THERMAL_TIRE_TRAILS,
  THERMAL_VENT,
  SHOCK_RING_SCALE,
  THRUSTER_PLUME,
  WALL_SEGMENT_COUNT,
  WALL_SPACING
} from "./scene";
import {
  CHEVRON_HEAT_UNIFORM,
  quantisedHeat,
  THRUSTER_BOOST_UNIFORM,
  THRUSTER_HEAT_UNIFORM
} from "./shaders";
import { SECTOR_CROSSFADE_SECONDS, sectorTargets } from "./sectors";
import { droneBob, holoVisible, stepBoostPitch } from "./motion";
import {
  autopilot,
  collectedPass,
  createRace,
  ghostDelta,
  rollAngle,
  STEP,
  stepRace,
  type Action,
  type GhostTrace,
  type RaceState,
  type SimEvent,
  type SimInput,
  KMH_PER_MS
} from "./sim";
import { loadRecord, saveRecord } from "./records";
import { HoverWake, WAKE_IDS, WAKE_SLOTS, type WakeDrone } from "./wake";
import { pageGroundFxTier } from "../../../examples/shared/ground-fx";
import { MotionComfort } from "../../../examples/shared/motion-comfort";
import { TrackView, sectorNameAt, type TrackPose } from "./track";
import { createWorkerRendererWorker } from "@aura3d/engine/worker";

installBlackFrameGuard();

/** Apply Aura3D `HUD_THEMES["sci-fi-telemetry"]` tokens accented with foundry soot/amber/cyan + load licensed WOFF2 cuts. */
function installTelemetryHudTheme(): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  for (const [k, v] of Object.entries(HUD_THEMES["sci-fi-telemetry"])) {
    root.style.setProperty(k, v);
  }
  root.style.setProperty("--a3g-accent", "#ff8a1f");
  root.style.setProperty("--a3g-accent2", "#35d6ff");
  root.style.setProperty("--a3g-bg", "rgba(12, 11, 10, 0.8)");
  if (typeof window !== "undefined" && "FontFace" in window && document.fonts) {
    const registry = { fonts: document.fonts, FontFace: window.FontFace } as unknown as Parameters<typeof registerGameFonts>[1];
    const baseUrl = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/";
    void registerGameFonts(`${baseUrl}td-fonts/`, registry, hudThemeFontFaces("sci-fi-telemetry"));
  }
}
installTelemetryHudTheme();

/** A rival closer than this to the chase camera is hidden (it would fill the lens). */
const NEAR_LENS_METRES = 5.5;

const params = new URLSearchParams(window.location.search);
const qaManual = params.get("qaManual") === "1";
const autostart = params.get("autostart") === "1";
const qaEvRaw = Number(params.get("qaEv"));
const qaEv = params.has("qaEv") && Number.isFinite(qaEvRaw) ? Math.min(2, Math.max(-2, qaEvRaw)) : undefined;
const qaAoOff = params.get("qaAo") === "off";
const qaHazeOff = params.get("qaHaze") === "off";
const labHazeNormal = params.get("hazeNormal") === "1";
const labClustered = params.get("clustered") === "1";
const reducedMotionQuery = window.matchMedia?.("(prefers-reduced-motion: reduce)");

const hud = createHud(document);
const audio = createThermalDriftAudio((muted) => hud.setMuted(muted));

let selectedDrone: DroneId = "orion";
let selectedCircuit: CircuitId = circuitFromParam(params.get("circuit")) ?? "grand";
let selectedMode: ModeId = "race";
let autopilotOn = readAutoplayFlag(params);
let started = autopilotOn;
let ready = false;

const newRace = (): RaceState => {
  const record = loadRecord(selectedCircuit, selectedDrone);
  return createRace({ circuit: selectedCircuit, mode: selectedMode, drone: selectedDrone, bestLap: record?.bestLap ?? null, ghost: record?.ghost ?? null });
};
let race = newRace();

let gameBeacon: ReturnType<typeof installGameBeacon> | undefined;

/** Rotate a drone-local offset `[ox, oy, oz]` by `Ry(yaw) * Rx(pitch) * Rz(roll)` into `[out]`. */
function placeLocalOffset(
  cx: number,
  cy: number,
  cz: number,
  pitch: number,
  yaw: number,
  roll: number,
  ox: number,
  oy: number,
  oz: number,
  out: [number, number, number]
): void {
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cyw = Math.cos(yaw), syw = Math.sin(yaw);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const x1 = ox * cr - oy * sr;
  const y1 = ox * sr + oy * cr;
  const z1 = oz;
  const x2 = x1;
  const y2 = y1 * cp - z1 * sp;
  const z2 = y1 * sp + z1 * cp;
  out[0] = cx + x2 * cyw + z2 * syw;
  out[1] = cy + y2;
  out[2] = cz - x2 * syw + z2 * cyw;
}

async function boot(): Promise<void> {
  let sceneReducedMotion = reducedMotionQuery?.matches ?? false;
  const sceneOptions = (id: CircuitId) => {
    sceneReducedMotion = reducedMotionQuery?.matches ?? false;
    return { circuit: CIRCUITS[id], reducedMotion: sceneReducedMotion, ...(qaEv !== undefined ? { exposureEv: qaEv } : {}), ...(qaAoOff ? { ambientOcclusion: false } : {}) };
  };
  const loading = createLoadingProgress({ ...(document.getElementById("boot") ? { element: document.getElementById("boot") as HTMLElement } : {}) });
  const lab = readLabFlags();
  const labOptions = labAppOptions(lab, { backend: "auto", createWorker: createWorkerRendererWorker });
  const cyberNeonLut = createGradingLut("cyber-neon");
  const coarseMobileDpr =
    typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches
      ? Math.min(window.devicePixelRatio || 1, 1.35)
      : undefined;
  const auraApp = createAuraApp("#app", {
    scene: buildThermalDriftScene(sceneOptions(selectedCircuit)),
    ...(coarseMobileDpr !== undefined ? { pixelRatio: coarseMobileDpr } : {}),
    renderer: { quality: { tier: "auto" } },
    ...(labOptions.renderer ? { renderer: { quality: { tier: "auto" as const }, ...labOptions.renderer } } : {}),
    output: {
      toneMapping: "agx",
      exposure: 1.16,
      dither: true,
      lut: { ...cyberNeonLut, intensity: 0.16 },
      ...(labOptions.output ?? {})
    } as AuraOutputOptions,
    ...(labOptions.worker ? { worker: labOptions.worker } : {}),
    qualityRebuild: { flags: ["game"] },
    ...(labClustered ? { lighting: { clustered: { enabled: true, fallback: "forward" as const } } } : {}),
    diagnostics: params.get("diag") === "1" ? { overlay: true } : false
  });
  loading.set(0.2);
  const req = (id: string): AuraRuntimeNodeHandle => auraApp.nodes.require(id);

  const makeDrones = () => Object.fromEntries(DRONE_ORDER.map((id) => [id, req(DRONE_SPECS[id].nodeId)])) as Record<DroneId, AuraRuntimeNodeHandle>;
  const makeWriters = () => ({
    deckEven: new InstanceWriter(req(IDS.deckEven), INSTANCE_COUNTS.deckEven),
    deckOdd: new InstanceWriter(req(IDS.deckOdd), INSTANCE_COUNTS.deckOdd),
    spineA: new InstanceWriter(req(IDS.spineA), INSTANCE_COUNTS.spineA),
    spineB: new InstanceWriter(req(IDS.spineB), INSTANCE_COUNTS.spineB),
    lanes: new InstanceWriter(req(IDS.lanes), INSTANCE_COUNTS.lanes),
    walls: new InstanceWriter(req(IDS.walls), INSTANCE_COUNTS.walls),
    fins: new InstanceWriter(req(IDS.fins), INSTANCE_COUNTS.fins),
    vents: new InstanceWriter(req(IDS.vents), INSTANCE_COUNTS.vents),
    chevA: new InstanceWriter(req(IDS.chevA), INSTANCE_COUNTS.chevA),
    chevB: new InstanceWriter(req(IDS.chevB), INSTANCE_COUNTS.chevB),
    gutters: new InstanceWriter(req(IDS.gutters), INSTANCE_COUNTS.gutters),
    bolts: new InstanceWriter(req(IDS.bolts), INSTANCE_COUNTS.bolts),
    shadows: new InstanceWriter(req(IDS.shadows), INSTANCE_COUNTS.shadows),
    thrusters: new InstanceWriter(req(IDS.thrusters), INSTANCE_COUNTS.thrusters),
    rotors: new InstanceWriter(req(IDS.rotors), INSTANCE_COUNTS.rotors),
    plasmaSparks: new InstanceWriter(req(IDS.plasmaSparks), INSTANCE_COUNTS.plasmaSparks),
    carbonApron: new InstanceWriter(req(IDS.carbonApron), INSTANCE_COUNTS.carbonApron),
    apexWearCurbs: new InstanceWriter(req(IDS.apexWearCurbs), INSTANCE_COUNTS.apexWearCurbs),
    thermalCrustStrips: new InstanceWriter(req(IDS.thermalCrustStrips), INSTANCE_COUNTS.thermalCrustStrips)
  });
  const hoverWake = new HoverWake(pageGroundFxTier(auraApp.backend));
  hoverWake.bind(req);
  const wakeDrones: (WakeDrone | null)[] = Array.from({ length: WAKE_SLOTS }, () => null);
  const wakeSlots = Array.from({ length: WAKE_SLOTS }, () => ({ owner: -1, s: 0, x: 0, height: 0, speed: 0, boosting: false }));
  const setWake = (slot: number, owner: number, s: number, x: number, height: number, speed: number, boosting: boolean): void => {
    const w = wakeSlots[slot]!;
    w.owner = owner; w.s = s; w.x = x; w.height = height; w.speed = speed; w.boosting = boosting;
    wakeDrones[slot] = w;
  };
  const makeScenery = () => SINGLE_SCENERY_ANCHORS.map((anchor) => ({ anchor, handle: req(anchor.id) }));
  const makeSceneryBatches = () => SCENERY_BATCHES.map((batch) => ({ batch, writer: new InstanceWriter(req(batch.id), batch.anchors.length) }));

  let droneHandles = makeDrones();
  let writers = makeWriters();
  let ringHandle = req(IDS.ring);
  let missileHandle = req(IDS.missile);
  let incomingHandle = req(IDS.incoming);
  let mineHandle = req(IDS.mine);
  let plasmaBurstHandle = req(IDS.plasmaBurst);
  let sparksBurstHandle = req(IDS.sparksBurst);
  let thrusterJetHandles = [req(IDS.thrusterJetL), req(IDS.thrusterJetR)] as const;
  let thrusterHandle = req(IDS.thrusters);
  let rotorHandle = req(IDS.rotors);
  let plasmaSparksHandle = req(IDS.plasmaSparks);
  let tireTrailsHandle = req(IDS.tireTrails);
  tireTrailsHandle.setVisible(false);
  let lastTireTrailRev = -1;
  let lastTireProgress: number | null = null;
  const syncTireTrailsNode = (): void => {
    const buf = THERMAL_TIRE_TRAILS.handle.geometryBuffers();
    if (buf.revision === lastTireTrailRev) return;
    lastTireTrailRev = buf.revision;
    tireTrailsHandle.updateAttribute?.("position", { array: buf.positions, skipBoundsRefresh: true });
    tireTrailsHandle.updateAttribute?.("normal", { array: buf.normals, skipBoundsRefresh: true });
    tireTrailsHandle.updateAttribute?.("uv", { array: buf.uvs, skipBoundsRefresh: true });
    tireTrailsHandle.updateAttribute?.("color", { array: buf.colors, skipBoundsRefresh: true });
    tireTrailsHandle.setVisible(buf.activeSegments > 0);
  };
  let sceneryHandles = makeScenery();
  let sceneryBatches = makeSceneryBatches();
  let chevronHandles = [req(IDS.chevA), req(IDS.chevB), req(IDS.vents)];
  let chevronHeat = -1;
  let thrusterHeat = -1;
  let thrusterBoost = -1;

  const anchorById = new Map(SCENERY_ANCHORS.map((anchor) => [anchor.id, anchor] as const));
  const bindLocalLights = (circuit: CircuitId) => {
    const head = req(HEADLIGHT_ID);
    head.setLight?.({ direction: [...HEADLIGHT_DIRECTION] });
    const anchored = localLightSpecs(CIRCUIT_LOOKS[circuit]).map((spec) => {
      const handle = req(spec.id);
      if (spec.kind === "strip") handle.setLight?.({ direction: [0, -1, 0] });
      return { spec, handle };
    });
    return { head, anchored };
  };
  let localLights = bindLocalLights(selectedCircuit);
  const bindWave2Signage = () => ({
    neonHeat: req("td-neon-heat"),
    neonPit: req("td-neon-pit"),
    ledLeft: req("td-led-billboard-l"),
    ledRight: req("td-led-billboard-r")
  });
  let wave2Signage = bindWave2Signage();
  let keyHandle = req(RIG_IDS.key);
  let shownSector = "";
  const anchorDistance: Record<string, number> = {};
  let visibleState = new WeakMap<AuraRuntimeNodeHandle, boolean>();
  const setNodeVisible = (handle: AuraRuntimeNodeHandle, next: boolean): void => {
    if (visibleState.get(handle) === next) return;
    visibleState.set(handle, next);
    handle.setVisible(next);
  };

  function bindHandles(circuit: CircuitId): void {
    visibleState = new WeakMap<AuraRuntimeNodeHandle, boolean>();
    droneHandles = makeDrones();
    writers = makeWriters();
    hoverWake.bind(req);
    ringHandle = req(IDS.ring);
    missileHandle = req(IDS.missile);
    incomingHandle = req(IDS.incoming);
    mineHandle = req(IDS.mine);
    plasmaBurstHandle = req(IDS.plasmaBurst);
    sparksBurstHandle = req(IDS.sparksBurst);
    thrusterJetHandles = [req(IDS.thrusterJetL), req(IDS.thrusterJetR)] as const;
    thrusterHandle = req(IDS.thrusters);
    rotorHandle = req(IDS.rotors);
    plasmaSparksHandle = req(IDS.plasmaSparks);
    tireTrailsHandle = req(IDS.tireTrails);
    THERMAL_TIRE_TRAILS.handle.clear();
    lastTireTrailRev = -1;
    lastTireProgress = null;
    tireTrailsHandle.setVisible(false);
    sceneryHandles = makeScenery();
    sceneryBatches = makeSceneryBatches();
    chevronHandles = [req(IDS.chevA), req(IDS.chevB), req(IDS.vents)];
    chevronHeat = -1;
    thrusterHeat = -1;
    thrusterBoost = -1;
    localLights = bindLocalLights(circuit);
    wave2Signage = bindWave2Signage();
    keyHandle = req(RIG_IDS.key);
    shownSector = "";
  }

  const track = new TrackView();
  const chase = new ChaseCamera();
  const impactRig = createImpactRig();
  let impactState = impactRig.step(0);
  let simClockMs = performance.now();
  let wasBoosting = false;

  const plasmaBurst = { active: false, age: 0, duration: 0.42 };
  const sparksBurst = { active: false, age: 0, duration: 0.3, side: 1 };
  // 6.4.2 Depth-bouncing plasma thruster sparks pool (spawn at nozzles, bounce off y=0.04 wet asphalt deck)
  const bouncingSparks = Array.from({ length: INSTANCE_COUNTS.plasmaSparks }, () => ({
    x: 0, y: -60, z: 0, vx: 0, vy: 0, vz: 0, age: 1, life: 0
  }));
  let sparkSpawnAccum = 0;
  let sparkCursor = 0;
  let sparkRng = 1337;
  const nextSparkRand = (): number => {
    sparkRng = (sparkRng * 1664525 + 1013904223) >>> 0;
    return sparkRng / 4294967296;
  };
  function triggerPlasmaBurst(duration = 0.42): void {
    plasmaBurst.active = true;
    plasmaBurst.age = 0;
    plasmaBurst.duration = duration;
  }
  function triggerSparksBurst(side: number, duration = 0.3): void {
    sparksBurst.active = true;
    sparksBurst.age = 0;
    sparksBurst.duration = duration;
    sparksBurst.side = side >= 0 ? 1 : -1;
  }

  const pose: TrackPose = { x: 0, y: 0, z: 0, heading: 0 };
  const pose2: TrackPose = { x: 0, y: 0, z: 0, heading: 0 };
  const attachPt: [number, number, number] = [0, 0, 0];
  const screen: ScreenPoint = { x: 0, y: 0, depth: 0 };
  const rivalSlots = new Map<number, DroneId>();
  const slotOut = new Map<DroneId, number>();
  const rivalModelsFor = Object.fromEntries(DRONE_ORDER.map((d) => [d, DRONE_ORDER.filter((o) => o !== d)])) as unknown as Record<DroneId, readonly DroneId[]>;
  const SIDES = [-1, 1] as const;
  // Idol wow pass: rotor-blur discs sit in the Idol hulls' measured lift-fan ducts (IDOL_FANS) and spin (fanSpinAngle).
  const ROTOR_MOUNTS = Object.fromEntries(
    DRONE_ORDER.map((id) => {
      const m = IDOL_FANS[id];
      const corners: readonly (readonly [number, number])[] = [
        [-m.lateral, -m.fore],
        [m.lateral, -m.fore],
        [-m.lateral, m.aft],
        [m.lateral, m.aft]
      ];
      return [id, { corners, y: m.y, scale: m.radius / (ROTOR_DISC.size * 0.5) }];
    })
  ) as unknown as Record<DroneId, { readonly corners: readonly (readonly [number, number])[]; readonly y: number; readonly scale: number }>;
  let shownCircuit: CircuitId = selectedCircuit;

  // ------------------------------------------------------------------------------------------ VFX (HS-13)
  const vfxLedger = new VfxLedger();
  const pendingVfx: { kind: TdVfxKind; anchor: VfxAnchor }[] = [];
  const liveBursts: { stop(o?: { immediate?: boolean }): void; readonly alive: boolean }[] = [];
  const MAX_CONCURRENT_BURSTS = 6;
  const vfxAt: [number, number, number] = [0, 0, 0];
  let vfxSeed = 1;
  registerThermalDriftVfx(auraApp.effects);
  let missileTrail = auraApp.effects?.trail(IDS.missile, MISSILE_TRAIL);
  let incomingTrail = auraApp.effects?.trail(IDS.incoming, INCOMING_TRAIL);
  let missileWasActive = false;
  let incomingWasActive = false;
  let plume: { drone: DroneId; reduced: boolean; handle: { stop(o?: { immediate?: boolean }): void } | undefined } | null = null;
  function clearRuntimeVfx(reattachTrails: boolean): void {
    for (const h of liveBursts) h.stop({ immediate: true });
    liveBursts.length = 0;
    plume?.handle?.stop({ immediate: true });
    plume = null;
    missileTrail?.stop({ immediate: true });
    incomingTrail?.stop({ immediate: true });
    missileTrail = undefined;
    incomingTrail = undefined;
    missileWasActive = false;
    incomingWasActive = false;
    auraApp.effects?.clear();
    if (reattachTrails) {
      missileTrail = auraApp.effects?.trail(IDS.missile, MISSILE_TRAIL);
      incomingTrail = auraApp.effects?.trail(IDS.incoming, INCOMING_TRAIL);
    }
  }
  function syncPlume(drone: DroneId, reduced: boolean): void {
    if (plume && plume.drone === drone && plume.reduced === reduced) return;
    plume?.handle?.stop({ immediate: true });
    const spec = reduced ? { ...EXHAUST_PLUME, layers: EXHAUST_PLUME.layers.map((l) => ({ ...l, count: 3 })) } : EXHAUST_PLUME;
    // Idol wow pass: the streak core follows the empty node at the Idol hull's nozzle pair, not the hull centre.
    plume = { drone, reduced, handle: auraApp.effects?.spawn(spec, { node: exhaustNodeId(DRONE_SPECS[drone]) }, { seed: 7 }) };
  }
  function fireVfx(target: readonly [number, number, number] | null, drone: readonly [number, number, number], reduced: boolean): void {
    const effects = auraApp.effects;
    for (let k = liveBursts.length - 1; k >= 0; k -= 1) {
      if (!liveBursts[k]!.alive) liveBursts.splice(k, 1);
    }
    for (let i = 0; i < pendingVfx.length && i < 8; i += 1) {
      const { kind, anchor } = pendingVfx[i]!;
      anchorPosition(anchor, drone, target, vfxAt);
      while (liveBursts.length >= MAX_CONCURRENT_BURSTS) {
        liveBursts.shift()?.stop({ immediate: true });
      }
      const burstHandle = effects?.burst(kind, [vfxAt[0], vfxAt[1], vfxAt[2]], burstOptions(kind, reduced, vfxSeed++));
      if (burstHandle) liveBursts.push(burstHandle);
      vfxLedger.note(kind);
    }
    pendingVfx.length = 0;
  }

  // ------------------------------------------------------------------------------------------ heat haze (HS-11)
  /** Softens what rushes past the camera (flash safety, WCAG 2.3.1); always on. */
  const comfort = new MotionComfort(auraApp);
  auraApp.onRenderTermination?.((event) => { if (event.state === "disposed") comfort.dispose(); });
  const comfortTravel: [number, number, number] = [0, 0, 0];
  const haze = new HeatHazeController(auraApp, CIRCUIT_LOOKS[selectedCircuit].haze, !qaHazeOff, labHazeNormal);
  const hotRivals: [number, number, number][] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  let hotRivalCount = 0;
  const lavaAt: [number, number, number] = [0, 0, 0];
  let lavaVisible = false;
  const missileAt: [number, number, number] = [0, 0, 0];
  const incomingAt: [number, number, number] = [0, 0, 0];
  const exhaustAt: [number, number, number] = [0, 0, 0];
  let qaCrops: readonly GameQaCrop[] = [];
  (window as unknown as { __AURA_QA__?: { crops: () => readonly GameQaCrop[] } }).__AURA_QA__ = { crops: () => qaCrops };


  let releaseAnamorphic: (() => void) | undefined;
  function mountAnamorphicFlare(): void {
    // Thermal Drift already runs dedicated cinematicBloom + HeatHazeController; keep the frame crisp with no extra glare pass.
    releaseAnamorphic?.();
    releaseAnamorphic = undefined;
  }

  function remountCircuit(id: CircuitId): void {
    clearRuntimeVfx(false);
    auraApp.setScene(buildThermalDriftScene(sceneOptions(id)));
    bindHandles(id);
    registerThermalDriftVfx(auraApp.effects);
    missileTrail = auraApp.effects?.trail(IDS.missile, MISSILE_TRAIL);
    incomingTrail = auraApp.effects?.trail(IDS.incoming, INCOMING_TRAIL);
    haze.mount(CIRCUIT_LOOKS[id].haze);
    mountAnamorphicFlare();
    shownCircuit = id;
  }

  // ------------------------------------------------------------------------------------------ input
  const pendingActions: Action[] = [];
  const inputs = createInputs({
    stage: document.getElementById("app"),
    touchRoot: document.getElementById("touch"),
    onAction: (action) => { hud.noteUserInput(); if (race.phase === "racing") pendingActions.push(action); },
    onStart: () => { hud.noteUserInput(); startRace(); },
    onConfirm: () => { hud.noteUserInput(); if (race.phase === "results") restart(); else startRace(); },
    onRestart: () => { hud.noteUserInput(); restart(); },
    onToggleAutopilot: () => { hud.noteUserInput(); setAutopilot(!autopilotOn); },
    onToggleMute: () => { hud.noteUserInput(); audio.toggleMute(); },
    onDrone: (id) => { hud.noteUserInput(); selectDrone(id); },
    onGesture: () => { hud.noteUserInput(); audio.unlock(); }
  });
  audio.install();
  document.getElementById("start")?.addEventListener("pointerdown", (ev) => { ev.preventDefault(); hud.noteUserInput(); audio.unlock(); startRace(); });

  // ------------------------------------------------------------------------------------------ race control
  const presenter = createThermalSnapshotInterpolator(() => race);
  const autoplayHarness = createAutoplayHarness<ReturnType<typeof autopilot>>({
    enabled: autopilotOn,
    restartDelay: 3.5,
    isFinished: () => started && race.phase === "results",
    onRestart: () => restart(),
    bot: { step: () => autopilot(race) }
  });
  const loop = createFixedStepLoop({ step: simStep, stepSeconds: STEP, manual: qaManual, isActive: () => ready && started });

  function resetView(): void {
    presenter.reset();
    loop.resetAccumulator();
    simClockMs = performance.now();
    chase.reset();
    impactRig.reset();
    impactState = impactRig.step(0);
    wasBoosting = false;
    plasmaBurst.active = false;
    sparksBurst.active = false;
    for (const sp of bouncingSparks) { sp.life = 0; sp.age = 1; sp.y = -60; }
    hoverWake.reset();
    THERMAL_TIRE_TRAILS.handle.clear();
    lastTireTrailRev = -1;
    lastTireProgress = null;
    tireTrailsHandle.setVisible(false);
    setNodeVisible(plasmaBurstHandle, false);
    setNodeVisible(sparksBurstHandle, false);
    setNodeVisible(ringHandle, false);
    setNodeVisible(missileHandle, false);
    setNodeVisible(incomingHandle, false);
    setNodeVisible(mineHandle, false);
    rivalSlots.clear();
    pendingActions.length = 0;
    hud.resetRace(race);
  }

  function restart(): void {
    race = newRace();
    hud.hideResults();
    pendingVfx.length = 0;
    clearRuntimeVfx(true);
    resetView();
    vfxLedger.reset();
    publish(true);
  }

  function startRace(): void {
    if (started) return;
    started = true;
    hud.hideStart();
    audio.unlock();
  }

  function setAutopilot(on: boolean): void {
    autopilotOn = on;
    autoplayHarness.enabled = on;
    hud.setAutopilot(on);
  }

  function selectDrone(id: DroneId): void {
    if (!DRONE_SPECS[id]) return;
    selectedDrone = id;
    hud.selectDrone(id);
    restart();
    hud.banner(`DRONE · ${DRONE_SPECS[id].name}`);
    audio.play("chime", 580);
  }

  function selectCircuit(id: CircuitId): void {
    if (!CIRCUITS[id]) return;
    selectedCircuit = id;
    hud.selectCircuit(id);
    if (id !== shownCircuit) remountCircuit(id);
    restart();
    audio.play("chime", 640);
  }

  function selectMode(id: ModeId): void {
    selectedMode = id;
    hud.selectMode(id);
    restart();
    hud.banner(`MODE · ${id === "race" ? "RACE" : id === "trial" ? "TIME TRIAL" : "ELIMINATION"}`);
    audio.play("chime", 520);
  }

  hud.bindBars({ onDrone: selectDrone, onCircuit: selectCircuit, onMode: selectMode, onRestart: restart, onAutopilot: () => setAutopilot(!autopilotOn), onResultsRestart: restart });

  // ------------------------------------------------------------------------------------------ events
  function handleEvents(events: readonly SimEvent[]): void {
    audio.events(events);
    for (const e of events) {
      const fx = vfxForEvent(e);
      if (fx && pendingVfx.length < 16) pendingVfx.push({ kind: fx.kind, anchor: fx.anchor });
      switch (e.type) {
        case "countdown": hud.countdown(String(e.value)); break;
        case "go":
          hud.countdown("GO");
          impactRig.trigger({ fovKickDeg: 4.5, trauma: 0.14 });
          break;
        case "lap":
          if (e.best || e.trace) saveRecord(race.circuit, race.drone, { bestLap: race.bestLap, ghost: race.ghost as GhostTrace | null });
          if (race.lapsDone < TOTAL_LAPS || race.mode === "elim") hud.centerMessage(race.mode === "elim" ? `LAP ${race.lapsDone + 1}` : `LAP ${race.lapsDone + 1}/${TOTAL_LAPS}`, e.best ? "NEW BEST LAP" : CIRCUITS[race.circuit].name, 1.8);
          break;
        case "finish": hud.showResults(e.result, race); break;
        case "takedown":
          impactRig.trigger({ freezeSeconds: 0.035, trauma: 0.32, fovKickDeg: 3 });
          hud.flashHit();
          hud.banner(`${e.by === "missile" ? "MISSILE " : e.by === "shock" ? "EMP " : e.by === "mine" ? "MINE " : ""}TAKEDOWN · ${e.name.toUpperCase()}`);
          break;
        case "hit":
          hud.flashHit();
          break;
        case "incoming": hud.banner(`${e.name.toUpperCase()} FIRED`); break;
        case "evaded": hud.banner("MISSILE EVADED"); break;
        case "damage": {
          const heavy = e.source === "missile" || e.source === "barrel";
          chase.addTrauma(e.source === "missile" ? 0.6 : e.source === "barrel" ? 0.5 : 0.3);
          impactRig.trigger({ freezeSeconds: heavy ? 0.045 : 0.025, trauma: heavy ? 0.52 : 0.25, fovKickDeg: heavy ? -2.5 : 0 });
          hud.flashDamage();
          break;
        }
        case "scrape":
          chase.addTrauma(0.25);
          impactRig.trigger({ freezeSeconds: 0.024, trauma: 0.24 });
          triggerSparksBurst(race.player.x >= 0 ? 1 : -1, 0.28);
          hud.banner("WALL SCRAPE");
          break;
        case "bump":
          chase.addTrauma(0.3);
          impactRig.trigger({ freezeSeconds: 0.032, trauma: 0.32 });
          triggerSparksBurst(race.player.x >= 0 ? 1 : -1, 0.32);
          hud.banner(`CONTACT · ${e.name.toUpperCase()}`);
          break;
        case "pickup":
          if (e.kind === "coolant") {
            impactRig.trigger({ fovKickDeg: 6, trauma: 0.16 });
            triggerPlasmaBurst(0.44);
          } else if (e.kind === "boost") {
            impactRig.trigger({ fovKickDeg: 6, trauma: 0.2 });
            triggerPlasmaBurst(0.36);
          } else {
            impactRig.trigger({ fovKickDeg: 3.5, trauma: 0.12 });
            triggerPlasmaBurst(0.34);
          }
          hud.banner(e.kind === "boost" ? "BOOST PAD" : e.kind === "coolant" ? "COOLANT PURGE" : e.kind === "shield" ? "SHIELD CELL" : "SHOCK RECHARGED");
          if (e.item) hud.banner(`ITEM · ${e.item}`);
          break;
        case "barrel":
          impactRig.trigger({ freezeSeconds: 0.045, trauma: 0.55, fovKickDeg: -3 });
          triggerPlasmaBurst(0.45);
          hud.banner("BARREL HIT");
          break;
        case "destroyed":
          chase.addTrauma(0.9);
          impactRig.trigger({ freezeSeconds: 0.045, trauma: 0.85, fovKickDeg: -4 });
          triggerPlasmaBurst(0.52);
          hud.centerMessage("DRONE DOWN", "RESPAWNING", 1.8);
          break;
        case "respawn": hud.banner("BACK IN THE RACE"); break;
        case "eliminated": if (!e.player) hud.banner(`ELIMINATED · ${e.name.toUpperCase()}`); break;
        case "overheat":
          impactRig.trigger({ freezeSeconds: 0.045, trauma: 0.45, fovKickDeg: 6 });
          triggerPlasmaBurst(0.5);
          hud.banner("THERMAL OVERLOAD · VENTING");
          break;
        case "shock":
          impactRig.trigger({ fovKickDeg: 5, trauma: 0.26 });
          triggerPlasmaBurst(0.4);
          if (e.hits === 0) hud.banner("SHOCKWAVE PULSE");
          break;
        case "roll": hud.banner("BARREL ROLL"); break;
        case "mine": hud.banner("PROXIMITY MINE DEPLOYED"); break;
        case "item":
          if (e.item === "CRYO FLUSH" || e.item === "TURBO CELL" || e.item === "HYPERDRIVE") {
            impactRig.trigger({ fovKickDeg: 6, trauma: 0.18 });
            triggerPlasmaBurst(0.42);
          }
          hud.banner(e.item);
          break;
        default: break;
      }
    }
  }

  // ------------------------------------------------------------------------------------------ loop
  const manualInput: SimInput = { steer: 0, pitch: 0, boost: false, fire: false };
  function simStep(): void {
    let input: SimInput = manualInput;
    let actions: readonly Action[] = pendingActions;
    if (autopilotOn) {
      const auto = autoplayHarness.step(STEP) ?? autopilot(race);
      input = auto.input;
      actions = pendingActions.length ? [...auto.actions, ...pendingActions] : auto.actions;
    } else {
      inputs.read(manualInput);
    }
    stepRace(race, input, actions, STEP);
    pendingActions.length = 0;
    handleEvents(race.events);
    presenter.afterStep();
  }

  // ------------------------------------------------------------------------------------------ draw
  const droneRotScratch: [number, number, number] = [0, 0, 0];
  function droneRotation(handle: AuraRuntimeNodeHandle, heading: number, pitch: number, yaw: number, roll: number): void {
    droneEulerZYX(pitch, -heading + yaw, roll, droneRotScratch);
    handle.setRotation(droneRotScratch[0], droneRotScratch[1], droneRotScratch[2]);
  }

  function writeDronePlumesAndRotors(
    drone: DroneId,
    cx: number,
    cy: number,
    cz: number,
    pitch: number,
    worldYaw: number,
    roll: number,
    plumeLengthScale: number,
    plumeRadialScale = 1
  ): void {
    const halfLen = THRUSTER_PLUME.length * 0.5 * plumeLengthScale;
    // Idol wow pass: the plumes leave the Idol hull's measured tail nozzles (IDOL_NOZZLES).
    const nozzle = IDOL_NOZZLES[drone];
    for (const side of SIDES) {
      placeLocalOffset(cx, cy, cz, pitch, worldYaw, roll, side * nozzle.lateral, nozzle.y, nozzle.back + halfLen, attachPt);
      writers.thrusters.pushThrusterPlumePose(attachPt[0], attachPt[1], attachPt[2], pitch, worldYaw, roll, plumeRadialScale, plumeLengthScale);
    }
    // Spinning rotor-blur discs inside the Idol hull's four lift-fan ducts (frozen under reduced motion).
    const mount = ROTOR_MOUNTS[drone];
    const spinT = reducedMotionQuery?.matches ? 0 : performance.now() / 1000;
    mount.corners.forEach(([rx, rz], corner) => {
      placeLocalOffset(cx, cy, cz, pitch, worldYaw, roll, rx, mount.y, rz, attachPt);
      writers.rotors.pushPose(attachPt[0], attachPt[1], attachPt[2], pitch, worldYaw + fanSpinAngle(spinT, corner), roll, mount.scale, 1, mount.scale);
    });
  }

  let lastHudAt = performance.now();
  let resultsSeconds = 0;
  let boostPitch = 0;
  /** Holo billboards drop out only this far ahead (m), while they are small on screen. */
  const HOLO_FLICKER_FROM = 90;
  function draw(frameSeconds: number): void {
    const now = performance.now();
    const hudSeconds = Math.min(1, Math.max(0, (now - lastHudAt) / 1000));
    lastHudAt = now;
    const circuit = CIRCUITS[race.circuit];
    const reduced = reducedMotionQuery?.matches ?? false;
    if (shownCircuit !== race.circuit || reduced !== sceneReducedMotion) remountCircuit(race.circuit);
    const shown = presenter.present(loop, !qaManual && race.phase === "racing");
    const p = race.player;
    const isBoosting = race.phase === "racing" && p.boosting;
    if (isBoosting && !wasBoosting) {
      impactRig.trigger({ fovKickDeg: 6, trauma: 0.14 });
    }
    wasBoosting = isBoosting;
    track.update(circuit, shown.player[0]!);

    // HS-16: cross-fade fog and key to the player's sector over 1.5 s.
    const sectorName = sectorNameAt(circuit, Math.max(0, p.progress));
    if (sectorName !== shownSector) {
      const target = sectorTargets(CIRCUIT_LOOKS[race.circuit], sectorName);
      const transitionSeconds = shownSector === "" ? 0 : SECTOR_CROSSFADE_SECONDS;
      auraApp.atmosphere?.setFog(
        {
          mode: "linear",
          color: target.fog.color,
          density: target.fog.density,
          near: target.fog.near,
          far: target.fog.far,
          maxOpacity: target.fog.maxOpacity,
          affectsBackground: false
        },
        { transitionSeconds, overrideSceneFog: true }
      );
      keyHandle.setLight?.({ intensity: target.keyIntensity }, { transitionSeconds });
      shownSector = sectorName;
    }

    // Player drone + instanced plumes, rotors, and contact shadows
    const playerHandle = droneHandles[race.drone];
    track.place(0.4, shown.player[1]!, shown.player[2]!, pose);
    const blink = p.respawn <= 0 && race.time - p.lastHitTime < 0.6 && Math.floor(race.time * 5) % 2 === 0;
    boostPitch = stepBoostPitch(boostPitch, isBoosting, frameSeconds, reduced);
    const bobY = pose.y + droneBob(now / 1000, reduced);
    const pPitch = shown.player[4]! + boostPitch;
    const pWorldYaw = -pose.heading + shown.player[5]!;
    const pRoll = shown.player[3]! + (reduced ? 0 : rollAngle(race));
    const playerVisible = p.respawn <= 0 && !blink;
    playerHandle.setPosition(pose.x, bobY, pose.z);
    setNodeVisible(playerHandle, playerVisible);
    droneRotation(playerHandle, pose.heading, pPitch, shown.player[5]!, pRoll);
    const dronePos: [number, number, number] = [pose.x, bobY, pose.z];

    writers.shadows.begin();
    writers.thrusters.begin();
    writers.rotors.begin();
    if (p.respawn <= 0) {
      track.place(0.4, shown.player[1]!, CONTACT_SHADOW.y, pose2);
      writers.shadows.push(pose2.x, pose2.y, pose2.z, -pose2.heading, 1);
      if (playerVisible) {
        const playerPlumeScale = p.hyper > 0 ? 1.28 : isBoosting ? 1.12 : 0.82;
        const playerPlumeRadial = p.hyper > 0 ? 1.05 : isBoosting ? 0.96 : 0.84;
        writeDronePlumesAndRotors(race.drone, pose.x, bobY, pose.z, pPitch, pWorldYaw, pRoll, playerPlumeScale, playerPlumeRadial);
        const nozzle = IDOL_NOZZLES[race.drone];
        const jetVisible = !reduced;
        const jetScaleY = playerPlumeScale * (0.9 + (p.heat / 100) * 0.35);
        droneEulerZYX(pPitch + Math.PI / 2, pWorldYaw, pRoll, droneRotScratch);
        for (let i = 0; i < 2; i += 1) {
          const side = SIDES[i]!;
          const jetHandle = thrusterJetHandles[i]!;
          setNodeVisible(jetHandle, jetVisible);
          if (jetVisible) {
            placeLocalOffset(pose.x, bobY, pose.z, pPitch, pWorldYaw, pRoll, side * nozzle.lateral, nozzle.y, nozzle.back, attachPt);
            jetHandle.setPosition(attachPt[0], attachPt[1], attachPt[2]);
            jetHandle.setRotation(droneRotScratch[0], droneRotScratch[1], droneRotScratch[2]);
            jetHandle.setScale([playerPlumeRadial, jetScaleY, playerPlumeRadial]);
          }
        }
      } else {
        setNodeVisible(thrusterJetHandles[0], false);
        setNodeVisible(thrusterJetHandles[1], false);
      }
    } else {
      setNodeVisible(thrusterJetHandles[0], false);
      setNodeVisible(thrusterJetHandles[1], false);
    }

    // Rivals: drawn set onto the six other drone models + their instanced plumes, rotors, and contact shadows
    const slots = slotRivals(race.drawn, rivalSlots, rivalModelsFor[race.drone], slotOut);
    hotRivalCount = 0;
    const wakeOn = race.phase === "racing";
    wakeDrones.fill(null);
    if (wakeOn && p.respawn <= 0) setWake(0, 0, shown.player[0]! + 0.4, shown.player[1]!, shown.player[2]!, p.speedKmh / KMH_PER_MS, isBoosting);
    let wakeSlot = 1;
    for (const id of DRONE_ORDER) {
      if (id === race.drone) continue;
      const h = droneHandles[id];
      const wakeAt = wakeSlot++;
      const rivalIndex = slots.get(id);
      if (rivalIndex === undefined) { setNodeVisible(h, false); continue; }
      const r = race.rivals[rivalIndex]!;
      const base = rivalIndex * 3;
      const d = shown.rivals[base]! - shown.player[0]!;
      if (wakeOn && r.respawn <= 0) setWake(wakeAt, rivalIndex + 1, shown.rivals[base]! + 0.4, shown.rivals[base + 1]!, shown.rivals[base + 2]!, r.speedKmh / KMH_PER_MS, false);
      track.place(d + 0.4, shown.rivals[base + 1]!, shown.rivals[base + 2]!, pose2);
      const lens = chase.pose.position;
      const nearLens = Math.hypot(pose2.x - lens[0], pose2.y - lens[1], pose2.z - lens[2]) < NEAR_LENS_METRES;
      h.setPosition(pose2.x, pose2.y, pose2.z);
      setNodeVisible(h, !nearLens);
      if (hotRivalCount < hotRivals.length) {
        const hot = hotRivals[hotRivalCount++]!;
        hot[0] = pose2.x; hot[1] = pose2.y + 0.1; hot[2] = pose2.z + 1.5;
      }
      const rRoll = Math.max(-0.45, Math.min(0.45, (r.x - r.targetX) * 0.22));
      droneRotation(h, pose2.heading, -0.04, 0, rRoll);
      if (!nearLens) {
        writeDronePlumesAndRotors(id, pose2.x, pose2.y, pose2.z, -0.04, -pose2.heading, rRoll, 0.82, 0.84);
        track.place(d + 0.4, shown.rivals[base + 1]!, CONTACT_SHADOW.y, pose2);
        writers.shadows.push(pose2.x, pose2.y, pose2.z, -pose2.heading, 1);
      }
    }
    hoverWake.update(track, wakeDrones, frameSeconds, now / 1000, reduced);
    writers.shadows.end();
    writers.thrusters.end();
    writers.rotors.end();

    // 6.4.2 Depth-bouncing plasma thruster sparks: spawn behind player nozzles, fall with gravity & bounce off y = 0.04 wet deck
    writers.plasmaSparks.begin();
    const sparkDt = Math.min(0.05, Math.max(0, frameSeconds));
    const heatNorm = Math.min(1, Math.max(0, p.heat / 100));
    if (!reduced && p.respawn <= 0 && playerVisible && race.phase === "racing") {
      const rate = 20 + heatNorm * 36 + (isBoosting ? 34 : 0) + (p.hyper > 0 ? 22 : 0);
      sparkSpawnAccum += rate * sparkDt;
      const nozzle = IDOL_NOZZLES[race.drone];
      while (sparkSpawnAccum >= 1) {
        sparkSpawnAccum -= 1;
        const sp = bouncingSparks[sparkCursor % bouncingSparks.length]!;
        sparkCursor += 1;
        const side = (sparkCursor & 1) === 0 ? -1 : 1;
        placeLocalOffset(pose.x, bobY, pose.z, pPitch, pWorldYaw, pRoll, side * nozzle.lateral, nozzle.y, nozzle.back + 0.12, attachPt);
        sp.x = attachPt[0] + (nextSparkRand() - 0.5) * 0.16;
        sp.y = attachPt[1] + (nextSparkRand() - 0.5) * 0.10;
        sp.z = attachPt[2];
        sp.vx = (nextSparkRand() - 0.5) * (3.6 + heatNorm * 2.4) + side * 0.9;
        sp.vy = -1.2 - nextSparkRand() * 2.6;
        sp.vz = 10.5 + nextSparkRand() * 9.5 + (isBoosting ? 6.5 : 0);
        sp.age = 0;
        sp.life = 0.34 + nextSparkRand() * 0.34;
      }
    }
    for (let i = 0; i < bouncingSparks.length; i += 1) {
      const sp = bouncingSparks[i]!;
      if (reduced || sp.age >= sp.life || sp.life <= 0) {
        writers.plasmaSparks.park();
        continue;
      }
      sp.age += sparkDt;
      sp.vy -= 21.0 * sparkDt;
      sp.x += sp.vx * sparkDt;
      sp.y += sp.vy * sparkDt;
      sp.z += sp.vz * sparkDt;
      if (sp.y < 0.045) {
        sp.y = 0.045;
        sp.vy = Math.abs(sp.vy) * 0.58 + 1.1;
        sp.vx *= 0.84;
        sp.vz *= 0.88;
      }
      const lifeLeft = Math.max(0, 1 - sp.age / sp.life);
      const speedLen = Math.hypot(sp.vx, sp.vy, sp.vz);
      const yawSp = Math.atan2(sp.vx, sp.vz);
      const pitchSp = -Math.atan2(sp.vy, Math.hypot(sp.vx, sp.vz) || 1);
      const stretch = Math.min(2.6, Math.max(0.45, speedLen * 0.09)) * (0.45 + 0.55 * lifeLeft);
      const thick = 0.55 + 0.65 * lifeLeft;
      writers.plasmaSparks.pushPose(sp.x, sp.y, sp.z, pitchSp, yawSp, 0, thick, thick, stretch);
    }
    writers.plasmaSparks.end();

    // Road tiles + Aura3D 6.4.2 carbon hex service shoulders & apex wear curbing plates
    const progress = shown.player[0]!;
    const firstTile = Math.floor((progress - 20) / ROAD_TILE_SPACING);
    writers.deckEven.begin(); writers.deckOdd.begin(); writers.spineA.begin(); writers.spineB.begin(); writers.lanes.begin();
    writers.carbonApron.begin(); writers.apexWearCurbs.begin();
    for (let i = 0; i < ROAD_TILE_COUNT; i += 1) {
      const n = firstTile + i;
      const d = n * ROAD_TILE_SPACING + ROAD_TILE_SPACING / 2 - progress;
      track.place(d, 0, 0, pose2);
      const yaw = -pose2.heading;
      ((n & 1) === 0 ? writers.deckEven : writers.deckOdd).push(pose2.x, pose2.y - ((n & 1) === 0 ? 0.18 : 0.186), pose2.z, yaw, 1);
      ((((n % 3) + 3) % 3) === 0 ? writers.spineA : writers.spineB).push(pose2.x, pose2.y + 0.03, pose2.z, yaw, 1);
      track.place(d, -5.2, 0.025, pose); writers.lanes.push(pose.x, pose.y, pose.z, yaw, 1);
      track.place(d, 5.2, 0.025, pose); writers.lanes.push(pose.x, pose.y, pose.z, yaw, 1);
      for (const side of SIDES) {
        track.place(d, side * 9.7, -0.04, pose); writers.carbonApron.push(pose.x, pose.y, pose.z, yaw, 1);
        track.place(d, side * 8.65, 0.02, pose); writers.apexWearCurbs.push(pose.x, pose.y, pose.z, yaw, 1);
      }
    }
    writers.deckEven.end(); writers.deckOdd.end(); writers.spineA.end(); writers.spineB.end(); writers.lanes.end();
    writers.carbonApron.end(); writers.apexWearCurbs.end();

    // Brushed-metal barrier walls, anodized heatsink cooling-fin pylons, thermal vents, chevrons, lava-crust corner vents, and slag gutters
    const firstWall = Math.floor((progress - 20) / WALL_SPACING);
    writers.walls.begin(); writers.fins.begin(); writers.vents.begin(); writers.chevA.begin(); writers.chevB.begin(); writers.gutters.begin();
    writers.thermalCrustStrips.begin();
    for (let i = 0; i < WALL_SEGMENT_COUNT; i += 1) {
      const n = firstWall + i;
      const d = n * WALL_SPACING + WALL_SPACING / 2 - progress;
      const chev = (n & 1) === 0 ? writers.chevA : writers.chevB;
      for (const side of SIDES) {
        track.place(d, side * 11.3, 0.55, pose2); writers.walls.push(pose2.x, pose2.y, pose2.z, -pose2.heading, 1);
        track.place(d, side * HEATSINK_FIN.lateral, HEATSINK_FIN.y, pose2); writers.fins.push(pose2.x, pose2.y, pose2.z, -pose2.heading, 1);
        track.place(d, side * THERMAL_VENT.lateral, THERMAL_VENT.y, pose2); writers.vents.push(pose2.x, pose2.y, pose2.z, -pose2.heading, 1);
        track.place(d, side * 10.72, 0.72, pose2); chev.push(pose2.x, pose2.y, pose2.z, -pose2.heading, 1);
        track.place(d, side * GUTTER.lateral, GUTTER.y, pose2); writers.gutters.push(pose2.x, pose2.y, pose2.z, -pose2.heading, 1);
        track.place(d, side * 9.55, 0.04, pose2); writers.thermalCrustStrips.push(pose2.x, pose2.y, pose2.z, -pose2.heading, 1);
      }
    }
    writers.walls.end(); writers.fins.end(); writers.vents.end(); writers.chevA.end(); writers.chevB.end();
    writers.thermalCrustStrips.end();

    // Aura3D 6.4.2 `effects.tireTrails` — live drift skidmark ribbons in track-world space pinned back to the scrolling deck
    if (race.phase !== "racing" || p.respawn > 0 || (lastTireProgress !== null && Math.abs(progress - lastTireProgress) > 24)) {
      THERMAL_TIRE_TRAILS.handle.clear();
    }
    lastTireProgress = progress;
    THERMAL_TIRE_TRAILS.handle.step(sparkDt);
    const speedMps = p.speedKmh / 3.6;
    const driftSlip =
      !reduced && race.phase === "racing" && p.respawn <= 0 && speedMps > 12
        ? Math.min(1.2, Math.max(Math.abs(pRoll) * 2.4, isBoosting ? 0.55 : 0, Math.abs(shown.player[5]!) * 4.0))
        : 0;
    if (driftSlip >= 0.14) {
      for (const [trackId, side] of [["rl", -1], ["rr", 1]] as const) {
        THERMAL_TIRE_TRAILS.handle.addSample({
          trackId,
          x: shown.player[1]! + side * 0.78,
          y: 0.03,
          z: -progress + 0.85,
          slip: driftSlip,
          speed: speedMps,
          surface: "tarmac"
        });
      }
    } else {
      THERMAL_TIRE_TRAILS.handle.breakTrack("rl");
      THERMAL_TIRE_TRAILS.handle.breakTrack("rr");
    }
    tireTrailsHandle.setPosition(0, 0, progress);
    syncTireTrailsNode();

    // Unique single scenery anchors
    lavaVisible = false;
    for (const { anchor, handle } of sceneryHandles) {
      const behind = 10 + anchor.maxDim / 2;
      const k = Math.ceil((progress - behind - anchor.s) / anchor.period);
      const d = anchor.s + k * anchor.period - progress;
      track.place(d, anchor.lateralX, anchor.baseY, pose2);
      anchorDistance[anchor.id] = d;
      const collected = anchor.kind !== "decor" && collectedPass(race, anchor.id) === k;
      const flickerOff = anchor.assetKey === "heatsinkHoloBillboard" && d > HOLO_FLICKER_FROM && !holoVisible(now / 1000, anchor.s, reduced);
      handle.setPosition(pose2.x, pose2.y, pose2.z);
      setNodeVisible(handle, !collected && !flickerOff);
      if (anchor.kind === "lava" && d > 0) {
        lavaVisible = true;
        lavaAt[0] = pose2.x; lavaAt[1] = pose2.y + anchor.maxDim * 0.35; lavaAt[2] = pose2.z;
      }
      if (anchor.kind === "lava" && !collected) {
        writers.gutters.pushScaled(pose2.x, pose2.y + LAVA_POOL.y, pose2.z, -pose2.heading + anchor.yaw, LAVA_POOL_SCALE[0], LAVA_POOL_SCALE[1], LAVA_POOL_SCALE[2]);
      }
      handle.setRotation(0, -pose2.heading + anchor.yaw + (anchor.spinSpeed && !reduced ? race.time * anchor.spinSpeed : 0), 0);
    }
    writers.gutters.end();

    // Batched repeated scenery GLBs (`instances.model`, strictly positive uniform scales)
    for (const { batch, writer } of sceneryBatches) {
      writer.begin();
      for (const anchor of batch.anchors) {
        const behind = 10 + anchor.maxDim / 2;
        const k = Math.ceil((progress - behind - anchor.s) / anchor.period);
        const d = anchor.s + k * anchor.period - progress;
        track.place(d, anchor.lateralX, anchor.baseY, pose2);
        anchorDistance[anchor.id] = d;
        const collected = anchor.kind !== "decor" && collectedPass(race, anchor.id) === k;
        const flickerOff = anchor.assetKey === "heatsinkHoloBillboard" && d > HOLO_FLICKER_FROM && !holoVisible(now / 1000, anchor.s, reduced);
        if (!collected && !flickerOff) {
          const uniformScale = Math.max(0.01, anchor.maxDim / batch.baseMaxDim);
          writer.push(pose2.x, pose2.y, pose2.z, -pose2.heading + anchor.yaw, uniformScale);
        } else {
          writer.park();
        }
      }
      writer.end();
    }

    // Local lights
    localLights.head.setPosition(dronePos[0] + HEADLIGHT.offset[0], dronePos[1] + HEADLIGHT.offset[1], dronePos[2] + HEADLIGHT.offset[2]);
    setNodeVisible(localLights.head, p.respawn <= 0);
    for (const { spec, handle } of localLights.anchored) {
      const anchor = anchorById.get(spec.anchorId)!;
      track.place(anchorDistance[spec.anchorId] ?? 0, anchor.lateralX + spec.offset[0], anchor.baseY + spec.offset[1], pose2);
      handle.setPosition(pose2.x, pose2.y, pose2.z);
    }

    // 6.4.2 prefabs.neonSign ("HEAT" / "PIT") & material.ledBillboard pit/tunnel displays synced to track anchors
    {
      const tunnelA = anchorById.get("prop-tunnel-a");
      if (tunnelA && wave2Signage.neonHeat) {
        const d = anchorDistance[tunnelA.id] ?? 58;
        track.place(d, 0, 9.6, pose2);
        wave2Signage.neonHeat.setPosition(pose2.x, pose2.y, pose2.z).setRotation(0, -pose2.heading, 0);
      }
      const tunnelB = anchorById.get("prop-tunnel-b");
      if (tunnelB && wave2Signage.neonPit) {
        const d = anchorDistance[tunnelB.id] ?? 148;
        track.place(d, 0, 9.6, pose2);
        wave2Signage.neonPit.setPosition(pose2.x, pose2.y, pose2.z).setRotation(0, -pose2.heading, 0);
      }
      const bbL = anchorById.get("prop-billboard-left");
      if (bbL && wave2Signage.ledLeft) {
        const d = anchorDistance[bbL.id] ?? 60;
        track.place(d, bbL.lateralX + 0.9, bbL.baseY + 0.4, pose2);
        wave2Signage.ledLeft.setPosition(pose2.x, pose2.y, pose2.z).setRotation(0, -pose2.heading + bbL.yaw, 0);
      }
      const bbR = anchorById.get("prop-billboard-right");
      if (bbR && wave2Signage.ledRight) {
        const d = anchorDistance[bbR.id] ?? 130;
        track.place(d, bbR.lateralX - 0.9, bbR.baseY + 0.4, pose2);
        wave2Signage.ledRight.setPosition(pose2.x, pose2.y, pose2.z).setRotation(0, -pose2.heading + bbR.yaw, 0);
      }
    }

    // Proximity mine
    const mine = race.mine;
    const mineD = mine.progress - progress;
    if (mine.active && mineD > -24 && mineD < 220) {
      track.place(mineD, mine.x, 0.35, pose2);
      mineHandle.setPosition(pose2.x, pose2.y, pose2.z);
      setNodeVisible(mineHandle, true);
    } else setNodeVisible(mineHandle, false);

    // Lasers
    writers.bolts.begin();
    for (const b of race.bolts) {
      if (!b.active) { writers.bolts.park(); continue; }
      track.place(b.progress - progress, b.x, b.y, pose2);
      writers.bolts.push(pose2.x, pose2.y, pose2.z, -pose2.heading, 1);
    }
    writers.bolts.end();

    // Player missile
    const m = race.missile;
    if (m.active) {
      track.place(m.progress - progress, m.x, m.y, pose2);
      missileHandle.setPosition(pose2.x, pose2.y, pose2.z).setRotation(Math.PI * 0.5, -pose2.heading, 0);
      setNodeVisible(missileHandle, true);
      missileAt[0] = pose2.x; missileAt[1] = pose2.y; missileAt[2] = pose2.z + 1;
    } else setNodeVisible(missileHandle, false);

    // Incoming missile
    const inc = race.incoming;
    if (inc.active && inc.from >= 0) {
      const shooter = race.rivals[inc.from]!;
      const t = 1 - inc.eta / Math.max(0.01, inc.total);
      const d = (shooter.progress - progress) * (1 - t) + 0.4 * t;
      track.place(d, shooter.x + (p.x - shooter.x) * t, shooter.y + (p.y - shooter.y) * t + Math.sin(t * Math.PI) * 1.2, pose2);
      incomingHandle.setPosition(pose2.x, pose2.y, pose2.z).setRotation(Math.PI * 0.5, -pose2.heading, 0);
      setNodeVisible(incomingHandle, true);
      incomingAt[0] = pose2.x; incomingAt[1] = pose2.y; incomingAt[2] = pose2.z - 1;
    } else setNodeVisible(incomingHandle, false);

    // Shockwave ring
    if (p.shockActive > 0) {
      const s = 1 + (1 - p.shockActive / 0.65) * (SHOCK_RING_SCALE - 1);
      ringHandle.setPosition(dronePos[0], dronePos[1], dronePos[2]).setScale([s, s, 1]);
      setNodeVisible(ringHandle, true);
    } else setNodeVisible(ringHandle, false);

    // Aura3D 5.7.0 live `effects.flipbook` bursts (`createFlipbookAtlas("plasma")` & `createFlipbookAtlas("sparks")`)
    if (plasmaBurst.active) {
      plasmaBurst.age += frameSeconds;
      if (plasmaBurst.age >= plasmaBurst.duration || p.respawn > 0 || reduced) {
        plasmaBurst.active = false;
        plasmaBurstHandle.setPosition(0, -60, 0);
        setNodeVisible(plasmaBurstHandle, false);
      } else {
        const t = plasmaBurst.age / plasmaBurst.duration;
        const s = 0.85 + t * 0.65;
        plasmaBurstHandle
          .setPosition(dronePos[0], dronePos[1] + 0.12, dronePos[2] + 1.35)
          .setScale([s, s, s]);
        setNodeVisible(plasmaBurstHandle, true);
      }
    } else {
      setNodeVisible(plasmaBurstHandle, false);
    }

    if (sparksBurst.active) {
      sparksBurst.age += frameSeconds;
      if (sparksBurst.age >= sparksBurst.duration || p.respawn > 0 || reduced) {
        sparksBurst.active = false;
        sparksBurstHandle.setPosition(0, -60, 0);
        setNodeVisible(sparksBurstHandle, false);
      } else {
        const t = sparksBurst.age / sparksBurst.duration;
        const s = 0.8 + t * 0.5;
        sparksBurstHandle
          .setPosition(dronePos[0] + sparksBurst.side * 1.35, dronePos[1] - 0.08, dronePos[2] - 0.25)
          .setScale([s, s, s]);
        setNodeVisible(sparksBurstHandle, true);
      }
    } else {
      setNodeVisible(sparksBurstHandle, false);
    }

    // VFX (HS-13)
    if (m.active && !missileWasActive) missileTrail?.clear();
    missileWasActive = m.active;
    if (inc.active && !incomingWasActive) incomingTrail?.clear();
    incomingWasActive = inc.active;
    syncPlume(race.drone, reduced);
    if (pendingVfx.length > 0) {
      let target: [number, number, number] | null = null;
      if (race.locked >= 0) {
        const base = race.locked * 3;
        track.place(shown.rivals[base]! - progress + 0.4, shown.rivals[base + 1]!, shown.rivals[base + 2]!, pose2);
        target = [pose2.x, pose2.y, pose2.z];
      }
      fireVfx(target, dronePos, reduced);
    }

    // Camera + WP-07 `createImpactRig` FOV kick, trauma, and high-heat (>85%) shudder
    const heat01 = Math.min(1, Math.max(0, p.heat / 100));
    const heatShudder = race.phase === "racing" && heat01 > 0.85 ? (heat01 - 0.85) / 0.15 : 0;
    track.place(18, shown.player[1]! * 0.4, 1.8, pose2);
    const aspect = (auraApp.canvas?.clientWidth || innerWidth) / Math.max(1, auraApp.canvas?.clientHeight || innerHeight);
    if (race.phase === "results") resultsSeconds += frameSeconds; else resultsSeconds = 0;
    // Autoplay (5.7.2 createAutoplayHarness): hold results 3.5 s, then restart hands-free forever
    if (autopilotOn) autoplayHarness.tick(frameSeconds);
    const shot: CameraShot = !started ? { kind: "title" }
      : race.phase === "countdown" ? { kind: "countdown", digit: Math.ceil(race.countdown) }
      : race.phase === "results" ? { kind: "results", seconds: resultsSeconds }
      : { kind: "chase" };
    const cam = chase.update(frameSeconds, {
      drone: dronePos,
      lookAt: [pose2.x, pose2.y, pose2.z],
      boosting: isBoosting,
      hyper: p.hyper > 0,
      aspect,
      reducedMotion: reduced,
      shot,
      fovDeltaDeg: impactState.fovDeltaDeg,
      shakeOffset: impactState.shakeOffset,
      shakeRoll: impactState.shakeRoll,
      heatShudder
    });
    auraApp.camera?.setPose({ position: [...cam.position], target: [...cam.target], up: [...cam.up], roll: cam.roll, fov: cam.fov }, chase.cut ? { cut: true } : undefined);
    // The camera stands nearly still and the track runs towards +z, as if the camera flew along -z
    comfortTravel[2] = race.phase === "racing" ? -p.speedKmh / KMH_PER_MS : 0;
    comfort.update(frameSeconds, aspect, p.respawn <= 0 ? { x: dronePos[0], y: dronePos[1], z: dronePos[2], halfWidth: 1.7, halfHeight: 0.9, halfDepth: 1.9 } : null, comfortTravel);
    // Aura3D 6.4.2 `shadows.vsm` — snap track VSM clipmap origin to chase camera
    snapThermalVsm(cam.position);

    // Lock bracket
    const presented = auraApp.camera?.presented?.();
    const camPose = presented && presented.position ? { position: presented.position, target: presented.target, up: cam.up, fov: presented.fov } : cam;
    let lock: { x: number; y: number; offscreen: boolean; name: string; dist: number } | null = null;
    if (race.locked >= 0) {
      const lr = race.rivals[race.locked]!;
      const base = race.locked * 3;
      track.place(shown.rivals[base]! - progress + 0.4, shown.rivals[base + 1]!, shown.rivals[base + 2]! + 0.5, pose2);
      projectToScreen(camPose, aspect, [pose2.x, pose2.y, pose2.z], screen);
      const off = screen.depth <= 0 || screen.x < 0.04 || screen.x > 0.96 || screen.y < 0.08 || screen.y > 0.92;
      lock = { x: Math.min(0.96, Math.max(0.04, screen.x)), y: Math.min(0.92, Math.max(0.08, screen.y)), offscreen: off, name: lr.name, dist: Math.round(lr.progress - p.progress) };
    }

    // Heat-reactive uniforms on wall chevrons, heatsink vents, thruster plumes, and rotor discs
    const heatQ = quantisedHeat(heat01);
    if (heatQ !== chevronHeat) {
      chevronHeat = heatQ;
      for (const h of chevronHandles) h.setUniform?.(CHEVRON_HEAT_UNIFORM, heatQ);
    }
    if (heatQ !== thrusterHeat) {
      thrusterHeat = heatQ;
      thrusterHandle.setUniform?.(THRUSTER_HEAT_UNIFORM, heatQ);
      rotorHandle.setUniform?.(THRUSTER_HEAT_UNIFORM, heatQ);
      plasmaSparksHandle.setUniform?.(THRUSTER_HEAT_UNIFORM, heatQ);
    }
    const boostVal = p.hyper > 0 ? 1 : isBoosting ? 0.72 : 0;
    if (boostVal !== thrusterBoost) {
      thrusterBoost = boostVal;
      thrusterHandle.setUniform?.(THRUSTER_BOOST_UNIFORM, boostVal);
    }

    // Heat haze sources — expand radius & refraction strength as thermal climbs
    const hs = haze.sources;
    hs.begin();
    const nozzleSpec = IDOL_NOZZLES[race.drone];
    exhaustAt[0] = dronePos[0]; exhaustAt[1] = dronePos[1] + nozzleSpec.y; exhaustAt[2] = dronePos[2] + nozzleSpec.back + 0.2;
    if (p.respawn <= 0) {
      const exhaustRadius = 1.25 + heat01 * 1.15 + (isBoosting ? 0.35 : 0);
      const exhaustStrength = Math.min(1, 0.52 + (isBoosting ? 0.25 : 0) + heat01 * 0.45);
      hs.add(camPose, aspect, exhaustAt, exhaustRadius, exhaustStrength);
      if (heat01 > 0.35) {
        const wingHaze = (heat01 - 0.35) * 0.85;
        hs.add(camPose, aspect, [dronePos[0] - nozzleSpec.lateral, exhaustAt[1], exhaustAt[2] + 0.35], 0.95 + heat01 * 0.5, wingHaze);
        hs.add(camPose, aspect, [dronePos[0] + nozzleSpec.lateral, exhaustAt[1], exhaustAt[2] + 0.35], 0.95 + heat01 * 0.5, wingHaze);
      }
    }
    for (let i = 0; i < hotRivalCount; i += 1) hs.add(camPose, aspect, hotRivals[i]!, 1.1, 0.5);
    if (lavaVisible) hs.add(camPose, aspect, lavaAt, 6, 0.9);
    if (m.active) hs.add(camPose, aspect, missileAt, 0.8, 0.7);
    if (inc.active && inc.from >= 0) hs.add(camPose, aspect, incomingAt, 0.8, 0.7);
    hs.end();
    haze.write({ heat01, reducedMotion: reduced, lowTier: auraApp.quality?.tier === "low", timeSeconds: now / 1000, aspect });
    qaCrops = hazeQaCrops(camPose, aspect, exhaustAt, dronePos);

    hud.frame(race, {
      sector: sectorNameAt(circuit, Math.max(0, p.progress)),
      ghost: ghostDelta(race),
      lock,
      autopilot: autopilotOn,
      reducedMotion: reduced,
      boosting: isBoosting
    }, hudSeconds);
    audio.update({
      racing: isBoosting || (race.phase === "racing" && p.respawn <= 0),
      speedKmh: p.speedKmh,
      boosting: isBoosting,
      heat01,
      dronePos,
      cameraPos: cam.position
    });
    publish(false);
  }

  // ------------------------------------------------------------------------------------------ beacon + QA
  let lastPublish = 0;
  const evidence = () => ({
    route: "showcase-heatsink",
    engine: "@aura3d/engine",
    ready: true,
    phase: race.phase,
    autopilot: autopilotOn,
    drone: race.drone,
    circuit: race.circuit,
    mode: race.mode,
    lap: Math.min(TOTAL_LAPS, race.lapsDone + 1),
    lapsDone: race.lapsDone,
    position: race.position,
    field: race.field,
    speedKmh: Math.round(race.player.speedKmh),
    hull: Math.round(race.player.hull),
    shield: Math.round(race.player.shield),
    heat: Math.round(race.player.heat),
    takedowns: race.takedowns,
    result: race.result,
    modelNodeCount: MODEL_NODE_COUNT,
    admittedAssetKeyCount: 26,
    autoplay: autoplayHarness.diag(),
    vfx: { fired: vfxLedger.total, byKind: { ...vfxLedger.fired }, live: auraApp.effects?.liveCount ?? 0 }
  });
  function publish(force: boolean): void {
    const now = performance.now();
    if (!force && now - lastPublish < 250) return;
    lastPublish = now;
    gameBeacon ??= installGameBeacon({
      route: "showcase-heatsink",
      evidenceGlobals: ["__AURA3D_GAME_EVIDENCE__"],
      getState: () => (!started ? "title" : race.phase === "results" ? "results" : "playing"),
      getApp: () => ({ scene: auraApp.scene, diagnostics: () => ({ ...auraApp.diagnostics() }) })
    });
    gameBeacon.publishEvidence(evidence());
  }

  const getState = () => ({
    ...evidence(),
    started,
    countdown: race.countdown,
    time: race.time,
    progress: race.player.progress,
    x: race.player.x,
    item: race.player.item,
    drawn: race.drawn.slice(),
    locked: race.locked,
    incoming: race.incoming.active,
    reducedMotion: reducedMotionQuery?.matches ?? false,
    input: autopilotOn ? null : { ...manualInput }
  });

  (window as unknown as Record<string, unknown>).__AURA3D_SHOWCASE_HEATSINK__ = {
    app: auraApp,
    selectDrone,
    selectCircuit,
    selectMode,
    restart,
    resetRace: restart,
    getState,
    qa: {
      advance(seconds: number): void {
        startRace();
        loop.advance(Math.max(0, Math.round(seconds / STEP)));
        draw(STEP);
      },
      setAutopilot,
      race: () => race
    }
  };

  await loading.track(auraApp.ready(), 4);
  ready = true;
  haze.mount(CIRCUIT_LOOKS[shownCircuit].haze);
  mountAnamorphicFlare();
  hud.selectCircuit(selectedCircuit);
  hud.resetRace(race);
  hud.setAutopilot(autopilotOn);
  if (autostart && !started) {
    started = true;
    hud.hideStart();
  }
  if (!started) hud.showStart(inputs.touch);
  // Idol wow pass: settle every program before the loop and the start screen go live. The Idol drones and foundry
  // landmarks stream in after the mount; their texture upgrades (and the circuit HDRI) switch materials to new program
  // variants, and draws whose program is still compiling are skipped, so without this the first seconds of a race
  // showed missing drones and bare sky (lessons-learned R2). Steps run before onFrame is registered: no sim time passes.
  draw(STEP);
  await warmPrograms(auraApp, { environmentTimeoutMs: 10_000, textureTimeoutMs: 12_000, maxFrames: 6 });
  warmRaceGraphics(auraApp, chase.pose.target,
    [req(WAKE_IDS.sheet), req(WAKE_IDS.spray), ringHandle, missileHandle, incomingHandle, mineHandle, plasmaBurstHandle, sparksBurstHandle,
      ...Object.values(droneHandles), ...sceneryHandles.map(({ handle }) => handle)],
    [missileTrail, incomingTrail], sceneReducedMotion,
    [writers.bolts, ...sceneryBatches.map(({ writer }) => writer)]);
  simClockMs = performance.now();
  loop.resetAccumulator();
  // Real-time `dt` advances `createImpactRig` hit-stop & camera trauma; `simClockMs` advances only by `impactState.simDt`.
  auraApp.onFrame(({ dt }) => {
    const realDt = Math.min(0.1, Math.max(0, dt));
    impactState = impactRig.step(realDt);
    simClockMs += impactState.simDt * 1000;
    loop.tick(simClockMs);
    draw(realDt);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      auraApp.pause();
    } else if (ready) {
      simClockMs = performance.now();
      lastHudAt = simClockMs;
      loop.resetAccumulator();
      auraApp.resume();
    }
  });
  draw(STEP);
  auraApp.step(1 / 60);
  loading.done();
  hud.bootDone();
  document.body.dataset.aura3dReady = "true";
  if (!document.hidden) auraApp.resume();
  publish(true);
}

boot().catch((error: unknown) => {
  console.error("thermal-drift: boot failed", error);
  hud.bootFailed(String(error));
});
