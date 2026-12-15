// PR 0b-1 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

// FIRST import: this leaf carries the lane-02 source-registration flag. It
// must stay ahead of every other import here — `lanes/prd02.ts`
// self-registers at module scope, and a cyclic import order can run that
// lane body while this module is still mid-initialisation; keeping the
// binding first means it is live before any later import can suspend us.
import { prd02SourcesState } from "./environmentSourcesState.js";
import type { AuraAssetRef, AuraColor, AuraEnvironmentNode, AuraLightNode, AuraSceneSnapshot } from "../nodes/types.js";
import type { AuraEnvironmentNodeV2, AuraEnvironmentPresetName } from "../nodes/environments.js";
import { requireHdriTexture } from "../nodes/assets.js";
import { debugEnvironmentTexture } from "./debugEnvironment.js";
import { registerEnvironmentSource, type AuraEnvironmentSourceResolution } from "../../contracts/environment.js";
import { colorToLinearRgb } from "../colorUtils.js";
import { nonNegativeFinite } from "../compiler/observations.js";
import { groups } from "../nodes/groups.js";
import { dropShadowedLookFill } from "../looks/lookFill.js";
import { resolveRendererSceneCategory } from "../rendererDiagnostics.js";
import { createExternalParityEnvironmentLighting, linearToSrgbChannel, type EnvironmentLightingOptions } from "@aura3d/rendering";
import type { PrefilteredEnvironment } from "@aura3d/rendering";
import { isPrefilteredEnvironmentNode } from "../environmentsPrefiltered.js";

/**
 * #1141 / 02-S2: the legacy scene-category environment of a scene with no
 * authored environment and no lights at all is registered in a process-global
 * WeakSet, so the
 * renderer's `collectEnvironmentLighting` can put the neutral room in their
 * place under A3D_QR_LIGHTING (renderer/Background.ts). A WeakSet keyed on
 * `Symbol.for` leaves the objects byte-identical (flag-off goldens) and works
 * across duplicated src/dist module instances.
 */
const PRD02_LEGACY_FALLBACK_ENVIRONMENTS = Symbol.for("aura3d.prd02.legacyFallbackEnvironments");
function markLegacyFallbackEnvironment<T extends object>(lighting: T): T {
  const store = globalThis as { [PRD02_LEGACY_FALLBACK_ENVIRONMENTS]?: WeakSet<object> };
  (store[PRD02_LEGACY_FALLBACK_ENVIRONMENTS] ??= new WeakSet()).add(lighting);
  return lighting;
}

/**
 * Exposure convention (beat-three.js PRD 3.2, Q1). A scene that authors its own
 * lights and no environment is lit by exactly those lights, the way three.js
 * r185 lights it: a directional light of intensity I on a Lambert surface of
 * albedo A gives A * I / PI, ambient gives A * I / PI, and a hemisphere light
 * gives A * mean(ground, sky) * I / PI (the horizontal-normal value). Before this the scene
 * category's implicit studio/daylight environment was added on top and lifted
 * the same nominal lights roughly 2x to 6x (skinned character mean luma
 * three 144 vs Aura3D 192.5). `implicitFill: true` restores the old fill.
 * Left false by direct callers so the flag-off legacy goldens stay byte-equal;
 * the renderer passes the default (explicit lights only) at mount.
 */
export interface ProductionRuntimeEnvironmentOptions {
  readonly implicitFill?: boolean;
}

function explicitLightFillFree(snapshot: AuraSceneSnapshot, nodes: ReturnType<typeof groups.flatten>): EnvironmentLightingOptions | null {
  const lightNodes = nodes.filter((node): node is AuraLightNode => node.kind === "light");
  const lit = lightNodes.filter((node) => node.light !== "probe" && (node.intensity ?? 1) >= 0);
  if (lit.length === 0 || lit.length !== lightNodes.length) return null;
  void snapshot;
  // Total uniform irradiance in linear light. A hemisphere light enters as the mean of its sky and ground
  // colours, which is three's value on a horizontal normal; up- and down-facing surfaces differ from three by
  // half the sky/ground gap (see the CHANGELOG note).
  const total: [number, number, number] = [0, 0, 0];
  for (const light of lit) {
    if (light.light === "ambient" && (light.intensity ?? 0) > 0) {
      const linear = colorToLinearRgb(light.color ?? "#ffffff");
      for (let i = 0; i < 3; i += 1) total[i]! += linear[i]! * (light.intensity ?? 0);
    } else if (light.light === "hemisphere" && (light.intensity ?? 1) > 0) {
      const intensity = light.intensity ?? 1;
      const sky = colorToLinearRgb(light.color ?? "#bcd7ff");
      const ground = colorToLinearRgb((light as { groundColor?: AuraColor }).groundColor ?? "#352f28");
      for (let i = 0; i < 3; i += 1) total[i]! += ((sky[i]! + ground[i]!) / 2) * intensity;
    }
  }
  // The renderer validates the environment colour into [0, 1]; the magnitude rides in the scalar.
  const peak = Math.max(1, ...total);
  return {
    color: [total[0] / peak, total[1] / peak, total[2] / peak],
    intensity: peak,
    environmentMapIntensity: 0,
    environmentMapSpecularIntensity: 0
  };
}

