/**
 * scene-director-runtime.ts — Deterministic Aura3D 6.4.1 Scene Director Runtime.
 *
 * Bridges `EpisodeDocument` onto both the `createAuraApp` Broadcast Stage Host and
 * the classic low-level `Renderer` scene player:
 *  - Evaluates active `ShotSpec` for `aspect: "16:9" | "9:16"` (preferring
 *    `shot.cameraPortrait` in `9:16` mode, smoothly interpolating `cameraRail`
 *    `from`→`to` / `lookAtFrom`→`lookAtTo` / `fovFrom`→`fovTo`, or falling back
 *    to `createCameraPathFromPreset`).
 *  - Tracks `lastShotId` and flags `isHardCut: true` whenever `shot.shotId !== lastShotId`
 *    (and `shot.transitionIn !== "fade"`), invoking `app.camera.cut()` / temporal-history
 *    reset so TAA never ghosts frame 0 of a new shot.
 *  - Provides `LOCKED_CAPTURE_RESOLUTION_CONFIG` (`{ dynamic: false }`) so offline
 *    capture never drops render scale mid-take.
 *  - Resolves all 6.4.1 `SetLookPostPassId` values onto genuine `@aura3d/engine`
 *    dual-backend (GLSL + WGSL) post-passes (`effects.filmStock`, `looks.npr`, `looks.stylized`).
 *  - Bridges `ArkitFaceRigController` / `setMorphTargets` when a character GLB exposes
 *    facial blendshapes beyond index `0`.
 */

import {
  createCameraPathFromPreset,
  effects,
  looks,
  sampleCameraPath,
  timeline,
  type AuraApp,
  type AuraCustomPostPass,
  type CameraPath
} from "@aura3d/engine";
import {
  ARKIT_52_BLENDSHAPES,
  ArkitFaceRigController,
  OCULUS_VISEME_TO_ARKIT_MAP,
  type ArkitMorphTargetBinding,
  type OculusVisemeName
} from "@aura3d/animation";
import {
  shotAtTime,
  type EpisodeDocument,
  type SetLookPostPassId,
  type ShotCameraRailSpec,
  type ShotSpec,
  type Vec3
} from "./episode-document";

export type AspectRatioId = "16:9" | "9:16";

export interface EvaluatedCameraPose {
  readonly position: Vec3;
  readonly target: Vec3;
  readonly fov: number;
  readonly up: Vec3;
  readonly near: number;
  readonly far: number;
  readonly source: "portrait-rail" | "portrait-preset" | "rail" | "preset";
}

export interface LookPostPassSpec {
  readonly id: SetLookPostPassId;
  readonly kind: "none" | "film-stock" | "npr" | "stylized";
  readonly label: string;
  readonly createPass: () => AuraCustomPostPass | null;
}

export interface SceneDirectorFrameState {
  readonly time: number;
  readonly shot: ShotSpec;
  readonly camera: EvaluatedCameraPose;
  readonly isHardCut: boolean;
  readonly previousShotId: string | null;
  readonly aspect: AspectRatioId;
}

export interface SceneDirectorRuntimeOptions {
  readonly aspect?: AspectRatioId;
  readonly near?: number;
  readonly far?: number;
}

export interface LockedCaptureResolutionConfig {
  readonly dynamic: false;
}

/** Deterministic offline-capture resolution lock: prevents ResolutionGovernor scale drops mid-take. */
export const LOCKED_CAPTURE_RESOLUTION_CONFIG: LockedCaptureResolutionConfig = Object.freeze({
  dynamic: false as const
});

export function createLockedCaptureResolutionConfig(): LockedCaptureResolutionConfig {
  return { dynamic: false };
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [lerpNum(a[0], b[0], t), lerpNum(a[1], b[1], t), lerpNum(a[2], b[2], t)];
}

