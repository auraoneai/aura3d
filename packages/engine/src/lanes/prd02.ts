/**
 * Lane prd02 barrel — owned by lane 02 (CONTRACTS.md §3.8). Re-exports the
 * flag-path lighting/shadow resolvers and registers the lane's C-34 look
 * lint rule `look/ambient-flattens`; engine composition (environment
 * resolution, lighting runtime) lands in later PR-B/C phases.
 */
import { registerLookLintRule } from "../contracts/looks.js";
import type { AuraLightNode, AuraSceneNode } from "../agent-api/nodes/types.js";
import { groups } from "../agent-api/nodes/groups.js";

export {
  physicalLightDescriptor,
  collectPrd02Lights,
  selectShadowedLights,
  resolveLightingTier,
  prd02LightingOn,
  readLightingModelFromUrl,
  resolveLightingModel,
  readLightingKillSwitches,
  type Prd02LightingKillSwitches,
  type PhysicalLightDescriptor,
  type ShadowedLightSelection,
  type HemisphereIrradiance,
  type Prd02CollectedLights
} from "../agent-api/compiler/lights.js";
export {
  resolveShadowSystemConfig,
  sceneShadowRadius,
  createPrd02ShadowOptions,
  prd02ResolveTier,
  type ShadowSystemConfig,
  type Prd02ShadowOptions
} from "../agent-api/compiler/shadows.js";
export {
  explicitEnvironmentResolution,
  prd02AmbientTerm,
  registerPrd02EnvironmentSources,
  bindPrd02EnvironmentProbe,
  type Prd02EnvironmentBindOptions,
  type Prd02EnvironmentBinding
} from "../agent-api/compiler/environment.js";
export { descriptorToAuraLightData } from "../agent-api/compiler/lights.js";
export { probes, type AuraProbeNode, type AuraReflectionProbeOptions, type AuraIrradianceVolumeOptions } from "../agent-api/nodes/probes.js";
export { prd02EnvironmentBuilders, type AuraEnvironmentNodeV2, type AuraEnvironmentPresetName } from "../agent-api/nodes/environments.js";
export { prd02KitLighting } from "../agent-api/nodes/sceneKitsCore.js";

/**
 * C-34 `look/ambient-flattens` (PRD-02): an ambient light stronger than 1
 * while an environment node supplies IBL flattens the scene — the ambient
 * term adds the same radiance everywhere and washes out the probe's
 * directionality. Fires only when BOTH are present.
 */
registerLookLintRule({
  code: "look/ambient-flattens",
  owner: "prd02",
  run(snapshot) {
    const nodes = groups.flatten(snapshot.nodes as readonly AuraSceneNode[]);
    const hasEnvironment = nodes.some((n) => n.kind === "environment");
    if (!hasEnvironment) return [];
    const offenders = nodes.filter(
      (n): n is AuraLightNode => n.kind === "light" && n.light === "ambient" && (n.intensity ?? 0) > 1
    );
    if (offenders.length === 0) return [];
    return [{
      code: "look/ambient-flattens",
      severity: "warning",
      message: "Ambient light intensity > 1 flattens the environment's IBL; prefer the environment for ambient fill.",
      nodes: offenders.map((n) => n.name ?? "ambient")
    }];
  }
});

// ---------- PRD-02 Phase 2 — C-09/C-36/C-38/C-31 registrations ----------

