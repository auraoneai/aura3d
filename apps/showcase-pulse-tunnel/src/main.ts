// Pulse Tunnel: ride the beat through a 90 s, four-section tunnel. Switch
// lanes past walls and sweeping pylons, jump low bars, slide under high bars,
// graze gates for style and collect beat pickups. Three shields; the run ends
// at the last beat (complete) or when the shields are gone.
//
// Rules: ./gameplay/run.ts (pure, unit-tested) over the salvaged beat clock,
// chart, gate, player and style modules. Tempo: 120 BPM, measured from the
// shipped stems (tests/unit/tempo.test.ts). This module adds audio, input,
// the scene (./scene.ts) and beat-synced presentation.
import "../../showcase-port-shared/hud-tokens.css";
import {
  createGameAudio,
  installQaHooks,
  material,
  type AuraCameraPose,
  type AuraCameraRig,
  type AuraCameraRigContext,
  type GameAudio,
  type GameAudioContextLike
} from "@aura3d/engine";
import { installSafetyNet } from "@aura3d/debug";
import { createAutoplayHarness, createGame, lookManifest, readAutoplayFlag, type Game } from "@aura3d/engine/game";
import { PULSE_BEAT_SECONDS, PULSE_BPM, PULSE_RUN_SECONDS, PULSE_SECTIONS, type PulseSectionId } from "./gameplay/beat-clock";
import { pulseGateGeometry, PULSE_PLAYER_Z } from "./gameplay/gates";
import { PULSE_LANE_X } from "./gameplay/player";
import { createPulseSim, pulseAutopilot, PULSE_MAX_SHIELDS, type PulsePressed, type PulseSimEvent } from "./gameplay/run";
import direction from "../art/direction";
import { assets } from "./aura-assets.route";
import {
  EYE,
  FOV,
  GATE_COLORS,
  GATE_POOL_SIZE,
  LOOK,
  PICKUP_POOL_SIZE,
  PYLON_COUNT,
  RIB_COUNT,
  RIB_SPACING,
  SECTION_PALETTE,
  buildScene,
  ribMaterial,
  ribTransforms
} from "./scene";

export const PULSE_EVIDENCE_ID = "showcase-pulse-tunnel";
const STEM_LEVEL = 0.2;
const SFX_LEVEL = 0.45;
const START_LEAD_SECONDS = 0.12;
const SECTION_BUSES: Record<PulseSectionId, readonly StemBus[]> = {
  intro: ["drums"],
  build: ["drums", "bass"],
  drop: ["drums", "bass", "lead"],
  finale: ["drums", "bass", "lead", "air"]
};
const STEM_BUSES = ["drums", "bass", "lead", "air"] as const;
type StemBus = (typeof STEM_BUSES)[number];
type SfxCue = "laneSwitch" | "jump" | "slide" | "graze" | "pickup" | "shieldHit" | "shieldBreak" | "sectionRise" | "runOver" | "uiConfirm";
type StemCue = "stemDrums" | "stemBass" | "stemLead" | "stemAir";
type RunState = "ready" | "running" | "summary";

declare global {
  interface Window {
    __aura3dGameSnapshot?: unknown;
  }
}

// ---------------------------------------------------------------- audio --