/** Evaluate deterministic camera rail easing in [0, 1]. */
export function evaluateRailEase(t: number, ease: ShotCameraRailSpec["ease"] = "smoothstep"): number {
  const u = clamp01(t);
  switch (ease) {
    case "linear":
      return u;
    case "ease-in-out":
      return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    case "smoothstep":
    case undefined:
      return u * u * (3 - 2 * u);
    default: {
      // Named eases (power2.inOut, expo.out, back.out, steps(n), cubic-bezier(...)) come from the engine.
      const named = (timeline as { readonly ease?: (name: string, x: number) => number }).ease;
      if (!named) throw new Error(`camera rail ease "${ease}" needs @aura3d/engine timeline.ease (rebuild the engine dist)`);
      return named(ease, u);
    }
  }
}

function evaluateRail(
  rail: ShotCameraRailSpec,
  progress01: number,
  fallbackTarget: Vec3,
  fallbackFov: number
): { readonly position: Vec3; readonly target: Vec3; readonly fov: number } {
  const k = evaluateRailEase(progress01, rail.ease ?? "smoothstep");
  const position = lerpVec3(rail.from, rail.to, k);
  const lookFrom = rail.lookAtFrom ?? fallbackTarget;
  const lookTo = rail.lookAtTo ?? lookFrom;
  const target = lerpVec3(lookFrom, lookTo, k);
  const fovFrom = Number.isFinite(rail.fovFrom) ? (rail.fovFrom as number) : fallbackFov;
  const fovTo = Number.isFinite(rail.fovTo) ? (rail.fovTo as number) : fovFrom;
  const fov = Math.max(18, Math.min(110, lerpNum(fovFrom, fovTo, k)));
  return { position, target, fov };
}

export interface EvaluateShotCameraPoseOptions {
  readonly near?: number;
  readonly far?: number;
  readonly cachedLandscapePath?: CameraPath;
  readonly cachedPortraitPath?: CameraPath;
}

/**
 * Evaluate the deterministic camera pose for `shot` at episode `time` and target `aspect`.
 * In `"9:16"` mode, prefers `shot.cameraPortrait` (`rail` → `presetId`/`cameraSubject`/`fov`)
 * before adapting `shot.cameraRail` or `shot.presetId`, avoiding blind center-cropping.
 */
export function evaluateShotCameraPose(
  shot: ShotSpec,
  time: number,
  aspect: AspectRatioId = "16:9",
  opts: EvaluateShotCameraPoseOptions = {}
): EvaluatedCameraPose {
  const near = opts.near ?? 0.1;
  const far = opts.far ?? 1000;
  const up: Vec3 = [0, 1, 0];
  const span = Math.max(1e-4, shot.endTime - shot.startTime);
  const u = clamp01((time - shot.startTime) / span);

  if (aspect === "9:16") {
    const portrait = shot.cameraPortrait;
    if (portrait?.rail) {
      const subject = portrait.cameraSubject ?? shot.cameraSubject;
      const defaultFov = Number.isFinite(portrait.fov) ? (portrait.fov as number) : 52;
      const sampled = evaluateRail(portrait.rail, u, subject, defaultFov);
      return { ...sampled, up, near, far, source: "portrait-rail" };
    }
    if (portrait) {
      const presetId = portrait.presetId ?? shot.presetId;
      const subject = portrait.cameraSubject ?? shot.cameraSubject;
      const path =
        opts.cachedPortraitPath ??
        createCameraPathFromPreset({
          id: `director-cam-portrait:${shot.shotId}`,
          presetId,
          startTime: shot.startTime,
          endTime: shot.endTime,
          subjectPosition: [...subject]
        });
      const sample = sampleCameraPath(path, time);
      const fov = Number.isFinite(portrait.fov) ? (portrait.fov as number) : Math.min(72, sample.fov + 4);
      return {
        position: [sample.position[0], sample.position[1], sample.position[2]],
        target: [sample.target[0], sample.target[1], sample.target[2]],
        fov,
        up,
        near,
        far,
        source: "portrait-preset"
      };
    }
    if (shot.cameraRail) {
      const sampled = evaluateRail(shot.cameraRail, u, shot.cameraSubject, 50);
      const adaptedFov = Math.min(74, sampled.fov + 4);
      return { ...sampled, fov: adaptedFov, up, near, far, source: "rail" };
    }
  } else if (shot.cameraRail) {
    const sampled = evaluateRail(shot.cameraRail, u, shot.cameraSubject, 45);
    return { ...sampled, up, near, far, source: "rail" };
  }

  const path =
    opts.cachedLandscapePath ??
    createCameraPathFromPreset({
      id: `director-cam:${shot.shotId}`,
      presetId: shot.presetId,
      startTime: shot.startTime,
      endTime: shot.endTime,
      subjectPosition: [...shot.cameraSubject]
    });
  const sample = sampleCameraPath(path, time);
  const fov = aspect === "9:16" ? Math.min(74, sample.fov + 5) : sample.fov;
  return {
    position: [sample.position[0], sample.position[1], sample.position[2]],
    target: [sample.target[0], sample.target[1], sample.target[2]],
    fov,
    up,
    near,
    far,
    source: "preset"
  };
}