import {
  registerPrd02EnvironmentSources,
  explicitEnvironmentResolution,
  prd02AmbientTerm,
  setRuntimeEnvironmentIntensity,
  environmentProbeOutcome,
  noteRuntimeEnvironmentNode,
  requestRuntimeEnvironmentSwap,
  runtimeEnvironmentFrameRotation,
  runtimeEnvironmentNode,
  runtimeEnvironmentRotation,
  runtimeEnvironmentTextureUrl,
  setRuntimeEnvironmentRotation,
  stepRuntimeEnvironment
} from "../agent-api/compiler/environment.js";
// Ordering guarantee: the registration flag lives in this leaf so the
// self-registration below cannot touch uninitialised `let` state when a
// cyclic import order runs this lane while compiler/environment.ts is
// still mid-initialisation. Importing it here pins it live before our body.
import "../agent-api/compiler/environmentSourcesState.js";
import { registerNodeHandler, registerOptionCoverage, type OptionCoverageRow, type SceneCompileContext, type RenderSourceContributions } from "../contracts/compiler.js";
import { registerAppExtension } from "../contracts/app.js";
import { registerDiagnosticsSection } from "../contracts/diagnostics.js";
import { collectPrd02Lights, physicalLightDescriptor, prd02LightingOn, queueRuntimeLightPatch, readLightingModelFromUrl, recordRuntimeFrameLights, runtimeLightStats, updateRuntimeLight } from "../agent-api/compiler/lights.js";
import { registerNodeHandleExtension } from "../contracts/runtimeNodes.js";
import type { AuraLightPatch, AuraLightTransitionOptions } from "../agent-api/nodes/types/runtime.js";
import { auraLightsCounters, auraLightsLastFrame } from "@aura3d/rendering";
import { queuePrd02ProbeUpdate } from "@aura3d/rendering";
import type { RenderDevice } from "@aura3d/rendering";
import type { QrFlags } from "@aura3d/rendering/contracts";
import { prd02ShadowDiagnostics, prd02ContactShadowDiagnostics, type CollectedLight } from "@aura3d/rendering";
import { prd02ShadowUpdateStats } from "@aura3d/rendering";
import { requestRuntimeShadowUpdate, setRuntimeShadowAutoUpdate } from "../agent-api/compiler/shadowUpdate.js";
import type { AuraEnvironmentNodeV2 } from "../agent-api/nodes/environments.js";
import type { AuraAdvancedIndirectOptions, AuraAdvancedIndirectSource, AuraEnvironmentSwapOptions, AuraLightmapAttachmentOptions, AuraLightingDiagnostics } from "../contracts/lighting.js";
import type { AuraProbeNode } from "../agent-api/nodes/probes.js";
import type { AuraAssetRef } from "../agent-api/nodes/types.js";
import type { NativeBakedLightmapRenderData } from "@aura3d/rendering/lighting";
import { AdvancedLightingState, advancedLightingStateFor, releaseAdvancedLightingState } from "../agent-api/app/advancedLightingState.js";

/** The mount context fields the per-frame handler updates read (MountSceneCompileContext, compileScene.ts). */
interface Prd02FrameContext {
  readonly runtimeNodes?: object;
  readonly collectedLights?: readonly CollectedLight[];
}

// C-09 sources: `prd02.explicit` (400) resolves an authored environment node;
// `prd02.neutral-room` (0) supplies the RoomEnvironment probe fallback.
registerPrd02EnvironmentSources();

/** C-36 node handlers (flag `A3D_QR_LIGHTING`; legacy handlers keep the
 *  flag-off path). Contributions are additive `RenderSource` fields — the
 *  renderer seam consumes them in Phase 3. */