function createTunnelAudio() {
  let context: AudioContext | null = null;
  try {
    if (typeof window.AudioContext === "function") context = new window.AudioContext();
  } catch {
    context = null;
  }
  const decoded = new Map<StemCue, AudioBuffer>();
  const sources = new Set<AudioBufferSourceNode>();
  let anchor: number | null = null;
  const stemUrls: Record<StemCue, string> = {
    stemDrums: assets.pulseDrumsStem.url,
    stemBass: assets.pulseBassStem.url,
    stemLead: assets.pulseLeadStem.url,
    stemAir: assets.pulseAirStem.url
  };
  const play = (cue: StemCue) => (ctx: GameAudioContextLike, destination: AudioNode): void => {
    const buffer = decoded.get(cue);
    if (!context || !buffer) return;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(destination);
    source.start(anchor ?? ctx.currentTime + START_LEAD_SECONDS);
    source.onended = () => sources.delete(source);
    sources.add(source);
  };
  const audio: GameAudio<SfxCue | StemCue> = createGameAudio<SfxCue | StemCue>({
    ...(context ? { context } : {}),
    buses: [
      { id: "drums", volume: STEM_LEVEL },
      { id: "bass", volume: 0 },
      { id: "lead", volume: 0 },
      { id: "air", volume: 0 },
      { id: "sfx", volume: SFX_LEVEL }
    ],
    cues: {
      stemDrums: { id: "stemDrums", bus: "drums", volume: STEM_LEVEL, play: play("stemDrums") },
      stemBass: { id: "stemBass", bus: "bass", volume: STEM_LEVEL, play: play("stemBass") },
      stemLead: { id: "stemLead", bus: "lead", volume: STEM_LEVEL, play: play("stemLead") },
      stemAir: { id: "stemAir", bus: "air", volume: STEM_LEVEL, play: play("stemAir") },
      laneSwitch: { id: "laneSwitch", bus: "sfx", asset: assets.pulseLaneSwitchSfx },
      jump: { id: "jump", bus: "sfx", asset: assets.pulseJumpSfx },
      slide: { id: "slide", bus: "sfx", asset: assets.pulseSlideSfx },
      graze: { id: "graze", bus: "sfx", asset: assets.pulseGrazeSfx },
      pickup: { id: "pickup", bus: "sfx", asset: assets.pulseUiConfirmSfx },
      shieldHit: { id: "shieldHit", bus: "sfx", asset: assets.pulseShieldHitSfx },
      shieldBreak: { id: "shieldBreak", bus: "sfx", asset: assets.pulseShieldBreakSfx },
      sectionRise: { id: "sectionRise", bus: "sfx", asset: assets.pulseSectionRiseSfx },
      runOver: { id: "runOver", bus: "sfx", asset: assets.pulseRunOverSfx },
      uiConfirm: { id: "uiConfirm", bus: "sfx", asset: assets.pulseUiConfirmSfx }
    }
  });
  async function decodeStems(): Promise<void> {
    if (!context) return;
    await Promise.all(
      (Object.keys(stemUrls) as StemCue[]).map(async (cue) => {
        if (decoded.has(cue)) return;
        const response = await fetch(stemUrls[cue]);
        if (!response.ok) throw new Error(`stem fetch failed: ${stemUrls[cue]}`);
        decoded.set(cue, await context!.decodeAudioData(await response.arrayBuffer()));
      })
    );
  }
  function stop(): void {
    for (const source of [...sources]) {
      try {
        source.stop();
      } catch {
        /* already stopped */
      }
    }
    sources.clear();
    anchor = null;
  }
  return {
    /** True once the context runs and all four stems are decoded. */
    ready: () => context?.state === "running" && decoded.size === 4,
    async unlock(): Promise<void> {
      if (!context) return;
      try {
        await audio.unlock();
        await decodeStems();
      } catch {
        /* the run stays on pattern timing */
      }
    },
    /** Starts the stems so that song time `songSeconds` plays now. */
    startAt(songSeconds: number): boolean {
      if (!context || decoded.size < 4 || context.state !== "running") return false;
      stop();
      anchor = context.currentTime + START_LEAD_SECONDS - songSeconds;
      for (const cue of ["stemDrums", "stemBass", "stemLead", "stemAir"] as const) void audio.cue(cue);
      return true;
    },
    /** Song seconds on the audio clock, or null when stems are not playing. */
    songTime(): number | null {
      if (!context || anchor === null) return null;
      return context.currentTime - anchor;
    },
    applySection(section: PulseSectionId): void {
      for (const bus of STEM_BUSES) audio.setBusVolume(bus, SECTION_BUSES[section].includes(bus) ? STEM_LEVEL : 0);
    },
    stop,
    sfx(cue: SfxCue): void {
      void audio.cue(cue).catch(() => undefined);
    },
    async suspend(): Promise<void> {
      if (context?.state === "running") await context.suspend().catch(() => undefined);
    },
    async resume(): Promise<void> {
      if (context?.state === "suspended") await context.resume().catch(() => undefined);
    }
  };
}

// ----------------------------------------------------------------- game --

const target = document.getElementById("app") ?? document.body;
const sim = createPulseSim();
const tunnelAudio = createTunnelAudio();
const reducedMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
let frame = 0;
let runState: RunState = "ready";
let runs = 0;
let resets = 0;
let paused = false;
const audioCueLog: string[] = [];
const rigState = { x: 0, y: 0, kick: 0 };