export function createProductionRuntimeEnvironment(
  snapshot: AuraSceneSnapshot,
  flags?: { on(name: string): boolean },
  options?: ProductionRuntimeEnvironmentOptions
): {
  readonly preset: string;
  readonly intensity: number;
  readonly evidence: string;
  readonly lighting: EnvironmentLightingOptions;
  readonly hdriUrl?: string;
  readonly hdriReflectionUrl?: string;
  readonly hdriAsset?: AuraAssetRef<"texture">;
  readonly hdriReflectionAsset?: AuraAssetRef<"texture">;
  readonly hdriRotation?: number;
} {
  const nodes = groups.flatten(lightingNodes(snapshot));
  const authoredEnvironment = nodes.find((node): node is AuraEnvironmentNode => node.kind === "environment");
  if (authoredEnvironment) {
    const presetByEnvironment: Record<string, Parameters<typeof createExternalParityEnvironmentLighting>[0]> = {
      "studio": "studio",
      "material-lab": "inspection",
      "product-hero": "softbox",
      "night-cinematic": "evening",
      "metal-studio": "exhibit",
      "glass-studio": "softbox",
      // B3: HDRI first frames render the honest studio procedural fallback;
      // the post-mount upgrade swaps in the HDR chain (hdriUrl below).
      "hdri": "studio",
      // PRD-02 version-2 kinds with the flag OFF degrade to the closest legacy
      // preset (additive keys; previously they could not appear).
      "color": "studio",
      "debug": "studio",
      "preset": "studio",
      "neutral": "studio",
      "capture": "studio",
      "prefiltered": "studio"
    };
    if (authoredEnvironment.environment === "none" as AuraEnvironmentNode["environment"]) {
      // environments.none(): explicit zero-IBL opt-out (PRD-02 §7).
      return {
        preset: "none",
        intensity: 0,
        evidence: "production bridge binds no environment map (environments.none())",
        lighting: { color: [1, 1, 1], intensity: 0, environmentMapIntensity: 0, environmentMapSpecularIntensity: 0 }
      };
    }
    const preset = presetByEnvironment[authoredEnvironment.environment];
    const bundle = createExternalParityEnvironmentLighting(preset, flags);
    const intensity = nonNegativeFinite(authoredEnvironment.intensity);
    // E3 stage-2a (Live Fix): under A3D_QR_COMPILER the five stacked preset
    // scalars (ambient/procedural/sampled × diffuse/specular) collapse to
    // ONE authored knob — intensity = environmentMapIntensity =
    // environmentMapSpecularIntensity = authored intensity, procedural
    // contribution zeroed (Three.js scene.environmentIntensity shape).
    // Flag-off keeps the legacy scalar stack byte-identical. Authored
    // ambient is NOT part of the knob: it stays additive via
    // prd02AmbientTerm (F-02-01 / C-09 contract).
    const singleKnob = flags?.on("A3D_QR_COMPILER") === true;
    const proceduralMap = bundle.lighting.proceduralMap;
    const hdriAsset = authoredEnvironment.environment === "hdri"
      ? requireHdriTexture(authoredEnvironment.texture, "texture") : undefined;
    const hdriReflectionAsset = hdriAsset && authoredEnvironment.reflectionTexture !== undefined
      ? requireHdriTexture(authoredEnvironment.reflectionTexture, "reflectionTexture") : undefined;
    const hdriUrl = hdriAsset?.url;
    const hdriReflectionUrl = hdriReflectionAsset?.url;
    const hdriRotation = authoredEnvironment.environment === "hdri" && authoredEnvironment.rotation !== undefined
      ? authoredEnvironment.rotation
      : undefined;
    return {
      preset: authoredEnvironment.environment,
      intensity,
      evidence: hdriUrl
        ? `production bridge renders the studio procedural fallback until the authored HDRI ${hdriUrl}${hdriReflectionUrl ? ` (reflection ${hdriReflectionUrl})` : ""} resolves through the HDR chain`
        : `production bridge submitted the authored ${authoredEnvironment.environment} environment through generated HDR ${preset} lighting`,
      ...(hdriUrl ? { hdriUrl } : {}),
      ...(hdriReflectionUrl ? { hdriReflectionUrl } : {}),
      ...(hdriAsset ? { hdriAsset } : {}),
      ...(hdriReflectionAsset ? { hdriReflectionAsset } : {}),
      ...(hdriRotation !== undefined ? { hdriRotation } : {}),
      lighting: {
        ...bundle.lighting,
        color: authoredEnvironment.color ? colorToLinearRgb(authoredEnvironment.color) : bundle.lighting.color,
        intensity: singleKnob ? intensity : bundle.lighting.intensity * intensity,
        ...(proceduralMap ? {
          proceduralMap: {
            ...proceduralMap,
            intensity: singleKnob ? 0 : proceduralMap.intensity * intensity,
            specularIntensity: singleKnob ? 0 : proceduralMap.specularIntensity * intensity
          }
        } : {}),
        environmentMapIntensity: singleKnob ? intensity : (bundle.lighting.environmentMapIntensity ?? 0) * intensity,
        environmentMapSpecularIntensity: singleKnob ? intensity : (bundle.lighting.environmentMapSpecularIntensity ?? 0) * intensity
      }
    };
  }
  if (options?.implicitFill === false) {
    const explicit = explicitLightFillFree(snapshot, nodes);
    if (explicit) {
      return {
        preset: "authored-lights",
        intensity: explicit.intensity ?? 0,
        evidence: "production bridge lights the scene with its authored lights only (three.js r185 convention, no implicit environment); add an environments.* node to restore the studio fill",
        lighting: explicit
      };
    }
  }
  const ambientLights = nodes.filter((node): node is AuraLightNode => node.kind === "light" && node.light === "ambient" && node.intensity > 0);
  if (ambientLights.length > 0) {
    const intensity = ambientLights.reduce((total, light) => total + light.intensity, 0);
    const color = ambientLights.reduce<readonly [number, number, number]>((sum, light) => {
      const linear = colorToLinearRgb(light.color ?? "#ffffff");
      const weight = light.intensity / intensity;
      return [sum[0] + linear[0] * weight, sum[1] + linear[1] * weight, sum[2] + linear[2] * weight];
    }, [0, 0, 0]);
    return {
      preset: "authored-ambient",
      intensity,
      evidence: `production bridge submitted ${ambientLights.length} authored ambient light${ambientLights.length === 1 ? "" : "s"} without an implicit environment map`,
      lighting: { color, intensity, environmentMapIntensity: 0, environmentMapSpecularIntensity: 0 }
    };
  }
  const names = nodes.map((node) => "name" in node ? node.name?.toLowerCase() ?? "" : "");
  const category = resolveRendererSceneCategory(snapshot, names);
  const preset: Parameters<typeof createExternalParityEnvironmentLighting>[0] =
    category === "city-day" ? "daylight"
      : category === "city-night" ? "evening"
        : category === "game" ? "gameplay"
          : category === "material" ? "inspection"
            : "studio";
  const bundle = createExternalParityEnvironmentLighting(preset, flags);
  const knob = bundle.lighting.environmentMapIntensity ?? bundle.lighting.intensity;
  // E3 step 4: under the conjunction the category fallback collapses to the
  // same single knob as the authored branch (intensity =
  // environmentMapIntensity = environmentMapSpecularIntensity = knob,
  // procedural zeroed) instead of stacking the preset's five scalars. The
  // gate is the conjunction, not COMPILER alone: the stage-2a
  // COMPILER-only collapse above stays authored-only, so every
  // conjunction-off bundle (including COMPILER-only) is byte-identical.
  const conjunction = flags?.on("A3D_QR_COMPILER") === true && flags?.on("A3D_QR_LIGHTING") === true;
  const categoryLighting: EnvironmentLightingOptions = conjunction
    ? {
        ...bundle.lighting,
        intensity: knob,
        ...(bundle.lighting.proceduralMap
          ? { proceduralMap: { ...bundle.lighting.proceduralMap, intensity: 0, specularIntensity: 0 } }
          : {}),
        environmentMapIntensity: knob,
        environmentMapSpecularIntensity: knob
      }
    : bundle.lighting;
  return {
    preset,
    intensity: knob,
    evidence: `production bridge submitted generated HDR ${preset} environment lighting through RenderSource.environmentLighting`,
    // Only a scene with no environment *and no lights at all* is a fallback
    // the neutral room replaces under the flag (PRD-02 §6.2 / migration table:
    // "with no lights, the neutral environment lights the scene"). A scene
    // with authored lights keeps today's look; the three references for the
    // base scenes carry no environment either (GPU run 38150848623: 01/12
    // went 128 → 187 median with the neutral room added under authored lights).
    // The bundle object can be shared across scenes with the same preset, so
    // the marked value is a shallow copy (deep-equal: flag-off output unchanged).
    lighting: nodes.some((node) => node.kind === "light") ? categoryLighting : markLegacyFallbackEnvironment({ ...categoryLighting })
  };
}

/**
 * LIGHT-07: fingerprint of everything `createProductionRuntimeEnvironment` reads (environment and light nodes after
 * the look-fill yield). The renderer computes the environment knob once at mount; when nodes added or removed at
 * runtime change this key, the knob is recomputed from the live node set, so an environment added to a lights-only
 * scene gets its authored intensity instead of the lights-only 0/0.
 */
export function environmentKnobKey(snapshot: AuraSceneSnapshot): string {
  const parts: string[] = [];
  for (const node of groups.flatten(lightingNodes(snapshot))) {
    if (node.kind === "environment") {
      const env = node as AuraEnvironmentNode & { diffuseIntensity?: number; specularIntensity?: number; preset?: string };
      const texture = typeof env.texture === "object" && env.texture !== null ? (env.texture as { url?: string }).url ?? "ref" : String(env.texture ?? "");
      parts.push(`e:${env.environment}:${env.intensity}:${env.diffuseIntensity ?? ""}:${env.specularIntensity ?? ""}:${env.preset ?? ""}:${env.color ?? ""}:${texture}`);
    } else if (node.kind === "light") {
      parts.push(`l:${node.light}:${node.intensity ?? ""}:${node.color ?? ""}:${(node as { groundColor?: AuraColor }).groundColor ?? ""}`);
    }
  }
  return parts.join("|");
}

// ---------- PRD-02 Phase 2 — C-09 environment sources (flag path) ----------

/** Additive ambient term: ambient lights never replace IBL under the flag
 *  (F-02-01). Returns null when no ambient light contributes. Colors blend
 *  in linear space (same weighting as the legacy authored-ambient branch)
 *  and are emitted back as an sRGB hex `AuraColor`. */
export function prd02AmbientTerm(
  snapshot: AuraSceneSnapshot,
  options?: { readonly includeHemisphere?: boolean }
): { readonly color: AuraColor; readonly intensity: number } | null {
  const nodes = groups.flatten(lightingNodes(snapshot));
  return ambientTermOf(nodes, options?.includeHemisphere === true ? hemisphereLights(nodes) : []);
}