registerNodeHandler({
  kind: "light",
  owner: "prd02",
  flag: "A3D_QR_LIGHTING",
  compile(node, _ctx, out) {
    const light = node as unknown as AuraLightNode;
    const name = light.name ?? `${light.light}`;
    if (light.light === "hemisphere") {
      const collected = collectPrd02Lights({ nodes: [light] } as never);
      const hemi = collected.hemisphere[0];
      if (hemi) out.set("prd02.hemisphere", hemi);
      out.feature("lights.hemisphere");
      return;
    }
    if (light.light === "ambient") {
      out.set("prd02.ambient", { color: light.color ?? "#ffffff", intensity: light.intensity ?? 0 });
      out.feature("lights.ambient");
      return;
    }
    // threejs-parity AD-16: LightProbe rides the hemisphere channel (SH9
    // evaluated ±direction inside collectPrd02Lights).
    if (light.light === "probe") {
      const collected = collectPrd02Lights({ nodes: [light] } as never);
      const hemi = collected.hemisphere[0];
      if (hemi) out.set("prd02.hemisphere", hemi);
      out.feature("lights.hemisphere");
      return;
    }
    const descriptor = physicalLightDescriptor(light, name);
    if (!descriptor) return;
    // T0-09: single light path — `createProductionRuntimeCollectedLights`
    // already collects every authored light node; adding the descriptor here
    // duplicated each entry (missing layerMask/castsShadow/sourceId -> NaN in
    // LightUniforms.pack). The descriptor stays for feature/shadow flags only.
    if (light.light === "directional" || light.light === "studio") out.feature("lights.directional");
    else if (light.light === "spot") out.feature("lights.spot");
    else if (light.light === "point") out.feature("lights.point");
    if (descriptor.shadowRequested && !descriptor.shadowDisabled) {
      out.feature(light.light === "spot" ? "shadows.spot" : light.light === "point" ? "shadows.point" : "shadows.directional");
    }
  },
  update(node, handle, ctx, _out, frameTime) {
    // GU47 phase 2: the production renderer passes its frame time in milliseconds (`render(runtimeTime * 1000)`, the
    // unit camera and batched handlers already use); setLight blends run in seconds.
    const timeSeconds = frameTime / 1000;
    const frame = ctx as unknown as Prd02FrameContext;
    const lights = frame.collectedLights ?? [];
    // GU47 E-B: the light follows its runtime handle (setPosition, setVisible, setLight blends) every frame.
    updateRuntimeLight(node as unknown as AuraLightNode, handle, lights, timeSeconds);
    // The frame's collected lights feed `app.lighting.diagnostics()` (punctualLights / localShadowLights).
    if (frame.runtimeNodes) recordRuntimeFrameLights(frame.runtimeNodes, lights);
  }
});

// GU47 E-B: `handle.setLight(patch, opts)` on light nodes (declared optional on AuraRuntimeNodeHandle).
declare module "../contracts/runtimeNodes.js" {
  interface AuraNodeHandleExtensionMap {
    setLight: (patch: AuraLightPatch, opts?: AuraLightTransitionOptions) => void;
  }
}

registerNodeHandleExtension({
  id: "prd02.setLight",
  owner: "prd02",
  flag: "A3D_QR_LIGHTING",
  member: "setLight",
  appliesTo: ["light"],
  create: (handle) => (patch: AuraLightPatch, opts?: AuraLightTransitionOptions) => queueRuntimeLightPatch(handle, patch, opts)
});

registerNodeHandler({
  kind: "environment",
  owner: "prd02",
  flag: "A3D_QR_LIGHTING",
  compile(node, _ctx, out) {
    const env = node as unknown as AuraEnvironmentNodeV2;
    const resolution = explicitEnvironmentResolution(env, null);
    if (!resolution) return;
    out.feature("environment.ibl");
    if (resolution.background !== false && resolution.background.visible) out.feature("environment.background");
  },
  update(node, _handle, ctx, out, frameTime) {
    // GU47 phase 2: frame time arrives in milliseconds (see the light handler); the crossfade runs in seconds.
    const timeSeconds = frameTime / 1000;
    // GU47 E-B: runtime environment control. The swap (crossfade + texture override the `prd02.explicit` source lays
    // over this node) advances here, before the probe bind reads the environment scale; the frame's yaw rides on the
    // source as `environmentProbeRotation` (radians) for the renderer's probe / IBL sampling and background.
    const owner = (ctx as unknown as Prd02FrameContext).runtimeNodes;
    if (!owner) return;
    noteRuntimeEnvironmentNode(node, owner);
    if (!firstEnvironmentNodeOfFrame(owner, node, timeSeconds)) return;
    const device = (ctx.renderer as { readonly device?: object } | undefined)?.device;
    stepRuntimeEnvironment(owner, timeSeconds, (url) => environmentProbeOutcome(device, url));
    const rotation = runtimeEnvironmentFrameRotation(owner, runtimeEnvironmentNode(node as unknown as AuraEnvironmentNodeV2));
    if (rotation !== 0 || runtimeEnvironmentRotation(owner) !== undefined) out.set("environmentProbeRotation", rotation);
  }
});

