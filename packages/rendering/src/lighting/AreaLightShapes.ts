/**
 * Shaped, textured and anisotropic rect area lights (`lights.area({ shape, textured, anisotropic })`).
 *
 * The generated forward programs (GLSL `ProgramGeneratorCore` and WGSL `GeneratedPbrProgram`) already integrate a
 * rectangular emitter with an adaptive two-point Gauss quadrature in asinh coordinates centred on the mirror ray, and
 * evaluate the full GGX BRDF at every sample. This module extends that integral to the other emitter shapes by
 * replacing the emitter with its silhouette as seen from the shading point and integrating it row by row: the rows are
 * the Gauss nodes across `up`, and each row spans exactly the silhouette's width there, so no sample falls outside:
 *
 * - `disc`: an ellipse of radii `width / 2, height / 2` in the light's `right` / `up` plane (one- or two-sided).
 * - `sphere`: a disc centred on the sphere and facing the shading point, of radius `R d / sqrt(d^2 - R^2)`, which
 *   subtends exactly the sphere's solid angle (`d` is clamped to `1.05 R` inside or on the sphere).
 * - `tube`: a capsule along `right` (segment length `width`, radius `height / 2`); its silhouette is the stadium in
 *   the plane through the axis that faces the shading point, with half-height `r dp / sqrt(dp^2 - r^2)` (`dp` the
 *   distance to the axis, clamped like the sphere).
 *
 * Textured lights multiply each sample's radiance by the emission texture at the sample's emitter uv (top-left
 * origin over the shape's bounding rectangle), sampled at the mip whose texel matches the quadrature cell, so the
 * emitter is prefiltered as LTC texture filtering does. Anisotropic lights scale each sample's base-layer GGX
 * specular by `D_aniso(H) / D_iso(H)` (`alpha_t = alpha (1 + a)`, `alpha_b = alpha (1 - a)`, tangent = the light's
 * `right` projected onto the surface), which stretches the highlight along `right` for `a > 0`; clearcoat, sheen and
 * iridescence lobes stay isotropic.
 *
 * Packing (both `LightUniforms` and the cluster light texture): row 5 `.w` holds `twoSided + 2 * shape + 8 * textured`
 * (shape codes rect 0, disc 1, sphere 2, tube 3) and the packed `up` vector has length `2 + anisotropy` when the light
 * is anisotropic (shaders normalize it). A plain rect light packs exactly as before (`.w` 0 or 1, unit `up`).
 */

import { RECT_CELL_SPAN } from "./RectIntegration";
import type { CollectedAreaLightShape, CollectedLight } from "../LightCollector";

/** Program feature: at least one shaded rect light uses a non-rect shape, anisotropy or an emission texture. */
export const AREA_LIGHT_SHAPES_FEATURE = "a3d.areaLightShapes";
/** Program feature: the frame's one textured area light is sampled from `u_areaLightTexture`. */
export const AREA_LIGHT_TEXTURE_FEATURE = "a3d.areaLightTexture";
/** The sampler uniform of the per-frame area-light emission texture. */
export const AREA_LIGHT_TEXTURE_UNIFORM = "u_areaLightTexture";
/** Area lights whose emission texture is sampled per pixel in one frame. */
export const AREA_LIGHT_TEXTURE_SLOTS = 1;

/**
 * Asinh span of one quadrature cell over a disc, sphere or tube. Rows end on the silhouette, so half the samples of the
 * rect's `RECT_CELL_SPAN` over the bounding rectangle (which cut the silhouette out of them) leave a quarter of the error.
 */
export const AREA_SHAPE_CELL_SPAN = 1.2;

const SHAPE_CODES: Readonly<Record<CollectedAreaLightShape, number>> = Object.freeze({ rect: 0, disc: 1, sphere: 2, tube: 3 });

/** Shape code of a collected light (0 for every light that is not a shaped rect area light). */
export function areaLightShapeCode(light: CollectedLight): number {
  return light.kind === "rect-area" && light.areaShape ? SHAPE_CODES[light.areaShape] ?? 0 : 0;
}

function clampedAnisotropy(light: CollectedLight): number {
  if (light.kind !== "rect-area" || light.anisotropy === undefined || !Number.isFinite(light.anisotropy)) return 0;
  return Math.max(-0.95, Math.min(0.95, light.anisotropy));
}

/** The value packed into row 5 `.w`: `twoSided + 2 * shape + 8 * textured`. Plain lights keep 0 / 1. */
export function packedAreaLightFlags(light: CollectedLight): number {
  const twoSided = light.twoSided === true ? 1 : 0;
  if (light.kind !== "rect-area") return twoSided;
  return twoSided + 2 * areaLightShapeCode(light) + (light.areaTexture ? 8 : 0);
}

