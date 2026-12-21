/**
 * `prd02.shadows` frame contributor (C-11, flag A3D_QR_LIGHTING): runs the
 * PRD-02 shadow system during the graph's "shadows" phase, publishes
 * `ShadowFrameUniforms` under `prd02.shadowFrameUniforms` on the blackboard,
 * and binds the matching `u_prd02*` parameters onto each item's material so
 * the `a3d_prd02_shadow_lookup` chunk samples this frame's maps.
 *
 * T0-26: renders only when a forward program declares the lookup chunk; when
 * the legacy forward shader is the consumer, `Prd02ShadowBridge` already
 * rendered the cascades in the renderer's shadow step and this pass only
 * publishes them.
 */

import { PointLight, SpotLight, type Light, type Vec3 } from "@aura3d/scene";
import { isLightVisibleInHierarchy, type CollectedLight } from "../LightCollector";
import { RenderDeviceError, type RenderDevice } from "../RenderDevice";
import { BaseRenderPass, type RenderPassContext } from "../RenderPass";
import { captureFrameContributor, matchesFrameContributor, type FrameContributorFingerprint, type FrameContributor, type FrameContributorContext } from "../contracts/frameGraph";
import { SHADOW_BLACKBOARD_KEY } from "../contracts/shadows";
import { sceneFromSource } from "../renderer/RenderShared";
import { registerBenchmarkNonSceneContributor } from "../renderer/FrameGraph";
import { registerStockOffscreenContributorVerifier } from "../program/StockRegistries";
import type { Prd02ShadowFrameUniforms, Prd02ShadowSystem, ShadowSystemConfigInput, ShadowSystemLocalLight } from "./ShadowSystem";
import { bindShadowFrameUniforms, shadowBindingMaterial } from "./ShadowFrameBinding";
import { readPrd02KillSwitches } from "../passes/Prd02SubFlags";
import { prd02ShadowCasterEligible } from "./Prd02DepthShaderLibrary";
import {
  clearPrd02ShadowDiagnostics,
  prd02ShadowDiagnostics,
  prd02ShadowSystemDiagnostics,
  recordPrd02ShadowDiagnostics
} from "./Prd02ShadowDiagnostics";
import {
  prd02LocalShadowLights,
  prd02LookupConsumerExists,
  prd02ShadowConfig,
  prd02SunDirection,
  recordPrd02FrameObservation,
  shadowSystemForDevice,
  takePrd02BridgedShadowFrame
} from "./Prd02ShadowBridge";

export { shadowSystemForDevice } from "./Prd02ShadowBridge";
export { prd02ShadowDiagnostics } from "./Prd02ShadowDiagnostics";
export type { Prd02ShadowDiagnostics } from "./Prd02ShadowDiagnostics";

/**
 * RendererShadowOptions → ShadowSystemConfigInput (PRD-02 §6.4 mapping).
 * T0-26: the compiler's `source.shadow.prd02Shadows` wins when present.
 */
export function shadowSystemConfigFromSource(ctx: FrameContributorContext): ShadowSystemConfigInput {
  return prd02ShadowConfig(ctx.source, ctx.flags, ctx.tier, ctx.camera?.far);
}

function lightWorldPosition(light: Light): Vec3 {
  const w = light.transform.worldMatrix;
  return [w[12] ?? 0, w[13] ?? 0, w[14] ?? 0];
}

function spotWorldDirection(light: SpotLight): Vec3 {
  const w = light.transform.worldMatrix;
  const x = -(w[8] ?? 0);
  const y = -(w[9] ?? 0);
  const z = -(w[10] ?? 1);
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
}

/**
 * Visible shadow-casting lights → system inputs (deterministic slot order).
 * T0-26: reads the compiled `source.collectedLights` when present (the same
 * list the forward pass shades with); the scene graph is the fallback.
 */
export function collectShadowSystemLights(ctx: FrameContributorContext): {
  readonly sunDirection: Vec3 | null;
  readonly localLights: ShadowSystemLocalLight[];
} {
  const atlasOn = readPrd02KillSwitches(ctx.source).atlas;
  const collected = (ctx.source as { collectedLights?: Iterable<CollectedLight> }).collectedLights;
  const localLights: ShadowSystemLocalLight[] = [];
  let slot = 0;
  if (collected !== undefined) {
    // GU47 eint (EB-3): the same selection the bridge renders local tiles from.
    // The lookup chunk this pass binds reads one tile per cube face, so it keeps the tile plan (no cube blocks).
    for (const entry of prd02LocalShadowLights(ctx.source)) localLights.push(entry.input.cubeBlock ? { ...entry.input, cubeBlock: false } : entry.input);
  } else {
    const scene = sceneFromSource(ctx.source);
    // The renderer updates the scene before contributors; read its published
    // world transforms without forcing a light-local update that drops parents.
    const lights = scene?.collectLights().filter((light) => isLightVisibleInHierarchy(light, scene.root) && light.castsShadow) ?? [];
    for (const light of lights) {
      if (light instanceof SpotLight) {
        localLights.push({
          shadowIndex: slot,
          kind: "spot",
          position: lightWorldPosition(light),
          direction: spotWorldDirection(light),
          range: light.range,
          outerAngleRadians: light.angle
        });
        slot += 1;
      } else if (light instanceof PointLight) {
        localLights.push({
          shadowIndex: slot,
          kind: "point",
          position: lightWorldPosition(light),
          direction: [0, -1, 0],
          range: light.range
        });
        slot += 1;
      }
    }
  }
  const sun = prd02SunDirection(ctx.source);
  // `?a3dLighting=atlas=off` → sun-only shadows (no local-light atlas tiles).
  return { sunDirection: sun ? [sun[0], sun[1], sun[2]] : null, localLights: atlasOn ? localLights : [] };
}