/** The resolution uses the first environment node in scene order; the per-frame swap / rotation follow that one. */
const environmentFrameFirst = new WeakMap<object, { readonly time: number; readonly node: object }>();

function firstEnvironmentNodeOfFrame(owner: object, node: object, timeSeconds: number): boolean {
  const seen = environmentFrameFirst.get(owner);
  if (seen && seen.time === timeSeconds) return seen.node === node;
  environmentFrameFirst.set(owner, { time: timeSeconds, node });
  return true;
}

registerNodeHandler({
  kind: "probe",
  owner: "prd02",
  flag: "A3D_QR_LIGHTING",
  compile(node, _ctx, out) {
    const probe = node as unknown as AuraProbeNode;
    out.set(`prd02.probes.${probe.name}`, probe);
    out.set("prd02.probeCountDelta", 1);
  }
});

// ---------- C-36 option coverage rows (PRD-02 builders) ----------

function rows(builder: string, fields: Record<string, readonly [unknown, unknown]>): readonly OptionCoverageRow[] {
  return Object.entries(fields).map(([field, [probeValueA, probeValueB]]) => ({
    builder, field, probeValueA, probeValueB, ownerPrd: 2
  }));
}

const COMMON_NODE = { name: ["a", "b"] as const };

registerOptionCoverage([
  ...rows("lights.ambient", { ...COMMON_NODE, color: ["#ffffff", "#88aaff"], intensity: [0.1, 0.9] }),
  ...rows("lights.hemisphere", { ...COMMON_NODE, skyColor: ["#ffffff", "#88aaff"], groundColor: ["#403020", "#101010"], intensity: [0.4, 1.2], position: [[0, 1, 0], [0, -1, 0]] }),
  ...rows("lights.directional", { ...COMMON_NODE, position: [[3, 4, 3], [1, 2, 3]], target: [[0, 0, 0], [1, 1, 1]], intensity: [1, 3], color: ["#ffffff", "#ffd0a0"], shadow: [true, { cascades: 3, bias: 0.0002 }] }),
  ...rows("lights.point", { ...COMMON_NODE, position: [[0, 1, 0], [2, 2, 2]], intensity: [4, 20], power: [40, 400], distance: [0, 8], decay: [1, 2], color: ["#ffffff", "#88aaff"], shadow: [true, { mapSize: 1024 }] }),
  ...rows("lights.spot", { ...COMMON_NODE, position: [[0, 2, 0], [1, 1, 1]], target: [[0, 0, 0], [1, 0, 0]], angle: [0.4, 0.7], penumbra: [0, 0.5], distance: [0, 10], decay: [1, 2], intensity: [10, 60], power: [90, 500], color: ["#ffffff", "#ffd0a0"], shadow: [true, { mapSize: 2048, bias: 0.0001 }] }),
  ...rows("lights.rect", { ...COMMON_NODE, position: [[0, 2, 0], [1, 1, 1]], target: [[0, 0, 0], [0, 1, 0]], width: [1, 3], height: [1, 2], intensity: [1, 5], color: ["#ffffff", "#88aaff"], twoSided: [false, true], shadow: [true, false] }),
  ...rows("lights.softbox", { ...COMMON_NODE, position: [[0, 2, 0], [1, 1, 1]], target: [[0, 0, 0], [0, 1, 0]], width: [1, 3], height: [1, 2], intensity: [1, 5], color: ["#ffffff", "#88aaff"], twoSided: [false, true], shadow: [true, false] }),
  ...rows("lights.desk", { ...COMMON_NODE }),
  ...rows("environments.preset", { ...COMMON_NODE, intensity: [0.6, 1.4], diffuseIntensity: [0.5, 1.2], specularIntensity: [0.8, 1.5], rotation: [0, Math.PI / 2], background: [false, { visible: true, blurriness: 0.3 }] }),
  ...rows("environments.neutral", { ...COMMON_NODE, intensity: [0.6, 1.4], diffuseIntensity: [0.5, 1.2], specularIntensity: [0.8, 1.5], rotation: [0, 1.0], background: [false, true] }),
  ...rows("environments.none", { ...COMMON_NODE }),
  ...rows("environments.capture", { ...COMMON_NODE, intensity: [0.6, 1.4], diffuseIntensity: [0.5, 1.2], specularIntensity: [0.8, 1.5], rotation: [0, 0.5], background: [false, true], include: ["sky-only", "all"], position: [[0, 0, 0], [1, 1, 1]], resolution: [128, 256], update: ["once", "on-demand"] }),
  ...rows("environments.hdri", { ...COMMON_NODE, intensity: [0.6, 1.4], rotation: [0, 0.5], background: [true, false] }),
  ...rows("environments.studio", { ...COMMON_NODE, intensity: [0.6, 1.4], color: ["#ffffff", "#ffd0a0"], rotation: [0, 0.5], background: [false, true] }),
  ...rows("environments.materialLab", { ...COMMON_NODE, intensity: [0.6, 1.4], color: ["#ffffff", "#ffd0a0"], rotation: [0, 0.5], background: [false, true] }),
  ...rows("environments.productHero", { ...COMMON_NODE, intensity: [0.6, 1.4], color: ["#ffffff", "#ffd0a0"], rotation: [0, 0.5], background: [false, true] }),
  ...rows("environments.nightCinematic", { ...COMMON_NODE, intensity: [0.6, 1.4], color: ["#ffffff", "#ffd0a0"], rotation: [0, 0.5], background: [false, true] }),
  ...rows("environments.metalStudio", { ...COMMON_NODE, intensity: [0.6, 1.4], color: ["#ffffff", "#ffd0a0"], rotation: [0, 0.5], background: [false, true] }),
  ...rows("environments.glassStudio", { ...COMMON_NODE, intensity: [0.6, 1.4], color: ["#ffffff", "#ffd0a0"], rotation: [0, 0.5], background: [false, true] }),
  ...rows("shadows.blobShadow", { ...COMMON_NODE, position: [[0, 0.02, 0], [1, 0.02, 1]], footprint: [[1.2, 0.7], [2, 1.4]], opacity: [0.2, 0.6], color: ["#030712", "#000000"] }),
  ...rows("shadows.contact", { ...COMMON_NODE, position: [[0, 0.02, 0], [1, 0.02, 1]], footprint: [[1.2, 0.7], [2, 1.4]], opacity: [0.2, 0.6], color: ["#030712", "#000000"] }),
  ...rows("probes.reflection", { position: [[0, 1, 0], [1, 1, 0]], box: [{ min: [-2, 0, -2], max: [2, 3, 2] }, { min: [-1, 0, -1], max: [1, 2, 1] }], resolution: [128, 256], update: ["once", "on-demand"], blendDistance: [0.5, 2], priority: [0, 4], intensity: [0.8, 1.2] }),
  ...rows("probes.irradianceVolume", { bounds: [{ min: [-2, 0, -2], max: [2, 3, 2] }, { min: [-1, 0, -1], max: [1, 2, 1] }], resolution: [[2, 2, 2], [4, 4, 4]], update: ["once", "on-demand"], intensity: [0.8, 1.2] }),
  ...rows("effects.contactShadows", { length: [0.1, 0.5], thickness: [0.02, 0.1], steps: [8, 16], intensity: [0.6, 1.4], lights: ["sun", "shadowed"] })
]);