const pulseGame = createGame({
  id: PULSE_EVIDENCE_ID,
  target,
  layout: "full-bleed",
  scene: buildScene,
  diagnostics: { overlay: false, performancePanel: false },
  // The runtime owns the one input controller; the touch controls drive the
  // same actions through it. The previous route read a second, private
  // engineGame.input(), so touch presses landed on a controller nobody read
  // (evidence-matrix gameplay:touch, lane-right produced no action).
  input: {
    actions: {
      left: ["KeyA", "ArrowLeft"],
      right: ["KeyD", "ArrowRight"],
      jump: ["KeyW", "ArrowUp", "Space"],
      slide: ["KeyS", "ArrowDown"],
      pause: ["KeyP", "Escape"],
      reset: ["KeyR"],
      confirm: ["Enter", "KeyJ"]
    },
    bufferMs: 90
  },
  hud: {
    theme: "sci-fi-telemetry",
    maxScreenFraction: 0.15,
    widgets: [
      { id: "score", kind: "prompt", anchor: "top-left", label: "SCORE" },
      { id: "multiplier", kind: "prompt", anchor: "top-right", label: "MULT" },
      { id: "section", kind: "prompt", anchor: "top", label: "SECTION" },
      { id: "beat", kind: "prompt", anchor: "top", label: "120 BPM" },
      { id: "shields", kind: "prompt", anchor: "bottom-left", label: "SHIELDS" },
      { id: "gates", kind: "prompt", anchor: "bottom-right", label: "GATES · GRAZES" },
      { id: "message", kind: "prompt", anchor: "bottom", label: "RUN" }
    ]
  },
  touch: {
    preset: "lane-swipe",
    bindings: { "lane-left": "left", "lane-right": "right", jump: "jump", duck: "slide" }
  },
  juice: {
    "shield-hit": { hitStopMs: 50, trauma: 0.3 },
    "shield-break": { hitStopMs: 80, trauma: 0.5 },
    graze: { punch: { fovDeg: 2.5, ms: 180 } },
    "section-rise": { hitStopMs: 40, trauma: 0.15 },
    "run-clear": { trauma: 0.2 }
  }
});
const maybeInput = pulseGame.input;
if (!maybeInput) throw new Error("pulse-tunnel failed to create runtime-owned input.");
const input = maybeInput;

type NodeHandle = ReturnType<Game["app"]["nodes"]["get"]>;
const handles = new Map<string, NodeHandle>();
function handle(name: string): NodeHandle {
  if (!handles.has(name)) handles.set(name, pulseGame.app.nodes.get(name));
  return handles.get(name);
}

function cue(name: SfxCue): void {
  audioCueLog.push(name);
  if (audioCueLog.length > 64) audioCueLog.shift();
  tunnelAudio.sfx(name);
}

// ----------------------------------------------------------- run control --

function startRun(): void {
  sim.start();
  runState = "running";
  runs += 1;
  paused = false;
  tunnelAudio.applySection("intro");
  cue("uiConfirm");
  void tunnelAudio.unlock().then(() => {
    if (runState === "running") tunnelAudio.startAt(sim.time());
  });
}

function resetToReady(): void {
  tunnelAudio.stop();
  sim.reset();
  runState = "ready";
  paused = false;
  resets += 1;
  rigState.x = 0;
  rigState.y = 0;
}

const params = new URL(location.href).searchParams;
let autoplayEnabled = readAutoplayFlag(params) || params.get("autorun") === "1";
const autoplayHarness = createAutoplayHarness({
  enabled: autoplayEnabled,
  isFinished: () => runState === "summary",
  restartDelay: 3,
  onRestart: startRun
});

// ------------------------------------------------------------ presentation --

let grazeFlash = 0;
let beatPulse = 0;
let ribOffset = 0;
let lastRibColor = "";
let lastRibPulse = -1;
let lastSection: PulseSectionId = "intro";
let pickupSpin = 0;