function ambientTermOf(
  nodes: ReturnType<typeof groups.flatten>,
  hemispheres: readonly AuraLightNode[]
): { readonly color: AuraColor; readonly intensity: number } | null {
  const ambientLights = nodes.filter(
    (node): node is AuraLightNode => node.kind === "light" && node.light === "ambient" && (node.intensity ?? 0) > 0
  );
  if (ambientLights.length === 0 && hemispheres.length === 0) return null;
  const hex = (v: number) => Math.round(linearToSrgbChannel(v) * 255).toString(16).padStart(2, "0");
  if (hemispheres.length === 0) {
    const intensity = ambientLights.reduce((total, light) => total + (light.intensity ?? 0), 0);
    const color = ambientLights.reduce<readonly [number, number, number]>((sum, light) => {
      const linear = colorToLinearRgb(light.color ?? "#ffffff");
      const weight = (light.intensity ?? 0) / intensity;
      return [sum[0] + linear[0] * weight, sum[1] + linear[1] * weight, sum[2] + linear[2] * weight];
    }, [0, 0, 0]);
    return { color: `#${hex(color[0])}${hex(color[1])}${hex(color[2])}`, intensity };
  }
  // A folded hemisphere light is uniform irradiance here: the mean of its sky and ground colours (three's value on a
  // horizontal normal). Summed with the ambient lights in linear light; the magnitude rides in the intensity.
  const total: [number, number, number] = [0, 0, 0];
  for (const light of ambientLights) {
    const linear = colorToLinearRgb(light.color ?? "#ffffff");
    for (let i = 0; i < 3; i += 1) total[i]! += linear[i]! * (light.intensity ?? 0);
  }
  for (const light of hemispheres) {
    const { sky, ground } = hemisphereColours(light);
    for (let i = 0; i < 3; i += 1) total[i]! += ((sky[i]! + ground[i]!) / 2) * (light.intensity ?? 1);
  }
  const peak = Math.max(...total, 1e-9);
  return { color: `#${hex(total[0] / peak)}${hex(total[1] / peak)}${hex(total[2] / peak)}`, intensity: peak };
}

/**
 * LIGHT-05 / LIGHT-08: authored hemisphere lights as a directional sky/ground pair (three.js r185 `HemisphereLight`:
 * irradiance mix(ground, sky, dot(n, up) * 0.5 + 0.5) * intensity, up = normalize(position)). The PRD-02 IBL chunk
 * already evaluates `u_hemiSky`/`u_hemiGround`/`u_hemiDirection` per normal; this term feeds them. Linear light,
 * premultiplied by intensity. Hemispheres that share the strongest one's direction are summed into the pair; any
 * other hemisphere (a second, differently aimed one) cannot share the single uniform set, so it stays in the flat
 * ambient term as its sky/ground mean (its horizontal-normal value), which is the pre-fix behaviour.
 */
export interface Prd02HemisphereTerm {
  readonly sky: readonly [number, number, number];
  readonly ground: readonly [number, number, number];
  readonly direction: readonly [number, number, number];
}

function hemisphereLights(nodes: readonly ReturnType<typeof groups.flatten>[number][]): AuraLightNode[] {
  return nodes.filter((node): node is AuraLightNode => node.kind === "light" && node.light === "hemisphere" && (node.intensity ?? 1) > 0);
}

function hemisphereDirection(light: AuraLightNode): [number, number, number] {
  const p = light.position ?? [0, 1, 0];
  const len = Math.hypot(p[0], p[1], p[2]);
  return len > 1e-9 ? [p[0] / len, p[1] / len, p[2] / len] : [0, 1, 0];
}

function hemisphereColours(light: AuraLightNode): { readonly sky: readonly [number, number, number]; readonly ground: readonly [number, number, number] } {
  return {
    sky: colorToLinearRgb(light.color ?? "#bcd7ff"),
    ground: colorToLinearRgb((light as { groundColor?: AuraColor }).groundColor ?? "#352f28")
  };
}

/** Splits the hemisphere lights into the directional pair (dominant direction) and the ones folded into ambient. */
function splitHemispheres(nodes: ReturnType<typeof groups.flatten>): { readonly term: Prd02HemisphereTerm | null; readonly folded: readonly AuraLightNode[] } {
  const lights = hemisphereLights(nodes);
  if (lights.length === 0) return { term: null, folded: [] };
  const strength = (light: AuraLightNode): number => {
    const { sky, ground } = hemisphereColours(light);
    return (light.intensity ?? 1) * (sky[0] + sky[1] + sky[2] + ground[0] + ground[1] + ground[2]);
  };
  const dominant = lights.reduce((best, light) => (strength(light) > strength(best) ? light : best));
  const direction = hemisphereDirection(dominant);
  const sky: [number, number, number] = [0, 0, 0];
  const ground: [number, number, number] = [0, 0, 0];
  const folded: AuraLightNode[] = [];
  for (const light of lights) {
    const d = hemisphereDirection(light);
    if (d[0] * direction[0] + d[1] * direction[1] + d[2] * direction[2] < 0.9999) {
      folded.push(light);
      continue;
    }
    const colours = hemisphereColours(light);
    const intensity = light.intensity ?? 1;
    for (let i = 0; i < 3; i += 1) {
      sky[i]! += colours.sky[i]! * intensity;
      ground[i]! += colours.ground[i]! * intensity;
    }
  }
  return { term: { sky, ground, direction }, folded };
}

/** The directional hemisphere pair the PRD-02 sources bind (null when the scene authors no hemisphere light). */
export function prd02HemisphereTerm(snapshot: AuraSceneSnapshot): Prd02HemisphereTerm | null {
  return splitHemispheres(groups.flatten(lightingNodes(snapshot))).term;
}

/**
 * LIGHT-04: the yield rule of `scene().toJSON()` (a no-HDRI look fill steps aside for an authored ambient light,
 * lookFill.ts) applied at resolution time too, so a look added at runtime (`app.nodes.add`) next to an authored
 * ambient resolves the same way as one authored before mount.
 */
function lightingNodes(snapshot: AuraSceneSnapshot): AuraSceneSnapshot["nodes"] {
  return dropShadowedLookFill(snapshot.nodes);
}

/**
 * PRD-02 additive light terms: the ambient term (ambient lights, plus any hemisphere that cannot use the directional
 * pair) and the directional hemisphere pair.
 */
export function prd02LightTerms(snapshot: AuraSceneSnapshot): {
  readonly ambient: { readonly color: AuraColor; readonly intensity: number } | null;
  readonly hemisphere: Prd02HemisphereTerm | null;
} {
  const nodes = groups.flatten(lightingNodes(snapshot));
  const split = splitHemispheres(nodes);
  return { ambient: ambientTermOf(nodes, split.folded), hemisphere: split.term };
}

/** §11 alias → preset name: every legacy environment kind except
 *  night-cinematic resolves to the "studio" preset (§11 table); the
 *  categories keep their semantic name only in the legacy path. */
const LEGACY_ENVIRONMENT_PRESET: Record<string, AuraEnvironmentPresetName> = {
  "studio": "studio",
  "material-lab": "studio",
  "product-hero": "studio",
  "night-cinematic": "night",
  "metal-studio": "studio",
  "glass-studio": "studio"
};

// Keep the asset (including private transport settings) out of diagnostic
// probe objects while making changes of typed source visible to the binder.
const environmentProbeAssets = new WeakMap<object, {
  readonly illumination: AuraAssetRef<"texture">;
  readonly reflection?: AuraAssetRef<"texture">;
}>();
/** Probe request object of an `environments.prefiltered` node, mapped to the caller-owned environment it names. */
const prefilteredProbeEnvironments = new WeakMap<object, PrefilteredEnvironment>();
const prefilteredProbeRequests = new WeakMap<PrefilteredEnvironment, { readonly prefiltered: string }>();
const environmentAssetIds = new WeakMap<object, number>();
let nextEnvironmentAssetId = 0;
function environmentAssetId(asset: AuraAssetRef<"texture">): number {
  let id = environmentAssetIds.get(asset);
  if (id === undefined) { id = ++nextEnvironmentAssetId; environmentAssetIds.set(asset, id); }
  return id;
}