/**
 * Map a 6.4.1 `SetLookPostPassId` onto its real dual-backend (GLSL + WGSL) `@aura3d/engine`
 * post-pass builder (`effects.filmStock`, `looks.npr`, or `looks.stylized`).
 * Never activates WebGPU DOF alongside temporal/grain passes.
 */
export function resolveLookPostPassSpec(lookPostPassId?: SetLookPostPassId): LookPostPassSpec {
  const id: SetLookPostPassId = lookPostPassId ?? "none";
  switch (id) {
    case "kodak-2383":
      return {
        id,
        kind: "film-stock",
        label: "Kodak 2383 Print Film",
        createPass: () => effects.filmStock({ stock: "kodak-2383" })
      };
    case "tungsten-500t":
      return {
        id,
        kind: "film-stock",
        label: "Tungsten 500T Cinema",
        createPass: () => effects.filmStock({ stock: "tungsten-500t" })
      };
    case "edinburgh-35mm":
      return {
        id,
        kind: "film-stock",
        label: "Edinburgh 35mm Print",
        createPass: () => effects.filmStock({ stock: "edinburgh-35mm" })
      };
    case "engraving-hatch":
      return {
        id,
        kind: "npr",
        label: "Engraving Cross-Hatch NPR",
        createPass: () => looks.npr("engraving-hatch").postPass
      };
    case "moebius-ink":
      return {
        id,
        kind: "npr",
        label: "Moebius Ligne-Claire Ink",
        createPass: () => looks.npr("moebius-ink").postPass
      };
    case "painted-valley":
      return {
        id,
        kind: "stylized",
        label: "Painted Valley World-Pinned",
        createPass: () => looks.stylized("painted-valley").postPass
      };
    case "oil-paint":
      return {
        id,
        kind: "stylized",
        label: "Oil Paint Impasto",
        createPass: () => looks.stylized("oil-paint").postPass
      };
    case "watercolour":
      return {
        id,
        kind: "stylized",
        label: "Watercolour Wash",
        createPass: () => looks.stylized("watercolour").postPass
      };
    case "none":
    default:
      return {
        id: "none",
        kind: "none",
        label: "None",
        createPass: () => null
      };
  }
}

export interface FaceRigActorLike {
  /** Runtime node handle form (`app.nodes.get(id)`). */
  readonly setMorphTargets?: (weights: Record<string, number>) => unknown;
  readonly morphTargetDictionary?: () => Record<string, number>;
  /** Low-level `TypedGLBActor` / `scene-player` form. */
  readonly morphRenderables?: readonly { readonly morphWeights: number[]; readonly morphTargetNames?: readonly string[] }[];
  readonly mouthMorphIndex?: number;
  readonly morphTargetNames?: readonly string[];
  readonly faceRigController?: ArkitFaceRigController;
}

export interface ApplyFaceRigResult {
  readonly appliedChannels: number;
  readonly mode: "arkit-52" | "named-morphs" | "index-fallback" | "none";
}

const ARKIT_INDEX_LOOKUP: ReadonlyMap<string, number> = new Map(
  ARKIT_52_BLENDSHAPES.map((name, idx) => [name.toLowerCase(), idx])
);

function resolveArkitBlendshapeIndex(name: string): number {
  const direct = ARKIT_INDEX_LOOKUP.get(name.toLowerCase());
  if (direct !== undefined) return direct;
  const compact = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  for (let i = 0; i < ARKIT_52_BLENDSHAPES.length; i += 1) {
    if (ARKIT_52_BLENDSHAPES[i]!.toLowerCase() === compact) return i;
  }
  return -1;
}