function applyEvents(events: readonly PulseSimEvent[]): void {
  const p = sim.snapshot().player;
  for (const event of events) {
    switch (event.type) {
      case "player":
        if (event.name === "lane-left" || event.name === "lane-right") {
          cue("laneSwitch");
          pulseGame.fx.burst("streak", [p.x, 0.15, PULSE_PLAYER_Z], { count: 6, speed: 2.4, color: "#7df3ff" });
        } else if (event.name === "jump") cue("jump");
        else if (event.name === "slide") cue("slide");
        break;
      case "graze":
        cue("graze");
        grazeFlash = 0.35;
        handle("pulse-graze-flash")?.setPosition(p.x, 0.35 + p.y, PULSE_PLAYER_Z - 0.2).setVisible(true);
        pulseGame.fx.burst("pickup", [p.x, 0.35 + p.y, PULSE_PLAYER_Z], { count: 8, speed: 2.6, color: "#ffd166" });
        pulseGame.juice.fire("graze");
        rigState.kick = 1;
        break;
      case "pass":
        pulseGame.fx.burst("spark", [p.x, 0.4, PULSE_PLAYER_Z], { count: 6, speed: 1.6, color: "#7df3ff" });
        break;
      case "pickup":
        cue("pickup");
        pulseGame.fx.burst("ring", [p.x, 0.3, PULSE_PLAYER_Z], { count: 10, speed: 3, color: "#ffc934" });
        break;
      case "shield-hit":
        cue(event.remaining <= 0 ? "shieldBreak" : "shieldHit");
        pulseGame.juice.fire(event.remaining <= 0 ? "shield-break" : "shield-hit");
        pulseGame.fx.burst("debris", [p.x, 0.4, PULSE_PLAYER_Z], { count: 8, speed: 3 });
        break;
      case "beat":
        beatPulse = event.beat % 4 === 0 ? 1 : 0.55;
        break;
      case "section":
        tunnelAudio.applySection(event.section);
        cue("sectionRise");
        pulseGame.juice.fire("section-rise");
        pulseGame.fx.burst("ring", [0, 0.35, PULSE_PLAYER_Z - 1], { count: 14, speed: 5, color: SECTION_PALETTE[event.section].accent });
        break;
      case "finish":
        runState = "summary";
        tunnelAudio.stop();
        cue("runOver");
        if (event.reason === "completed") pulseGame.juice.fire("run-clear");
        else pulseGame.fx.burst("explosion-small", [p.x, 0.4, PULSE_PLAYER_Z], { count: 18, speed: 4.5 });
        break;
      default:
        break;
    }
  }
}

function syncWorld(dt: number): void {
  const snap = sim.snapshot();
  const time = sim.time();
  const section = snap.section;
  const palette = SECTION_PALETTE[section];

  // Ribs stream with the gates and flare on every beat.
  ribOffset = (ribOffset + (runState === "running" ? 14 * dt : 2 * dt)) % (RIB_COUNT * RIB_SPACING);
  const ribs = handle("pulse-ribs") as (NodeHandle & { setInstances?: (t: unknown[]) => void }) | undefined;
  ribs?.setInstances?.(ribTransforms(ribOffset));
  beatPulse = Math.max(0, beatPulse - dt * 3.2);
  const pulseStep = reducedMotion ? 0 : Math.round(beatPulse * 6);
  if (palette.rib !== lastRibColor || pulseStep !== lastRibPulse) {
    lastRibColor = palette.rib;
    lastRibPulse = pulseStep;
    ribs?.setMaterial(ribMaterial(palette.rib, pulseStep / 6));
  }
  if (section !== lastSection) {
    lastSection = section;
    handle("pulse-horizon")?.setMaterial(material.neon({ color: palette.accent, emissive: palette.accent, emissiveIntensity: 1.2, opacity: 0.55 }));
  }
  // Speaker pylons pump with the beat (scale on the measured 120 BPM grid).
  const pump = reducedMotion ? 1 : 1 + beatPulse * 0.08;
  for (let i = 1; i <= PYLON_COUNT; i += 1) handle(`pulse-pylon-${i}`)?.setScale([1, pump, 1]);

  syncGates(time);
  syncPickups(dt);

  const p = snap.player;
  rigState.x = p.x;
  rigState.y = p.y;
  const bank = (p.x - PULSE_LANE_X[p.targetLane]!) * -0.9;
  handle("pulse-runner-craft")?.setPosition(p.x, 0.05 + p.y, PULSE_PLAYER_Z).setRotation(p.sliding ? 0.12 : 0, Math.PI, bank);
  const glow = 1 + beatPulse * 0.5;
  handle("pulse-craft-glow")?.setPosition(p.x, 0.12 + p.y, PULSE_PLAYER_Z + 0.42).setScale([0.11 * glow, 0.08 * glow, 0.16 * glow]);
  handle("pulse-shield-plane")
    ?.setPosition(p.x, 0.2 + p.y, PULSE_PLAYER_Z)
    .setVisible(p.invulnRemaining > 0 && Math.floor(p.invulnRemaining * 10) % 2 === 0);
  if (grazeFlash > 0) {
    grazeFlash -= dt;
    if (grazeFlash <= 0) handle("pulse-graze-flash")?.setVisible(false);
  }
}