/** The packed `up` vector: unit `up`, scaled to length `2 + anisotropy` for an anisotropic area light. */
export function packedAreaLightUp(light: CollectedLight): readonly [number, number, number] {
  const up = light.up ?? [0, 1, 0];
  const anisotropy = clampedAnisotropy(light);
  if (anisotropy === 0) return [up[0], up[1] ?? 1, up[2]];
  const length = Math.hypot(up[0], up[1], up[2]) || 1;
  const scale = (2 + anisotropy) / length;
  return [up[0] * scale, up[1] * scale, up[2] * scale];
}

/** True when the light needs the extended area-light integral (`AREA_LIGHT_SHAPES_FEATURE`). */
export function areaLightNeedsShapes(light: CollectedLight): boolean {
  return light.kind === "rect-area" && (areaLightShapeCode(light) !== 0 || clampedAnisotropy(light) !== 0 || light.areaTexture !== undefined);
}

/** Program features selected by the frame's shaded lights. Empty when every rect light is a plain rect. */
export function areaLightProgramFeatures(lights: readonly CollectedLight[]): Readonly<Record<string, true>> {
  let shapes = false;
  let texture = false;
  for (const light of lights) {
    if (!areaLightNeedsShapes(light)) continue;
    shapes = true;
    if (light.areaTexture) texture = true;
  }
  return shapes ? (texture ? { [AREA_LIGHT_SHAPES_FEATURE]: true, [AREA_LIGHT_TEXTURE_FEATURE]: true } : { [AREA_LIGHT_SHAPES_FEATURE]: true }) : {};
}

const warnedAreaTextures = new Set<string>();
function warnAreaTextureOnce(key: string, message: string): void {
  if (warnedAreaTextures.has(key)) return;
  warnedAreaTextures.add(key);
  console.warn(message);
}

/** @internal Test hook: forget which area-light texture warnings were printed. */
export function resetAreaLightTextureWarnings(): void {
  warnedAreaTextures.clear();
}

/**
 * Keeps the per-pixel emission texture on the first textured area light that can sample one and shades every other
 * textured area light with its texture's average colour (`AREA_LIGHT_TEXTURE_LIMIT`, or `AREA_LIGHT_TEXTURE_SHAPE`
 * for a sphere, whose silhouette disc has no stable emitter uv). Each such light is named once in a console warning.
 * Returns `lights` itself when nothing changes.
 */
export function resolveAreaLightTextures(lights: readonly CollectedLight[]): readonly CollectedLight[] {
  let bound = 0;
  let out: CollectedLight[] | undefined;
  for (let index = 0; index < lights.length; index += 1) {
    const light = lights[index]!;
    if (light.kind !== "rect-area" || !light.areaTexture) continue;
    const sphere = light.areaShape === "sphere";
    if (!sphere && !light.areaTexture.texture.disposed && bound < AREA_LIGHT_TEXTURE_SLOTS) {
      bound += 1;
      continue;
    }
    const name = light.source?.name || `area light ${index}`;
    if (sphere) {
      warnAreaTextureOnce(`shape:${name}`, `AREA_LIGHT_TEXTURE_SHAPE: "${name}" is a textured sphere area light; a sphere has no stable emitter uv, so it emits its texture's average colour.`);
    } else {
      warnAreaTextureOnce(`limit:${name}`, `AREA_LIGHT_TEXTURE_LIMIT: "${name}" is textured but the frame samples ${AREA_LIGHT_TEXTURE_SLOTS} area-light emission texture per pixel; it emits its texture's average colour.`);
    }
    out ??= [...lights];
    const average = light.areaTexture.averageColor;
    const { areaTexture: _dropped, ...rest } = light;
    out[index] = { ...rest, color: [light.color[0] * average[0], light.color[1] * average[1], light.color[2] * average[2]] };
  }
  return out ?? lights;
}

/** The first light that keeps its emission texture after `resolveAreaLightTextures`. */
export function boundAreaLightTexture(lights: readonly CollectedLight[]): CollectedLight["areaTexture"] {
  for (const light of lights) if (light.kind === "rect-area" && light.areaTexture) return light.areaTexture;
  return undefined;
}

/* -------------------------------------------------------------------------------------------------------------- */
/* GLSL                                                                                                            */
/* -------------------------------------------------------------------------------------------------------------- */

