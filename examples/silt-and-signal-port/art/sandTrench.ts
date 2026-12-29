/**
 * Duneglide's reacting sand: the skiff's downwash ploughs a trench with raised, sun-shadowed berms, throws sand in hard turns
 * and under boost, and leaves a crater when it drops low from height.
 *
 * Presentation only and not a solver: the relief is a height field (`world.groundTrail`) drawn on a displaced patch that follows
 * the rider, and the thrown sand is ballistic. The chase camera cannot see the ground under the board (at cruise height the
 * nearest visible sand is about 9 m ahead), so the wash lands ahead of the rider.
 */
import { geometry, instances, material, world, type AuraApp, type AuraCustomMaterialSpec } from "@aura3d/engine";
import { seededRandom } from "@aura3d/engine/procedural";
import { GrainPool, PuffPool, lumpGeometry, pageGroundFxTier, puffGeometry, puffSpec } from "../../shared/ground-fx";
import { WGSL_CLIP, wgslStage } from "../../shared/wgsl-twins";
import { OUTER_TERRAIN_STEPS, TERRAIN_X0, TERRAIN_X1, roadX, usesOriginalTerrain, type Terrain } from "../terrain";
import { chapterLook, keyDirection, linearOf } from "./look";

export const TRENCH_BUDGETS = {
  full: { span: 48, field: 256, divs: 96, lumps: 360, puffs: 110 },
  low: { span: 48, field: 128, divs: 48, lumps: 90, puffs: 36 }
} as const;
const BERM = 0.85, LIFT = 0.15, RUT = 5;
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const smooth = (a: number, b: number, v: number): number => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

/** Height of the terrain triangles that are drawn (8 or 10 m cells), which differs from the analytic surface between vertices. */
export function drawnHeight(terrain: Terrain): (x: number, z: number) => number {
  const skirt = OUTER_TERRAIN_STEPS.length, cell = usesOriginalTerrain(terrain.chapter) ? 8 : 10;
  const z0 = -terrain.length - 140, inner = Math.round((TERRAIN_X1 - TERRAIN_X0) / cell) + 1, cols = inner + 2 * skirt;
  const p = terrain.terrainMesh().positions, rows = p.length / 3 / cols - 2 * skirt;
  return (x, z) => {
    const u = (x - TERRAIN_X0) / cell, v = (z - z0) / cell;
    const c = Math.max(0, Math.min(inner - 2, Math.floor(u))), r = Math.max(0, Math.min(rows - 2, Math.floor(v)));
    const fu = clamp01(u - c), fv = clamp01(v - r), i = (r + skirt) * cols + c + skirt;
    const a = p[i * 3 + 1]!, b = p[(i + 1) * 3 + 1]!, d = p[(i + cols) * 3 + 1]!, e = p[(i + cols + 1) * 3 + 1]!;
    return fu + fv <= 1 ? a + (b - a) * fu + (d - a) * fv : e + (d - e) * (1 - fu) + (b - e) * (1 - fv);
  };
}

/** 1 on sand (blown sand lies over the road too), 0 over the canal and its banks. */
export function sandCover(chapter: number): (x: number, z: number) => number {
  const original = usesOriginalTerrain(chapter), shift = original ? 0 : 62, bank = original ? 29 : 24;
  return (x, z) => smooth(bank, bank + 3, Math.abs(x - roadX(z) + shift));
}

const GLSL_HEIGHT = /* glsl */ `
vec4 trailAt(vec2 p) { return textureLod(trailMap, fract(p / trench.x), 0.0); }
float sandHeight(vec2 p) { return trailAt(p).g * trench.y * (0.86 + 0.14 * sin(p.x * 2.3 + sin(p.y * 1.7) * 1.9)); }`;
const WGSL_HEIGHT = /* wgsl */ `
fn trailAt(p: vec2<f32>) -> vec4<f32> { return textureSampleLevel(u_trailMapTexture, u_trailMapSampler, fract(p / aura.u_trench.x), 0.0); }
fn sandHeight(p: vec2<f32>) -> f32 { return trailAt(p).g * aura.u_trench.y * (0.86 + 0.14 * sin(p.x * 2.3 + sin(p.y * 1.7) * 1.9)); }`;

