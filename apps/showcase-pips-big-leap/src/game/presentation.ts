// Pip's Big Leap: runtime diorama presentation (GU47 WP-16).
//
// Everything the diorama look does per frame or per event, behind one small object so
// main.ts only forwards events and frames. Rows: PBL-P1 (post preset after each
// setScene), PBL-E1 (setFog after each setScene), PBL-P2 (DOF focus follows Pip),
// PBL-L2 (practical flicker through `setLight`), PBL-V1 / PBL-V2 (VFX pack, trails,
// pulsing gate ring), PBL-AN1 (squash and stretch), PBL-C1 (rail fly-over, gate cut),
// PBL-C2 (glide/dive FOV kick, pound shake), and the E-I QA crops. Read-only on the sim
// (PRD D8): it reads the player state and never writes it. `?look=original` builds none
// of it.

import { camera, type AuraApp, type AuraCustomPostPass, type AuraCameraSequencePlayback, type AuraVec3 } from "@aura3d/engine";
import { createGradingLut } from "@aura3d/engine/game";
import { focusDistanceFor, heightFogFor, miniatureFramingFor, presentationScale, type PipLookMode, type PresentationScale } from "./looks.js";
import { dioramaName, heatShimmerPass } from "./diorama.js";
import { createPipVfx, registerPipVfx, type PipEffectsLike, type PipVfxController } from "./vfx.js";
import type { PlayerEvent } from "./player.js";
import type { MoveState, WorldId } from "./types.js";
import type { BuiltWorld } from "./world.js";
import { PIP_HERO_SCENE_SCALE, hawkPartNames } from "../art/idolModels.js";

/** The node handle slice the presentation drives. */
export interface PresentationNode {
  setScale(scale: number | readonly [number, number, number]): unknown;
  setRotation?(x: number, y: number, z: number): unknown;
  setPosition?(x: number, y: number, z: number): unknown;
  setVisible?(visible: boolean): unknown;
  setLight?(patch: { readonly intensity?: number }, opts?: { readonly transitionSeconds?: number }): void;
  setAnimation?(animation: { readonly clip: string; readonly loop?: boolean; readonly speed?: number } | undefined): unknown;
}

export type PresentationNodeLookup = (name: string) => PresentationNode | null;

export interface PresentationFrame {
  readonly dt: number;
  readonly time: number;
  readonly state: MoveState;
  readonly grounded: boolean;
  readonly position: AuraVec3;
  readonly aspect: number;
  /** Camera boom fraction after obstacle clearance (the focus follows the real lens distance). */
  readonly clearance: number;
  readonly gateUnlocked: boolean;
}

export interface PresentationOptions {
  readonly mode: PipLookMode;
  readonly reducedMotion: boolean;
  readonly heroNode: string;
  readonly gateRingNode: string;
  /** Low quality tier: drops the w4 heat-shimmer pass (PBL-V3). No public tier read yet, so main passes nothing. */
  readonly lowTier?: boolean;
}