// ---------- C-38 app.lighting ----------

/**
 * PRD-02 lighting runtime. `setEnvironmentIntensity` scales the live
 * environment term; probe operations enqueue work for the owning app's next
 * pre-frame capture. The returned promise acknowledges scheduling, not pixels.
 */
export class Prd02LightingRuntime {
  private rotation = 0;
  private intensity = 1;
  private device: RenderDevice | null = null;
  private readonly pendingProbes = new Set<string>();
  private readonly pendingIrradiance = new Set<string>();
  private pendingAllIrradiance = false;
  private readonly advancedLighting: AdvancedLightingState;

  /**
   * T0-28: the app-resolved QR flags the extension was created with, so
   * diagnostics sections report the app's flag state — not a second
   * ambient `?a3d-qr=` / env resolution.
   */
  constructor(readonly flags?: QrFlags, private readonly scaleOwner?: object, private readonly app?: Prd02LightingApp) {
    this.advancedLighting = scaleOwner ? advancedLightingStateFor(scaleOwner) : new AdvancedLightingState();
  }

  attachIndirect(source: AuraAdvancedIndirectSource, options?: AuraAdvancedIndirectOptions): () => void {
    return this.advancedLighting.attachIndirect(source, options);
  }

  attachLightmap(nodeName: string, lightmap: NativeBakedLightmapRenderData, options: AuraLightmapAttachmentOptions): () => void {
    return this.advancedLighting.attachLightmap(nodeName, lightmap, options);
  }