const TRENCH_VERTEX = /* glsl */ `
out vec3 vWorld;
out float vCover;${GLSL_HEIGHT}
void main() {
  vCover = uv.x * uv.y;
  vec4 w = modelMatrix * vec4(position, 1.0);
  w.y += trench.z * vCover + sandHeight(w.xz) * vCover;
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const TRENCH_FRAGMENT = /* glsl */ `
#include <a3d_shadow>
in vec3 vWorld;
in float vCover;
out vec4 outColor;${GLSL_HEIGHT}
void main() {
  vec2 p = vWorld.xz;
  vec4 t = trailAt(p);
  float alpha = smoothstep(0.03, 0.22, max(t.r, t.g)) * smoothstep(0.0, 0.35, vCover);
  float e = trench.w;
  vec2 g = vec2(sandHeight(p + vec2(e, 0.0)) - sandHeight(p - vec2(e, 0.0)), sandHeight(p + vec2(0.0, e)) - sandHeight(p - vec2(0.0, e))) * vCover / (2.0 * e);
  vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
  vec3 L = normalize(sunDir);
  // The berms shade the trench: march towards the sun through the height field.
  vec2 dir = normalize(L.xz + vec2(1e-5));
  float rise = L.y / max(length(L.xz), 0.05), here = sandHeight(p), blocked = 0.0;
  for (int i = 1; i <= 5; i++) { float s = 0.55 * float(i); blocked = max(blocked, sandHeight(p + dir * s) - here - s * rise); }
  float vis = (1.0 - smoothstep(0.02, 0.16, blocked) * 0.85) * a3dSunShadow(vWorld, N, L);
  float ndl = max(dot(N, L), 0.0);
  vec3 tone = mix(mix(sandSlope, sandCrest, clamp(t.g * 1.5, 0.0, 1.0)), sandShadow, clamp(t.r * 0.55, 0.0, 0.6));
  vec3 lit = mix(sandShadow * 0.8, tone, 0.18 + 0.82 * vis * smoothstep(0.0, 0.6, ndl + 0.12)) + sunColor * tone * ndl * vis * 0.35;
  // Opaque, so the berms hide what is behind them; the edge breaks up into grains instead of blending.
  if (alpha < 0.03 + 0.9 * fract(sin(dot(floor(p * 22.0), vec2(12.9898, 78.233))) * 43758.5453)) discard;
  outColor = vec4(lit, 1.0);
}`;

const TRENCH_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `${WGSL_HEIGHT}
struct TrenchOut {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) cover: f32,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>) -> TrenchOut {
  var out: TrenchOut;
  out.cover = a_uv.x * a_uv.y;
  var w = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  w.y = w.y + aura.u_trench.z * out.cover + sandHeight(w.xz) * out.cover;
  out.world = w.xyz;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * w);
  return out;
}`);

const TRENCH_FRAGMENT_WGSL = wgslStage(["#include <a3d_shadow>"], /* wgsl */ `${WGSL_HEIGHT}
@fragment fn fs_main(@location(0) vWorld: vec3<f32>, @location(1) vCover: f32) -> @location(0) vec4<f32> {
  let p = vWorld.xz;
  let t = trailAt(p);
  let alpha = smoothstep(0.03, 0.22, max(t.r, t.g)) * smoothstep(0.0, 0.35, vCover);
  let e = aura.u_trench.w;
  let g = vec2<f32>(sandHeight(p + vec2<f32>(e, 0.0)) - sandHeight(p - vec2<f32>(e, 0.0)), sandHeight(p + vec2<f32>(0.0, e)) - sandHeight(p - vec2<f32>(0.0, e))) * vCover / (2.0 * e);
  let N = normalize(vec3<f32>(-g.x, 1.0, -g.y));
  let L = normalize(aura.u_sunDir);
  let dir = normalize(L.xz + vec2<f32>(1e-5));
  let rise = L.y / max(length(L.xz), 0.05);
  let here = sandHeight(p);
  var blocked = 0.0;
  for (var i = 1; i <= 5; i = i + 1) { let s = 0.55 * f32(i); blocked = max(blocked, sandHeight(p + dir * s) - here - s * rise); }
  let vis = (1.0 - smoothstep(0.02, 0.16, blocked) * 0.85) * a3dSunShadow(vWorld, N, L);
  let ndl = max(dot(N, L), 0.0);
  let tone = mix(mix(aura.u_sandSlope, aura.u_sandCrest, clamp(t.g * 1.5, 0.0, 1.0)), aura.u_sandShadow, clamp(t.r * 0.55, 0.0, 0.6));
  let lit = mix(aura.u_sandShadow * 0.8, tone, 0.18 + 0.82 * vis * smoothstep(0.0, 0.6, ndl + 0.12)) + aura.u_sunColor * tone * ndl * vis * 0.35;
  if (alpha < 0.03 + 0.9 * fract(sin(dot(floor(p * 22.0), vec2<f32>(12.9898, 78.233))) * 43758.5453)) { discard; }
  return vec4<f32>(lit, 1.0);
}`);

type Trail = ReturnType<typeof world.groundTrail>;
const makeTrail = (chapter: number, budget: { readonly span: number; readonly field: number }): Trail =>
  world.groundTrail({ id: `duneglide-sand-trail-${chapter}`, mode: "sand", span: budget.span, resolution: budget.field, windInfill: 0.05, bermHeight: BERM });

export function sandTrenchSpec(chapter: number, trail: Trail = makeTrail(chapter, TRENCH_BUDGETS.low)): AuraCustomMaterialSpec {
  const look = chapterLook(chapter), field = trail.handle.field, tone = (day: string, night: string) => linearOf(look.night ? night : day);
  return {
    glsl: { vertex: TRENCH_VERTEX, fragment: TRENCH_FRAGMENT },
    wgsl: { vertex: TRENCH_VERTEX_WGSL, fragment: TRENCH_FRAGMENT_WGSL },
    uniforms: {
      trailMap: { type: "texture2d", value: trail.handle.trailTexture },
      trench: { type: "vec4", value: [field.span, BERM, LIFT, field.span / field.resolution] },
      sandCrest: { type: "color3", value: [...tone("#f8cf86", "#9b91b8")] },
      sandSlope: { type: "color3", value: [...tone("#e0994f", "#665d86")] },
      sandShadow: { type: "color3", value: [...tone("#7f4628", "#242148")] },
      sunDir: { type: "vec3", value: [...keyDirection(look)] },
      sunColor: { type: "color3", value: [...linearOf(look.key.color)] }
    },
    receiveShadow: true
  };
}

export interface SandFrame {
  readonly x: number; readonly z: number;
  /** Unit heading. */
  readonly fx: number; readonly fz: number;
  /** Height of the board over the ground. */
  readonly alt: number;
  readonly speed: number; readonly bank: number; readonly vertical: number; readonly boosting: boolean;
  /** Over a deck, platform or roof: no sand there. */
  readonly raised: boolean;
}

/** Full below 4 m, gone at 13 m: cruise height still ploughs a shallower trench. */
export const washStrength = (alt: number): number => 1 - smooth(4, 13, alt);
/** Metres ahead of the rider where the wash meets the sand, so it lands on ground the chase camera shows. */
export const washLead = (alt: number): number => Math.max(3, 1.4 * alt + 4);

export function createSandTrench(chapter: number, terrain: Terrain, options: { readonly low?: boolean; readonly reducedMotion?: boolean } = {}) {
  const budget = options.low ? TRENCH_BUDGETS.low : TRENCH_BUDGETS.full, { span, divs } = budget, n = divs + 1, look = chapterLook(chapter);
  const trail = makeTrail(chapter, budget), drawn = drawnHeight(terrain), cover = sandCover(chapter);
  // The road ribbon follows the analytic surface, the terrain its coarser triangles: stay above both.
  const ground = (x: number, z: number): number => Math.max(drawn(x, z), terrain.heightAt(x, z), 0);
  const positions = new Float32Array(n * n * 3), normals = new Float32Array(n * n * 3), uvs = new Float32Array(n * n * 2), indices = new Uint32Array(divs * divs * 6);
  for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const v = j * n + i, edge = Math.max(Math.abs(i / divs - 0.5), Math.abs(j / divs - 0.5)) * 2;
    normals[v * 3 + 1] = 1;
    uvs[v * 2 + 1] = 1 - smooth(0.72, 0.94, edge); // no visible patch border
    if (i < divs && j < divs) for (const w of [v, v + n, v + 1, v + 1, v + n, v + n + 1]) indices[k++] = w;
  }
  const place = (cx: number, cz: number): void => {
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const v = j * n + i, x = cx - span / 2 + (i * span) / divs, z = cz - span / 2 + (j * span) / divs;
      positions[v * 3] = x; positions[v * 3 + 1] = ground(x, z); positions[v * 3 + 2] = z;
      uvs[v * 2] = cover(x, z);
    }
  };
  place(0, 0);
  const lumps = new GrainPool(budget.lumps, 9.8, 0.35), puffs = new PuffPool(budget.puffs, 1.4, 1.2);
  const flat = { castShadow: false, frustumCulled: false } as const, puffTint = linearOf(look.night ? "#7d749c" : "#e8b26c");
  const nodes = [
    geometry.custom(geometry.dynamic({ positions, normals, uvs, indices }), { name: "dune-sand-trail", material: material.custom(sandTrenchSpec(chapter, trail)), receiveShadow: true, ...flat }).runtime({ id: "dune-sand-trail", mutable: true }),
    instances.custom(lumpGeometry(17), { name: "dune-sand-lumps", material: material.pbr({ color: look.night ? "#7d749c" : "#d99a54", roughness: 0.96 }), receiveShadow: true, ...flat, transforms: Array.from({ length: budget.lumps }, () => ({ scale: 1e-4 })) }).runtime({ id: "dune-sand-lumps", mutable: true }),
    geometry.custom(puffGeometry(puffs), { name: "dune-sand-puffs", material: material.custom(puffSpec(puffTint)), receiveShadow: false, ...flat }).runtime({ id: "dune-sand-puffs", mutable: true })
  ];
  let random = seededRandom(chapter + 41), lastX = NaN, lastZ = NaN, patchX = NaN, patchZ = NaN, peak = 0, owed = 0, quiet = 99, craters = 0;
  let share: number | undefined;
  const shown = new Map<string, boolean>();
  const show = (app: AuraApp, id: string, on: boolean) => {
    const node = app.nodes.get?.(id);
    if (node && shown.get(id) !== on) { node.setVisible(on); shown.set(id, on); }
    return node;
  };
  const toss = (x: number, y: number, z: number, vx: number, vy: number, vz: number, k: number): void => {
    lumps.emit(x, y, z, vx, vy, vz, 0.1 + 0.2 * random() * k, 0.7 + random());
    if (random() < 0.3) puffs.emit(x, y + 0.2, z, vx * 0.55, vy * 0.45, vz * 0.55, 0.7, 2.6 + 1.6 * k, 0.8 + 0.5 * random(), 0.5);
  };
  return {
    nodes, trail, lumps, puffs,
    stats: () => ({ craters, lumps: lumps.count, puffs: puffs.count }),
    reset(): void {
      trail.handle.clear(); lumps.clear(); puffs.clear();
      random = seededRandom(chapter + 41); lastX = lastZ = NaN; peak = owed = 0; quiet = 99;
    },
    update(app: AuraApp, f: SandFrame, dtIn: number): void {
      const dt = Math.max(0, Math.min(0.1, dtIn)), v = Math.abs(f.speed);
      share ??= (({ full: 1, mobile: 0.45, minimal: 0, off: 0 })[pageGroundFxTier(app.backend)]) * (options.reducedMotion ? 0.35 : 1);
      const lead = washLead(f.alt), hx = f.x + f.fx * lead, hz = f.z + f.fz * lead;
      trail.handle.recenter(hx, hz);
      const sand = !f.raised && cover(hx, hz) > 0.05, power = sand ? washStrength(f.alt) * Math.min(1, v / 30) : 0;
      if (power > 0.05) {
        const d = Math.hypot(hx - lastX, hz - lastZ);
        if (d > 0.05 && d < 24) trail.handle.stampTireRut(lastX, lastZ, hx, hz, RUT, 0.3 + 0.65 * power);
        lastX = hx; lastZ = hz; quiet = 0;
      } else { lastX = lastZ = NaN; quiet += dt; }
      // Sand leaves the outer side in a turn and both sides under boost.
      const y = ground(hx, hz) + 0.25, rx = -f.fz, rz = f.fx, turn = smooth(0.25, 0.6, Math.abs(f.bank)), boost = f.boosting ? 1 : 0;
      owed = Math.min(30, owed + dt * power * share * (40 + turn * 260 + boost * 240));
      while (owed >= 1) {
        owed--;
        const turning = random() * (turn + boost + 0.2) < turn, side = turning ? Math.sign(f.bank) : random() < 0.5 ? -1 : 1;
        const out = (turning ? 6 : 2.4) + 5 * random(), up = (turning ? 4 : 5) + 4 * random() * (0.4 + boost), back = -3 * random();
        toss(hx + rx * side * 2.2 + f.fx * back, y, hz + rz * side * 2.2 + f.fz * back, rx * side * out + f.fx * v * 0.45, up, rz * side * out + f.fz * v * 0.45, 1);
      }
      peak = Math.max(peak, f.alt);
      if (f.alt < 3.2) {
        if (sand && peak > 5 && f.vertical < -5) {
          craters++; quiet = 0;
          trail.handle.stampFootprint(hx, hz, 3.4, 0.95);
          for (let i = 0, count = Math.round(130 * share); i < count; i++) {
            const a = i * 2.39996, out = 5 + 5 * random();
            toss(hx + Math.cos(a) * 3, y, hz + Math.sin(a) * 3, Math.cos(a) * out + f.fx * v * 0.3, 4 + 5 * random(), Math.sin(a) * out + f.fz * v * 0.3, 1.2);
          }
        }
        peak = f.alt;
      }
      const active = quiet < 40;
      if (active) { trail.handle.step(dt); trail.handle.flush(); }
      const patch = show(app, "dune-sand-trail", active), cx = Math.round(hx / 4) * 4, cz = Math.round(hz / 4) * 4;
      if (active && (cx !== patchX || cz !== patchZ)) {
        place((patchX = cx), (patchZ = cz));
        patch?.updateAttribute?.("position", { array: positions, skipBoundsRefresh: true });
        patch?.updateAttribute?.("uv", { array: uvs, skipBoundsRefresh: true });
      }
      const lumpNode = show(app, "dune-sand-lumps", lumps.active), puffNode = show(app, "dune-sand-puffs", puffs.active);
      if (lumps.step(dt, ground)) lumpNode?.setInstanceMatrices(lumps.matrices, lumps.capacity);
      if (puffs.step(dt)) {
        puffNode?.updateAttribute?.("position", { array: puffs.positions, skipBoundsRefresh: true });
        puffNode?.updateAttribute?.("normal", { array: puffs.normals, skipBoundsRefresh: true });
      }
    }
  };
}