/** Stable binder key; private asset request data stays out of diagnostics. */
export function prd02EnvironmentProbeRequestKey(probe: AuraEnvironmentSourceResolution["probe"]): string {
  const assets = typeof probe === "object" && probe !== null ? environmentProbeAssets.get(probe) : undefined;
  return `${JSON.stringify(probe)}${assets ? `:${environmentAssetId(assets.illumination)}:${assets.reflection ? environmentAssetId(assets.reflection) : ""}` : ""}`;
}

function resolveBackgroundOption(
  node: AuraEnvironmentNodeV2,
  defaultVisible: boolean
): AuraEnvironmentSourceResolution["background"] {
  const opt = node.background;
  if (opt === false) return false;
  if (opt === true || opt === undefined) {
    return { visible: opt === undefined ? defaultVisible : true, blurriness: 0, intensity: 1 };
  }
  return {
    visible: opt.visible ?? defaultVisible,
    ...(opt.ground ? { ground: opt.ground } : {}),
    blurriness: opt.blurriness ?? 0,
    intensity: opt.intensity ?? 1,
    ...(opt.rotation !== undefined ? { rotation: opt.rotation } : {})
  };
}

export function explicitEnvironmentResolution(
  node: AuraEnvironmentNodeV2,
  ambient: AuraEnvironmentSourceResolution["ambient"]
): AuraEnvironmentSourceResolution | undefined {
  const intensity = nonNegativeFinite(node.intensity);
  // N3 plain look (looks/plainLook.ts): a neutral room next to authored hemisphere/ambient lights yields its diffuse fill.
  const diffuseYield = (node as { readonly plainDiffuseYield?: unknown }).plainDiffuseYield === true;
  const diffuseIntensity = diffuseYield ? 0 : nonNegativeFinite(node.diffuseIntensity ?? intensity);
  const specularIntensity = nonNegativeFinite(node.specularIntensity ?? intensity);
  const rotation = node.rotation ?? 0;
  const base = { kind: "explicit" as const, intensity, diffuseIntensity, specularIntensity, rotation, ambient, ...(diffuseYield ? { diffuseYield: true } : {}) };
  switch (node.environment) {
    case "color":
      if (!node.radiance) throw new RangeError("Missing linear environment color");
      return { ...base, probe: { radiance: node.radiance }, background: resolveBackgroundOption(node, true) };
    case "debug":
      return { ...base, probe: {debug: true}, background: resolveBackgroundOption(node, true) };
    case "none":
      // Explicit zero-IBL opt-out: the neutral probe is still bound so the
      // renderer path stays uniform, but both IBL intensities are zeroed.
      return { ...base, probe: "neutral", diffuseIntensity: 0, specularIntensity: 0, intensity: 0, background: false };
    case "neutral":
      return { ...base, probe: "neutral", background: resolveBackgroundOption(node, false) };
    case "preset":
      return { ...base, probe: { preset: node.preset ?? "studio" }, background: resolveBackgroundOption(node, true) };
    case "capture": {
      const position = node.capture?.position;
      const near = node.capture?.near ?? 0.05;
      const far = node.capture?.far ?? 100;
      if (position && (position.length !== 3 || position.some((value) => !Number.isFinite(value)))) {
        throw new RangeError("environments.capture position must contain three finite numbers");
      }
      if (!Number.isFinite(near) || near <= 0 || !Number.isFinite(far) || far <= near) {
        throw new RangeError("environments.capture expects finite near > 0 and far > near");
      }
      return {
        ...base,
        probe: {
          capture: {
            include: node.capture?.include ?? "sky-only",
            ...(position ? { position } : {}),
            ...(node.capture?.resolution ? { resolution: node.capture.resolution } : {}),
            ...(node.capture?.near !== undefined ? { near } : {}),
            ...(node.capture?.far !== undefined ? { far } : {}),
            ...(node.capture?.update ? { update: node.capture.update as "once" | "on-demand" | { readonly everyNFrames: number } } : {})
          }
        },
        background: resolveBackgroundOption(node, true)
      };
    }
    case "hdri": {
      const asset = requireHdriTexture(node.texture, "texture");
      const reflection = node.reflectionTexture === undefined ? undefined : requireHdriTexture(node.reflectionTexture, "reflectionTexture");
      const probe = { hdri: asset.url, ...(reflection ? { reflection: reflection.url } : {}) };
      environmentProbeAssets.set(probe, { illumination: asset, ...(reflection ? { reflection } : {}) });
      return { ...base, probe, background: resolveBackgroundOption(node, true) };
    }
    case "prefiltered" as AuraEnvironmentNodeV2["environment"]: {
      // A caller-owned prefiltered environment (environments.prefiltered). Once it is disposed the scene lights
      // itself with the neutral room again instead of sampling released textures.
      const authored: unknown = node;
      if (!isPrefilteredEnvironmentNode(authored) || authored.prefiltered.disposed) return { ...base, probe: "neutral", background: false };
      // One request object per environment: this runs on every scene update.
      let probe = prefilteredProbeRequests.get(authored.prefiltered);
      if (!probe) {
        probe = { prefiltered: authored.prefiltered.id };
        prefilteredProbeRequests.set(authored.prefiltered, probe);
        prefilteredProbeEnvironments.set(probe, authored.prefiltered);
      }
      return { ...base, probe, background: resolveBackgroundOption(node as unknown as AuraEnvironmentNodeV2, false) };
    }
    default: {
      // Legacy alias kinds (§11): resolve to presets with background off.
      const preset = LEGACY_ENVIRONMENT_PRESET[node.environment];
      if (!preset) return undefined;
      return { ...base, probe: { preset }, background: resolveBackgroundOption(node, false) };
    }
  }
}

// ---------- app.lighting.setEnvironmentIntensity (runtime scale) ----------

/**
 * Runtime environment-intensity scale per app, keyed by the app's runtime node registry (`app.nodes`, the
 * object the mounted scene's per-frame update receives). `app.lighting.setEnvironmentIntensity(v)` writes
 * it; the update multiplies the environment term (image-based diffuse and specular) by it every frame, on
 * the PRD-02 probe bind and on the legacy environment-map path. Lights, the ambient term and the
 * background are not scaled (three.js `scene.environmentIntensity` semantics). Default 1.
 */
const runtimeEnvironmentIntensities = new WeakMap<object, number>();

export function setRuntimeEnvironmentIntensity(owner: object, value: number): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`setEnvironmentIntensity expects a finite number >= 0, got ${String(value)}.`);
  }
  runtimeEnvironmentIntensities.set(owner, value);
}

export function runtimeEnvironmentIntensity(owner: object | null | undefined): number {
  if (!owner) return 1;
  // GU47 E-B: a running `setEnvironment` crossfade multiplies the environment term (1 outside a swap).
  return (runtimeEnvironmentIntensities.get(owner) ?? 1) * (runtimeEnvironmentStates.get(owner)?.crossfade ?? 1);
}

// ---------- GU47 E-B: app.lighting.setEnvironment / setEnvironmentRotation (runtime environment) ----------

/** A `setEnvironment` swap in flight: fade the environment term out, swap, wait for the probe, fade it back in. */
interface RuntimeEnvironmentSwap {
  readonly texture: AuraAssetRef<"texture">;
  readonly url: string;
  readonly background?: boolean;
  readonly intensity?: number;
  readonly rotation?: number;
  readonly seconds: number;
  /** Crossfade multiplier when the swap was requested (the fade-out starts there). */
  readonly fadeFrom: number;
  phase: "fade-out" | "apply" | "loading" | "fade-in";
  t0: number | undefined;
}