const gateSlots = new Map<string, number>();
const slotKind: string[] = Array.from({ length: GATE_POOL_SIZE }, () => "");

function hideSlot(slot: number): void {
  for (const part of ["frame", "block", "core", "bar", "trim"]) handle(`pulse-gate-${part}-${slot + 1}`)?.setVisible(false);
}

function syncGates(time: number): void {
  const active = sim.activeGates();
  const live = new Set(active.map((gate) => gate.id));
  for (const [id, slot] of gateSlots) {
    if (!live.has(id)) {
      gateSlots.delete(id);
      hideSlot(slot);
    }
  }
  for (const gate of active) {
    let slot = gateSlots.get(gate.id);
    if (slot === undefined) {
      const used = new Set(gateSlots.values());
      slot = Array.from({ length: GATE_POOL_SIZE }, (_, i) => i).find((i) => !used.has(i));
      if (slot === undefined) continue;
      gateSlots.set(gate.id, slot);
    }
    const kind = gate.entry.kind;
    const n = slot + 1;
    const g = pulseGateGeometry(gate.entry, time);
    const frameNode = handle(`pulse-gate-frame-${n}`);
    const core = handle(`pulse-gate-core-${n}`);
    const block = handle(`pulse-gate-block-${n}`);
    const bar = handle(`pulse-gate-bar-${n}`);
    const trim = handle(`pulse-gate-trim-${n}`);
    if (slotKind[slot] !== kind) {
      slotKind[slot] = kind;
      const color = GATE_COLORS[kind];
      core?.setMaterial(material.neon({ color, emissive: color, emissiveIntensity: 1.6, opacity: 0.78 }));
      bar?.setMaterial(material.neon({ color, emissive: color, emissiveIntensity: 1.9 }));
    }
    const floor = -0.54;
    if (kind === "wall" || kind === "pylon") {
      // Idol gate frame stands in the blocked lane; the core fills it.
      frameNode?.setVisible(true).setPosition(g.centerX, floor, gate.z).setScale([kind === "pylon" ? 0.6 : 1, 1, 1]);
      if (kind === "wall") {
        // Solid procedural block plus its glowing face plate toward the rider.
        const midY = floor + (g.topY + g.bottomY) / 2;
        const height = (g.topY - g.bottomY) * 0.9;
        block?.setVisible(true).setPosition(g.centerX, midY, gate.z).setScale([g.halfWidth * 1.6, height, 0.36]);
        core?.setVisible(true).setPosition(g.centerX, midY, gate.z + 0.19).setScale([g.halfWidth * 1.3, height * 0.8, 0.03]);
      } else {
        block?.setVisible(false);
        core?.setVisible(true).setPosition(g.centerX, floor + (g.topY + g.bottomY) / 2, gate.z).setScale([g.halfWidth * 1.6, (g.topY - g.bottomY) * 0.9, 0.08]);
      }
      bar?.setVisible(false);
      trim?.setVisible(false);
    } else {
      frameNode?.setVisible(false);
      block?.setVisible(false);
      core?.setVisible(false);
      const midY = floor + (g.topY + g.bottomY) / 2;
      const height = Math.max(0.08, kind === "low" ? g.topY - g.bottomY : 0.16);
      const y = kind === "low" ? midY : floor + g.bottomY + 0.08;
      bar?.setVisible(true).setPosition(0, y, gate.z).setScale([g.halfWidth * 2, height, 0.14]);
      trim?.setVisible(true).setPosition(0, kind === "low" ? floor + g.topY + 0.015 : floor + g.bottomY - 0.01, gate.z + 0.02).setScale([g.halfWidth * 2.05, 0.03, 0.16]);
    }
  }
}