  /** Release runtime subscriptions without disposing caller-owned resources. */
  dispose(): void {
    if (this.scaleOwner) releaseAdvancedLightingState(this.scaleOwner);
    else this.advancedLighting.dispose();
  }

  /**
   * C-28 counters are consumed from the bound device, never counted here
   * (PRD-02 Phase 4). The flag-path env/probe binding attaches the device.
   */
  attachDevice(device: RenderDevice): void { this.device = device; this.publishPendingProbeUpdates(); }

  updateProbe(name: string): Promise<void> {
    if (typeof name !== "string" || !name.trim()) throw new RangeError("probe name must be nonempty");
    this.pendingProbes.add(name);
    this.publishPendingProbeUpdates();
    return Promise.resolve();
  }

  rebakeIrradiance(name?: string): Promise<void> {
    if (name !== undefined && (typeof name !== "string" || !name.trim())) throw new RangeError("irradiance volume name must be nonempty");
    if (name === undefined) this.pendingAllIrradiance = true;
    else this.pendingIrradiance.add(name);
    this.publishPendingProbeUpdates();
    return Promise.resolve();
  }

  private publishPendingProbeUpdates(): void {
    const owner = this.scaleOwner ?? this.device;
    if (!owner) return;
    for (const name of this.pendingProbes) queuePrd02ProbeUpdate(owner, "probe", name);
    for (const name of this.pendingIrradiance) queuePrd02ProbeUpdate(owner, "irradiance", name);
    if (this.pendingAllIrradiance) queuePrd02ProbeUpdate(owner, "irradiance");
    this.pendingProbes.clear();
    this.pendingIrradiance.clear();
    this.pendingAllIrradiance = false;
  }
  /**
   * GU47 E-B: absolute yaw (radians, about +Y) of the active environment. The mounted scene's per-frame update puts it
   * on the render source as `environmentProbeRotation` for probe / IBL sampling and the background (it wins over the
   * environment node's authored `rotation`).
   */
  setEnvironmentRotation(radians: number): void {
    if (this.scaleOwner) setRuntimeEnvironmentRotation(this.scaleOwner, radians);
    else if (!Number.isFinite(radians)) throw new RangeError(`setEnvironmentRotation expects a finite number of radians, got ${String(radians)}.`);
    this.rotation = radians;
  }
  /**
   * Live scale on the environment term (image-based diffuse and specular), applied by the mounted scene's
   * per-frame update. Lights, the ambient term and the background keep their authored values.
   */
  setEnvironmentIntensity(value: number): void {
    if (this.scaleOwner) setRuntimeEnvironmentIntensity(this.scaleOwner, value);
    else if (!Number.isFinite(value) || value < 0) throw new RangeError(`setEnvironmentIntensity expects a finite number >= 0, got ${String(value)}.`);
    this.intensity = value;
  }

  /** The scale last set with `setEnvironmentIntensity` (1 until set). */
  environmentIntensity(): number { return this.intensity; }

