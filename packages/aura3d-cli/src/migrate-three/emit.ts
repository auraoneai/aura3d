/**
 * PRD-15 T6.1 — emitter for `aura3d migrate three`.
 *
 * Rewrites `from "three"` imports to the engine imports the emitted calls
 * need, replaces each mapped `new THREE.X(...)` with its factory call, and
 * inserts `// TODO(a3d-migrate)` comments above every unmapped construct so
 * the output fails noisily instead of silently producing wrong code.
 *
 * threejs-parity (lane L10):
 * - `mapping: "pending"` rows name a frozen/reserved target that is not yet
 *   public — the construct is left untouched with a `parityPending` comment.
 * - `emit: "comment"` rows report a mapping but emit a TODO comment instead
 *   of a call (the target is configuration, not a call site).
 * - `emit: "new"` rows emit `new Target(...)` for class targets.
 * - EMIT_ARGS emits real option objects for constructs whose args map
 *   honestly; anything else keeps the `map args (...)` TODO inline.
 * - Addon import specifiers with no named-export target are dropped into
 *   `a3d:` guidance comments (never rewritten into a broken named import).
 */

import { migrateBoxLines } from "./box-line.js";
import { migrateTuneGui } from "./gui.js";
import { migrateHdrTextureImports } from "./hdr-texture.js";
import { migrateImageViewer } from "./image-viewer.js";
import { migrateViewportShader } from "./viewport-shader.js";
import { migrateRawShader } from "./raw-shader.js";
import { migrateLiveTextures } from "./live-texture.js";
import { threeMappingFor, type ThreeMapping } from "./mappings.js";
import { matchingParen, parseThreeSource, type ThreeConstruct } from "./parse.js";
import { migrateSceneOptions } from "./scene-options.js";
import { migrateAppLifecycle } from "./app-lifecycle.js";
import { inspectMigrationSyntax, migrateWebGpuCapabilityImport, readLiteralOptions } from "./syntax.js";
import { migrateTypefaceImport } from "./typeface.js";
import { migrateTimers } from "./timer.js";

export interface MigrateRow {
  readonly construct: string;
  readonly line: number;
  readonly mapping: "exact" | "approximate" | "none" | "pending";
  readonly note: string;
}

export interface MigrateResult {
  readonly code: string;
  readonly rows: readonly MigrateRow[];
  readonly rewrittenConstructs: number;
}

const UNSAFE_BARE_NAME = /^(?:Error|Map|Set|Promise|RegExp|Date|Number|String|Boolean|Array|Object)$/;
const ENGINE_ROOT = "@aura3d/engine";

// ── Addon import specifiers ────────────────────────────────────────────────
// Each entry lists the bare addon path tail; both `three/addons/<tail>` and
// `three/examples/jsm/<tail>` match. `to` rewrites the specifier; `note`
// drops the import into an `a3d:` guidance comment.

type AddonImportAction =
  | { readonly kind: "rewrite"; readonly to: string }
  | { readonly kind: "comment"; readonly note: string }
  | { readonly kind: "excluded"; readonly note: string };

const CONTROLS_SUBPATH = "@aura3d/engine/controls";

const ADDON_IMPORT_ACTIONS: Readonly<Record<string, AddonImportAction>> = {
  // SC-02: controls classes are named exports of @aura3d/engine/controls.
  "controls/OrbitControls.js": { kind: "rewrite", to: CONTROLS_SUBPATH },
  "controls/MapControls.js": { kind: "rewrite", to: CONTROLS_SUBPATH },
  "controls/TrackballControls.js": { kind: "rewrite", to: CONTROLS_SUBPATH },
  "controls/ArcballControls.js": { kind: "rewrite", to: CONTROLS_SUBPATH },
  "controls/FlyControls.js": { kind: "rewrite", to: CONTROLS_SUBPATH },
  "controls/FirstPersonControls.js": { kind: "rewrite", to: CONTROLS_SUBPATH },
  "controls/PointerLockControls.js": { kind: "rewrite", to: CONTROLS_SUBPATH },
  "controls/DragControls.js": { kind: "rewrite", to: CONTROLS_SUBPATH },
  "controls/TransformControls.js": { kind: "rewrite", to: CONTROLS_SUBPATH },
  "loaders/GLTFLoader.js": { kind: "comment", note: "Admit the GLB with aura3d assets add, then use model(assets.<typedKey>); Aura does not provide a drop-in three.js loader." },
  "loaders/HDRLoader.js": { kind: "comment", note: "Use environments.hdri for lighting or texture.load for standalone texture sampling." },
  "loaders/RGBELoader.js": { kind: "comment", note: "Use environments.hdri for lighting or texture.load for standalone texture sampling." },
  "lines/Line2.js": { kind: "comment", note: "Use lines.fat for the ordered polyline." },
  "lines/webgpu/Line2.js": { kind: "comment", note: "Use lines.fat for the ordered polyline on WebGPU." },
  "lines/LineSegments2.js": { kind: "comment", note: "Use lines.segments with width for independent endpoint pairs." },
  "lines/webgpu/LineSegments2.js": { kind: "comment", note: "Use lines.segments with width for independent endpoint pairs on WebGPU." },
  "lines/LineGeometry.js": { kind: "comment", note: "Pass the positions and colors to lines.fat." },
  "lines/LineSegmentsGeometry.js": { kind: "comment", note: "Pass the endpoint pairs and colors to lines.segments." },
  "lines/LineMaterial.js": { kind: "comment", note: "Carry linewidth as width and preserve worldUnits and the dash settings." },
  "environments/RoomEnvironment.js": { kind: "comment", note: "RoomEnvironment maps to environments.neutral() (generated room probe)." },
  "postprocessing/EffectComposer.js": { kind: "comment", note: "no composer object: the scene renders through the v2 post graph — express passes as effects.* scene nodes or app.addPostPass for custom GLSL." },
  "postprocessing/RenderPass.js": { kind: "comment", note: "the base render pass is implicit — carry scene+camera into createAuraApp; no pass object is needed." },
  "postprocessing/UnrealBloomPass.js": { kind: "comment", note: "UnrealBloomPass constructs rewrite to effects.bloom() — drop the import." },
  "postprocessing/BloomPass.js": { kind: "comment", note: "BloomPass constructs rewrite to effects.bloom() — drop the import." },
  "postprocessing/SMAAPass.js": { kind: "comment", note: "Add the emitted effects.antiAlias({ mode: \"smaa\" }) node to the scene." },
  "postprocessing/FXAAPass.js": { kind: "comment", note: "Add the emitted effects.antiAlias({ mode: \"fxaa\" }) node to the scene instead of passing it to an EffectComposer." },
  "postprocessing/AfterimagePass.js": { kind: "comment", note: "Add the emitted effects.afterimage node to the scene instead of passing it to an EffectComposer." },
  "postprocessing/TAARenderPass.js": { kind: "comment", note: "TAARenderPass constructs rewrite to effects.antiAlias({ mode: \"taa\" }) — drop the import." },
  "postprocessing/SSAARenderPass.js": { kind: "comment", note: "SSAARenderPass constructs rewrite to effects.antiAlias({}) — MSAA is a framebuffer mode (createAuraApp antialias), not a post mode; drop the import." },
  "postprocessing/BokehPass.js": { kind: "comment", note: "BokehPass constructs rewrite to effects.depthOfField() — drop the import." },
  "postprocessing/SSAOPass.js": { kind: "comment", note: "SSAOPass constructs rewrite to effects.ambientOcclusion() — drop the import." },
  "postprocessing/SAOPass.js": { kind: "comment", note: "SAOPass constructs rewrite to effects.ambientOcclusion() — drop the import." },
  "postprocessing/GTAOPass.js": { kind: "comment", note: "GTAOPass constructs rewrite to effects.ambientOcclusion() — drop the import." },
  "postprocessing/SSRPass.js": { kind: "comment", note: "SSRPass constructs rewrite to effects.screenSpaceReflections() — drop the import." },
  "postprocessing/OutlinePass.js": { kind: "comment", note: "OutlinePass constructs rewrite to effects.outline() — drop the import." },
  "postprocessing/FilmPass.js": { kind: "comment", note: "FilmPass constructs rewrite to effects.filmGrain() — drop the import." },
  "postprocessing/LUTPass.js": { kind: "comment", note: "LUTPass constructs rewrite to effects.colorGrade({ lut }) — drop the import." },
  "postprocessing/OutputPass.js": { kind: "comment", note: "the output stage is built in — configure it via createAuraApp({ output }) / app.setOutput; no pass object is needed." },
  "postprocessing/ShaderPass.js": { kind: "comment", note: "a GLSL ShaderPass maps to app.addPostPass({ name, insertAt, fragment: { glsl } }) — real GPU path today; effects.shaderPass lands with lane L1 (SH-03)." },
  "csm/CSM.js": { kind: "comment", note: "CSM collapses into lights.directional({ shadow: { cascades } }) — CascadedShadowMaps is wired in ShadowOrchestration (AD-12)." },
  // AD-04 deliberate exclusions.
  "loaders/FBXLoader.js": { kind: "excluded", note: "FBX is excluded (AD-04): convert to GLB offline and load via model(assets.<key>)." },
  "loaders/MMDLoader.js": { kind: "excluded", note: "MMD is excluded (AD-04): convert to GLB offline." },
  "loaders/PLYLoader.js": { kind: "excluded", note: "PLY is excluded (AD-04): convert to GLB offline." },
  "loaders/STLLoader.js": { kind: "excluded", note: "STL is excluded (AD-04): convert to GLB offline." },
  "loaders/USDZLoader.js": { kind: "excluded", note: "USDZ is excluded (AD-04): convert to GLB offline." },
  "loaders/3MFLoader.js": { kind: "excluded", note: "3MF is excluded (AD-04): convert to GLB offline." },
  "loaders/VOXLoader.js": { kind: "excluded", note: "VOX is excluded (AD-04): convert to GLB offline." },
  "loaders/ColladaLoader.js": { kind: "excluded", note: "Collada is excluded (AD-04): convert to GLB offline." },
  "loaders/TDSLoader.js": { kind: "excluded", note: "3DS is excluded (AD-04): convert to GLB offline." },
  "loaders/AMFLoader.js": { kind: "excluded", note: "AMF is excluded (AD-04): convert to GLB offline." },
  "loaders/IFCLoader.js": { kind: "excluded", note: "IFC is excluded (AD-04): convert to GLB offline." },
  // AD-05 deliberate exclusions.
  "exporters/GLTFExporter.js": { kind: "excluded", note: "exporters are excluded (AD-05): bake offline with gltf-transform/three in a build step." },
  "exporters/OBJExporter.js": { kind: "excluded", note: "exporters are excluded (AD-05): bake offline." },
  "exporters/PLYExporter.js": { kind: "excluded", note: "exporters are excluded (AD-05): bake offline." },
  "exporters/STLExporter.js": { kind: "excluded", note: "exporters are excluded (AD-05): bake offline." },
  "exporters/USDZExporter.js": { kind: "excluded", note: "exporters are excluded (AD-05): bake offline." },
  "exporters/DRACOExporter.js": { kind: "excluded", note: "exporters are excluded (AD-05): bake offline." },
  "exporters/ColladaExporter.js": { kind: "excluded", note: "exporters are excluded (AD-05): bake offline." }
};