function syncPickups(dt: number): void {
  pickupSpin += dt * (reducedMotion ? 0.5 : 3);
  const live = sim.pickups().filter((pickup) => !pickup.resolved).slice(0, PICKUP_POOL_SIZE);
  for (let i = 0; i < PICKUP_POOL_SIZE; i += 1) {
    const pickup = live[i];
    const core = handle(`pulse-pickup-core-${i + 1}`);
    const ring = handle(`pulse-pickup-ring-${i + 1}`);
    if (!pickup) {
      core?.setVisible(false);
      ring?.setVisible(false);
      continue;
    }
    const x = PULSE_LANE_X[pickup.lane]!;
    const bob = reducedMotion ? 0 : Math.sin(pickupSpin * 1.3 + i) * 0.04;
    const s = 0.16 * (1 + beatPulse * 0.35);
    core?.setVisible(true).setPosition(x, 0.0 + bob, pickup.z).setRotation(0, pickupSpin, 0).setScale(s);
    ring?.setVisible(true).setPosition(x, 0.0 + bob, pickup.z).setRotation(Math.PI / 2, 0, pickupSpin * 0.7);
  }
}

// ---------------------------------------------------------------- camera --

function createPulseRig(state: typeof rigState): AuraCameraRig {
  const pose = { position: [0, EYE.y, EYE.z] as [number, number, number], target: [0, LOOK.y, LOOK.z] as [number, number, number], fov: FOV, up: [0, 1, 0] as [number, number, number], roll: 0 };
  return {
    id: "pulse-tunnel.behind-rider",
    reset: () => {
      pose.position = [0, EYE.y, EYE.z];
      pose.target = [0, LOOK.y, LOOK.z];
    },
    update(ctx: AuraCameraRigContext): AuraCameraPose {
      const k = Math.min(1, Math.min(Math.max(ctx.dt, 0.001), 0.1) / 0.12);
      // Tunnel-centred: the eye follows the rider at 35% so the vanishing
      // point stays near frame centre.
      pose.position[0] += (state.x * 0.35 - pose.position[0]) * k;
      pose.position[1] += (EYE.y + state.y * 0.4 - pose.position[1]) * k;
      pose.target[0] += (state.x * 0.2 - pose.target[0]) * k;
      state.kick = Math.max(0, state.kick - ctx.dt * 4);
      return { ...pose, fov: FOV + (reducedMotion ? 0 : state.kick * 3), near: 0.1, far: 80 };
    }
  };
}

// ------------------------------------------------------------------- HUD --

// The kit HUD owns every visible value. The route adds only (1) a visually
// hidden aria-live mirror of the same state for screen readers and (2) a
// controls card, shown on fine pointers while paused or before the run,
// centred clear of the kit's corner and bottom widgets.
const VISUALLY_HIDDEN = "position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap";
const CONTROLS_LEGEND = "A/D lanes · W/Space jump · S slide · P pause · R reset";
const finePointer = typeof matchMedia === "function" && matchMedia("(pointer: fine)").matches;

const hudMirror = (() => {
  const root = document.createElement("div");
  root.id = "pulse-tunnel-hud";
  root.setAttribute("aria-live", "polite");
  root.setAttribute("role", "status");
  root.style.cssText = VISUALLY_HIDDEN;
  document.body.append(root);
  return root;
})();

const controlsCard = (() => {
  const card = document.createElement("div");
  card.id = "pulse-tunnel-controls";
  card.setAttribute("aria-hidden", "true");
  card.style.cssText = [
    "position:absolute",
    "left:50%",
    "top:58%",
    "transform:translate(-50%,-50%)",
    "z-index:45",
    "display:none",
    "max-width:min(480px, 80vw)",
    "text-align:center",
    "font:500 13px/1.45 var(--font-ui)",
    "color:#ecf8ff",
    "background:rgba(10,6,24,0.86)",
    "border:1px solid rgba(46,230,255,0.4)",
    "border-radius:8px",
    "padding:12px 16px",
    "pointer-events:none"
  ].join(";");
  const title = document.createElement("strong");
  const legend = document.createElement("div");
  legend.textContent = CONTROLS_LEGEND;
  card.append(title, legend);
  document.body.append(card);
  return { card, title };
})();