/** Per-app runtime environment state, keyed like the intensity scale (the app's runtime node registry). */
interface RuntimeEnvironmentState {
  /** Absolute yaw (radians, about +Y) from `setEnvironmentRotation`; undefined = the node's authored `rotation`. */
  rotation?: number;
  swap?: RuntimeEnvironmentSwap;
  /** The environment swapped in, laid over the authored environment node the resolution picks. */
  override?: { readonly texture: AuraAssetRef<"texture">; readonly background?: boolean };
  /** Multiplier on the environment term while a swap fades (1 = none). */
  crossfade: number;
}

const runtimeEnvironmentStates = new WeakMap<object, RuntimeEnvironmentState>();

function runtimeEnvironmentStateFor(owner: object): RuntimeEnvironmentState {
  let state = runtimeEnvironmentStates.get(owner);
  if (!state) {
    state = { crossfade: 1 };
    runtimeEnvironmentStates.set(owner, state);
  }
  return state;
}

/** `app.lighting.setEnvironmentRotation(radians)`: absolute yaw applied to probe / IBL sampling every frame. */
export function setRuntimeEnvironmentRotation(owner: object, radians: number): void {
  if (!Number.isFinite(radians)) throw new RangeError(`setEnvironmentRotation expects a finite number of radians, got ${String(radians)}.`);
  runtimeEnvironmentStateFor(owner).rotation = radians;
}

/** The yaw set with `setEnvironmentRotation` (or a swap's `rotationDeg`); undefined until set. */
export function runtimeEnvironmentRotation(owner: object | null | undefined): number | undefined {
  return owner ? runtimeEnvironmentStates.get(owner)?.rotation : undefined;
}

/** Options of `app.lighting.setEnvironment` (contracts/lighting.ts `AuraEnvironmentSwapOptions`). */
export interface RuntimeEnvironmentSwapOptions {
  readonly intensity?: number;
  readonly background?: boolean;
  readonly rotationDeg?: number;
  readonly crossfadeSeconds?: number;
}

/** The `.hdr` url of a texture asset ref, validated (throws on anything else). */
export function runtimeEnvironmentTextureUrl(texture: AuraAssetRef<"texture">): string {
  return requireHdriTexture(texture, "texture").url;
}

/**
 * Queue a `setEnvironment` swap for the app (validated here). The per-frame environment update runs it: with
 * `crossfadeSeconds` the environment term fades out over the first half, the texture swaps, and once the new probe
 * is ready (or failed, or 10 s passed) it fades back in over the second half; one probe is bound per frame.
 */
export function requestRuntimeEnvironmentSwap(owner: object, texture: AuraAssetRef<"texture">, opts: RuntimeEnvironmentSwapOptions = {}): void {
  const url = runtimeEnvironmentTextureUrl(texture);
  const seconds = opts.crossfadeSeconds ?? 0;
  if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError(`setEnvironment crossfadeSeconds expects a finite number >= 0, got ${String(seconds)}.`);
  if (opts.intensity !== undefined && (!Number.isFinite(opts.intensity) || opts.intensity < 0)) {
    throw new RangeError(`setEnvironment intensity expects a finite number >= 0, got ${String(opts.intensity)}.`);
  }
  if (opts.rotationDeg !== undefined && !Number.isFinite(opts.rotationDeg)) {
    throw new RangeError(`setEnvironment rotationDeg expects a finite number, got ${String(opts.rotationDeg)}.`);
  }
  const state = runtimeEnvironmentStateFor(owner);
  state.swap = {
    texture,
    url,
    ...(opts.background !== undefined ? { background: opts.background } : {}),
    ...(opts.intensity !== undefined ? { intensity: opts.intensity } : {}),
    ...(opts.rotationDeg !== undefined ? { rotation: (opts.rotationDeg * Math.PI) / 180 } : {}),
    seconds,
    // A swap requested while another one fades starts its fade-out from the term shown now.
    fadeFrom: state.crossfade,
    phase: seconds > 0 ? "fade-out" : "apply",
    t0: undefined
  };
}

/** Maximum wait for the swapped-in probe before the environment fades back in regardless (seconds). */
const SWAP_PROBE_WAIT_SECONDS = 10;

/** Swap state for tests and diagnostics: phase and the current crossfade multiplier. */
export function runtimeEnvironmentSwapState(owner: object | null | undefined): { readonly phase: RuntimeEnvironmentSwap["phase"] | "idle"; readonly crossfade: number; readonly url?: string } {
  const state = owner ? runtimeEnvironmentStates.get(owner) : undefined;
  return { phase: state?.swap?.phase ?? "idle", crossfade: state?.crossfade ?? 1, ...(state?.override ? { url: (state.override.texture as { url?: string }).url ?? "" } : {}) };
}

/**
 * Advance the app's swap at the frame time (the PRD-02 environment handler's update, before the probe bind reads
 * `runtimeEnvironmentIntensity`). `probeOutcome(url)` reports whether the swapped-in probe has landed on this device.
 */
export function stepRuntimeEnvironment(
  owner: object,
  timeSeconds: number,
  probeOutcome: (url: string) => "ready" | "failed" | undefined
): void {
  const state = runtimeEnvironmentStates.get(owner);
  const swap = state?.swap;
  if (!state || !swap) return;
  swap.t0 ??= timeSeconds;
  const half = swap.seconds / 2;
  const elapsed = Math.max(0, timeSeconds - swap.t0);
  if (swap.phase === "fade-out") {
    if (elapsed < half) {
      state.crossfade = swap.fadeFrom * (1 - elapsed / half);
      return;
    }
    swap.phase = "apply";
  }
  if (swap.phase === "apply") {
    state.override = { texture: swap.texture, ...(swap.background !== undefined ? { background: swap.background } : {}) };
    if (swap.intensity !== undefined) setRuntimeEnvironmentIntensity(owner, swap.intensity);
    if (swap.rotation !== undefined) state.rotation = swap.rotation;
    if (swap.seconds <= 0) {
      state.crossfade = 1;
      state.swap = undefined;
      return;
    }
    state.crossfade = 0;
    swap.phase = "loading";
    swap.t0 = timeSeconds;
    return;
  }
  if (swap.phase === "loading") {
    state.crossfade = 0;
    if (probeOutcome(swap.url) === undefined && elapsed < SWAP_PROBE_WAIT_SECONDS) return;
    swap.phase = "fade-in";
    swap.t0 = timeSeconds;
    return;
  }
  // fade-in
  if (elapsed < half) {
    state.crossfade = elapsed / half;
    return;
  }
  state.crossfade = 1;
  state.swap = undefined;
}

/** Authored environment node -> the app (runtime node registry) whose per-frame update last saw it. */
const environmentNodeOwners = new WeakMap<object, object>();

/** The PRD-02 environment handler records which app an environment node belongs to (its runtime state applies). */
export function noteRuntimeEnvironmentNode(node: object, owner: object): void {
  environmentNodeOwners.set(node, owner);
}

/** The environment node as the frame resolves it: the app's swapped-in texture / background laid over the authored node. */
export function runtimeEnvironmentNode<T extends object>(node: T): T {
  const owner = environmentNodeOwners.get(node);
  const override = owner ? runtimeEnvironmentStates.get(owner)?.override : undefined;
  if (!override) return node;
  const { reflectionTexture: _reflection, ...rest } = node as T & { readonly reflectionTexture?: unknown };
  return {
    ...rest,
    environment: "hdri",
    texture: override.texture,
    ...(override.background !== undefined ? { background: override.background } : {})
  } as unknown as T;
}

/**
 * The yaw the frame applies to probe / IBL sampling: `setEnvironmentRotation` (absolute) when set, else the resolved
 * node's authored `rotation` (radians; `looks.preset(..., { environmentRotationDeg })` emits it), else 0.
 */
export function runtimeEnvironmentFrameRotation(owner: object | null | undefined, node: { readonly rotation?: number } | undefined): number {
  return runtimeEnvironmentRotation(owner) ?? node?.rotation ?? 0;
}

/** Probe outcomes per device and request url (the swap waits for its probe on the app's own device). */
const environmentProbeOutcomes = new WeakMap<object, Map<string, "ready" | "failed">>();