/** Fragment helpers for the extended area-light body (anisotropic lobe ratio and silhouette width). */
export const AREA_LIGHT_SHAPES_GLSL = /* glsl */ `
// GGX anisotropic / isotropic NDF ratio for one area-light sample (tangent = light right on the surface).
float a3dAreaAnisoRatio(vec3 N, vec3 V, vec3 L, vec3 axis, float roughness, float aniso) {
  if (abs(aniso) < 0.0001) return 1.0;
  vec3 H = L + V;
  if (dot(H, H) < 0.000001) return 1.0;
  H = normalize(H);
  vec3 T = axis - N * dot(N, axis);
  if (dot(T, T) < 0.000001) return 1.0;
  T = normalize(T);
  vec3 B = cross(N, T);
  float alpha = max(roughness * roughness, 0.002);
  float at = max(alpha * (1.0 + aniso), 0.001);
  float ab = max(alpha * (1.0 - aniso), 0.001);
  float th = dot(T, H), bh = dot(B, H), nh = max(dot(N, H), 0.0);
  float da = th * th / (at * at) + bh * bh / (ab * ab) + nh * nh;
  float anisoD = 1.0 / (3.14159265 * at * ab * da * da);
  float di = nh * nh * (alpha * alpha - 1.0) + 1.0;
  float isoD = alpha * alpha / (3.14159265 * di * di);
  return clamp(anisoD / max(isoD, 0.000001), 0.0, 64.0);
}
// Half width of the silhouette in the row at height y: rect, shape 1/2 ellipse of radii r, 3 stadium (r.x half segment,
// r.y radius).
float a3dAreaRowHalf(int shape, float y, vec2 r) {
  if (shape == 0) return r.x;
  float t = y / max(r.y, 0.00001);
  float chord = sqrt(max(1.0 - t * t, 0.0));
  return shape == 3 ? r.x + r.y * chord : r.x * chord;
}
`;

/** Sampler declaration of the textured area light (`AREA_LIGHT_TEXTURE_FEATURE`). */
export const AREA_LIGHT_TEXTURE_GLSL = /* glsl */ `uniform sampler2D ${AREA_LIGHT_TEXTURE_UNIFORM};\n`;

export interface AreaLightBodyGlslOptions {
  /** Column accessor of the light's packed rows (`u_lightData[i * 6 + c]` or the cluster texel). */
  readonly row: (column: number) => string;
  /** Per-light C-03 lobe `direct` chunk lines (already indented). */
  readonly direct: readonly string[];
  readonly textured: boolean;
  /** The program samples local shadow tiles (`a3dLocalLightShadow`). */
  readonly localShadowed: boolean;
  /** Rect shadows use area PCSS and two-sided tile selection (`a3dAreaLightShadow`, shadows/AreaShadowPcss.ts). */
  readonly areaPcss?: boolean;
  /** `RECT_CELL_SPAN` / `RECT_MAX_CELLS` literals. */
  readonly cellSpan: number;
  readonly maxCells: number;
}

/**
 * The extended rect-light body of the generated GLSL light loop (`AREA_LIGHT_SHAPES_FEATURE`). Same quadrature as
 * the plain rect body, over the shape's silhouette; ends with `continue`.
 */