  /** §17 timing spans (item: C-31 `lighting` section). C-28 exposes only a
   *  capability flag today — no per-pass GPU timer API exists on
   *  `RenderDevice` — so every span is `null` and `timingsSource` reports
   *  "none" unless a real query path lands; the capture report fills the
   *  budgets via the §17 toggle-delta method (`?a3dLighting=*=off`). */
  lightingTimings(): {
    readonly pmrem: number | null;
    readonly shadowCascade: readonly (number | null)[];
    readonly shadowLocal: number | null;
    readonly contactShadow: number | null;
    readonly background: number | null;
    readonly probes: number | null;
    readonly timingsSource: "timer-query" | "none";
    readonly timerQueryAvailable: boolean;
  } {
    return {
      pmrem: null,
      shadowCascade: [],
      shadowLocal: null,
      contactShadow: null,
      background: null,
      probes: null,
      timingsSource: "none",
      timerQueryAvailable: this.device?.probe?.timerQuery === true
    };
  }

  /** Observed values only — fields the runtime cannot measure are null (C-31). */
  diagnostics(): AuraLightingDiagnostics {
    void this.rotation; void this.intensity; void this.environmentRequest;
    // GU47 E-B: counted from the collected lights the app's last frame submitted (visible lights only).
    const stats = runtimeLightStats(this.scaleOwner);
    const shadows = this.device ? prd02ShadowDiagnostics(this.device) : null;
    const timings = this.lightingTimings();
    return {
      environment: {
        source: "prd02", faceSize: 0, mipCount: 0, format: "rgba16f",
        shBound: false, backgroundDrawn: false, pmremGpuMs: null
      },
      shadows: shadows?.shadows ?? [],
      droppedFeatures: shadows?.droppedFeatures ?? [],
      contactShadows: prd02ContactShadowDiagnostics().contactShadows,
      programCompileCount: this.device?.getDiagnostics().programCompileCount ?? 0,
      readPixelsCalls: this.device?.getDiagnostics().readPixelsCalls ?? 0,
      punctualLights: stats.punctualLights,
      localShadowLights: stats.localShadowLights,
      ...(timings.timingsSource === "timer-query" && timings.shadowLocal !== null ? { localShadowGpuMs: timings.shadowLocal } : {}),
      ...(prd02ShadowUpdateStats(this.device ?? undefined) ? { shadowUpdates: prd02ShadowUpdateStats(this.device ?? undefined)! } : {})
    };
  }

  /** `renderer.shadowMap.autoUpdate`: `false` keeps the shadow maps of the next rendered frame. */
  setShadowAutoUpdate(enabled: boolean): void {
    if (typeof enabled !== "boolean") throw new TypeError(`setShadowAutoUpdate expects a boolean, got ${String(enabled)}.`);
    if (this.scaleOwner) setRuntimeShadowAutoUpdate(this.scaleOwner, enabled);
  }

  /** `renderer.shadowMap.needsUpdate = true`: the next frame redraws the shadow maps once. */
  requestShadowUpdate(lightName?: string): void {
    if (this.scaleOwner) requestRuntimeShadowUpdate(this.scaleOwner, lightName);
  }

  /**
   * GU47 E-B: swap the scene environment to `texture` (an `.hdr` texture asset). On a scene with an environment node
   * the per-frame update lays the texture over it (the probe rebinds), fading the environment term out over the first
   * half of `crossfadeSeconds` and back in over the second half once the new probe is ready. A scene without one gets
   * an hdri environment node added (no fade; the neutral floor lights the scene until the probe lands).
   */
  setEnvironment(texture: AuraAssetRef<"texture">, opts?: AuraEnvironmentSwapOptions): void {
    runtimeEnvironmentTextureUrl(texture);
    this.environmentRequest = { texture, ...(opts ? { opts } : {}) };
    if (this.app && !this.addedEnvironment && !sceneHasEnvironment(this.app.scene)) {
      if (opts?.crossfadeSeconds !== undefined && (!Number.isFinite(opts.crossfadeSeconds) || opts.crossfadeSeconds < 0)) {
        throw new RangeError(`setEnvironment crossfadeSeconds expects a finite number >= 0, got ${String(opts.crossfadeSeconds)}.`);
      }
      if (opts?.rotationDeg !== undefined && !Number.isFinite(opts.rotationDeg)) {
        throw new RangeError(`setEnvironment rotationDeg expects a finite number, got ${String(opts.rotationDeg)}.`);
      }
      if (opts?.intensity !== undefined) this.setEnvironmentIntensity(opts.intensity);
      this.app.nodes?.add({
        kind: "environment",
        environment: "hdri",
        name: "runtime environment",
        intensity: 1,
        texture,
        background: opts?.background ?? false,
        ...(opts?.rotationDeg !== undefined ? { rotation: (opts.rotationDeg * Math.PI) / 180 } : {}),
        runtime: { id: RUNTIME_ENVIRONMENT_NODE_ID }
      } as unknown as AuraSceneNode);
      this.addedEnvironment = true;
      return;
    }
    if (this.scaleOwner) requestRuntimeEnvironmentSwap(this.scaleOwner, texture, opts ?? {});
    else if (opts?.rotationDeg !== undefined) this.rotation = (opts.rotationDeg * Math.PI) / 180;
  }