function recordEnvironmentProbeOutcome(device: object, key: string, outcome: "ready" | "failed"): void {
  let outcomes = environmentProbeOutcomes.get(device);
  if (!outcomes) {
    outcomes = new Map();
    environmentProbeOutcomes.set(device, outcomes);
  }
  outcomes.set(key, outcome);
}

export function environmentProbeOutcome(device: object | undefined, url: string): "ready" | "failed" | undefined {
  return device ? environmentProbeOutcomes.get(device)?.get(url) : undefined;
}

/** The environment-map terms of a legacy knob object times `scale`; the ambient colour/intensity is untouched. */
export function scaleEnvironmentLighting(lighting: EnvironmentLightingOptions, scale: number): EnvironmentLightingOptions {
  if (scale === 1) return lighting;
  return {
    ...lighting,
    ...(lighting.environmentMapIntensity !== undefined ? { environmentMapIntensity: lighting.environmentMapIntensity * scale } : {}),
    ...(lighting.environmentMapSpecularIntensity !== undefined ? { environmentMapSpecularIntensity: lighting.environmentMapSpecularIntensity * scale } : {})
  };
}

/**
 * E3 stage-2b (step 3): intensities the C-09 probe bind carries to the
 * renderer. Under the conjunction with an explicit (authored-environment)
 * resolution, the stage-2a knob object is the single source — both terms
 * equal the knob, even when a version-2 node authored separate diffuse/specular
 * intensities into the resolution. Neutral-room resolutions and every
 * conjunction-off bind keep the resolution intensities verbatim (the
 * pre-stage-2b behavior compileScene had when it discarded the knob).
 */
export function prd02ProbeBindIntensities(
  knobLighting: EnvironmentLightingOptions | false | undefined,
  resolution: Pick<AuraEnvironmentSourceResolution, "kind" | "diffuseIntensity" | "specularIntensity" | "diffuseYield">,
  conjunction: boolean
): { readonly diffuseIntensity: number; readonly specularIntensity: number } {
  if (conjunction && knobLighting) {
    if (resolution.kind === "explicit") {
      const knob = knobLighting.environmentMapIntensity ?? knobLighting.intensity;
      if (Number.isFinite(knob) && knob >= 0) {
        return { diffuseIntensity: resolution.diffuseYield === true ? 0 : knob, specularIntensity: knob };
      }
    }
    if (
      resolution.kind === "neutral-room" &&
      knobLighting.environmentMapIntensity === 0 &&
      knobLighting.environmentMapSpecularIntensity === 0
    ) {
      return { diffuseIntensity: 0, specularIntensity: 0 };
    }
  }
  return { diffuseIntensity: resolution.diffuseIntensity, specularIntensity: resolution.specularIntensity };
}

// ---------- PRD-02 Phase 3 — probe binding (neutral floor + async upgrade) ----------

import type { EnvironmentProbe } from "@aura3d/rendering/contracts";
import { environmentProbeFactorySlot, isEnvironmentProbeFactoryPending, type AuraQualityTier, type QrFlags } from "@aura3d/rendering/contracts";
// Deep imports: @aura3d/rendering has no "./environment" subpath and contracts
// don't re-export RenderDevice (lane-15/-01 files); same pattern as
// FlagshipFoundation's rendering/src deep imports.
import type { RenderDevice } from "@aura3d/rendering";
import { buildColorProbe, EnvironmentCache, defaultProbeLoader, hdriProbeFaceSize } from "@aura3d/rendering";
import { Texture } from "@aura3d/rendering";
import { fetchBytes as fetchAssetBytes, LoadContext, mergeAssetRequestOptions, requestIdentityDetails, type AssetRequestOptions } from "@aura3d/assets/browser";
import { decodeProductionEnvironmentImage, productionEnvironmentRequest } from "./primitives.js";
import type { EnvironmentCaptureRequest } from "@aura3d/rendering/contracts";
import { readLightingKillSwitches } from "./lights.js";
import { markTiming } from "../platform.js";
import { proceduralEnvironmentEquirect, reportEnvironmentPresetMissing, reportLookHdriMissing, usesStructuredRoomFallback, type ProceduralEnvironmentKind } from "./environmentFallback.js";

export interface Prd02EnvironmentBindOptions {
  readonly device: RenderDevice;
  readonly tier: AuraQualityTier;
  readonly flags: QrFlags;
  /**
   * Hooks the device into `AuraLightingDiagnostics` counters (C-28): callers
   * with a lighting runtime pass `app.lighting.attachDevice`.
   */
  readonly attachDevice?: (device: RenderDevice) => void;
  /** Shared cache; a fresh one is created when omitted. */
  readonly cache?: EnvironmentCache;
  readonly request?: AssetRequestOptions;
  readonly signal?: AbortSignal;
  /** Live-scene capture hook; required only for `{ capture }` probes. */
  readonly captureRequest?: EnvironmentCaptureRequest;
  /** Called once when the async-acquired (hdri/preset) probe replaces the neutral floor. */
  readonly onUpgrade?: (probe: EnvironmentProbe) => void;
  /**
   * Called when the upgrade fails; the neutral floor stays bound. `retryable`
   * is true while the C-09 factory is still the pending stub, so the caller can
   * bind again on a later frame once the provider lands.
   */
  readonly onUpgradeFailed?: (error: unknown, retryable: boolean) => void;
  /**
   * Called once when a requested HDRI could not load and a procedural probe replaced the neutral floor
   * (`LOOK_HDRI_MISSING`). `message` is the full actionable text (also logged once via `console.error`).
   */
  readonly onHdriMissing?: (info: { readonly url: string; readonly message: string; readonly fallback: ProceduralEnvironmentKind }) => void;
}

const warnedEnvironmentUpgradeFailures = new Set<string>();

/**
 * Errors raised while validating the caller's request policy (for example an
 * empty credential `securityContext`) before any fetch. They are caller errors,
 * not a missing HDRI, so they never degrade to the LOOK_HDRI procedural probe.
 */
const environmentRequestPolicyErrors = new WeakSet<object>();

/** One console warning per distinct failure; never an error or unhandled rejection. */
function warnEnvironmentUpgradeFailureOnce(message: string): void {
  if (warnedEnvironmentUpgradeFailures.has(message) || warnedEnvironmentUpgradeFailures.size >= 32) return;
  warnedEnvironmentUpgradeFailures.add(message);
  if (typeof console !== "undefined") {
    console.warn(`[aura3d] environment probe not ready; rendering with the neutral floor (${message})`);
  }
}

/** True for the stub's `ENVIRONMENT_PROBE_PENDING:*` rejection. */
export function isEnvironmentProbePendingError(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith("ENVIRONMENT_PROBE_PENDING");
}

export interface Prd02EnvironmentBinding {
  /** Probe to bind this frame — the neutral floor until `pending` resolves. */
  readonly probe: EnvironmentProbe;
  /** Non-null while a higher-quality probe is being acquired. */
  readonly pending: Promise<EnvironmentProbe> | null;
  readonly resolution: AuraEnvironmentSourceResolution;
  /** §6.5 `?a3dLighting=pmrem=cpu` kill switch, echoed for diagnostics. */
  readonly pmremMode: "cpu" | "auto";
  /** Direct scene captures are private to the compiled scene, not cache-owned. */
  readonly ownsProbe?: boolean;
  /** The requested probe could not be built; the neutral floor remains bound. */
  readonly fallback?: boolean;
}

/**
 * Binds an `AuraEnvironmentSourceResolution` to a real C-09 probe:
 * neutral probes resolve synchronously through the cache (never evicted);
 * preset/hdri probes go through `EnvironmentCache.acquire` asynchronously
 * with the neutral probe bound until they land (`onUpgrade`). `capture`
 * probes build via `factory.fromScene` when a `captureRequest` is supplied,
 * else fall back to the neutral floor.
 */