class Prd02ShadowsRenderPass extends BaseRenderPass {
  constructor(private readonly ctx: FrameContributorContext) {
    super("prd02.shadows", [], []);
  }

  execute(_context: RenderPassContext): void {
    const ctx = this.ctx;
    // T0-26: the bridge already rendered this frame's sun cascades for the
    // legacy forward shader — publish them, do not render a second time.
    const bridged = takePrd02BridgedShadowFrame(ctx.device);
    if (bridged) {
      ctx.blackboard.set(SHADOW_BLACKBOARD_KEY, bridged.uniforms);
      recordPrd02ShadowDiagnostics(ctx.device, prd02ShadowSystemDiagnostics(bridged.config, bridged.system, true, bridged.reused));
      return;
    }
    // Allocate cascades only for a forward consumer of a3d_prd02_shadow_lookup.
    if (!prd02LookupConsumerExists(ctx.items)) {
      ctx.blackboard.set(SHADOW_BLACKBOARD_KEY, null);
      recordPrd02ShadowDiagnostics(ctx.device, { shadows: [], droppedFeatures: [] });
      return;
    }
    if (ctx.device.kind === "webgpu") {
      throw new RenderDeviceError("PRD-02 comparison lookup requires a WebGPU depth-comparison shadow layout; encoded-color graph atlases use the forward bridge instead.", "PRD02_COMPARISON_SHADOW_LAYOUT_UNAVAILABLE");
    }
    // A `shadows.vsm` clipmap of five to eight levels packs two levels per compare texture; the lookup chunk samples all
    // of them when the program is built with A3D_CASCADE_COUNT equal to the level count (shadow_receive.glsl.ts).
    const sourceConfig = shadowSystemConfigFromSource(ctx);
    // Packed targets are 2 * mapSize wide: keep them inside the device texture limit (reported as a clamped map size).
    const packedLimit = Math.floor((ctx.device.maxShadowAtlasSize ?? 8192) / 2);
    const config: ShadowSystemConfigInput = sourceConfig.vsm !== undefined && sourceConfig.fit === undefined && sourceConfig.cascades > 4
      && sourceConfig.mapSize > packedLimit ? { ...sourceConfig, mapSize: packedLimit, mapSizeClamped: true } : sourceConfig;
    const casters = ctx.items.filter(prd02ShadowCasterEligible);
    const { sunDirection, localLights } = collectShadowSystemLights(ctx);
    if (config.filter === "vsm" || localLights.some(light => light.variance)) {
      throw new RenderDeviceError("VSM requires a raw moment receiver. The comparison-only lookup chunk cannot sample moments.", "SHADOW_VSM_COMPARISON_UNSUPPORTED");
    }
    const system = shadowSystemForDevice(ctx.device, config);
    const uniforms: Prd02ShadowFrameUniforms | null = ctx.camera
      ? system.update({
          camera: ctx.camera,
          timeSeconds: ctx.timeSeconds,
          sun: sunDirection ? { direction: sunDirection } : null,
          casters,
          localLights,
          flags: ctx.flags,
          tier: ctx.tier
        })
      : null;
    ctx.blackboard.set(SHADOW_BLACKBOARD_KEY, uniforms);
    recordPrd02ShadowDiagnostics(ctx.device, prd02ShadowSystemDiagnostics(config, system, uniforms !== null));
    if (!uniforms) return;
    const receivers = prd02LocalShadowLights(ctx.source).map(({ light, input }) => ({
      ...light.localShadow, point: input.kind === "point", outerAngleRadians: input.outerAngleRadians
    }));
    const seen = new Set<ReturnType<typeof shadowBindingMaterial>>();
    for (const item of ctx.items) {
      if (item.receiveShadow === false || !item.material) continue;
      bindShadowFrameUniforms(shadowBindingMaterial(item.material), uniforms, config, seen, receivers);
    }
  }

}

const selectiveContributors = new WeakMap<FrameContributor, FrameContributorFingerprint>();

/** Only this factory's unchanged stock callbacks carry the offscreen contract. */
export function isStockPrd02ShadowsContributor(contributor: FrameContributor): boolean {
  const fingerprint = selectiveContributors.get(contributor);
  return fingerprint !== undefined && matchesFrameContributor(contributor, fingerprint);
}

registerStockOffscreenContributorVerifier(isStockPrd02ShadowsContributor);

export function createPrd02ShadowsContributor(): FrameContributor {
  const contributor: FrameContributor = {
    id: "prd02.shadows",
    owner: "prd02",
    flag: "A3D_QR_LIGHTING",
    phases: ["collect", "shadows"],
    order: 0,
    collect(items, ctx) {
      clearPrd02ShadowDiagnostics(ctx.device);
      // T0-26: runs before the renderer's shadow step; the bridge reads this
      // (frame camera for structural CameraLikes, lookup consumers among all
      // items, not just casters). Items pass through unchanged.
      recordPrd02FrameObservation(ctx.device, {
        camera: ctx.camera ? { viewProjectionMatrix: ctx.camera.viewProjectionMatrix, near: ctx.camera.near, far: ctx.camera.far, ...(ctx.camera.depth ? { depth: ctx.camera.depth } : {}) } : null,
        lookupConsumer: prd02LookupConsumerExists(items)
      });
      return items;
    },
    passes(phase, ctx) {
      // `?a3dLighting=shadows=off` → no prd02 shadow passes (§6.5 kill switch).
      return phase === "shadows" && readPrd02KillSwitches(ctx.source).shadows
        ? [new Prd02ShadowsRenderPass(ctx)] : [];
    }
  };
  registerBenchmarkNonSceneContributor(contributor, ["shadows"]);
  selectiveContributors.set(contributor, captureFrameContributor(contributor));
  return contributor;
}