let lastMirror = "";
let lastCard = "";
function syncHud(): void {
  const snap = sim.snapshot();
  const remaining = Math.max(0, PULSE_RUN_SECONDS - snap.time);
  const shieldText = `${"■".repeat(snap.shields)}${"□".repeat(PULSE_MAX_SHIELDS - snap.shields)} ${snap.shields}/${PULSE_MAX_SHIELDS}`;
  const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  const status =
    runState === "ready"
      ? coarse ? "TAP A PAD TO START" : "PRESS ENTER OR ANY MOVE KEY TO START"
      : runState === "summary"
        ? `${snap.finishedReason === "completed" ? "RUN COMPLETE" : "SHIELDS EXHAUSTED"} · R TO RUN AGAIN`
        : `${Math.ceil(remaining)}s${paused ? " · PAUSED" : ""}`;
  pulseGame.hud.set("score", `${Math.round(snap.style.score)}`);
  pulseGame.hud.set("multiplier", `x${snap.style.multiplier.toFixed(1)}`);
  pulseGame.hud.set("section", snap.section.toUpperCase());
  pulseGame.hud.set("beat", `BEAT ${Math.max(0, snap.beat)}`);
  pulseGame.hud.set("shields", `SHIELDS ${shieldText}`);
  pulseGame.hud.set("gates", `${snap.passed} · ${snap.grazes} · BEATS ${snap.pickups}`);
  pulseGame.hud.set("message", status);
  const mirror = `Pulse Tunnel. ${snap.section} section, ${PULSE_BPM} BPM, beat ${Math.max(0, snap.beat)}. Score ${Math.round(snap.style.score)}, multiplier ${snap.style.multiplier.toFixed(1)}. Shields ${snap.shields} of ${PULSE_MAX_SHIELDS}. Gates ${snap.passed}, grazes ${snap.grazes}, beats ${snap.pickups}. ${status}`;
  if (mirror !== lastMirror) {
    lastMirror = mirror;
    hudMirror.textContent = mirror;
  }
  const showCard = finePointer && !autoplayEnabled && (paused || runState === "ready");
  const card = showCard ? (paused ? "PAUSED" : "CONTROLS") : "";
  if (card !== lastCard) {
    lastCard = card;
    controlsCard.title.textContent = card;
    controlsCard.card.style.display = card ? "block" : "none";
  }
}

// --------------------------------------------------------------- evidence --

const appliedLook: Record<string, unknown> = Object.freeze({
  ...lookManifest(pulseGame.lookSource()),
  postPreset: "neon-night",
  exposureEV: direction.lighting.exposureEV,
  hdri: direction.lighting.environment.hdri,
  rig: "pulse-tunnel.behind-rider"
});

function publishSnapshot(): void {
  const snap = sim.snapshot();
  const diagnostics = pulseGame.app.diagnostics();
  const run = {
    state: runState,
    sectionId: snap.section,
    beat: snap.beat,
    elapsed: snap.time,
    shields: snap.shields,
    passed: snap.passed,
    passedOnBeat: snap.passed,
    grazes: snap.grazes,
    collisions: snap.collisions,
    pickups: snap.pickups,
    finishedReason: snap.finishedReason
  };
  let cachedEvidence: unknown;
  const state = {
    framed: diagnostics.drawCalls > 0,
    state: pulseGame.session.state,
    frame,
    runs,
    resets,
    run,
    tempo: { bpm: PULSE_BPM, beatSeconds: PULSE_BEAT_SECONDS, sections: PULSE_SECTIONS, clock: tunnelAudio.songTime() === null ? "pattern" : "audio" },
    gates: { active: sim.activeGates().length, pending: sim.pendingGates(), passed: snap.passed, grazes: snap.grazes, collisions: snap.collisions },
    player: {
      lane: snap.player.lane,
      x: snap.player.x,
      y: snap.player.y,
      airborne: snap.player.airborne,
      sliding: snap.player.sliding,
      colliderTop: snap.player.colliderTop,
      invulnerable: snap.player.invulnRemaining > 0
    },
    style: snap.style,
    fx: { liveCount: pulseGame.fx.liveCount, backend: pulseGame.fx.backend },
    look: { id: "neon-night", category: "stylized" },
    appliedLook,
    audio: { cues: [...audioCueLog] },
    get evidence() {
      cachedEvidence ??= pulseGame.app.evidence({
        input,
        appState: { score: Math.round(snap.style.score), objective: `Section ${snap.section.toUpperCase()}: ${snap.shields} shields` },
        assets: { typedAssets: Object.keys(assets).length, missingAssets: [] },
        source: { expectsGame: true }
      });
      return cachedEvidence;
    }
  };
  latestSnapshot = state;
  window.__aura3dGameSnapshot = state;
}
let latestSnapshot: unknown;

// ------------------------------------------------------------------ loop --

const idle: PulsePressed = { left: false, right: false, jump: false, slide: false };