  private environmentRequest: { readonly texture: AuraAssetRef<"texture">; readonly opts?: AuraEnvironmentSwapOptions } | null = null;
  private addedEnvironment = false;
}

/** Runtime id of the environment node `setEnvironment` adds to a scene that had none. */
export const RUNTIME_ENVIRONMENT_NODE_ID = "a3d-runtime-environment";

/** The app members the lighting runtime reads (the scene for its environment node, the registry to add one). */
export interface Prd02LightingApp {
  readonly scene?: { readonly nodes: readonly AuraSceneNode[] };
  readonly nodes?: { add(node: AuraSceneNode): unknown };
}

function sceneHasEnvironment(scene: Prd02LightingApp["scene"]): boolean {
  return scene ? groups.flatten(scene.nodes).some((node) => node.kind === "environment") : false;
}

registerAppExtension({
  id: "prd02.lighting",
  member: "lighting",
  owner: "prd02",
  flag: "A3D_QR_LIGHTING",
  // The scale is keyed by `app.nodes`, the runtime registry the mounted scene's update receives.
  create: (app, ctx) => new Prd02LightingRuntime(ctx.flags, (app as { readonly nodes?: object }).nodes, app as unknown as Prd02LightingApp),
  dispose: (value) => (value as Prd02LightingRuntime).dispose()
});

// ---------- C-31 diagnostics sections ("lighting" / "shadows") ----------

interface AppLike { readonly lighting?: { readonly flags?: QrFlags; diagnostics(): AuraLightingDiagnostics; lightingTimings?(): unknown } }

registerDiagnosticsSection({
  id: "prd02.lighting",
  key: "lighting",
  owner: "prd02",
  flag: "A3D_QR_LIGHTING",
  collect(app) {
    const lighting = (app as unknown as AppLike).lighting;
    const diag = lighting?.diagnostics();
    const counters = auraLightsCounters();
    return {
      model: prd02LightingOn(lighting?.flags) ? readLightingModelFromUrl().model ?? "physical" : "legacy-3.0",
      environment: diag?.environment ?? null,
      lightsEvaluated: counters?.lightsEvaluated ?? null,
      lightsCulledByRange: null,
      lightsDroppedByCap: counters?.lightsDroppedByCap ?? null,
      // §4.2 runtime collectedLights: one row per evaluated light.
      lights: auraLightsLastFrame() ?? null,
      timings: lighting?.lightingTimings?.() ?? null,
      // GU47 E-B (WP-2 acceptance reads `diagnostics().lighting.shadows`): the observed shadow rows and the light counts.
      shadows: diag?.shadows ?? null,
      punctualLights: diag?.punctualLights ?? null,
      localShadowLights: diag?.localShadowLights ?? null
    };
  }
});

registerDiagnosticsSection({
  id: "prd02.shadows",
  key: "shadows",
  owner: "prd02",
  flag: "A3D_QR_LIGHTING",
  collect(app) {
    const lighting = (app as unknown as AppLike).lighting;
    const diag = lighting?.diagnostics();
    return {
      shadows: diag?.shadows ?? null,
      droppedFeatures: diag?.droppedFeatures ?? null,
      contactShadows: diag ? diag.contactShadows : null
    };
  }
});