function addonActionFor(specifier: string): AddonImportAction | undefined {
  const tail = specifier.startsWith("three/addons/")
    ? specifier.slice("three/addons/".length)
    : specifier.startsWith("three/examples/jsm/")
      ? specifier.slice("three/examples/jsm/".length)
      : undefined;
  return tail === undefined ? undefined : ADDON_IMPORT_ACTIONS[tail];
}

// ── Honest argument emitters ───────────────────────────────────────────────
// When the source args map cleanly onto the target's options, emit real
// option objects. `null` falls back to the `map args` TODO inline comment.

interface EmitArgsResult {
  /** The emitted expression (full call/new text). */
  readonly call: string;
  /** Optional `a3d:` guidance comment appended after the call. */
  readonly comment?: string;
}

type EmitArgs = (args: string) => EmitArgsResult | null;

const NUM = /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i;

function splitArgs(args: string): string[] {
  // Top-level comma split — enough for numeric/simple literal arg lists.
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of args) {
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    if (ch === ")" || ch === "]" || ch === "}") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur.trim() !== "") out.push(cur);
  return out.map((s) => s.trim());
}

const numExpr = (raw: string): string | null => (NUM.test(raw) ? raw : null);

/** `2 * <expr>` folded to a literal when possible. */
const times2 = (expr: string): string => (NUM.test(expr) ? String(2 * Number(expr)) : `2 * (${expr})`);

/** `<a> / <b>` folded to a literal when both numeric. */
const div = (a: string, b: string): string =>
  NUM.test(a) && NUM.test(b) && Number(b) !== 0 ? String(Number(a) / Number(b)) : `(${a}) / (${b})`;