const OCULUS_KEY_LOOKUP: ReadonlyMap<string, OculusVisemeName> = new Map(
  (Object.keys(OCULUS_VISEME_TO_ARKIT_MAP) as OculusVisemeName[]).map((k) => [k.toLowerCase(), k])
);

function buildArkitWeightsFromInput(
  controller: ArkitFaceRigController,
  visemeOpenness: number,
  blendshapeWeights?: Readonly<Record<string, number>>
): Float32Array {
  controller.reset();
  const clampedOpen = clamp01(visemeOpenness);
  if (clampedOpen > 0) {
    controller.setWeight("jawOpen", clampedOpen * 0.85);
    controller.setWeight("mouthLowerDownLeft", clampedOpen * 0.25);
    controller.setWeight("mouthLowerDownRight", clampedOpen * 0.25);
  }
  if (blendshapeWeights) {
    for (const [rawKey, rawVal] of Object.entries(blendshapeWeights)) {
      if (typeof rawVal !== "number" || !Number.isFinite(rawVal)) continue;
      const val = clamp01(rawVal);
      const arkitIdx = resolveArkitBlendshapeIndex(rawKey);
      if (arkitIdx >= 0) {
        controller.setWeight(arkitIdx, val);
        continue;
      }
      const oculusKey = OCULUS_KEY_LOOKUP.get(rawKey.toLowerCase());
      if (oculusKey) {
        const recipe = OCULUS_VISEME_TO_ARKIT_MAP[oculusKey];
        for (const [targetName, scale] of Object.entries(recipe)) {
          const idx = resolveArkitBlendshapeIndex(targetName);
          if (idx >= 0 && typeof scale === "number") {
            controller.setWeight(idx, Math.min(1, controller.rawWeights[idx]! + val * scale));
          }
        }
      }
    }
  }
  return controller.step(0);
}

/**
 * Bridge `ArkitFaceRigController` / `setMorphTargets` for any character actor or runtime handle.
 * When a GLB exposes multi-channel ARKit-52 or named facial blendshapes beyond index 0, maps
 * viseme openness + explicit `blendshapeWeights` cleanly into all matching channels; otherwise
 * preserves the single-channel `mouthMorphIndex` fallback cleanly.
 */