export function areaLightBodyGlsl(options: AreaLightBodyGlslOptions): string[] {
  const { row, direct } = options;
  return [
    `    if (${row(2)}.w > 2.5) {`,
    `      vec4 a3dRectColor = ${row(0)};`,
    `      vec4 a3dRectPosition = ${row(1)};`,
    `      vec3 a3dRectNormalRaw = ${row(2)}.xyz;`,
    `      vec4 a3dRectSize = ${row(3)};`,
    `      vec4 a3dRectRightData = ${row(4)};`,
    `      vec4 a3dRectUpData = ${row(5)};`,
    "      int a3dAreaFlags = int(a3dRectUpData.w + 0.5);",
    "      bool a3dAreaTwoSided = (a3dAreaFlags & 1) != 0;",
    "      int a3dAreaShape = (a3dAreaFlags >> 1) & 3;",
    ...(options.textured ? ["      bool a3dAreaTextured = (a3dAreaFlags & 8) != 0;"] : []),
    "      float a3dAreaUpLength = length(a3dRectUpData.xyz);",
    "      float a3dAreaAniso = a3dAreaUpLength > 1.5 ? clamp(a3dAreaUpLength - 2.0, -0.95, 0.95) : 0.0;",
    "      vec3 a3dRectNormal = a3dRectNormalRaw / max(length(a3dRectNormalRaw), 0.00001);",
    "      vec3 a3dRectRight = a3dRectRightData.xyz / max(length(a3dRectRightData.xyz), 0.00001);",
    "      vec3 a3dAreaAxis = a3dRectRight;",
    "      vec3 a3dRectUp = a3dRectUpData.xyz / max(a3dAreaUpLength, 0.00001);",
    "      vec3 a3dAreaCenter = a3dRectPosition.xyz;",
    "      vec2 a3dAreaHalf = 0.5 * max(a3dRectSize.xy, vec2(0.0));",
    "      vec2 a3dAreaRadii = a3dAreaHalf;",
    "      if (a3dAreaShape == 2) {",
    // Sphere: the disc through the centre, facing the shading point, with the sphere's solid angle.
    "        float a3dAreaR = a3dAreaHalf.x;",
    "        vec3 a3dAreaToCenter = a3dAreaCenter - v_worldPosition;",
    "        float a3dAreaDistance = length(a3dAreaToCenter);",
    "        vec3 a3dAreaDir = a3dAreaDistance > 0.00001 ? a3dAreaToCenter / a3dAreaDistance : -a3dRectNormal;",
    "        float a3dAreaD = max(a3dAreaDistance, 1.05 * a3dAreaR + 0.00001);",
    "        float a3dAreaRApp = a3dAreaR * a3dAreaD / sqrt(max(a3dAreaD * a3dAreaD - a3dAreaR * a3dAreaR, 0.000001));",
    "        a3dRectNormal = -a3dAreaDir;",
    "        vec3 a3dAreaRef = abs(a3dAreaDir.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);",
    "        a3dRectRight = normalize(cross(a3dAreaRef, a3dRectNormal));",
    "        a3dRectUp = cross(a3dRectNormal, a3dRectRight);",
    "        a3dAreaHalf = vec2(a3dAreaRApp);",
    "        a3dAreaRadii = a3dAreaHalf;",
    "      } else if (a3dAreaShape == 3) {",
    // Tube: the stadium through the axis that faces the shading point.
    "        float a3dAreaHalfLength = a3dAreaHalf.x;",
    "        float a3dAreaR = a3dAreaHalf.y;",
    "        vec3 a3dAreaFromCenter = v_worldPosition - a3dAreaCenter;",
    "        vec3 a3dAreaPerp = a3dAreaFromCenter - a3dRectRight * dot(a3dAreaFromCenter, a3dRectRight);",
    "        float a3dAreaDp = length(a3dAreaPerp);",
    "        if (a3dAreaDp > 0.00001) a3dRectNormal = a3dAreaPerp / a3dAreaDp;",
    "        float a3dAreaD = max(a3dAreaDp, 1.05 * a3dAreaR + 0.00001);",
    "        float a3dAreaH = a3dAreaR * a3dAreaD / sqrt(max(a3dAreaD * a3dAreaD - a3dAreaR * a3dAreaR, 0.000001));",
    "        a3dRectUp = cross(a3dRectNormal, a3dRectRight);",
    "        a3dAreaRadii = vec2(a3dAreaHalfLength, a3dAreaH);",
    "        a3dAreaHalf = vec2(a3dAreaHalfLength + a3dAreaH, a3dAreaH);",
    "      }",
    "      vec3 rectDelta = a3dAreaCenter - v_worldPosition;",
    "      float rectPlane = dot(rectDelta, a3dRectNormal);",
    "      if (!a3dAreaTwoSided && a3dAreaShape < 2 && rectPlane >= 0.0) continue;",
    // No sample of an emitter that lies wholly past the light's range, or wholly below the surface, adds anything.
    "      float a3dAreaReach = length(a3dAreaHalf);",
    "      if (a3dRectPosition.w > 0.0 && length(rectDelta) - a3dAreaReach >= a3dRectPosition.w) continue;",
    ...(direct.length === 0 ? ["      if (dot(rectDelta, N) + a3dAreaReach <= 0.0) continue;"] : []),
    "      float a3dAreaShadow = 1.0;",
    ...(options.localShadowed ? [options.areaPcss
      ? `      a3dAreaShadow = a3dAreaLightShadow(${row(4)}.w, a3dRectPosition.xyz, normalize(a3dRectNormalRaw), v_worldPosition, N, normalize(a3dRectPosition.xyz - v_worldPosition));`
      : `      a3dAreaShadow = a3dLocalLightShadow(3.0, ${row(4)}.w, a3dRectPosition.xyz, v_worldPosition, N, normalize(a3dRectPosition.xyz - v_worldPosition));`] : []),
    "      vec3 rectRay = reflect(-V, N);",
    "      float rectDen = dot(rectRay, a3dRectNormal);",
    "      float rectT = rectPlane * rectDen > 0.0 ? abs(rectPlane) / max(abs(rectDen), 0.00001) : 0.0;",
    "      vec3 rectHit = rectT * rectRay - rectDelta;",
    "      vec2 rectHalf = a3dAreaHalf;",
    "      vec2 rectFocus = clamp(vec2(dot(rectHit, a3dRectRight), dot(rectHit, a3dRectUp)), -rectHalf, rectHalf);",
    "      float rectScale = max(0.00001, abs(rectPlane) * min(1.0, 2.0 * material.roughness * material.roughness * (1.0 + abs(a3dAreaAniso)) * max(0.08, dot(N,V))));",
    "      vec2 rectStart = -asinh((rectHalf + rectFocus) / rectScale);",
    "      vec2 rectExtent = asinh((rectHalf - rectFocus) / rectScale) - rectStart;",
    `      ivec2 rectCells = ivec2(clamp(ceil(rectExtent / ${options.cellSpan}), vec2(1.0), vec2(${options.maxCells}.0)));`,
    "      if (a3dRectSize.z < 0.0) {",
    "        float rectBudgetMaxCells = max(1.0, floor(-a3dRectSize.z / 4.0));",
    "        float rectFullCells = float(rectCells.x * rectCells.y);",
    "        if (rectFullCells > rectBudgetMaxCells) {",
    "          rectCells = ivec2(max(floor(vec2(rectCells) * sqrt(rectBudgetMaxCells / rectFullCells)), vec2(1.0)));",
    "          for (int rectBudgetGuard = 0; rectBudgetGuard < 40; ++rectBudgetGuard) {",
    "            if (float(rectCells.x * rectCells.y) <= rectBudgetMaxCells) break;",
    "            if (rectCells.x >= rectCells.y && rectCells.x > 1) rectCells.x -= 1;",
    "            else if (rectCells.y > 1) rectCells.y -= 1;",
    "            else break;",
    "          }",
    "        }",
    "      }",
    `      float a3dAreaSpan = a3dAreaShape == 0 ? ${options.cellSpan} : ${AREA_SHAPE_CELL_SPAN};`,
    "      int a3dAreaRows = 2 * min(rectCells.y, max(int(ceil(rectExtent.y / a3dAreaSpan)), 1));",
    "      float a3dAreaRowStep = rectExtent.y * 2.0 / float(a3dAreaRows);",
    "      vec2 rectCoord = vec2(0.0);",
    "      vec2 rectWeight = vec2(0.0);",
    "      int a3dAreaRow = -1, a3dAreaColumn = 0, a3dAreaColumns = 0;",
    "      float a3dAreaRowFocus = 0.0, a3dAreaRowStart = 0.0, a3dAreaColumnStep = 0.0;",
    ...(options.textured ? ["      float a3dAreaTexels = float(textureSize(" + AREA_LIGHT_TEXTURE_UNIFORM + ", 0).x);"] : []),
    `      for (int a3dRectSample = 0; a3dRectSample < ${4 * options.maxCells * options.maxCells}; ++a3dRectSample) {`,
    "        if (a3dAreaColumn >= a3dAreaColumns) {",
    "          a3dAreaRow += 1;",
    "          if (a3dAreaRow >= a3dAreaRows) break;",
    "          float a3dAreaRowQ = rectStart.y + (float(a3dAreaRow / 2) + 0.5 + ((a3dAreaRow & 1) == 0 ? -0.28867513459 : 0.28867513459)) * a3dAreaRowStep;",
    "          rectCoord.y = rectFocus.y + rectScale * sinh(a3dAreaRowQ);",
    "          rectWeight.y = rectScale * cosh(a3dAreaRowQ) * a3dAreaRowStep;",
    "          float a3dAreaRowHalfWidth = a3dAreaRowHalf(a3dAreaShape, rectCoord.y, a3dAreaRadii);",
    "          a3dAreaRowFocus = clamp(rectFocus.x, -a3dAreaRowHalfWidth, a3dAreaRowHalfWidth);",
    "          a3dAreaRowStart = -asinh((a3dAreaRowHalfWidth + a3dAreaRowFocus) / rectScale);",
    "          float a3dAreaRowExtent = asinh((a3dAreaRowHalfWidth - a3dAreaRowFocus) / rectScale) - a3dAreaRowStart;",
    "          a3dAreaColumns = 2 * min(rectCells.x, max(int(ceil(a3dAreaRowExtent / a3dAreaSpan)), 1));",
    "          a3dAreaColumnStep = a3dAreaRowExtent * 2.0 / float(a3dAreaColumns);",
    "          a3dAreaColumn = 0;",
    "        }",
    "        float a3dAreaColumnQ = a3dAreaRowStart + (float(a3dAreaColumn / 2) + 0.5 + ((a3dAreaColumn & 1) == 0 ? -0.28867513459 : 0.28867513459)) * a3dAreaColumnStep;",
    "        a3dAreaColumn += 1;",
    "        rectCoord.x = a3dAreaRowFocus + rectScale * sinh(a3dAreaColumnQ);",
    "        rectWeight.x = rectScale * cosh(a3dAreaColumnQ) * a3dAreaColumnStep;",
    "        float a3dRectSampleArea = rectWeight.x * rectWeight.y * 0.25;",
    ...(options.textured ? ["        float a3dAreaFootprint = sqrt(max(rectWeight.x * rectWeight.y, 0.0));"] : []),
    "        vec3 a3dRectSamplePosition = a3dAreaCenter + a3dRectRight * rectCoord.x + a3dRectUp * rectCoord.y;",
    "        vec3 a3dRectToSample = a3dRectSamplePosition - v_worldPosition;",
    "        float a3dRectDistance = length(a3dRectToSample);",
    "        L = a3dRectDistance > 0.0001 ? a3dRectToSample / a3dRectDistance : -a3dRectNormal;",
    "        float a3dRectFacing = dot(a3dRectNormal, -L);",
    "        float a3dRectEmitterCosine = (a3dAreaTwoSided || a3dAreaShape >= 2) ? abs(a3dRectFacing) : max(a3dRectFacing, 0.0);",
    "        float a3dRectAttenuation = a3dGetDistanceAttenuation(a3dRectDistance, a3dRectPosition.w, 2.0);",
    "        vec3 radiance = a3dRectColor.rgb * a3dRectColor.a * a3dRectSampleArea * a3dRectEmitterCosine * a3dRectAttenuation * a3dAreaShadow;",
    ...(options.textured ? [
      "        if (a3dAreaTextured) {",
      "          vec2 a3dAreaUv = vec2(rectCoord.x / max(2.0 * a3dAreaHalf.x, 0.00001) + 0.5, 0.5 - rectCoord.y / max(2.0 * a3dAreaHalf.y, 0.00001));",
      "          float a3dAreaLod = log2(max(a3dAreaFootprint / max(2.0 * a3dAreaHalf.x, 0.00001) * a3dAreaTexels, 1.0));",
      `          radiance *= textureLod(${AREA_LIGHT_TEXTURE_UNIFORM}, clamp(a3dAreaUv, vec2(0.0), vec2(1.0)), a3dAreaLod).rgb;`,
      "        }"
    ] : []),
    "        vec3 a3dAreaDiffuse = vec3(0.0);",
    "        vec3 a3dAreaSpecular = vec3(0.0);",
    "        a3dDirectLight(L, radiance, V, N, material, a3dAreaDiffuse, a3dAreaSpecular);",
    "        directDiffuse += a3dAreaDiffuse;",
    "        directSpecular += a3dAreaSpecular * a3dAreaAnisoRatio(N, V, L, a3dAreaAxis, material.roughness, a3dAreaAniso);",
    ...direct.map((s) => `  ${s}`),
    "      }",
    "      continue;",
    "    }"
  ];
}