export interface QaCrop {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface DioramaPresentation {
  readonly mode: PipLookMode;
  readonly scale: PresentationScale;
  /** After a world's scene has mounted (boot and every setScene). */
  worldMounted(built: BuiltWorld): void;
  /** One gameplay event (VFX and camera feedback). */
  event(e: PlayerEvent, built: BuiltWorld, at: AuraVec3): void;
  /** The world was completed through the Sun-Gate. */
  gateOpened(built: BuiltWorld): void;
  /** The Sun-Gate just unlocked: a 1.2 s cut to it (skipped under reduced motion). */
  gateUnlocked(built: BuiltWorld): void;
  /** Per display frame. */
  frame(f: PresentationFrame, built: BuiltWorld, node: PresentationNodeLookup): void;
  /** True while a camera sequence owns the lens: the follow camera skips setPose. */
  cameraBusy(): boolean;
  /** Player input ends a running sequence at once (PBL-C1 "skip within 1 frame"). */
  skipSequence(): void;
  /** Hero scale this frame (squash/stretch), for tests and evidence. */
  readonly heroScaleY: number;
  /** Normalised QA crops for E-I's steady-state capture (`window.__AURA_QA__.crops`). */
  crops(built: BuiltWorld, player: AuraVec3): readonly QaCrop[];
  evidence(): Readonly<Record<string, unknown>>;
}

/** PBL-AN1: squash 0.18 on landing, stretch 0.1 at take-off, recovering over 0.22 s. */
export const SQUASH = { land: -0.18, jump: 0.1, seconds: 0.22 } as const;

/** Squash/stretch at `t` seconds after an impulse of amplitude `amp` (eased back to 1). */
export function squashScaleY(amp: number, t: number): number {
  if (!(t >= 0) || t >= SQUASH.seconds) return 1;
  const k = 1 - t / SQUASH.seconds;
  return 1 + amp * k * k;
}

/** Volume-preserving x/z scale for a y scale. */
export function squashScaleXZ(scaleY: number): number {
  return 1 / Math.sqrt(Math.max(0.05, scaleY));
}

/**
 * PBL-AN1 prop motion (visual only): banners sway up to 0.06 rad about their foot, updraft
 * fans spin at 1.4 rad/s, leaf pads bob 2 cm. Reduced motion scales all three to 30%.
 */
export const PROP_MOTION = { bannerSway: 0.06, bannerHz: 0.35, fanSpin: 1.4, bobMetres: 0.02, bobHz: 0.22 } as const;

export function bannerTilt(time: number, phase: number, motion: number): number {
  return PROP_MOTION.bannerSway * motion * Math.sin(time * Math.PI * 2 * PROP_MOTION.bannerHz + phase);
}

export function fanYaw(yaw: number, time: number, motion: number): number {
  return yaw + PROP_MOTION.fanSpin * motion * time;
}

/** Moving-parts pass: Idol windmill sails turn about their axle (rad/s, reduced motion 30%). */
export const SAIL_SPIN = 0.55;
export function sailSpin(time: number, phase: number, motion: number): number {
  return phase + SAIL_SPIN * motion * time;
}

/** Idol hawks circle their placement (radius 1 m x scale, ~18 s a lap), nose along the circle, with a slow rise and fall. */
export function hawkGlide(
  base: readonly [number, number, number], s: number, time: number, phase: number, motion: number
): { readonly position: [number, number, number]; readonly yaw: number } {
  const a = phase + time * 0.35 * motion;
  const r = 1.0 * s;
  // Counter-clockwise seen from above: velocity (-sin a, 0, cos a); Idol models face +Z, so yaw = atan2(vx, vz).
  return {
    position: [base[0] + Math.cos(a) * r, base[1] + Math.sin(time * 0.8 + phase) * 0.18 * s * motion, base[2] + Math.sin(a) * r],
    yaw: Math.atan2(-Math.sin(a), Math.cos(a))
  };
}

/**
 * Creature motion pass: hawk wings flap in bursts (2.4 Hz for ~1.6 s of every 4 s) and glide with a slight dihedral in
 * between; the body banks into its left-hand circle. `flap` rotates the right wing pivot about Z (tip up when > 0).
 */
export function hawkWings(time: number, phase: number, motion: number): { readonly flap: number; readonly bank: number } {
  const cycle = ((time + phase) % 4 + 4) % 4;
  const flapping = cycle < 1.6;
  const ease = flapping ? Math.sin((cycle / 1.6) * Math.PI) : 0;
  const flap = (0.12 + (flapping ? 0.62 * ease * Math.sin(time * Math.PI * 2 * 2.4) : 0)) * motion;
  return { flap, bank: 0.32 * motion };
}

/**
 * Rigged Idol villagers (GPU QA: they must visibly walk): idle 1.5 s, walk 1.2 m out along their facing (walk clip),
 * turn round, walk back, turn (8.1 s loop, phase-shifted per villager). Reduced motion keeps them idling in place.
 */
export const VILLAGER_WALK = { idle: 1.5, walk: 2.5, turn: 0.8, distance: 1.2 } as const;
export function villagerPace(
  base: readonly [number, number, number], yaw: number, time: number, phase: number, motion: number
): { readonly position: [number, number, number]; readonly yaw: number; readonly clip: "idle" | "walk" } {
  if (motion < 1) return { position: [base[0], base[1], base[2]], yaw, clip: "idle" };
  const { idle, walk, turn, distance } = VILLAGER_WALK;
  const loop = idle + 2 * walk + 2 * turn;
  const t = ((time + phase * 2) % loop + loop) % loop;
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  const at = (u: number): [number, number, number] => [base[0] + fx * distance * u, base[1], base[2] + fz * distance * u];
  if (t < idle) return { position: at(0), yaw, clip: "idle" };
  let u = t - idle;
  if (u < walk) return { position: at(u / walk), yaw, clip: "walk" };
  u -= walk;
  if (u < turn) return { position: at(1), yaw: yaw + Math.PI * (u / turn), clip: "walk" };
  u -= turn;
  if (u < walk) return { position: at(1 - u / walk), yaw: yaw + Math.PI, clip: "walk" };
  u -= walk;
  return { position: at(0), yaw: yaw + Math.PI * (1 + u / turn), clip: "walk" };
}

/** Idol clouds drift side to side (0.7 m x scale) with a gentle bob. */
export function cloudDrift(
  base: readonly [number, number, number], s: number, time: number, phase: number, motion: number
): { readonly position: [number, number, number]; readonly yaw: number } {
  return {
    position: [base[0] + Math.sin(time * 0.06 + phase) * 0.7 * s * motion, base[1] + Math.sin(time * 0.35 + phase) * 0.06 * s * motion, base[2]],
    yaw: 0
  };
}

export function padBob(time: number, motion: number): number {
  return PROP_MOTION.bobMetres * motion * Math.sin(time * Math.PI * 2 * PROP_MOTION.bobHz);
}

/** Smooth flicker in [0, 1]: two incommensurate sines, phase-shifted per light. */
export function flickerNoise(time: number, phase: number): number {
  const v = 0.5 + 0.3 * Math.sin(time * 7.3 + phase * 1.7) + 0.2 * Math.sin(time * 13.1 + phase * 4.1);
  return Math.min(1, Math.max(0, v));
}

/** Project world points through a column-major view-projection; null when all are behind the lens. */
export function projectBox(vp: readonly number[], points: readonly AuraVec3[], pad = 0): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y, z] of points) {
    const cw = vp[3]! * x + vp[7]! * y + vp[11]! * z + vp[15]!;
    if (cw <= 1e-4) continue;
    const u = ((vp[0]! * x + vp[4]! * y + vp[8]! * z + vp[12]!) / cw + 1) / 2;
    const v = (1 - (vp[1]! * x + vp[5]! * y + vp[9]! * z + vp[13]!) / cw) / 2;
    minX = Math.min(minX, u); maxX = Math.max(maxX, u);
    minY = Math.min(minY, v); maxY = Math.max(maxY, v);
  }
  if (!Number.isFinite(minX)) return null;
  const x0 = Math.max(0, minX - pad), y0 = Math.max(0, minY - pad);
  const x1 = Math.min(1, maxX + pad), y1 = Math.min(1, maxY + pad);
  if (x1 <= x0 || y1 <= y0) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Static crops (fractions of the main canvas) every world publishes. */