export function applyCharacterFaceRig(
  actor: FaceRigActorLike | null | undefined,
  visemeOpenness: number,
  blendshapeWeights?: Readonly<Record<string, number>>
): ApplyFaceRigResult {
  if (!actor) return { appliedChannels: 0, mode: "none" };
  const clampedOpen = clamp01(visemeOpenness);
  const controller = actor.faceRigController ?? new ArkitFaceRigController({ smoothing: false, clampWeights: true });
  const arkitWeights = buildArkitWeightsFromInput(controller, clampedOpen, blendshapeWeights);

  // Path 1: AuraRuntimeNodeHandle (`setMorphTargets`)
  if (typeof actor.setMorphTargets === "function") {
    const dict = actor.morphTargetDictionary?.() ?? {};
    const dictKeys = Object.keys(dict);
    const out: Record<string, number> = {};
    let matchedArkit = 0;

    if (dictKeys.length > 0) {
      for (const name of dictKeys) {
        const idx = resolveArkitBlendshapeIndex(name);
        if (idx >= 0) {
          out[name] = arkitWeights[idx]!;
          matchedArkit += 1;
        } else if (blendshapeWeights && typeof blendshapeWeights[name] === "number" && Number.isFinite(blendshapeWeights[name])) {
          out[name] = clamp01(blendshapeWeights[name]!);
        }
      }
      if (Object.keys(out).length > 0) {
        actor.setMorphTargets(out);
        return { appliedChannels: Object.keys(out).length, mode: matchedArkit >= 2 ? "arkit-52" : "named-morphs" };
      }
    }

    // No dictionary exposed: emit canonical ARKit + explicit weights directly.
    for (let i = 0; i < ARKIT_52_BLENDSHAPES.length; i += 1) {
      const w = arkitWeights[i]!;
      if (w > 0) out[ARKIT_52_BLENDSHAPES[i]!] = w;
    }
    if (blendshapeWeights) {
      for (const [k, v] of Object.entries(blendshapeWeights)) {
        if (typeof v === "number" && Number.isFinite(v)) out[k] = clamp01(v);
      }
    }
    if (Object.keys(out).length === 0) out.jawOpen = clampedOpen;
    actor.setMorphTargets(out);
    return { appliedChannels: Object.keys(out).length, mode: "named-morphs" };
  }

  // Path 2: Low-level `morphRenderables` (`scene-player` TypedGLBActor)
  const renderables = actor.morphRenderables;
  if (!renderables || renderables.length === 0) {
    return { appliedChannels: 0, mode: "none" };
  }

  const targetNames = actor.morphTargetNames ?? renderables[0]?.morphTargetNames;
  const maxMorphCount = renderables.reduce((m, r) => Math.max(m, r.morphWeights.length), 0);

  if (targetNames && targetNames.length > 1) {
    const bindings: ArkitMorphTargetBinding[] = [];
    for (let i = 0; i < targetNames.length; i += 1) {
      const arkitIdx = resolveArkitBlendshapeIndex(targetNames[i]!);
      if (arkitIdx >= 0) bindings.push({ arkitIndex: arkitIdx, morphIndex: i });
    }
    if (bindings.length > 0) {
      for (const renderable of renderables) {
        while (renderable.morphWeights.length < targetNames.length) renderable.morphWeights.push(0);
        controller.writeMorphTargets(renderable.morphWeights, bindings);
        if (blendshapeWeights) {
          for (let i = 0; i < targetNames.length; i += 1) {
            const explicit = blendshapeWeights[targetNames[i]!];
            if (typeof explicit === "number" && Number.isFinite(explicit)) {
              renderable.morphWeights[i] = clamp01(explicit);
            }
          }
        }
      }
      return { appliedChannels: bindings.length, mode: bindings.length >= 2 ? "arkit-52" : "named-morphs" };
    }
  }

  // Multi-index numeric blendshapes beyond index 0 without explicit names
  const mouthIndex = actor.mouthMorphIndex ?? 0;
  if (mouthIndex >= 0) {
    let applied = 0;
    for (const renderable of renderables) {
      while (renderable.morphWeights.length <= mouthIndex) renderable.morphWeights.push(0);
      renderable.morphWeights[mouthIndex] = clampedOpen;
      applied = Math.max(applied, 1);
      if (maxMorphCount > 1 && blendshapeWeights) {
        for (const [k, v] of Object.entries(blendshapeWeights)) {
          if (typeof v !== "number" || !Number.isFinite(v)) continue;
          const arkitIdx = resolveArkitBlendshapeIndex(k);
          if (arkitIdx > 0 && arkitIdx < renderable.morphWeights.length) {
            renderable.morphWeights[arkitIdx] = clamp01(v);
            applied += 1;
          }
        }
      }
    }
    return { appliedChannels: applied, mode: applied > 1 ? "arkit-52" : "index-fallback" };
  }

  return { appliedChannels: 0, mode: "none" };
}

export interface MountedLookPostPass {
  readonly spec: LookPostPassSpec;
  readonly active: boolean;
  readonly release: () => void;
}

/**
 * Stateful deterministic Scene Director Runtime bound to one `EpisodeDocument`.
 */
export class SceneDirectorRuntime {
  readonly document: EpisodeDocument;
  readonly aspect: AspectRatioId;
  private readonly near: number;
  private readonly far: number;
  private readonly landscapePaths = new Map<string, CameraPath>();
  private readonly portraitPaths = new Map<string, CameraPath>();
  private lastShotId: string | null = null;