/* -------------------------------------------------------------------------------------------------------------- */
/* WGSL                                                                                                            */
/* -------------------------------------------------------------------------------------------------------------- */

/** WGSL twin of the extended area-light body: silhouette frame, rows, per-sample light and anisotropic ratio. */
export const AREA_LIGHT_SHAPES_WGSL = /* wgsl */ `struct GeneratedAreaFrame {
  center: vec3f, normal: vec3f, right: vec3f, up: vec3f, axis: vec3f,
  halfSize: vec2f, radii: vec2f, shape: u32, twoSided: bool, textured: bool, aniso: f32,
}
fn generatedAreaFrame(positionRange: vec4f, directionKind: vec4f, spot: vec4f, areaRight: vec4f, areaUp: vec4f, world: vec3f) -> GeneratedAreaFrame {
  var frame: GeneratedAreaFrame;
  let flags = u32(areaUp.w + 0.5);
  frame.twoSided = (flags & 1u) != 0u;
  frame.shape = (flags >> 1u) & 3u;
  frame.textured = (flags & 8u) != 0u;
  let upLength = length(areaUp.xyz);
  frame.aniso = select(0.0, clamp(upLength - 2.0, -0.95, 0.95), upLength > 1.5);
  frame.center = positionRange.xyz;
  frame.normal = directionKind.xyz / max(length(directionKind.xyz), 0.00001);
  frame.right = areaRight.xyz / max(length(areaRight.xyz), 0.00001);
  frame.axis = frame.right;
  frame.up = areaUp.xyz / max(upLength, 0.00001);
  frame.halfSize = max(spot.xy, vec2f(0.0)) * 0.5;
  frame.radii = frame.halfSize;
  if (frame.shape == 2u) {
    let radius = frame.halfSize.x;
    let toCenter = frame.center - world;
    let distanceToCenter = length(toCenter);
    var direction = -frame.normal;
    if (distanceToCenter > 0.00001) { direction = toCenter / distanceToCenter; }
    let d = max(distanceToCenter, 1.05 * radius + 0.00001);
    let apparent = radius * d / sqrt(max(d * d - radius * radius, 0.000001));
    frame.normal = -direction;
    let reference = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(direction.y) < 0.99);
    frame.right = normalize(cross(reference, frame.normal));
    frame.up = cross(frame.normal, frame.right);
    frame.halfSize = vec2f(apparent);
    frame.radii = frame.halfSize;
  } else if (frame.shape == 3u) {
    let halfLength = frame.halfSize.x;
    let radius = frame.halfSize.y;
    let fromCenter = world - frame.center;
    let perpendicular = fromCenter - frame.right * dot(fromCenter, frame.right);
    let dp = length(perpendicular);
    if (dp > 0.00001) { frame.normal = perpendicular / dp; }
    let d = max(dp, 1.05 * radius + 0.00001);
    let apparent = radius * d / sqrt(max(d * d - radius * radius, 0.000001));
    frame.up = cross(frame.normal, frame.right);
    frame.radii = vec2f(halfLength, apparent);
    frame.halfSize = vec2f(halfLength + apparent, apparent);
  }
  return frame;
}
struct GeneratedAreaSample { light: GeneratedDirectLight, uv: vec2f, footprint: f32, }
struct GeneratedAreaRow { y: f32, weight: f32, focus: f32, start: f32, stepSize: f32, columns: u32, }
fn generatedAreaSpan(shape: u32) -> f32 { return select(${AREA_SHAPE_CELL_SPAN}, ${RECT_CELL_SPAN}, shape == 0u); }
fn generatedAreaRows(shape: u32, grid: GeneratedRectGrid) -> u32 {
  return 2u * min(grid.cells.y, max(u32(ceil(grid.stepSize.y * f32(grid.cells.y) / generatedAreaSpan(shape))), 1u));
}
fn generatedAreaNode(index: u32) -> f32 { return f32(index / 2u) + select(0.21132486541, 0.78867513459, (index & 1u) != 0u); }
fn generatedAreaRowHalf(shape: u32, y: f32, r: vec2f) -> f32 {
  if (shape == 0u) { return r.x; }
  let t = y / max(r.y, 0.00001);
  let chord = sqrt(max(1.0 - t * t, 0.0));
  return select(r.x * chord, r.x + r.y * chord, shape == 3u);
}
fn generatedAreaRow(frame: GeneratedAreaFrame, grid: GeneratedRectGrid, rows: u32, index: u32) -> GeneratedAreaRow {
  var row: GeneratedAreaRow;
  let rowStep = grid.stepSize.y * f32(grid.cells.y) * 2.0 / f32(rows);
  let q = grid.start.y + generatedAreaNode(index) * rowStep;
  row.y = grid.focus.y + grid.scale * sinh(q);
  row.weight = grid.scale * cosh(q) * rowStep;
  let halfWidth = generatedAreaRowHalf(frame.shape, row.y, frame.radii);
  row.focus = clamp(grid.focus.x, -halfWidth, halfWidth);
  row.start = -asinh((halfWidth + row.focus) / grid.scale);
  let extent = asinh((halfWidth - row.focus) / grid.scale) - row.start;
  row.columns = 2u * min(grid.cells.x, max(u32(ceil(extent / generatedAreaSpan(frame.shape))), 1u));
  row.stepSize = extent * 2.0 / f32(row.columns);
  return row;
}
fn generatedAreaSample(colorIntensity: vec4f, range: f32, frame: GeneratedAreaFrame, scale: f32, row: GeneratedAreaRow, column: u32, world: vec3f) -> GeneratedAreaSample {
  var result: GeneratedAreaSample;
  let q = row.start + generatedAreaNode(column) * row.stepSize;
  let coord = vec2f(row.focus + scale * sinh(q), row.y);
  let weight = vec2f(scale * cosh(q) * row.stepSize, row.weight);
  result.footprint = sqrt(max(weight.x * weight.y, 0.0));
  result.uv = clamp(vec2f(coord.x / max(2.0 * frame.halfSize.x, 0.00001) + 0.5, 0.5 - coord.y / max(2.0 * frame.halfSize.y, 0.00001)), vec2f(0.0), vec2f(1.0));
  let samplePosition = frame.center + frame.right * coord.x + frame.up * coord.y;
  let offset = samplePosition - world; let distanceToLight = length(offset);
  result.light.direction = -frame.normal;
  if (distanceToLight > 0.0001) { result.light.direction = offset / distanceToLight; }
  let facing = dot(frame.normal, -result.light.direction);
  let emitterCosine = select(max(facing, 0.0), abs(facing), frame.twoSided || frame.shape >= 2u);
  var cutoff = 1.0;
  if (range > 0.0) {
    let window = clamp(1.0 - pow(distanceToLight / range, 4.0), 0.0, 1.0);
    cutoff = window * window;
  }
  let geometry = (weight.x * weight.y * 0.25) * emitterCosine * cutoff / max(distanceToLight * distanceToLight, 0.01);
  result.light.radiance = colorIntensity.rgb * colorIntensity.a * geometry;
  return result;
}
fn generatedAreaAnisoRatio(n: vec3f, view: vec3f, l: vec3f, axis: vec3f, roughness: f32, aniso: f32) -> f32 {
  if (abs(aniso) < 0.0001) { return 1.0; }
  var h = l + view;
  if (dot(h, h) < 0.000001) { return 1.0; }
  h = normalize(h);
  var t = axis - n * dot(n, axis);
  if (dot(t, t) < 0.000001) { return 1.0; }
  t = normalize(t);
  let b = cross(n, t);
  let alpha = max(roughness * roughness, 0.002);
  let at = max(alpha * (1.0 + aniso), 0.001);
  let ab = max(alpha * (1.0 - aniso), 0.001);
  let th = dot(t, h); let bh = dot(b, h); let nh = max(dot(n, h), 0.0);
  let da = th * th / (at * at) + bh * bh / (ab * ab) + nh * nh;
  let anisoD = 1.0 / (3.14159265 * at * ab * da * da);
  let di = nh * nh * (alpha * alpha - 1.0) + 1.0;
  let isoD = alpha * alpha / (3.14159265 * di * di);
  return clamp(anisoD / max(isoD, 0.000001), 0.0, 64.0);
}`;