export const STATIC_CROPS: readonly QaCrop[] = [
  { name: "corner-tl", x: 0, y: 0, w: 0.16, h: 0.18 },
  { name: "corner-tr", x: 0.84, y: 0, w: 0.16, h: 0.18 },
  { name: "top-band", x: 0, y: 0, w: 1, h: 0.12 },
  { name: "bottom-band", x: 0, y: 0.86, w: 1, h: 0.14 }
];

/** The 3.5 s fly-over rail: from above the Sun-Gate end down the course to the follow pose behind Pip. */
export function flyoverRail(built: BuiltWorld): { readonly points: readonly AuraVec3[]; readonly lookAt: readonly AuraVec3[] } {
  const [sx, sy, sz] = built.spec.spawn;
  const g = built.spec.gate;
  const top = Math.max(sy, g.y) + 6;
  const midZ = (sz + g.z) / 2;
  return {
    points: [
      [g.x + 5, top + 2, g.z + 8],
      [6.5, top, midZ],
      [sx + 3, sy + 3.5, sz + 7],
      [sx, sy + 1.7, sz + 4.5]
    ],
    lookAt: [
      [g.x, g.y + 1.5, g.z],
      [0, sy + 1, midZ - 6],
      [sx, sy + 0.8, sz - 2],
      [sx, sy + 0.55, sz - 3.2]
    ]
  };
}

interface AppSlice {
  /** The live effects surface; read through the `PipEffectsLike` slice the VFX pack uses. */
  readonly effects?: unknown;
  readonly post?: {
    setEffect?(name: string, patch: Parameters<NonNullable<AuraApp["post"]>["setEffect"]>[1]): void;
    addPostPass?(pass: AuraCustomPostPass): () => void;
  };
  readonly atmosphere?: {
    setFog(spec: Parameters<NonNullable<AuraApp["atmosphere"]>["setFog"]>[0], opts?: Parameters<NonNullable<AuraApp["atmosphere"]>["setFog"]>[1]): unknown;
    /** `null` clears the live sky (LiveAtmosphere stores the spec as given; the frame draws no sky when it is null). */
    setSky?(spec: Parameters<NonNullable<AuraApp["atmosphere"]>["setSky"]>[0] | null): unknown;
  };
  readonly camera?: {
    play?(sequence: CameraSequenceArg): AuraCameraSequencePlayback;
    readonly fovKick?: { set?(channel: string, offsetDeg: number, seconds?: number): unknown };
    readonly shake?: { add?(amount: number): unknown };
    evidence?(): { readonly viewProjection?: readonly number[] };
  };
  setOutput?(options: Parameters<NonNullable<AuraApp["setOutput"]>>[0]): unknown;
}