const hex = (raw: string): string | null => {
  // 0xRRGGBB → "#rrggbb"; "#rrggbb" / quoted strings pass through as strings.
  const m = /^0x([0-9a-fA-F]{1,8})$/.exec(raw.trim());
  if (m) return `"#${m[1].padStart(6, "0")}"`;
  if (/^["']#?[0-9a-zA-Z]+["']$/.test(raw.trim())) return raw.trim().replace(/^'|'$/g, '"');
  return null;
};

function specPairs(_construct: string, entries: readonly (readonly [string, string | undefined])[]): EmitArgsResult | null {
  const fields = entries.filter((e): e is [string, string] => e[1] !== undefined);
  if (fields.length === 0) return null;
  return { call: `{ ${fields.map(([k, v]) => `${k}: ${v}`).join(", ")} }` };
}

function mapColorArg(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  return hex(raw) ?? raw;
}

function mapPerspectiveCamera(args: string, target: string): EmitArgsResult | null {
  const a = splitArgs(args);
  const fov = a[0] !== undefined && a[0] !== "" ? a[0] : undefined;
  const near = a[2];
  const far = a[3];
  const spec = specPairs("PerspectiveCamera", [["fov", fov], ["near", near], ["far", far]]);
  if (!spec) return null;
  const aspect = a[1];
  return {
    call: `${target}(${spec.call})`,
    comment: aspect !== undefined && aspect !== "" ? `a3d: aspect ${aspect} — the renderer derives aspect from the viewport` : undefined
  };
}

function mapOrthographicCamera(args: string, target: string): EmitArgsResult | null {
  const a = splitArgs(args);
  const [left, right, top, bottom, near, far] = a;
  const sizeExpr = top !== undefined && bottom !== undefined ? div(`${top} - ${bottom}`, "2") : undefined;
  const spec = specPairs("OrthographicCamera", [["orthographicSize", sizeExpr], ["near", near], ["far", far]]);
  if (!spec) return null;
  return {
    call: `${target}(${spec.call})`,
    comment: left !== undefined && right !== undefined ? `a3d: left ${left}/right ${right} fold into the square frustum (orthographicSize); viewport aspect widens it` : undefined
  };
}

function mapGeometryArgs(construct: string, target: string): EmitArgs {
  return (args) => {
    const a = splitArgs(args);
    const n = (i: number) => a[i];
    switch (construct) {
      case "BoxGeometry": {
        if (a.length === 0) return { call: `${target}()` };
        const size = `[${n(0) ?? "1"}, ${n(1) ?? "1"}, ${n(2) ?? "1"}]`;
        const p = specPairs(construct, [["widthSegments", n(3)], ["heightSegments", n(4)], ["depthSegments", n(5)]]);
        return { call: `${target}({ size: ${size}${p ? `, params: ${p.call}` : ""} })` };
      }
      case "SphereGeometry": {
        const r = n(0);
        if (r === undefined) return { call: `${target}()` };
        const params: [string, string | undefined][] = [["widthSegments", n(1)], ["heightSegments", n(2)]];
        const p = specPairs(construct, params);
        return { call: `${target}({ size: ${times2(r)}${p ? `, params: ${p.call}` : ""} })` };
      }
      case "CylinderGeometry": {
        if (a.length === 0) return { call: `${target}()` };
        const [rT, rB, h] = a;
        if (rT === undefined || rB === undefined) return null;
        const xy = rB;
        const radiusTop = NUM.test(rT) && NUM.test(rB) ? String(Number(rT) / (2 * Number(rB))) : div(rT, `2 * (${rB})`);
        const p = specPairs(construct, [
          ["radiusTop", radiusTop],
          ["radialSegments", n(3)],
          ["heightSegments", n(4)],
          ["openEnded", n(5) === "true" ? "true" : n(5) === "false" ? "false" : undefined]
        ]);
        return { call: `${target}({ size: [${times2(xy)}, ${h ?? "1"}, ${times2(xy)}]${p ? `, params: ${p.call}` : ""} })` };
      }
      case "PlaneGeometry": {
        const [w, h] = a;
        const p = specPairs(construct, [["widthSegments", n(2)], ["heightSegments", n(3)]]);
        return {
          call: a.length === 0 ? `${target}()` :
            `${target}({ size: [${w ?? "1"}, 1, ${h ?? "1"}]${p ? `, params: ${p.call}` : ""} })`,
          comment: "a3d: three's PlaneGeometry faces +Z (XY); Aura's plane lies in XZ — rotate the node -90° about X for an XY wall"
        };
      }
      case "CapsuleGeometry": {
        const r = n(0);
        if (r === undefined) return { call: `${target}()` };
        const len = n(1) ?? "0";
        const p = specPairs(construct, [["capSegments", n(2)], ["radialSegments", n(3)]]);
        const height = NUM.test(len) && NUM.test(r) ? String(Number(len) + 2 * Number(r)) : `(${len}) + 2 * (${r})`;
        return { call: `${target}({ size: [${times2(r)}, ${height}, ${times2(r)}]${p ? `, params: ${p.call}` : ""} })` };
      }
      case "TorusGeometry": {
        const r = n(0);
        if (r === undefined) return { call: `${target}()` };
        const scale = `${r} / 0.43`;
        const p = specPairs(construct, [
          ["tube", n(1) !== undefined ? `${n(1)} / (${scale})` : undefined],
          ["tubularSegments", n(2)],
          ["radialSegments", n(3)]
        ]);
        return { call: `${target}({ size: ${scale}${p ? `, params: ${p.call}` : ""} })` };
      }
      default:
        return null;
    }
  };
}

const CLASSIC_MATERIAL_OPTIONS = new Set([
  "color", "map", "opacity", "transparent", "alphaMap", "alphaTest", "aoMap", "aoMapIntensity",
  "lightMap", "lightMapIntensity", "envMap", "reflectivity", "refractionRatio", "specularMap",
  "displacementMap", "displacementScale", "displacementBias", "vertexColors", "side", "shadowSide", "fog",
  "depthWrite", "depthTest", "colorWrite",
]);
const LIT_CLASSIC_MATERIAL_OPTIONS = new Set(["emissive", "emissiveIntensity", "emissiveMap", "normalMap", "bumpMap", "bumpScale"]);
const SIDE_CONSTANTS = { FrontSide: "front", BackSide: "back", DoubleSide: "double" };
const CLASSIC_OPTION_CONSTANTS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  side: SIDE_CONSTANTS,
  shadowSide: SIDE_CONSTANTS,
  combine: { MultiplyOperation: "multiply", MixOperation: "mix", AddOperation: "add" },
  normalMapType: { TangentSpaceNormalMap: "tangent", ObjectSpaceNormalMap: "object" },
};

function mapNormalMaterialArgs(args: string): EmitArgsResult | null {
  if (!args) return { call: "material.normal()" };
  const options = readLiteralOptions(args);
  if (!options) return null;
  const fields: string[] = [];
  const dropped: string[] = [];
  for (const option of options) {
    if (option.unsupported !== undefined) {
      dropped.push(option.unsupported);
      continue;
    }
    const { key, value } = option;
    const constant = /^THREE\.(FrontSide|BackSide|DoubleSide)$/.exec(value)?.[1] as keyof typeof SIDE_CONSTANTS | undefined;
    if (key === "side" && constant) fields.push(`side: "${SIDE_CONSTANTS[constant]}"`);
    else if (key === "depthWrite" || key === "colorWrite") fields.push(`${key}: ${value}`);
    else dropped.push(`${key}: ${value}`);
  }
  return {
    call: `material.normal(${fields.length ? `{ ${fields.join(", ")} }` : ""})`,
    comment: dropped.length ? `a3d: unmapped material keys — ${dropped.join("; ")}` : undefined,
  };
}

function mapClassicMaterialArgs(model: "basic" | "lambert" | "phong"): EmitArgs {
  const target = `material.${model}`;
  return (args) => {
    if (!args) return { call: `${target}()` };
    const options = readLiteralOptions(args);
    if (!options) return null;
    const fields: string[] = [];
    const dropped: string[] = [];
    for (const option of options) {
      if (option.unsupported !== undefined) {
        dropped.push(option.unsupported);
        continue;
      }
      const { key, value } = option;
      if (key === "color" || (key === "emissive" && model !== "basic") || (key === "specular" && model === "phong")) {
        const mapped = hex(value) ?? (/^\d+$/.test(value) && Number(value) <= 0xffffff ? hex(`0x${Number(value).toString(16)}`) : null);
        if (mapped) fields.push(`${key}: ${mapped}`);
        else dropped.push(`${key}: ${value}`);
      } else if (key === "side" || key === "shadowSide" || key === "combine" || (key === "normalMapType" && model !== "basic")) {
        const constant = /^THREE\.([A-Za-z]+)$/.exec(value)?.[1];
        const mapped = constant && CLASSIC_OPTION_CONSTANTS[key]?.[constant];
        if (mapped) fields.push(`${key}: "${mapped}"`);
        else dropped.push(`${key}: ${value}`);
      } else if (CLASSIC_MATERIAL_OPTIONS.has(key) || (model !== "basic" && LIT_CLASSIC_MATERIAL_OPTIONS.has(key)) ||
          (model === "phong" && key === "shininess")) {
        fields.push(`${key}: ${value}`);
      } else dropped.push(`${key}: ${value}`);
    }
    return {
      call: `${target}(${fields.length ? `{ ${fields.join(", ")} }` : ""})`,
      comment: dropped.length ? `a3d: unmapped material keys — ${dropped.join("; ")}` : undefined,
    };
  };
}

function mapStandardMaterialArgs(target: string): EmitArgs {
  return (args) => {
    const trimmed = args.trim();
    if (trimmed === "") return { call: `${target}()` };
    if (!trimmed.startsWith("{")) {
      const color = hex(trimmed);
      if (color) {
        return { call: `${target}({ color: ${color} })` };
      }
      return null;
    }
    const body = trimmed.slice(1, trimmed.lastIndexOf("}") >= 0 ? trimmed.lastIndexOf("}") : trimmed.length).trim();
    if (body === "") {
      return { call: `${target}({})` };
    }
    const fields: string[] = [];
    const dropped: string[] = [];
    const passthrough = new Set(["roughness", "metalness", "metallic", "opacity", "transparent", "emissiveIntensity", "envMapIntensity", "clearcoat", "clearcoatRoughness", "transmission", "ior", "sheen", "flatShading", "side", "alphaTest", "fog"]);
    for (const part of splitArgs(body)) {
      const colon = part.indexOf(":");
      if (colon < 0) {
        dropped.push(part);
        continue;
      }
      const key = part.slice(0, colon).trim().replace(/^["']|["']$/g, "");
      const value = part.slice(colon + 1).trim();
      if (key === "color" || key === "emissive" || key === "specularColor" || key === "sheenColor") {
        const mapped = hex(value);
        if (mapped) fields.push(`${key}: ${mapped}`);
        else dropped.push(`${key}: ${value}`);
      } else if (key === "metalness") {
        fields.push(`metallic: ${value}`);
      } else if (passthrough.has(key)) {
        fields.push(`${key}: ${value}`);
      } else {
        dropped.push(`${key}: ${value}`);
      }
    }
    if (fields.length === 0) return null;
    return {
      call: `${target}({ ${fields.join(", ")} })`,
      comment: dropped.length > 0 ? `a3d: unmapped material keys — ${dropped.join("; ")}` : undefined
    };
  };
}

function mapLightArgs(construct: string, target: string): EmitArgs {
  return (args) => {
    const a = splitArgs(args);
    switch (construct) {
      case "DirectionalLight":
      case "AmbientLight": {
        const spec = specPairs(construct, [["color", mapColorArg(a[0])], ["intensity", a[1]]]);
        return spec ? { call: `${target}(${spec.call})` } : { call: `${target}()` };
      }
      case "PointLight": {
        const spec = specPairs(construct, [["color", mapColorArg(a[0])], ["intensity", a[1]], ["distance", a[2]], ["decay", a[3]]]);
        return spec ? { call: `${target}(${spec.call})` } : { call: `${target}()` };
      }
      case "SpotLight": {
        const spec = specPairs(construct, [["color", mapColorArg(a[0])], ["intensity", a[1]], ["distance", a[2]], ["angle", a[3]], ["penumbra", a[4]], ["decay", a[5]]]);
        return spec ? { call: `${target}(${spec.call})` } : { call: `${target}()` };
      }
      case "HemisphereLight": {
        const spec = specPairs(construct, [["skyColor", mapColorArg(a[0]) ?? '"#ffffff"'], ["groundColor", mapColorArg(a[1]) ?? '"#ffffff"'], ["intensity", a[2]]]);
        return { call: `${target}(${spec?.call})` };
      }
      default:
        return null;
    }
  };
}

function mapPostPassArgs(construct: string, target: string): EmitArgs {
  return (args) => {
    const a = splitArgs(args);
    switch (construct) {
      case "UnrealBloomPass": {
        const spec = specPairs(construct, [["intensity", a[1]], ["radius", a[2]], ["threshold", a[3]]]);
        return {
          call: `${target}(${spec?.call ?? "{}"})`,
          comment: "a3d: the resolution arg is dropped — the post graph sizes passes to the render target"
        };
      }
      case "SMAAPass":
      case "FXAAPass":
        return {
          call: `${target}({ mode: "${construct === "FXAAPass" ? "fxaa" : "smaa"}" })`,
          comment: "a3d: add this node to the scene and verify rendered edges against the source"
        };
      case "TAARenderPass":
        return { call: `${target}({ mode: "taa" })` };
      case "AfterimagePass":
        return {
          call: `${target}({ decay: ${!a[0] || a[0] === "undefined" ? "0.96" : a[0]} })`,
          comment: "a3d: add this node to the scene; port enable and damp controls separately"
        };
      case "SSAARenderPass":
        return {
          call: `${target}({})`,
          comment: `a3d: supersampling is not a post mode — MSAA lives at the framebuffer (createAuraApp antialias: "msaa" | "msaa-plus-high-dpi"); post modes are fxaa/taa`
        };
      case "SSAOPass":
      case "SAOPass":
      case "GTAOPass":
        // three args are (scene, camera, w, h[, params]) — none map to AO
        // options; the post graph binds scene/camera and sizes passes itself.
        return {
          call: `${target}({})`,
          comment: "a3d: the (scene, camera, size) args are dropped — the post graph owns them; tune effects.ambientOcclusion intensity/radius"
        };
      case "Fog":
      case "FogExp2": {
        const withDefault = (arg: string | undefined, fallback: string): string =>
          arg === undefined || arg === "undefined" ? fallback : arg;
        const color = withDefault(mapColorArg(a[0]), '"#ffffff"');
        const spec = construct === "Fog"
          ? `{ mode: "linear", color: ${color}, near: ${withDefault(a[1], "1")}, far: ${withDefault(a[2], "1000")} }`
          : `{ mode: "exp2", color: ${color}, density: ${withDefault(a[1], "0.00025")} }`;
        return {
          call: `${target}(${spec})`,
          comment: "a3d: add the fog node with scene.add(...); replace any scene.fog assignment and enable A3D_QR_VFX_FOG if disabled"
        };
      }
      case "InstancedMesh": {
        const count = a[2];
        const geoMatch = a[0]?.match(/\b(Box|Sphere|Plane|Cylinder|Capsule|Torus)Geometry\b/);
        const kind = geoMatch ? geoMatch[1]!.toLowerCase() : "box";
        return {
          call: `instances.${kind}({ transforms: [] })`,
          comment: `a3d: ${count ?? "?"} instances — transforms/instanceColors populate the arrays from the update loop; ${geoMatch ? "factory inferred from the geometry arg" : "geometry is a variable — pick the instances.* factory matching it"}; the setMatrixAt/setColorAt handle ships as instances.mesh (SG-01)`
        };
      }
      case "BokehPass": {
        // BokehPass(scene, camera, { focus, aperture, maxblur }) — rename
        // maxblur→maxBlur and drop the scene/camera args (the pass binds to
        // the post graph's scene).
        const params = a[2];
        if (params === undefined) return { call: `${target}()` };
        const body = params.trim().replace(/^\{/, "").replace(/\}$/, "");
        const fields = splitArgs(body)
          .map((part) => {
            const colon = part.indexOf(":");
            if (colon < 0) return undefined;
            const key = part.slice(0, colon).trim().replace(/^["']|["']$/g, "");
            const value = part.slice(colon + 1).trim();
            const renamed = key === "maxblur" ? "maxBlur" : key;
            return `${renamed}: ${value}`;
          })
          .filter((f): f is string => f !== undefined);
        return {
          call: `${target}({ ${fields.join(", ")} })`,
          comment: "a3d: focus is a linear-distance fraction in the DOF spec, not a physical f-stop — retune aperture"
        };
      }
      case "OrbitControls":
        return {
          call: `${target}({})`,
          comment: "a3d: target/damping map to camera.orbit options; per-frame input comes from the runtime, not DOM listeners"
        };
      default:
        return null;
    }
  };
}

function controlsCtor(name: string, args: string): EmitArgsResult | null {
  const a = splitArgs(args);
  const camera = a[0]?.trim();
  const dropped = a.slice(1).filter((part) => part.trim() !== "");
  return {
    call: camera ? `new ${name}(${camera})` : `new ${name}()`,
    comment: `a3d: ctor is (cameraLike?, options) — ${dropped.length > 0 ? `dropped args (${dropped.join(", ")}) — ` : ""}dom wiring goes through options`
  };
}

// ── Mutable math classes vs option-field primitives ───────────────────────────
// `@aura3d/math/three` Color/Euler/Vector3 are classes, but Aura3D option fields take "#rrggbb" strings and
// [x, y, z] tuples. The class is right at a standalone site (`const c = new THREE.Color(...); c.setHex(...)`);
// the primitive is right where the value is consumed as an option.

/** Constructs whose emitted form lives in `@aura3d/math/three`; they take the classes as arguments. */
const MATH_THREE_CONSTRUCTS: ReadonlySet<string> = new Set([
  "Vector2", "Vector3", "Vector4", "Quaternion", "Euler", "Matrix3", "Matrix4", "Box3", "Sphere", "Plane", "Ray", "Frustum", "Color", "Triangle"
]);
const PRIMITIVE_CLASS_OPEN = /\bnew\s+(?:THREE\.)?(Color|Euler|Vector3)\s*\(/;

function colorPrimitive(args: string): string {
  const trimmed = args.trim();
  if (trimmed === "") return '"#ffffff"';
  const literal = hex(trimmed);
  if (literal) return literal;
  // Non-literal (a variable, an r/g/b triple, an HSL string): let the class do the conversion.
  return `\`#\${new Color(${trimmed}).getHexString()}\``;
}

function eulerPrimitive(args: string): string {
  const parts = splitArgs(args);
  const order = parts.length > 3 ? parts[3] : undefined;
  const xyz = `[${[0, 1, 2].map((i) => parts[i] ?? "0").join(", ")}]`;
  if (order === undefined || /^['"]XYZ['"]$/.test(order)) return xyz;
  return `${xyz} /* a3d: Euler order ${order} dropped — node rotation is XYZ; compose a quaternion for other orders */`;
}

function vector3Primitive(args: string): string {
  const parts = splitArgs(args);
  return `[${[0, 1, 2].map((i) => parts[i] ?? "0").join(", ")}]`;
}

function primitiveFor(name: string, args: string): string {
  if (name === "Color") return colorPrimitive(args);
  if (name === "Euler") return eulerPrimitive(args);
  return vector3Primitive(args);
}

/** Rewrites every `new (THREE.)Color/Euler/Vector3(...)` in `text` to its option-field primitive, innermost first. */
function inlineMathPrimitives(text: string): string {
  const m = PRIMITIVE_CLASS_OPEN.exec(text);
  if (!m) return text;
  const open = m.index + m[0].length - 1;
  const close = matchingParen(text, open);
  if (close < 0) return text;
  const inner = inlineMathPrimitives(text.slice(open + 1, close));
  return text.slice(0, m.index) + primitiveFor(m[1] ?? "", inner) + inlineMathPrimitives(text.slice(close + 1));
}

/** A block comment may not contain another one: drop complete nested comments, break any stray terminator. */
function commentSafe(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\*\//g, "* /").replace(/\s{2,}/g, " ").trim();
}

// Option sites that are visible without the surrounding construct: `scene.background = new THREE.Color(...)` and
// object-literal keys. `const color = new THREE.Color(...)` has neither a leading `.` nor a `:` after the name,
// so a variable keeps the class.
const PRIMITIVE_CONTEXT_KEYS: Readonly<Record<string, { readonly assign: string; readonly key: string }>> = {
  Color: { assign: "background|color|emissive|specular|sheenColor|groundColor", key: "background|color|emissive|specularColor|sheenColor|groundColor" },
  Vector3: { assign: "(?!)", key: "position|scale|target|direction|center|size|offset" },
  Euler: { assign: "(?!)", key: "rotation|euler" }
};

function primitiveOptionContexts(source: string, construct: string, needle: string): string[] {
  const keys = PRIMITIVE_CONTEXT_KEYS[construct];
  if (!keys) return [];
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:\\.(?:${keys.assign})\\s*=(?!=)|\\b(?:${keys.key})\\s*:)\\s*${escaped}`, "g");
  return [...source.matchAll(re)]
    .filter((m) => !/^\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*(?:\.|\?\.|\[|\()/.test(source.slice(m.index + m[0].length)))
    .map((m) => m[0]);
}

const EMIT_ARGS: Readonly<Record<string, EmitArgs>> = {
  PerspectiveCamera: (args) => mapPerspectiveCamera(args, "camera.perspective"),
  OrthographicCamera: (args) => mapOrthographicCamera(args, "camera.orthographic"),
  BoxGeometry: mapGeometryArgs("BoxGeometry", "primitives.box"),
  SphereGeometry: mapGeometryArgs("SphereGeometry", "primitives.sphere"),
  CylinderGeometry: mapGeometryArgs("CylinderGeometry", "primitives.cylinder"),
  PlaneGeometry: mapGeometryArgs("PlaneGeometry", "primitives.plane"),
  CapsuleGeometry: mapGeometryArgs("CapsuleGeometry", "primitives.capsule"),
  TorusGeometry: mapGeometryArgs("TorusGeometry", "primitives.torus"),
  MeshStandardMaterial: mapStandardMaterialArgs("material.pbr"),
  MeshLambertMaterial: mapClassicMaterialArgs("lambert"),
  MeshPhongMaterial: mapClassicMaterialArgs("phong"),
  MeshBasicMaterial: mapClassicMaterialArgs("basic"),
  MeshNormalMaterial: mapNormalMaterialArgs,
  DirectionalLight: mapLightArgs("DirectionalLight", "lights.directional"),
  PointLight: mapLightArgs("PointLight", "lights.point"),
  SpotLight: mapLightArgs("SpotLight", "lights.spot"),
  AmbientLight: mapLightArgs("AmbientLight", "lights.ambient"),
  HemisphereLight: mapLightArgs("HemisphereLight", "lights.hemisphere"),
  UnrealBloomPass: mapPostPassArgs("UnrealBloomPass", "effects.bloom"),
  SMAAPass: mapPostPassArgs("SMAAPass", "effects.antiAlias"),
  FXAAPass: mapPostPassArgs("FXAAPass", "effects.antiAlias"),
  AfterimagePass: mapPostPassArgs("AfterimagePass", "effects.afterimage"),
  TAARenderPass: mapPostPassArgs("TAARenderPass", "effects.antiAlias"),
  SSAARenderPass: mapPostPassArgs("SSAARenderPass", "effects.antiAlias"),
  SSAOPass: mapPostPassArgs("SSAOPass", "effects.ambientOcclusion"),
  SAOPass: mapPostPassArgs("SAOPass", "effects.ambientOcclusion"),
  GTAOPass: mapPostPassArgs("GTAOPass", "effects.ambientOcclusion"),
  BokehPass: mapPostPassArgs("BokehPass", "effects.depthOfField"),
  Fog: mapPostPassArgs("Fog", "effects.fog"),
  FogExp2: mapPostPassArgs("FogExp2", "effects.fog"),
  InstancedMesh: mapPostPassArgs("InstancedMesh", "instances.box"),
  OrbitControls: mapPostPassArgs("OrbitControls", "camera.orbit"),
  Scene: (args) => (args.trim() === "" ? { call: "scene()" } : null),
  Group: (args) => (args.trim() === "" ? { call: "group()" } : null),
  RoomEnvironment: () => ({ call: "environments.neutral()" }),
  // The math classes below come from `@aura3d/math/three`: mutable, three-compatible, same constructor arguments,
  // so the source arguments pass through verbatim at standalone sites (`const c = new THREE.Color(...)`).
  // Color, Euler and Vector3 are classes now, but Aura3D option fields (scene.background, light and fog colour,
  // node position/rotation) take a hex string or a tuple. Where the codemod can see an option site (an argument of a
  // construct it rewrites, or `.background =` / `color:` style keys) it emits the primitive instead; see
  // `inlineMathPrimitives` and `primitiveOptionContexts`. Any other site keeps the class and says how to cross over.
  Color: (args) => ({ call: `new Color(${args})`, comment: "a3d: mutable Color class; Aura3D options take a hex string, pass `#${c.getHexString()}`" }),
  Euler: (args) => ({ call: `new Euler(${args})`, comment: "a3d: mutable Euler class; node rotation takes [x, y, z], pass [e.x, e.y, e.z]" }),
  Vector2: (args) => ({ call: `new Vector2(${args})` }),
  Vector3: (args) => ({ call: `new Vector3(${args})`, comment: "a3d: mutable Vector3 class; node specs take [x, y, z], pass v.toArray()" }),
  Triangle: (args) => ({ call: `new Triangle(${args})` }),
  Vector4: (args) => ({ call: `new Vector4(${args})` }),
  Quaternion: (args) => ({ call: `new Quaternion(${args})`, comment: args.trim() === "" ? undefined : undefined }),
  Matrix3: (args) => ({ call: `new Matrix3(${args})` }),
  Matrix4: (args) => ({ call: `new Matrix4(${args})` }),
  Box3: (args) => ({ call: `new Box3(${args})` }),
  Sphere: (args) => ({ call: `new Sphere(${args})` }),
  Plane: (args) => ({ call: `new Plane(${args})` }),
  Ray: (args) => ({ call: `new Ray(${args})` }),
  Frustum: (args) => ({ call: `new Frustum(${args})` }),
  // Aura controls ctors are `(cameraLike?, options)` or `(options)` — three's
  // `(camera, domElement)` arg pair does not pass through. Keep the first arg
  // (the camera-like) and drop the rest with a comment, or emit the bare
  // options object for options-only ctors.
  MapControls: (args) => controlsCtor("MapControls", args),
  TrackballControls: (args) => controlsCtor("TrackballControls", args),
  ArcballControls: (args) => controlsCtor("ArcballControls", args),
  FlyControls: (args) => controlsCtor("FlyControls", args),
  FirstPersonControls: (args) => controlsCtor("FirstPersonControls", args),
  PointerLockControls: (args) => controlsCtor("PointerLockControls", args),
  DragControls: () => ({ call: "new DragControls({})", comment: "a3d: ctor takes DragControlsOptions, not (objects, camera, dom) — deprecated in @aura3d/engine/controls; prefer InteractionControls/picking" }),
  TransformControls: () => ({ call: "new TransformControls({})", comment: "a3d: ctor takes TransformControlsOptions, not (camera, dom) — the gizmo attaches to Aura objects" }),
  AudioListener: () => ({ call: "new AudioListener()", comment: "a3d: AudioListener.setTransform writes the pose into ctx.listener when a context is bound; listenerSync is the per-frame driver" })
};

const THREE_NAMED_AUDIO_IMPORT = /import\s*\{[^}]*\bAudio\b[^}]*\}\s*from\s*["']three(?:\/[^"']*)?["']/;
const STANDARD_VERTEX_ATTRIBUTES: ReadonlySet<string> = new Set(["position", "normal", "uv", "color"]);
// Mirrors RootGeometry.assertCustomAttributeName (checked against it in tests/unit/aura3d-cli/migrate-three.test.ts),
// plus three's own non-standard-but-built-in names the engine does not carry as custom attributes.
const RESERVED_CUSTOM_ATTRIBUTE_NAMES: ReadonlySet<string> = new Set([
  "position", "positions", "normal", "normals", "uv", "uv0", "uvs", "uv1", "uv2", "uv3", "color", "colors", "tangent", "tangents",
  "joints", "weights", "joints1", "weights1", "skinIndex", "skinWeight", "lineStart", "lineEnd", "lineCorner", "lineDistance", "index",
  "instanceMatrix", "instanceColor"
]);

/** Why a three attribute name cannot become an engine custom attribute, or undefined when it can. */
export function customAttributeBlocker(name: string): string | undefined {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return "is not a GLSL identifier";
  if (name.startsWith("gl_") || name.includes("__")) return "is reserved by GLSL (gl_ prefix or double underscore)";
  if (name.startsWith("a_") || name.startsWith("u_")) return "uses a prefix reserved for engine attributes/uniforms (a_, u_)";
  if (RESERVED_CUSTOM_ATTRIBUTE_NAMES.has(name)) return "collides with a built-in vertex semantic the engine does not carry as a custom attribute";
  return undefined;
}

const CUSTOM_ATTRIBUTE_CALL = /\.setAttribute\(\s*(["'])([A-Za-z0-9_]+)\1\s*,\s*(?![\s"'`\d])/g;

export function emitMigratedSource(source: string): MigrateResult {
  const lifecycle = migrateAppLifecycle(source);
  if (lifecycle) source = lifecycle.source;
  const imageViewer = migrateImageViewer(source);
  if (imageViewer) source = imageViewer.source;
  const viewportShader = migrateViewportShader(source);
  if (viewportShader) source = viewportShader.source;
  const rawShader = migrateRawShader(source);
  if (rawShader) source = rawShader.source;
  const webGpu = migrateWebGpuCapabilityImport(source);
  if (webGpu) source = webGpu.source;
  const typeface = migrateTypefaceImport(source);
  if (typeface) source = typeface.source;
  const timers = migrateTimers(source);
  if (timers) source = timers.source;
  const liveTextures = migrateLiveTextures(source);
  if (liveTextures) source = liveTextures.source;
  const boxLines = migrateBoxLines(source);
  if (boxLines) source = boxLines.source;
  const sceneOptions = migrateSceneOptions(source);
  if (sceneOptions) source = sceneOptions.source;
  const hdrTextures = migrateHdrTextureImports(source);
  if (hdrTextures) source = hdrTextures.source;
  const gui = migrateTuneGui(source);
  if (gui) source = gui.source;
  const constructs = parseThreeSource(source);
  const { bindings, identifiers, rendererCalls } = inspectMigrationSyntax(source);
  const rows: MigrateRow[] = [...(lifecycle?.rows ?? []), ...(imageViewer?.rows ?? []), ...(viewportShader?.rows ?? []), ...(rawShader?.rows ?? []), ...(typeface?.rows ?? []), ...(timers?.rows ?? []), ...(liveTextures?.rows ?? []),
    ...(boxLines?.rows ?? []), ...(sceneOptions?.rows ?? []), ...(hdrTextures?.rows ?? []), ...(gui?.rows ?? [])];
  if (webGpu) rows.push({
    construct: `import "${webGpu.specifier}"`, line: webGpu.line, mapping: "approximate",
    note: "Uses the public renderer adapter probe and accessibility-aware WebGPU fallback message.",
  });
  const neededImports = new Map<string, Map<string, string>>();
  const comments = new Map<number, string[]>();
  const rewrites: { readonly match: string; readonly replacement: string }[] = [];
  const inlineComments: string[] = [];
  let commentMarker = "/*a3d-inline:";
  while (source.includes(commentMarker)) commentMarker += "_";
  const protectComment = (comment: string): string => `${commentMarker}${inlineComments.push(comment) - 1}*/`;
  const requireImport = (mapping: ThreeMapping): string | undefined => {
    if (!mapping.engineImport) return;
    const name = mapping.engineImport;
    const from = mapping.engineImportFrom ?? ENGINE_ROOT;
    const names = neededImports.get(from) ?? new Map<string, string>();
    const existing = names.get(name);
    if (existing) return existing;
    let local = name;
    if (bindings.has(local)) {
      const base = `a3d_${name}`;
      local = base;
      for (let i = 2; identifiers.has(local); i++) local = `${base}${i}`;
    }
    bindings.add(local);
    identifiers.add(local);
    names.set(name, local);
    neededImports.set(from, names);
    return local;
  };
  let rewritten = rows.length;

  for (const c of constructs) {
    if (c.construct === "import") continue; // handled at the end
    if (c.specifier === "bare" && UNSAFE_BARE_NAME.test(c.construct)) continue;
    // `new Audio(src)` is the browser's HTMLAudioElement unless three's Audio was imported by name.
    if (c.specifier === "bare" && c.construct === "Audio" && !THREE_NAMED_AUDIO_IMPORT.test(source)) continue;
    const mapping = threeMappingFor(c.construct);
    if (c.specifier === "bare" && !mapping) continue; // not a THREE name — don't report local ctors

    const row = rowFor(c, mapping);
    rows.push(row);

    const isMapped = mapping && (mapping.mapping === "exact" || mapping.mapping === "approximate");
    if (isMapped && mapping.emit !== "comment") {
      rewritten++;
      const local = requireImport(mapping);
      if (c.construct.endsWith(".load")) {
        // loader `.load(` calls get a guidance comment, not a rewrite (the
        // model() call needs a typed asset key the codemod cannot invent).
        // Mapped, so `a3d:` — `TODO(a3d-migrate)` is reserved for no-coverage.
        pushComment(comments, c.line, `// a3d: ${c.construct} → ${mapping.target} — ${mapping.note}`);
      } else {
        const replacement = emitCall(mapping, c, local, protectComment);
        const needle = `new THREE.${c.construct}(${c.rawArgs ?? c.args})`;
        const needleBare = `new ${c.construct}(${c.rawArgs ?? c.args})`;
        const used = source.includes(needle) ? needle : source.includes(needleBare) ? needleBare : undefined;
        if (used) {
          // An option site the codemod can see (`.background =`, `color:` ...) takes the primitive, not the class.
          if (PRIMITIVE_CONTEXT_KEYS[c.construct]) {
            const primitive = primitiveFor(c.construct, inlineMathPrimitives(c.args));
            for (const site of primitiveOptionContexts(source, c.construct, used)) {
              rewrites.push({ match: site, replacement: site.slice(0, site.length - used.length) + primitive });
            }
          }
          rewrites.push({ match: used, replacement });
        }
      }
    } else if (isMapped && mapping.emit === "comment") {
      // Config-shaped targets (output, environments.capture, app.addPostPass):
      // the row reports the mapping; the code gets a guidance comment, not a
      // fake call. `a3d:` — the construct IS covered, it just needs
      // restructuring the codemod can't automate.
      rewritten++;
      requireImport(mapping);
      pushComment(comments, c.line, `// a3d: ${c.construct} → ${mapping.target} — ${mapping.note}`);
    } else if (mapping && mapping.mapping === "pending") {
      // Reserved but not yet public — name the planned API and owning lane.
      pushComment(comments, c.line, `// TODO(a3d-migrate): parityPending ${c.construct} → ${mapping.target} — ${mapping.note}`);
    } else if (mapping) {
      // Deliberate `none` row (excluded / no equivalent on the public
      // surface) — a statement, not a missing mapping.
      pushComment(comments, c.line, `// a3d: ${c.construct} — ${mapping.note}`);
    } else {
      pushComment(comments, c.line, `// TODO(a3d-migrate): no mapping for ${c.construct} — ${row.note}`);
    }
  }

  // Standard attributes (position/normal/uv/color) are fields of geometry.dynamic;
  // any other name is a custom per-vertex attribute (R-23), carried by
  // geometry.dynamic({ attributes }) and read by name in material.custom GLSL.
  // Gated on a BufferAttribute-family construct plus a non-string second
  // argument so DOM `el.setAttribute("id", "x")` calls in the same file are not
  // flagged.
  if (constructs.some((x) => /BufferAttribute$/.test(x.construct))) {
    source.split("\n").forEach((text, index) => {
      for (const m of text.matchAll(CUSTOM_ATTRIBUTE_CALL)) {
        const name = m[2] ?? "";
        if (STANDARD_VERTEX_ATTRIBUTES.has(name)) continue;
        const blocker = customAttributeBlocker(name);
        if (blocker) {
          const blockedNote = `vertex attribute "${name}" has no public Aura3D equivalent — the name ${blocker}; rename it, or drop the per-vertex data`;
          pushComment(comments, index + 1, `// TODO(a3d-migrate): ${blockedNote}`);
          rows.push({ construct: `setAttribute("${name}")`, line: index + 1, mapping: "none", note: blockedNote });
          continue;
        }
        const note = `custom vertex attribute "${name}" → geometry.dynamic({ attributes: { ${name}: { itemSize, data } } }) (R-23, max 11 per geometry, GLSL-identifier names); declare it in the material.custom vertex stage as \`in <float|vec2|vec3|vec4> ${name};\` (GLSL1 \`attribute\` is accepted, but \`varying\`/\`texture2D\`/\`gl_FragColor\` must still be ported to #version 300 es); per-frame writes go through handle.updateAttribute("${name}", { array, offset }); for a THREE.Points object add topology: "points" and set gl_PointSize in the vertex shader`;
        pushComment(comments, index + 1, `// a3d: ${note}`);
        rows.push({ construct: `setAttribute("${name}")`, line: index + 1, mapping: "approximate", note });
      }
    });
  }

  // Rewrites that span several lines (a multi-line `new THREE.Vector3(\n…)`
  // collapsing to one line) move every later line; comments are keyed by the
  // original line, so map them before splicing.
  let toEmittedLine = emittedLineMap(source, rewrites);
  let code = source;
  // Longest-match first so an outer construct (`new UnrealBloomPass(new
  // THREE.Vector2(...), …)`) rewrites before the nested `new THREE.Vector2`
  // inside its args can mangle the needle.
  for (const { match, replacement } of [...rewrites].sort((a, b) => b.match.length - a.match.length)) {
    code = code.replaceAll(match, () => replacement);
  }

  // Color/Euler/Vector3 only need their `@aura3d/math/three` import where the class form survived; a file whose
  // every use became an option primitive must not import an unused name.
  const mathThreeImports = neededImports.get("@aura3d/math/three");
  if (mathThreeImports) {
    for (const name of ["Color", "Euler", "Vector3"]) {
      const local = mathThreeImports.get(name);
      if (local && !new RegExp(`\\bnew\\s+${local}\\s*\\(`).test(code)) mathThreeImports.delete(name);
    }
    if (mathThreeImports.size === 0) neededImports.delete("@aura3d/math/three");
  }

  for (const { construct, method, line } of rendererCalls) {
    const note = RENDERER_ACTIONS[method]!;
    rows.push({ construct, line, mapping: "approximate", note });
    pushComment(comments, line, `// a3d: ${construct} — ${note}`);
  }
  inlineComments.forEach((comment, index) => {
    code = code.replaceAll(`${commentMarker}${index}*/`, () => comment);
  });

  // rewrite three imports
  const importGroups = [...neededImports.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([from, names]) => {
    const specifiers = [...names].sort(([a], [b]) => a.localeCompare(b))
      .map(([name, local]) => name === local ? name : `${name} as ${local}`);
    return `import { ${specifiers.join(", ")} } from "${from}";`;
  });
  const hasThreeImportStatement = constructs.some((x) => x.construct === "import" && (x.specifier === "three" || x.specifier === "three/src/three.module.js" || x.specifier === "three/webgpu"));
  // No `from "three"` statement to rewrite — the needed engine imports go in
  // a fresh block at the top of the file so the emitted calls resolve.
  if (importGroups.length > 0 && !hasThreeImportStatement) {
    const statements = importGroups.join("\n");
    code = `${statements}\n${code}`;
    const before = toEmittedLine, prefix = importGroups.length;
    toEmittedLine = (line) => before(line) + prefix;
  }
  if (importGroups.length > 0 || constructs.some((x) => x.construct === "import")) {
    let rootImportWritten = hasThreeImportStatement ? false : true;
    for (const c of constructs.filter((x) => x.construct === "import")) {
      const spec = c.specifier ?? "";
      if (spec === "three" || spec === "three/src/three.module.js" || spec === "three/webgpu") {
        if (!rootImportWritten && importGroups.length > 0) {
          const statements = importGroups.join(" ");
          code = code.replace(/import\s+(?:\*\s+as\s+THREE|\{[^}]*\})?\s*(?:\*\s+as\s+THREE)?\s*from\s+["']three(?:\/src\/three\.module\.js|\/webgpu)?["']\s*;?/, statements);
          rootImportWritten = true;
        } else if (!rootImportWritten) {
          // no imports needed — comment the `import * as THREE` line out so
          // the emitted file doesn't keep a live three specifier.
          const original = code.split("\n")[c.line - 1];
          if (original !== undefined && /^\s*import\b/.test(original)) {
            code = code.replace(original, () => `// a3d:drop ${original.trim()} — no engine imports required`);
          } else {
            pushComment(comments, c.line, `// a3d: "three" import removed — no engine imports required`);
          }
          rootImportWritten = true;
        } else {
          // a second `from "three"` statement — drop it too.
          const original = code.split("\n")[c.line - 1];
          if (original !== undefined && /^\s*import\b/.test(original)) {
            code = code.replace(original, () => `// a3d:drop ${original.trim()} — duplicate three import`);
          }
        }
        if (spec === "three/webgpu") {
          pushComment(comments, c.line, `// a3d: three/webgpu — createAuraApp mounts WebGL2; NodeMaterial constructs map to material.node (SH-01 TSL subset, GLSL only); compute maps to compute.* (SH-04, WebGPU-only)`);
        }
      } else if (spec === "three/tsl") {
        pushComment(comments, c.line, `// TODO(a3d-migrate): three/tsl imports are not rewritten — rebuild node graphs with the tsl.* subset and material.node (see the NodeMaterial row for the supported and unsupported names)`);
        rows.push({ construct: `import "${spec}"`, line: c.line, mapping: "none", note: "three/tsl specifier is not rewritten; use the tsl.* subset (SH-01) and material.node for supported nodes." });
      } else {
        const action = addonActionFor(spec);
        if (action?.kind === "rewrite") {
          code = code.replaceAll(`from "${spec}"`, `from "${action.to}"`).replaceAll(`from '${spec}'`, `from '${action.to}'`);
          rows.push({ construct: `import "${spec}"`, line: c.line, mapping: "approximate", note: `specifier rewritten to ${action.to} — named exports exist there.` });
        } else if (action?.kind === "comment" || action?.kind === "excluded") {
          // Drop the import line in place (commented out) when it sits alone on
          // its line — the emitted code no longer needs it and leaving a live
          // `from "three/…"` specifier would break the build.
          const original = code.split("\n")[toEmittedLine(c.line) - 1];
          const escapedSpec = spec.replaceAll(/[.*+?^$()|[\]\\]/g, "\\$&");
          const singleLine = original !== undefined && new RegExp(`^\\s*import\\b.*from\\s*["']${escapedSpec}["']\\s*;?\\s*$`).test(original);
          if (singleLine) {
            // function replacement: the line may contain `$`-sequences that
            // String.replace would interpret as group references.
            code = code.replace(original, () => `// a3d:drop ${original.trim()} — ${action.note}`);
          } else {
            pushComment(comments, c.line, `// a3d:drop ${spec} — ${action.note}`);
          }
          rows.push({
            construct: `import "${spec}"`,
            line: c.line,
            mapping: action.kind === "excluded" ? "none" : "approximate",
            note: `import dropped: ${action.note}`
          });
        } else {
          pushComment(comments, c.line, `// TODO(a3d-migrate): import specifier "${spec}" has no public Aura3D equivalent — resolve manually`);
          rows.push({ construct: `import "${spec}"`, line: c.line, mapping: "none", note: "three/addons specifier is not rewritten; resolve the named export against @aura3d/engine manually." });
        }
      }
    }
  }

  // splice comments (bottom-up so line numbers stay valid)
  const codeLines = code.split("\n");
  const placed = new Map<number, string[]>();
  for (const [line, texts] of comments) {
    const at = toEmittedLine(line);
    placed.set(at, [...(placed.get(at) ?? []), ...texts]);
  }
  for (const [line, texts] of [...placed.entries()].sort((a, b) => b[0] - a[0])) {
    const at = Math.min(line, codeLines.length);
    codeLines.splice(Math.max(0, at - 1), 0, ...texts);
  }
  code = [timers?.importStatement, liveTextures?.importStatement, ...codeLines].filter((line) => line !== undefined).join("\n");

  rows.sort((a, b) => a.line - b.line);
  return { code, rows, rewrittenConstructs: rewritten };
}

const RENDERER_ACTIONS: Readonly<Record<string, string>> = {
  setPixelRatio: "pass the ratio as createAuraApp({ pixelRatio }) in the app options (explicit wins over the default min(devicePixelRatio, tier cap 2), on mount and on parent resize) or call app.setPixelRatio(ratio); a dropped cap changes the backing-store size.",
  setSize: "the app sizes the canvas to its parent (createAuraApp resize option); size the parent element instead.",
  setClearColor: "set the clear colour with scene({ background }) or app.setClearColor(color, alpha).",
  setAnimationLoop: "move the callback to app.onFrame and adapt its time arguments to AuraFrameCallback.",
  render: "supply the scene and camera when mounting the app, or use app.step(dt) for manual stepping."
};

/**
 * Original line -> emitted line after the string rewrites. A line inside a
 * multi-line rewrite maps to the rewrite's first line.
 */
function emittedLineMap(source: string, rewrites: readonly { readonly match: string; readonly replacement: string }[]): (line: number) => number {
  const spans: { readonly start: number; readonly end: number; readonly startLine: number; readonly endLine: number; readonly delta: number }[] = [];
  const lineAt = (offset: number): number => source.slice(0, offset).split("\n").length;
  for (const { match, replacement } of [...rewrites].sort((a, b) => b.match.length - a.match.length)) {
    if (match === "") continue;
    const delta = replacement.split("\n").length - match.split("\n").length;
    for (let at = source.indexOf(match); at >= 0; at = source.indexOf(match, at + match.length)) {
      const end = at + match.length;
      // Nested inside (or overlapping) a longer rewrite that is applied first.
      if (spans.some((span) => at < span.end && end > span.start)) continue;
      spans.push({ start: at, end, startLine: lineAt(at), endLine: lineAt(end), delta });
    }
  }
  return (line) => {
    let mapped = line;
    for (const span of spans) {
      if (span.delta === 0 || line <= span.startLine) continue;
      mapped += line > span.endLine ? span.delta : span.startLine - line;
    }
    return mapped;
  };
}

function rowFor(c: ThreeConstruct, mapping: ThreeMapping | undefined): MigrateRow {
  if (!mapping) {
    return { construct: c.construct, line: c.line, mapping: "none", note: "no Aura3D equivalent in the T6.1 table; resolve manually." };
  }
  if (mapping.mapping === "pending") {
    return { construct: c.construct, line: c.line, mapping: "pending", note: `${mapping.target} — ${mapping.note}` };
  }
  const note = mapping.target === "" ? mapping.note : `${mapping.target} — ${mapping.note}`;
  return { construct: c.construct, line: c.line, mapping: mapping.mapping, note };
}

function emitCall(mapping: ThreeMapping, c: ThreeConstruct, local: string | undefined, protectComment: (comment: string) => string): string {
  // Arguments of a construct that is not itself a `@aura3d/math/three` class are option values: a nested
  // Color/Euler/Vector3 becomes the hex string or tuple that option takes, never a class instance.
  const args = MATH_THREE_CONSTRUCTS.has(mapping.construct) ? c.args : inlineMathPrimitives(c.args);
  const localCall = (call: string): string => local && mapping.engineImport && local !== mapping.engineImport
    ? call.replace(new RegExp(`^(new )?${mapping.engineImport}\\b`), (_match, prefix: string | undefined) => `${prefix ?? ""}${local}`)
    : call;
  const note = (text: string): string => ` ${protectComment(`/* ${commentSafe(text)} */`)}`;
  const emitter = EMIT_ARGS[mapping.construct];
  if (emitter) {
    const out = emitter(args);
    if (out) {
      return `${localCall(out.call)}${out.comment ? note(out.comment) : ""}`;
    }
  }
  // Covered constructs get `a3d:` guidance, not `TODO(a3d-migrate)` — the
  // TODO marker is reserved for pending/unmapped rows.
  if (args.trim() === "" && mapping.emit !== "new") {
    // no args to mis-map — emit the clean factory plus a short guidance note
    return `${localCall(`${mapping.target}()`)}${note(`a3d: ${mapping.note}`)}`;
  }
  if (mapping.emit === "new") {
    return `${localCall(`new ${mapping.target}()`)}${note(`a3d: ${args ? `original args (${args}) — ` : ""}${mapping.note}`)}`;
  }
  return `${localCall(`${mapping.target}()`)}${note(`a3d: ${c.construct} — ${args ? `map args (${args}); ` : ""}${mapping.note}`)}`;
}

function pushComment(map: Map<number, string[]>, line: number, text: string): void {
  const list = map.get(line) ?? [];
  list.push(text);
  map.set(line, list);
}