/** One fixed step of the run (also used by QA stepping). */
function step(dt: number, pressed: PulsePressed, nowMs: number): void {
  if (runState === "summary") {
    autoplayHarness.enabled = autoplayEnabled;
    autoplayHarness.tick(dt);
    return;
  }
  if (runState !== "running") return;
  const song = tunnelAudio.songTime();
  if (song !== null) sim.setSchedulerTime(song - dt);
  const intent = autoplayEnabled ? pulseAutopilot(sim) : pressed;
  applyEvents(sim.advance(dt, intent, nowMs));
}

const safetyNet = installSafetyNet({
  safety: { selfHeal: true, panel: "query" },
  canvas: document.querySelector<HTMLCanvasElement>("#app canvas") ?? undefined,
  app: pulseGame.app
});

let qaReady = false;
installQaHooks("pulse-tunnel", {
  ready: () => qaReady,
  state: () => latestSnapshot ?? { status: "booting" },
  input,
  stepFrames: (frames) => {
    const count = Math.max(1, Math.min(2400, Math.floor(frames)));
    if (runState === "ready") startRun();
    const base = performance.now();
    for (let i = 0; i < count; i += 1) {
      const pressed = {
        left: input.pressed("left") || input.held("left"),
        right: input.pressed("right") || input.held("right"),
        jump: input.pressed("jump"),
        slide: input.pressed("slide")
      };
      step(1 / 60, pressed, base + (i * 1000) / 60);
      frame += 1;
    }
    syncWorld(count / 60);
    syncHud();
    publishSnapshot();
    return latestSnapshot;
  },
  reset: () => {
    resetToReady();
    syncWorld(0);
    syncHud();
    publishSnapshot();
  },
  begin: () => {
    if (runState !== "running") startRun();
  },
  app: () => pulseGame.app,
  extras: {
    enableAutoplay: () => {
      autoplayEnabled = true;
    }
  }
});

const unlock = () => void tunnelAudio.unlock();
window.addEventListener("pointerdown", unlock, { passive: true });
window.addEventListener("keydown", unlock, { passive: true });
window.addEventListener("keydown", (e) => {
  if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) e.preventDefault();
}, { passive: false });
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    paused = true;
    void tunnelAudio.suspend();
  } else {
    void tunnelAudio.resume();
  }
});

pulseGame.app.onFrame?.(({ dt: rawDt }) => {
  const dt = Math.min(0.05, Number.isFinite(rawDt) && rawDt > 0 ? rawDt : 1 / 60);
  frame += 1;
  input.update(dt);
  if (input.pressed("reset")) resetToReady();
  if (input.pressed("pause") && runState === "running") {
    paused = !paused;
    if (paused) void tunnelAudio.suspend();
    else void tunnelAudio.resume();
  }
  const pressed: PulsePressed = {
    left: input.pressed("left"),
    right: input.pressed("right"),
    jump: input.pressed("jump"),
    slide: input.pressed("slide")
  };
  if (runState === "ready" && (autoplayEnabled || pressed.left || pressed.right || pressed.jump || pressed.slide || input.pressed("confirm"))) {
    startRun();
  } else if (runState === "summary" && !autoplayEnabled && input.pressed("confirm")) {
    startRun();
  }
  if (!paused) step(pulseGame.session.scaledDt(dt), runState === "running" ? pressed : idle, performance.now());
  syncWorld(paused ? 0 : dt);
  syncHud();
  publishSnapshot();
});

// Black-frame watch reads the canvas right after the engine draws it (onRender); sampling in onFrame runs before the
// draw and reads a cleared buffer, which walks the self-heal ladder down on a healthy frame.
let renderedFrames = 0;
pulseGame.app.onRender?.(() => {
  renderedFrames += 1;
  safetyNet.sample(renderedFrames);
});

syncWorld(0);
syncHud();
publishSnapshot();
pulseGame.start();
void pulseGame.ready().then(() => {
  qaReady = true;
  pulseGame.app.camera?.use?.(createPulseRig(rigState), { blend: 0.4 });
  pulseGame.app.setOutput?.({ preset: "neon-night", exposure: Math.pow(2, direction.lighting.exposureEV) });
  // Warm the flash-only nodes once so the first graze does not compile late.
  pulseGame.fx.burst("spark", [0, -20, -20], { count: 1, speed: 0 });
  publishSnapshot();
});