type CameraSequenceArg = Parameters<NonNullable<AuraApp["camera"]>["play"]>[0];

const CINEMA_WARM_LUT = createGradingLut("cinema-warm", 16);

export function createDioramaPresentation(app: AppSlice, options: PresentationOptions): DioramaPresentation {
  // GU47 phase 3: the look is chosen per world (`worldLookMode`), so the runtime follows the
  // mounted world's mode; it starts on the boot world's mode.
  let diorama = options.mode === "diorama";
  let outputTouched = false;
  const scale = presentationScale(options.reducedMotion);
  const fx = app.effects as PipEffectsLike | undefined;
  let vfx: PipVfxController | null = null;
  let registered = false;
  let playback: AuraCameraSequencePlayback | null = null;
  let focus = -1;
  let flickerClock = 0;
  let squashAmp = 0;
  let squashT: number = SQUASH.seconds;
  let heroScaleY = 1;
  let wasGrounded = true;
  let kick: "glide" | "dive" | null = null;
  let mountedWorld: WorldId | null = null;
  let removeShimmer: (() => void) | null = null;
  const counts = { mounted: 0, flyovers: 0, gateCuts: 0, focusWrites: 0, flickerWrites: 0, shimmerPasses: 0 };

  interface FlipbookSlot {
    readonly kind: "dust" | "sparks" | "ripple";
    readonly name: string;
    active: boolean;
    age: number;
    life: number;
    x: number;
    y: number;
    z: number;
    vy: number;
    startScale: number;
    endScale: number;
  }
  /** Clip each paced villager is playing (setAnimation only on a change). */
  const villagerClips = new Map<string, string>();
  const flipbookPool: FlipbookSlot[] = [
    ...[0, 1, 2].map((i): FlipbookSlot => ({ kind: "dust", name: dioramaName.flipbookDust(i), active: false, age: 0, life: 0.42, x: 0, y: -120, z: 0, vy: 0.55, startScale: 0.48, endScale: 1.15 })),
    ...[0, 1, 2].map((i): FlipbookSlot => ({ kind: "sparks", name: dioramaName.flipbookSparks(i), active: false, age: 0, life: 0.36, x: 0, y: -120, z: 0, vy: 0.85, startScale: 0.42, endScale: 1.05 })),
    ...[0, 1, 2].map((i): FlipbookSlot => ({ kind: "ripple", name: dioramaName.flipbookRipple(i), active: false, age: 0, life: 0.4, x: 0, y: -120, z: 0, vy: 0.08, startScale: 0.55, endScale: 1.55 }))
  ];
  let dustCursor = 0;
  let sparksCursor = 0;
  let rippleCursor = 0;

  const spawnFlipbook = (kind: "dust" | "sparks" | "ripple", at: AuraVec3, sizeBoost = 1): void => {
    if (!diorama) return;
    const base = kind === "dust" ? 0 : kind === "sparks" ? 3 : 6;
    const idx =
      kind === "dust" ? (dustCursor = (dustCursor + 1) % 3)
      : kind === "sparks" ? (sparksCursor = (sparksCursor + 1) % 3)
      : (rippleCursor = (rippleCursor + 1) % 3);
    const slot = flipbookPool[base + idx]!;
    slot.active = true;
    slot.age = 0;
    slot.life = (kind === "dust" ? 0.42 : kind === "ripple" ? 0.4 : 0.36) * (options.reducedMotion ? 0.75 : 1);
    slot.x = at[0];
    slot.y = at[1] + (kind === "dust" ? 0.14 : kind === "ripple" ? 0.06 : 0.28);
    slot.z = at[2];
    slot.vy = (kind === "dust" ? 0.45 : kind === "ripple" ? 0.06 : 0.75) * scale.motion;
    slot.startScale = (kind === "dust" ? 0.45 : kind === "ripple" ? 0.52 : 0.4) * sizeBoost;
    slot.endScale = (kind === "dust" ? 1.12 : kind === "ripple" ? 1.52 : 1.04) * sizeBoost;
  };

  const ensureVfx = (): PipVfxController | null => {
    if (!diorama || !fx || typeof fx.burst !== "function") return null;
    if (!registered && typeof fx.registerPreset === "function") {
      registerPipVfx(fx);
      registered = true;
    }
    vfx ??= createPipVfx(fx, { reducedMotion: options.reducedMotion, heroNode: options.heroNode });
    return vfx;
  };

  const play = (id: string, shots: CameraSequenceArg["shots"]): void => {
    const cam = app.camera;
    if (!scale.cameraSequences || !cam || typeof cam.play !== "function") return;
    playback?.skip();
    const run = cam.play({ id, shots, onEnd: "return" });
    playback = run;
    void run.done.then(() => {
      if (playback === run) playback = null;
    });
  };

  const setKick = (next: "glide" | "dive" | null): void => {
    if (next === kick) return;
    kick = next;
    const layer = app.camera?.fovKick;
    if (!layer || typeof layer.set !== "function") return;
    layer.set("pbl-move", next === "glide" ? 4 * scale.motion : next === "dive" ? 6 * scale.motion : 0, next ? 0.18 : 0.3);
  };

  return {
    mode: options.mode,
    scale,
    get heroScaleY() {
      return heroScaleY;
    },

    worldMounted(built) {
      diorama = built.presentation.mode === "diorama";
      // GU47 phase 3: the engine copies a mounted scene's sky node onto the live atmosphere but
      // never clears it, so the previous world's sky (w6 stars, a daylight dome) kept drawing
      // over a world that has none (round-1 w4/w5 showed w1's sky as a grey wall). A world
      // without its own sky node clears it.
      if (!(diorama && built.presentation.look.sky)) {
        try {
          app.atmosphere?.setSky?.(null);
        } catch {
          // A stub atmosphere has no live sky.
        }
      }
      if (!diorama) {
        // A 4.6.2-look world after a diorama world: undo the diorama's app-level state. The
        // output exposure defaults to 1 (Renderer.executeOutputPass), the app-level fog only
        // applies to node-free scenes and is cleared without touching the new scene's fog
        // nodes, and the w4 shimmer pass and any running trail or FOV kick end here.
        removeShimmer?.();
        removeShimmer = null;
        vfx?.stopTrails();
        setKick(null);
        playback?.skip();
        playback = null;
        if (outputTouched) {
          app.setOutput?.({ exposure: 1 });
          try {
            app.atmosphere?.setFog(null, { overrideSceneFog: false, transitionSeconds: 0 });
          } catch {
            // A stub atmosphere has nothing to clear.
          }
          outputTouched = false;
        }
        return;
      }
      const look = built.presentation.look;
      outputTouched = true;
      counts.mounted += 1;
      // 5.7.2: AgX filmic tone-mapping + cinema-warm 16^3 grading LUT (intensity 0.22) + calibrated per-world exposure,
      // paired with a gentle high-threshold cinematic bloom so sun-seeds and lava cracks gleam cleanly.
      app.setOutput?.({
        toneMapping: "agx",
        exposure: Number(Math.pow(2, look.exposureEv).toFixed(4)),
        lut: { texture: CINEMA_WARM_LUT.texture, size: CINEMA_WARM_LUT.size, intensity: 0.22 },
        dither: true
      } as Parameters<NonNullable<AuraApp["setOutput"]>>[0]);
      try {
        // 6.0 pass 2: bloom above the sky (6.0 no longer caps the bloom input at 0.92, so a 0.92 threshold bloomed the
        // whole bright sky into a blue-grey veil); only the sun-seeds, gate and practicals glow. The grade puts the
        // cartoon saturation and contrast back on top of the world's look grade.
        app.post?.setEffect?.("bloom", { threshold: 1.15, intensity: 0.45, knee: 0.3 });
        app.post?.setEffect?.("colorGrade", {
          contrast: look.post.contrast + 0.08,
          saturation: look.post.saturation + 0.14,
          vibrance: 0.24,
          shadows: [1.0, 0.99, 1.02],
          midtones: [1.02, 1.01, 0.99],
          highlights: [1.03, 1.01, 0.98]
        });
      } catch {
        // Stub post surface in unit fakes.
      }
      for (const slot of flipbookPool) {
        slot.active = false;
        slot.y = -120;
      }
      // PBL-E1: keep the live fog on the base height fog after the swap.
      if (built.presentation.baseTop !== null) {
        try {
          app.atmosphere?.setFog(heightFogFor(look, built.presentation.baseTop), { overrideSceneFog: true, transitionSeconds: 0 });
        } catch {
          // A stub atmosphere (flag off) keeps the authored fog node.
        }
      }
      // PBL-V3: the w4 heat-shimmer pass lives only while w4 is mounted.
      removeShimmer?.();
      removeShimmer = null;
      const shimmer = heatShimmerPass(look, scale, options.lowTier === true);
      if (shimmer && typeof app.post?.addPostPass === "function") {
        removeShimmer = app.post.addPostPass(shimmer);
        counts.shimmerPasses += 1;
      }
      ensureVfx()?.stopTrails();
      focus = -1;
      setKick(null);
      // PBL-C1: a 3.5 s rail fly-over the first time each world mounts.
      if (mountedWorld !== built.spec.id) {
        mountedWorld = built.spec.id;
        const rail = flyoverRail(built);
        play(`pbl-flyover-${built.spec.id}`, [{ rig: camera.rigs.rail({ points: rail.points, lookAt: rail.lookAt, duration: 3.5, ease: "inOutSine", fov: 46 }), duration: 3.5 }]);
        if (playback) counts.flyovers += 1;
      }
    },

    event(e, built, at) {
      const v = ensureVfx();
      if (!v) return;
      const look = built.presentation.look;
      switch (e.kind) {
        case "land":
        case "pound-land":
          v.fire("land", at, look.dust);
          spawnFlipbook("dust", at, e.kind === "pound-land" ? 1.35 : 1);
          if (e.kind === "pound-land") spawnFlipbook("ripple", at, 1.45);
          squashAmp = SQUASH.land * scale.motion;
          squashT = 0;
          // PBL-C2 pound shake; off under reduced motion (PRD 6.3), like the pack's camera layers.
          if (e.kind === "pound-land" && !options.reducedMotion) app.camera?.shake?.add?.(0.3);
          break;
        case "jump":
        case "double-jump":
        case "spring":
          v.fire("jump", at, look.dust);
          spawnFlipbook("dust", at, e.kind === "spring" ? 1.15 : 0.78);
          if (e.kind === "double-jump" || e.kind === "spring") spawnFlipbook("ripple", at, e.kind === "spring" ? 1.25 : 0.92);
          squashAmp = SQUASH.jump * scale.motion;
          squashT = 0;
          break;
        case "seed": {
          const seed = built.seeds.find((s) => s.id === e.id);
          const pos: AuraVec3 = seed ? [seed.x, seed.y, seed.z] : at;
          v.fire("seed", pos);
          spawnFlipbook("sparks", pos, 1.15);
          spawnFlipbook("ripple", pos, 1.0);
          break;
        }
        case "acorn": {
          const acorn = built.acorns.find((a) => a.id === e.id);
          const pos: AuraVec3 = acorn ? [acorn.x, acorn.y, acorn.z] : at;
          v.fire("acorn", pos);
          spawnFlipbook("sparks", pos, 0.85);
          break;
        }
        case "checkpoint": {
          const cp = built.checkpoints.find((c) => c.id === e.id);
          const pos: AuraVec3 = cp ? [cp.x, cp.y + 1.2, cp.z] : at;
          v.fire("checkpoint", pos);
          spawnFlipbook("sparks", pos, 1.05);
          break;
        }
        case "hurt":
        case "boss-contact":
          v.fire("hurt", [at[0], at[1] + 0.6, at[2]]);
          break;
        default:
          break;
      }
    },

    gateOpened(built) {
      const g = built.spec.gate;
      ensureVfx()?.fire("gate", [g.x, g.y + 1.5, g.z]);
    },

    gateUnlocked(built) {
      if (!diorama) return;
      const g = built.spec.gate;
      play("pbl-gate-cut", [{ rig: camera.rigs.static({ position: [g.x + 3.2, g.y + 2.6, g.z + 6.5], target: [g.x, g.y + 1.5, g.z], fov: 46 }), duration: 1.2, blendIn: 0.25 }]);
      if (playback) counts.gateCuts += 1;
    },

    frame(f, built, node) {
      if (!diorama) return;
      // PBL-P2: the DOF focus follows the real lens-to-Pip distance (5 cm hysteresis).
      const target = Number(focusDistanceFor(miniatureFramingFor(f.aspect), f.clearance).toFixed(2));
      if (built.presentation.look.lens !== "none" && Math.abs(target - focus) >= 0.05) {
        focus = target;
        try {
          app.post?.setEffect?.("depthOfField", { focusDistance: target });
          counts.focusWrites += 1;
        } catch {
          // Post surface without runtime control: the authored focus stays.
        }
      }
      // PBL-L2: practical flicker at about 20 Hz (steady under reduced motion).
      flickerClock += f.dt;
      if (scale.flicker && flickerClock >= 0.05) {
        flickerClock = 0;
        built.presentation.practicals.forEach((p, i) => {
          if (p.flicker <= 0) return;
          const handle = node(p.name);
          if (handle?.setLight) {
            handle.setLight({ intensity: p.intensity * (1 - p.flicker * flickerNoise(f.time, i)) }, { transitionSeconds: 0.05 });
            counts.flickerWrites += 1;
          }
        });
      }
      // PBL-V2: trails follow the move state and stop the moment Pip lands.
      ensureVfx()?.trailFor(f.state === "glide" ? "glide" : f.state === "dive" ? "dive" : null);
      // PBL-C2: FOV kick while gliding or diving.
      setKick(f.state === "glide" ? "glide" : f.state === "dive" ? "dive" : null);
      // PBL-AN1: squash on landing, stretch on take-off (visual only).
      if (f.grounded && !wasGrounded && squashT >= SQUASH.seconds) {
        squashAmp = SQUASH.land * scale.motion;
        squashT = 0;
      }
      wasGrounded = f.grounded;
      squashT += f.dt;
      heroScaleY = squashScaleY(squashAmp, squashT);
      const xz = squashScaleXZ(heroScaleY);
      // The rigged Idol Pip carries its metre scale on the node (PIP_HERO_SCENE_SCALE); squash multiplies it.
      node(options.heroNode)?.setScale([xz * PIP_HERO_SCENE_SCALE, heroScaleY * PIP_HERO_SCENE_SCALE, xz * PIP_HERO_SCENE_SCALE]);
      // PBL-AN1: banners sway, updraft fans spin, leaf pads bob (visual only, PRD D8).
      for (const d of built.presentation.animatedDecor) {
        const h = node(d.name);
        if (d.kind === "banner") h?.setRotation?.(0, d.yaw, bannerTilt(f.time, d.phase, scale.motion));
        else if (d.kind === "fan") h?.setRotation?.(0, fanYaw(d.yaw, f.time, scale.motion), 0);
        else if (d.kind === "sails") h?.setRotation?.(0, 0, sailSpin(f.time, d.phase, scale.motion));
        else if (d.kind === "villager" && d.base) {
          const v = villagerPace(d.base, d.yaw, f.time, d.phase, scale.motion);
          h?.setPosition?.(v.position[0], v.position[1], v.position[2]);
          h?.setRotation?.(0, v.yaw, 0);
          if (villagerClips.get(d.name) !== v.clip) {
            villagerClips.set(d.name, v.clip);
            h?.setAnimation?.({ clip: v.clip, loop: true, speed: 1 });
          }
        } else if (d.base) {
          const p = d.kind === "hawk" ? hawkGlide(d.base, d.scale ?? 1, f.time, d.phase, scale.motion) : cloudDrift(d.base, d.scale ?? 1, f.time, d.phase, scale.motion);
          h?.setPosition?.(p.position[0], p.position[1], p.position[2]);
          h?.setRotation?.(0, d.kind === "hawk" ? p.yaw : d.yaw, 0);
          if (d.kind === "hawk") {
            const w = hawkWings(f.time, d.phase, scale.motion);
            const parts = hawkPartNames(d.name);
            node(parts.bank)?.setRotation?.(0, 0, w.bank);
            node(parts.wingR)?.setRotation?.(0, 0, w.flap);
            node(parts.wingL)?.setRotation?.(0, 0, -w.flap);
          }
        }
      }
      const bob = padBob(f.time, scale.motion);
      for (const name of built.presentation.bobNodes) node(name)?.setPosition?.(0, bob, 0);
      for (const slot of flipbookPool) {
        if (!slot.active) continue;
        slot.age += f.dt;
        const h = node(slot.name);
        if (slot.age >= slot.life) {
          slot.active = false;
          slot.y = -120;
          h?.setPosition?.(0, -120, 0);
          h?.setVisible?.(false);
          continue;
        }
        const u = Math.min(1, slot.age / slot.life);
        const eased = 1 - (1 - u) * (1 - u);
        const s = slot.startScale + (slot.endScale - slot.startScale) * eased;
        h?.setVisible?.(true);
        h?.setPosition?.(slot.x, slot.y + slot.vy * slot.age, slot.z);
        h?.setScale([s, s, s]);
      }
      // Airborne landing aid: feathered altitude-scaled shadow disc + glowing gold concentric ring
      // projected onto the closest walkable platform top directly under Pip while airborne.
      const dropShadowNode = node(dioramaName.dropShadow);
      const landingRingNode = node(dioramaName.landingRing);
      if (dropShadowNode || landingRingNode) {
        const [px, py, pz] = f.position;
        let groundY = -Infinity;
        for (const s of built.solids) {
          if (!s.active || s.decor) continue;
          if (Math.abs(px - s.x) <= s.hx + 0.16 && Math.abs(pz - s.z) <= s.hz + 0.16) {
            const topY = s.y + s.hy;
            if (topY <= py + 0.18 && topY > groundY) groundY = topY;
          }
        }
        const altitude = groundY > -Infinity ? Math.max(0, py - groundY) : Infinity;
        const showAid = !f.grounded && altitude > 0.08 && altitude < 12;
        if (showAid) {
          const tAlt = Math.min(1, altitude / 6.5);
          const discScale = 1.05 - 0.52 * tAlt;
          const ringPulse = 1 + (options.reducedMotion ? 0 : 0.08 * Math.sin(f.time * 7.5));
          const ringScale = (0.86 + 0.42 * tAlt) * ringPulse;
          dropShadowNode?.setVisible?.(true);
          dropShadowNode?.setPosition?.(px, groundY + 0.014, pz);
          dropShadowNode?.setScale([discScale, 1, discScale]);
          landingRingNode?.setVisible?.(true);
          landingRingNode?.setPosition?.(px, groundY + 0.024, pz);
          landingRingNode?.setScale([ringScale, ringScale, 1]);
        } else {
          dropShadowNode?.setVisible?.(false);
          landingRingNode?.setVisible?.(false);
        }
      }
      // PBL-V2: the unlocked Sun-Gate ring breathes.
      const ring = f.gateUnlocked ? 1 + 0.06 * Math.sin(f.time * 4) * scale.motion : 1;
      node(options.gateRingNode)?.setScale([ring, ring, ring]);
    },

    cameraBusy() {
      return playback !== null;
    },

    skipSequence() {
      playback?.skip();
      playback = null;
    },

    crops(built, player) {
      if (!diorama) return [];
      const vp = app.camera?.evidence?.().viewProjection;
      const out: QaCrop[] = [...STATIC_CROPS];
      if (!vp || vp.length < 16) return out;
      const [x, y, z] = player;
      const pip = projectBox(vp, [[x - 0.35, y, z - 0.35], [x + 0.35, y + 1.25, z + 0.35], [x - 0.35, y + 1.25, z + 0.35], [x + 0.35, y, z - 0.35]], 0.01);
      if (pip) out.push({ name: "pip", ...pip });
      const feet = projectBox(vp, [[x - 0.6, y - 0.05, z - 0.6], [x + 0.6, y + 0.3, z + 0.6]], 0.01);
      if (feet) out.push({ name: "feet", ...feet });
      const glide = projectBox(vp, [[x - 1.2, y - 0.3, z - 1.6], [x + 1.2, y + 1.8, z + 1.6]], 0.01);
      if (glide) out.push({ name: "glide", ...glide });
      if (built.spec.id === "w5") {
        const throne = projectBox(vp, [[-1.5, 1.6, -70], [1.5, 4.4, -68]], 0.01);
        if (throne) out.push({ name: "throne", ...throne });
      }
      for (const w of built.waters.slice(0, 1)) {
        const water = projectBox(vp, [[w.x - w.hx, w.surfaceY, w.z - w.hz], [w.x + w.hx, w.surfaceY, w.z + w.hz]], 0);
        if (water) out.push({ name: "water", ...water });
      }
      return out.slice(0, 16);
    },

    evidence() {
      return {
        mode: diorama ? "diorama" : "original",
        bootMode: options.mode,
        reducedMotion: options.reducedMotion,
        focusDistance: focus,
        heroScaleY: Number(heroScaleY.toFixed(3)),
        trail: vfx?.trail ?? null,
        vfxFired: vfx ? { ...vfx.fired } : null,
        liveCount: fx?.liveCount ?? 0,
        cameraSequence: playback !== null,
        heatShimmer: removeShimmer !== null,
        ...counts
      };
    }
  };
}