export function bindPrd02EnvironmentProbe(
  resolution: AuraEnvironmentSourceResolution,
  options: Prd02EnvironmentBindOptions
): Prd02EnvironmentBinding {
  options.attachDevice?.(options.device);
  const resolveFactory = () => environmentProbeFactorySlot.get(options.flags)(options.device);
  const factory = resolveFactory();
  const cache = options.cache ?? new EnvironmentCache(options.device, factory, defaultProbeLoader(resolveFactory));
  // three.js PMREM-style async upgrade: the floor draws until the probe lands.
  // A failure (including the C-09 stub still pending) keeps the floor and is
  // handled here, so no frame ever sees an unhandled rejection.
  const tier = options.tier;
  const request = resolution.probe;
  // GU47 E-B: the outcome per device + request lets a `setEnvironment` crossfade wait for its probe.
  const outcomeKey = typeof request === "object" && request !== null && "hdri" in request ? request.hdri : JSON.stringify(request);
  // N2: the structured studio room generated in code (the embedded `softbox` probe; no fetch) replaces a missing
  // studio-family environment, so glass and metal keep something to reflect. A failure here falls back to the bands.
  const bindFallbackProbe = (fallback: ProceduralEnvironmentKind, reason: string): void => {
    const bands = (): void => {
      const equirect = proceduralEnvironmentEquirect(fallback);
      void cache.acquire({ url: `procedural-fallback:${fallback}`, tier }, async () => {
        const texture = new Texture({ width: equirect.width, height: equirect.height, format: "rgba32f", data: equirect.data, label: "env-fallback" });
        try {
          const probe = resolveFactory().fromEquirect(texture, { faceSize: hdriProbeFaceSize(equirect.width, tier) });
          if (probe.background !== texture) texture.dispose();
          return probe;
        } catch (fallbackError) {
          texture.dispose();
          throw fallbackError;
        }
      }, options.signal).then(
        (probe) => { if (options.signal?.aborted) return; options.onUpgrade?.(probe); },
        () => warnEnvironmentUpgradeFailureOnce(reason)
      );
    };
    if (!usesStructuredRoomFallback(fallback)) return bands();
    void cache.acquire({ preset: "softbox", tier }, undefined, options.signal).then(
      (probe) => { if (options.signal?.aborted) return; options.onUpgrade?.(probe); },
      () => { if (!options.signal?.aborted) bands(); }
    );
  };
  const upgrade = (acquired: Promise<EnvironmentProbe>, hdriUrl?: string, presetName?: string): Promise<EnvironmentProbe> => {
    markTiming("a3d:env:upgrade:start");
    const pending = acquired.then((probe) => {
      markTiming("a3d:env:upgrade:ready");
      recordEnvironmentProbeOutcome(options.device, outcomeKey, "ready");
      options.onUpgrade?.(probe);
      return probe;
    });
    pending.catch((error: unknown) => {
      if (options.signal?.aborted || (error instanceof Error && error.message === "ENVIRONMENT_CACHE_DISPOSED")) return;
      const retryable = isEnvironmentProbePendingError(error);
      if (!retryable) recordEnvironmentProbeOutcome(options.device, outcomeKey, "failed");
      const reason = error instanceof Error ? error.message : String(error);
      const policyError = typeof error === "object" && error !== null && environmentRequestPolicyErrors.has(error);
      if (hdriUrl !== undefined && !retryable && !policyError) {
        // LOOK_HDRI_MISSING: degrade to the structured room (studio family) or a procedural probe at matched exposure,
        // log one console.error, surface it in diagnostics.
        const { message, fallback } = reportLookHdriMissing(hdriUrl, reason, { room: true });
        options.onHdriMissing?.({ url: hdriUrl, message, fallback });
        bindFallbackProbe(fallback, reason);
      } else if (presetName !== undefined && !retryable && !policyError) {
        // ENV_PRESET_MISSING: a baked /aura-environments preset that did not load degrades the same way (one console.warn).
        bindFallbackProbe(reportEnvironmentPresetMissing(presetName, reason).fallback, reason);
      } else {
        warnEnvironmentUpgradeFailureOnce(reason);
      }
      options.onUpgradeFailed?.(error, retryable);
    });
    return pending;
  };
  // §6.5 `pmrem=cpu`: the CPU prefilter is the lane's sole impl today — the
  // mode is echoed so the capture report can label it (toggle-delta reads it).
  const pmremMode: "cpu" | "auto" = readLightingKillSwitches().pmrem === "cpu" ? "cpu" : "auto";
  if (typeof request === "object" && "radiance" in request) {
    const probe = buildColorProbe(request.radiance);
    recordEnvironmentProbeOutcome(options.device, outcomeKey, "ready");
    return { probe, pending: null, resolution, pmremMode, ownsProbe: true };
  }
  if (request === "neutral") {
    // T0-25: `cache.neutral` is now the analytic constant floor (no main-thread
    // GGX prefilter); the baked `neutral` preset upgrades it through
    // `cache.acquire` so specular detail lands without the ~33M-iter pass. A
    // failed load degrades to the floor instead of an unhandled rejection.
    const pending = upgrade(cache.acquire({ preset: "neutral", tier }, undefined, options.signal));
    return { probe: cache.neutral(tier), pending, resolution, pmremMode };
  }
  const floor = cache.neutral(tier);
  if (typeof request === "object" && "debug" in request) {
    const pending = upgrade(cache.acquire({ url: "aura:axis-calibration", tier }, async () => {
      const texture = new Texture({ ...debugEnvironmentTexture(), format: "rgba32f", label: "axis calibration" });
      let probe: EnvironmentProbe | undefined;
      try {
        probe = resolveFactory().fromEquirect(texture, { faceSize: 128 });
        return probe;
      } finally {
        if (probe?.background !== texture) texture.dispose();
      }
    }, options.signal));
    return { probe: floor, pending, resolution, pmremMode };
  }
  if (typeof request === "object" && "capture" in request) {
    const req = options.captureRequest;
    if (!req) return { probe: floor, pending: null, resolution, pmremMode, fallback: true };
    if (isEnvironmentProbeFactoryPending(factory)) {
      options.onUpgradeFailed?.(new Error("ENVIRONMENT_PROBE_PENDING:fromScene"), true);
      return { probe: floor, pending: null, resolution, pmremMode, fallback: true };
    }
    let probe: EnvironmentProbe;
    try {
      probe = factory.fromScene(req, { faceSize: Math.max(128, req.resolution ?? 128) as 128 | 256 | 512 | 1024 });
    } catch (error) {
      if (!options.signal?.aborted) {
        recordEnvironmentProbeOutcome(options.device, outcomeKey, "failed");
        warnEnvironmentUpgradeFailureOnce(error instanceof Error ? error.message : String(error));
        options.onUpgradeFailed?.(error, false);
      }
      return { probe: floor, pending: null, resolution, pmremMode, fallback: true };
    }
    cache.release(floor);
    recordEnvironmentProbeOutcome(options.device, outcomeKey, "ready");
    return { probe, pending: null, resolution, pmremMode, ownsProbe: true };
  }
  if (typeof request === "object" && "prefiltered" in request) {
    // Borrowed from the caller: the scene binds it and never disposes it (it is not a cache entry, so the
    // compiled scene's release of it does nothing).
    const borrowed = prefilteredProbeEnvironments.get(request);
    if (!borrowed || borrowed.disposed) return { probe: floor, pending: null, resolution, pmremMode, fallback: true };
    cache.release(floor);
    recordEnvironmentProbeOutcome(options.device, outcomeKey, "ready");
    return { probe: borrowed.probe, pending: null, resolution, pmremMode };
  }
  if (typeof request === "object" && "hdri" in request) {
    const assets = environmentProbeAssets.get(request);
    if (!assets && !request.reflection && !options.request) {
      return { probe: floor, pending: upgrade(cache.acquire({ url: request.hdri, tier }, undefined, options.signal), request.hdri), resolution, pmremMode };
    }
    const source = assets?.illumination ?? request.hdri;
    const reflectionSource = assets?.reflection ?? request.reflection;
    const acquire = async (): Promise<EnvironmentProbe> => {
      if (isEnvironmentProbeFactoryPending(resolveFactory())) throw new Error("ENVIRONMENT_PROBE_PENDING:fromEquirect");
      let appPolicy: AssetRequestOptions;
      const prepare = (input: typeof source) => {
        const url = typeof input === "string" ? input : input.url;
        const format = typeof input === "string" ? undefined : input.format;
        const policy = mergeAssetRequestOptions({}, productionEnvironmentRequest(input, appPolicy));
        const exr = typeof input === "string" || !input.exr ? undefined : structuredClone(input.exr);
        return { url, format, policy, exr };
      };
      // Snapshot both sources before hashing: a caller may retain and mutate
      // its input while either asynchronous identity computation is pending.
      let prepared: ReturnType<typeof prepare>;
      let reflection: ReturnType<typeof prepare> | undefined;
      let sourceIdentity: Awaited<ReturnType<typeof requestIdentityDetails>>;
      let reflectionIdentity: Awaited<ReturnType<typeof requestIdentityDetails>> | undefined;
      try {
        appPolicy = mergeAssetRequestOptions({}, options.request);
        prepared = prepare(source);
        reflection = reflectionSource ? prepare(reflectionSource) : undefined;
        [sourceIdentity, reflectionIdentity] = await Promise.all([
          requestIdentityDetails(prepared.policy, prepared.url),
          reflection ? requestIdentityDetails(reflection.policy, reflection.url) : Promise.resolve(undefined)
        ]);
      } catch (error) {
        // Policy rejected before any fetch: fail the upgrade without a fallback probe.
        if (typeof error === "object" && error !== null) environmentRequestPolicyErrors.add(error);
        throw error;
      }
      if (options.signal?.aborted) throw options.signal.reason ?? new Error("Environment load aborted");
      const identity = JSON.stringify([sourceIdentity.key, prepared.format ?? "auto", prepared.exr, reflection?.exr, reflectionIdentity?.key ?? null, reflection?.format ?? null]);
      const key = {
        url: "typed-environment", tier,
        identity: { key: identity, reusable: sourceIdentity.reusable && (reflectionIdentity?.reusable ?? true) }
      };
      return cache.acquire(key, async (_key, signal) => {
        const build = async (input: typeof prepared): Promise<EnvironmentProbe> => {
          const bytes = await fetchAssetBytes(input.url, signal, undefined, input.policy);
          if (bytes.byteLength === 0) throw new Error("HDRI asset is empty");
          const image = await decodeProductionEnvironmentImage(bytes, input.format, input.exr);
          if (signal?.aborted) throw signal.reason ?? new Error("Environment load aborted");
          const texture = new Texture({ width: image.width, height: image.height, format: "rgba32f", data: image.data as Float32Array, label: "env-source" });
          try {
            const probe = resolveFactory().fromEquirect(texture, { faceSize: hdriProbeFaceSize(image.width, tier) });
            if (probe.background !== texture) texture.dispose();
            return probe;
          } catch (error) {
            texture.dispose();
            throw error;
          }
        };
        const illumination = await build(prepared);
        if (!reflection || (reflectionIdentity?.reusable && reflectionIdentity.key === sourceIdentity.key && reflection.format === prepared.format)) return illumination;
        try {
          const reflected = await build(reflection);
          let disposed = false;
          return {
            kind: "environment-probe",
            source: illumination.source,
            specularCube: reflected.specularCube,
            faceSize: reflected.faceSize,
            mipCount: reflected.mipCount,
            sh9: illumination.sh9,
            shTexture: illumination.shTexture,
            background: illumination.background,
            dispose() {
              if (disposed) return;
              disposed = true;
              try { illumination.dispose(); } finally { if (reflected !== illumination) reflected.dispose(); }
            }
          };
        } catch (error) {
          illumination.dispose();
          throw error;
        }
      }, options.signal);
    };
    return { probe: floor, pending: upgrade(acquire(), typeof source === "string" ? source : source.url), resolution, pmremMode };
  }
  if (typeof request === "object" && "preset" in request) {
    // The embedded presets (neutral, softbox) never fetch; any other preset degrades when its files are missing.
    const fallbackPreset = request.preset === "neutral" || request.preset === "softbox" ? undefined : request.preset;
    if (request.preset === "neutral" || !options.request) {
      return { probe: floor, pending: upgrade(cache.acquire({ preset: request.preset, tier }, undefined, options.signal), undefined, fallbackPreset), resolution, pmremMode };
    }
    const acquire = async (): Promise<EnvironmentProbe> => {
      const manifestUrl = `/aura-environments/${request.preset}.manifest.json`;
      const policy = mergeAssetRequestOptions({}, options.request);
      let identity: Awaited<ReturnType<typeof requestIdentityDetails>>;
      try {
        identity = await requestIdentityDetails(policy, manifestUrl);
      } catch (error) {
        // Policy rejected before any fetch: a caller error, not a missing preset, so no fallback probe.
        if (typeof error === "object" && error !== null) environmentRequestPolicyErrors.add(error);
        throw error;
      }
      if (options.signal?.aborted) throw options.signal.reason ?? new Error("Environment load aborted");
      const context = new LoadContext({ ...policy, baseUrl: "/aura-environments/", documentUrl: manifestUrl });
      const loader = defaultProbeLoader(resolveFactory, {
        fetchBytes: async (url, maxBytes, signal) => {
          const resourcePolicy = context.requestOptionsFor(url);
          const limit = maxBytes === undefined ? resourcePolicy.maxBytes : Math.min(maxBytes, resourcePolicy.maxBytes ?? maxBytes);
          return new Uint8Array(await fetchAssetBytes(url, signal, undefined, { ...resourcePolicy, ...(limit === undefined ? {} : { maxBytes: limit }) }));
        }
      });
      return cache.acquire({ preset: request.preset, tier, identity }, loader, options.signal);
    };
    return { probe: floor, pending: upgrade(acquire(), undefined, fallbackPreset), resolution, pmremMode };
  }
  // spaceBake and any future request kinds: neutral floor, no upgrade.
  return { probe: floor, pending: null, resolution, pmremMode };
}