  constructor(doc: EpisodeDocument, opts: SceneDirectorRuntimeOptions = {}) {
    this.document = doc;
    this.aspect = opts.aspect ?? "16:9";
    this.near = opts.near ?? 0.1;
    this.far = opts.far ?? 1000;

    for (const shot of doc.shots) {
      this.landscapePaths.set(
        shot.shotId,
        createCameraPathFromPreset({
          id: `director-cam:${shot.shotId}`,
          presetId: shot.presetId,
          startTime: shot.startTime,
          endTime: shot.endTime,
          subjectPosition: [...shot.cameraSubject]
        })
      );
      if (shot.cameraPortrait && !shot.cameraPortrait.rail) {
        const pSubject = shot.cameraPortrait.cameraSubject ?? shot.cameraSubject;
        this.portraitPaths.set(
          shot.shotId,
          createCameraPathFromPreset({
            id: `director-cam-portrait:${shot.shotId}`,
            presetId: shot.cameraPortrait.presetId ?? shot.presetId,
            startTime: shot.startTime,
            endTime: shot.endTime,
            subjectPosition: [...pSubject]
          })
        );
      }
    }
  }

  /** Reset cut-detection history (e.g. before a new take or rewind). */
  reset(): void {
    this.lastShotId = null;
  }

  /** Current tracked shot ID (`null` before first frame). */
  currentShotId(): string | null {
    return this.lastShotId;
  }

  /** Locked offline-capture resolution options (`{ dynamic: false }`). */
  getLockedResolutionConfig(): LockedCaptureResolutionConfig {
    return createLockedCaptureResolutionConfig();
  }

  /** Resolve this document's configured 6.4.1 post-pass (`doc.set.enhancement641?.lookPostPass`). */
  resolveLookPostPass(): LookPostPassSpec {
    return resolveLookPostPassSpec(this.document.set.enhancement641?.lookPostPass);
  }

  /**
   * Evaluate shot selection, camera pose (16:9 or independent 9:16 portrait), and hard-cut detection
   * for episode time `time`.
   */
  evaluateFrame(time: number, aspectOverride?: AspectRatioId): SceneDirectorFrameState {
    const aspect = aspectOverride ?? this.aspect;
    const shot = shotAtTime(this.document, time);
    const previousShotId = this.lastShotId;
    const isHardCut = previousShotId !== null && shot.shotId !== previousShotId && shot.transitionIn !== "fade";
    this.lastShotId = shot.shotId;

    const camera = evaluateShotCameraPose(shot, time, aspect, {
      near: this.near,
      far: this.far,
      cachedLandscapePath: this.landscapePaths.get(shot.shotId),
      cachedPortraitPath: this.portraitPaths.get(shot.shotId)
    });

    return {
      time,
      shot,
      camera,
      isHardCut,
      previousShotId,
      aspect
    };
  }

  /**
   * Evaluate frame state and apply camera pose + mandatory `camera.cut()` temporal-history reset
   * on hard cuts to a live `AuraApp`.
   */
  applyToAuraApp(
    app: Pick<AuraApp, "camera" | "cutCamera">,
    time: number,
    aspectOverride?: AspectRatioId
  ): SceneDirectorFrameState {
    const state = this.evaluateFrame(time, aspectOverride);
    const { position, target, fov, up, near, far } = state.camera;
    const shouldCut = state.isHardCut || state.previousShotId === null;
    app.camera?.setPose(
      {
        position: [position[0], position[1], position[2]],
        target: [target[0], target[1], target[2]],
        up: [up[0], up[1], up[2]],
        fov,
        near,
        far,
        roll: 0
      },
      { cut: shouldCut }
    );
    if (state.isHardCut) {
      if (typeof app.camera?.cut === "function") {
        app.camera.cut();
      } else {
        app.cutCamera?.();
      }
    }
    return state;
  }

  /** Mount this document's 6.4.1 `lookPostPass` onto a live `AuraApp` post surface. */
  mountLookPostPass(app: Pick<AuraApp, "post" | "addPostPass">): MountedLookPostPass {
    const spec = this.resolveLookPostPass();
    const pass = spec.createPass();
    if (!pass) {
      return { spec, active: false, release: () => {} };
    }
    const release =
      typeof app.post?.addPostPass === "function"
        ? app.post.addPostPass(pass)
        : typeof app.addPostPass === "function"
          ? app.addPostPass(pass)
          : () => {};
    return { spec, active: true, release };
  }
}

export function createSceneDirectorRuntime(
  doc: EpisodeDocument,
  opts: SceneDirectorRuntimeOptions = {}
): SceneDirectorRuntime {
  return new SceneDirectorRuntime(doc, opts);
}