/* -------------------------------------------------------------------------------------------------------------- */
/* CPU mirror (tests and offline references)                                                                       */
/* -------------------------------------------------------------------------------------------------------------- */

type Vec3 = readonly [number, number, number];
const sub = (a: Vec3, b: Vec3): [number, number, number] => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): [number, number, number] => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): [number, number, number] => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): [number, number, number] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): [number, number, number] => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

export interface AreaLightMirrorLight {
  readonly shape: CollectedAreaLightShape;
  readonly position: Vec3;
  /** Emission normal (rect/disc). */
  readonly normal: Vec3;
  readonly right: Vec3;
  readonly up: Vec3;
  /** Packed `width, height` (bounding rectangle, see `CollectedLight.areaShape`). */
  readonly size: readonly [number, number];
  readonly twoSided?: boolean;
}

/**
 * CPU mirror of the shader's silhouette quadrature for the diffuse (cosine) term: returns the unit-radiance
 * irradiance factor `E / (pi L)` at `point` with `normal`, i.e. the form factor the LTC diffuse term reports. Uses a
 * fine uniform grid over the same silhouette and coverage the shaders build, so it checks the silhouette geometry
 * and coverage rather than the asinh warp.
 */
export function areaLightSilhouetteFormFactor(light: AreaLightMirrorLight, point: Vec3, normal: Vec3, resolution = 256): number {
  let center: Vec3 = light.position;
  let n = norm(light.normal);
  let right = norm(light.right);
  let up = norm(light.up);
  let half: [number, number] = [light.size[0] / 2, light.size[1] / 2];
  let radii: [number, number] = [half[0], half[1]];
  if (light.shape === "sphere") {
    const r = half[0];
    const toC = sub(center, point);
    const dist = Math.hypot(...toC);
    const dir = dist > 1e-5 ? scale(toC, 1 / dist) : scale(n, -1);
    const d = Math.max(dist, 1.05 * r + 1e-5);
    const app = r * d / Math.sqrt(Math.max(d * d - r * r, 1e-6));
    n = scale(dir, -1);
    const ref: Vec3 = Math.abs(dir[1]) < 0.99 ? [0, 1, 0] : [1, 0, 0];
    right = norm(cross(ref, n));
    up = cross(n, right);
    half = [app, app];
    radii = [app, app];
  } else if (light.shape === "tube") {
    const halfLength = half[0];
    const r = half[1];
    const from = sub(point, center);
    const perp = sub(from, scale(right, dot(from, right)));
    const dp = Math.hypot(...perp);
    if (dp > 1e-5) n = scale(perp, 1 / dp);
    const d = Math.max(dp, 1.05 * r + 1e-5);
    const app = r * d / Math.sqrt(Math.max(d * d - r * r, 1e-6));
    up = cross(n, right);
    radii = [halfLength, app];
    half = [halfLength + app, app];
  }
  const delta = sub(center, point);
  const plane = dot(delta, n);
  if (!light.twoSided && (light.shape === "rect" || light.shape === "disc") && plane >= 0) return 0;
  const cellX = (2 * half[0]) / resolution;
  const cellY = (2 * half[1]) / resolution;
  const footprint = Math.sqrt(cellX * cellY);
  let sum = 0;
  for (let j = 0; j < resolution; j += 1) {
    for (let i = 0; i < resolution; i += 1) {
      const q: [number, number] = [-half[0] + (i + 0.5) * cellX, -half[1] + (j + 0.5) * cellY];
      let cover = 1;
      if (light.shape !== "rect") {
        let sdf: number;
        if (light.shape === "tube") sdf = Math.hypot(Math.max(Math.abs(q[0]) - radii[0], 0), q[1]) - radii[1];
        else sdf = (Math.hypot(q[0] / radii[0], q[1] / radii[1]) - 1) * Math.min(radii[0], radii[1]);
        cover = Math.max(0, Math.min(1, 0.5 - sdf / footprint));
      }
      if (cover <= 0) continue;
      const sample = add(add(center, scale(right, q[0])), scale(up, q[1]));
      const toSample = sub(sample, point);
      const dist2 = dot(toSample, toSample);
      const dist = Math.sqrt(dist2);
      const l = scale(toSample, 1 / dist);
      const facing = dot(n, scale(l, -1));
      const emitterCosine = light.twoSided || light.shape === "sphere" || light.shape === "tube" ? Math.abs(facing) : Math.max(facing, 0);
      const nl = Math.max(dot(normal, l), 0);
      sum += cover * emitterCosine * nl * cellX * cellY / Math.max(dist2, 1e-8);
    }
  }
  return sum / Math.PI;
}