/**
 * Registers the lane's two C-09 sources (idempotent):
 *  - `prd02.explicit` (400): an authored `environments.*`/`environment` node
 *    supplies the probe request; ambient stays additive.
 *  - `prd02.neutral-room` (0): no explicit source resolved → the
 *    code-generated RoomEnvironment probe, still additive-ambient.
 * The legacy category/ambient branches in createProductionRuntimeEnvironment
 * are untouched — they only run under the flag-off "legacy" source.
 */
export function registerPrd02EnvironmentSources(): void {
  if (prd02SourcesState.registered) return;
  prd02SourcesState.registered = true;
  registerEnvironmentSource({
    id: "prd02.explicit",
    owner: "prd02",
    flag: "A3D_QR_LIGHTING",
    priority: 400,
    resolve(snapshot) {
      const authored = groups.flatten(lightingNodes(snapshot)).find(
        (n): n is AuraEnvironmentNode => n.kind === "environment"
      ) as AuraEnvironmentNodeV2 | undefined;
      if (!authored) return undefined;
      // GU47 E-B: an `app.lighting.setEnvironment` swap lays its texture / background over the authored node.
      const node = runtimeEnvironmentNode(authored);
      // LIGHT-05: authored hemisphere lights contribute next to an environment too (they were dropped here before).
      const terms = prd02LightTerms(snapshot);
      const resolution = explicitEnvironmentResolution(node, terms.ambient);
      return resolution ? { ...resolution, hemisphere: terms.hemisphere } : undefined;
    }
  });
  registerEnvironmentSource({
    id: "prd02.neutral-room",
    owner: "prd02",
    flag: "A3D_QR_LIGHTING",
    priority: 0,
    resolve(snapshot) {
      // LIGHT-08: the hemisphere is the directional sky/ground pair, no longer a flat mean inside the ambient term.
      const terms = prd02LightTerms(snapshot);
      return {
        kind: "neutral-room",
        probe: "neutral",
        intensity: 1,
        diffuseIntensity: 1,
        specularIntensity: 1,
        rotation: 0,
        background: false,
        ambient: terms.ambient,
        hemisphere: terms.hemisphere
      };
    }
  });
}
