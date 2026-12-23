/**
 * PRD-10 T3.7 §8.5 — `GrassRuntime`: the Path S frame pass for `grass` nodes.
 * Per frame it rebuilds the 8 m chunk ring around the camera
 * (`grassChunkRing`), drops the chunks outside the view and issues one
 * instanced draw per 64 chunks with the
 * `prd10.grass` program (`grassPathSShaderSources`: GLSL on WebGL2, WGSL on
 * WebGPU; stratified jitter hash per instance, quadratic blade, density
 * falloff, analytic wind, terrain `heightBilinear` root placement).
 *
 * Tier behaviour (§7.1.5 defaults): blades on Medium+, camera-facing cards on
 * Low. Chunk state is a per-draw uniform — no instance buffers. The compiled
 * `grass` nodes (`grassRecords`, filled by the C-36 handler) are synced into the
 * pass every frame, so the handler needs no import of this module.
 */
import type {
  RenderBuffer,
  RenderDevice,
  RenderPass,
  RenderPassContext,
  RenderShaderProgram,
  UniformValue
} from "@aura3d/rendering";
import { Sampler, Texture, TextureBinding, VertexFormat } from "@aura3d/rendering";
import type { FrameContributorContext } from "@aura3d/rendering/contracts";
import {
  GRASS_CHUNK_SIZE,
  GRASS_MAX_CHUNKS_PER_DRAW,
  grassBladeIndices,
  grassBladeVertices,
  grassCardIndices,
  grassCardVertices,
  grassChunkRing,
  grassPathSShaderSources
} from "@aura3d/rendering/world";
import { colorToLinearRgba } from "../../agent-api/colorUtils.js";
import { grassRecords, windRecords } from "../../agent-api/compiler/world.js";
import { normalizeWind } from "../../agent-api/world/wind.js";
import { resolveTierValue, terrainRecordFor, type TerrainRecord } from "../../agent-api/world/terrain.js";
import { grassGrowthMask, type AuraGrassNode, type AuraGrassOptions, type GrassGrowthMask } from "../../agent-api/world/scatter.js";
import { tierForSettings } from "./WorldFramePasses.js";
import type { AuraWorldQualityTier } from "../../agent-api/world/types.js";

const BLADE_FORMAT = new VertexFormat([{ semantic: "uv", components: 2, offset: 0, shaderName: "a_blade" }]);
const CARD_FORMAT = BLADE_FORMAT; // same `a_blade` input; `u_cards` selects the card shape

interface GrassNodeState {
  readonly node: AuraGrassNode;
  readonly record: TerrainRecord;
  bladeVB: RenderBuffer | null;
  bladeIB: RenderBuffer | null;
  cardVB: RenderBuffer | null;
  cardIB: RenderBuffer | null;
  heightTex: Texture | null;
  /** `exclude` / `onLayers` growth mask; undefined until the first draw, null when grass grows everywhere. */
  mask: GrassGrowthMask | null | undefined;
  maskTex: Texture | null;
  /** Lowest and highest terrain height under the node (m), worked out on the first draw. */
  heights?: readonly [number, number];
}

interface GrassDeviceState {
  program: RenderShaderProgram | null;
  programFailure: string | null;
  heightTexByTerrain: Map<string, Texture>;
}

const deviceStates = new WeakMap<RenderDevice, GrassDeviceState>();
const nodes = new Map<string, GrassNodeState>();

function stateFor(device: RenderDevice): GrassDeviceState {
  let s = deviceStates.get(device);
  if (!s) {
    s = { program: null, programFailure: null, heightTexByTerrain: new Map() };
    deviceStates.set(device, s);
  }
  return s;
}

/** Register a grass node against its terrain record (called by the C-36 handler). */
export function registerGrassNode(node: AuraGrassNode): boolean {
  const record = terrainRecordFor(node.options.terrain.id);
  if (!record) return false;
  nodes.set(node.id, { node, record, bladeVB: null, bladeIB: null, cardVB: null, cardIB: null, heightTex: null, mask: undefined, maskTex: null });
  return true;
}

export function unregisterGrassNode(id: string): void {
  const st = nodes.get(id);
  if (!st) return;
  st.bladeVB?.dispose();
  st.bladeIB?.dispose();
  st.cardVB?.dispose();
  st.cardIB?.dispose();
  st.maskTex?.dispose();
  nodes.delete(id);
}

/**
 * Mirror the compiled grass nodes into the pass: register new ones (when their terrain record exists), drop removed
 * ones. Returns true when at least one grass node can draw.
 */
export function syncGrassNodes(): boolean {
  for (const id of [...nodes.keys()]) {
    if (grassRecords.get(id) !== nodes.get(id)!.node) unregisterGrassNode(id);
  }
  for (const [id, node] of grassRecords) {
    if (!nodes.has(id)) registerGrassNode(node);
  }
  return nodes.size > 0;
}

/** Ids of the grass nodes the pass draws (diagnostics and tests). */
export function grassNodeIds(): readonly string[] {
  return [...nodes.keys()];
}

/** Grass program state for a device (diagnostics and tests). */
export function grassProgramStatus(device: RenderDevice): { readonly compiled: boolean; readonly failure: string | null } {
  const ds = deviceStates.get(device);
  return { compiled: !!ds?.program && !ds.program.disposed, failure: ds?.programFailure ?? null };
}

const NEAREST = new Sampler({ magFilter: "nearest", minFilter: "nearest", addressU: "clamp-to-edge", addressV: "clamp-to-edge" });

function heightTexture(ds: GrassDeviceState, record: TerrainRecord): Texture | null {
  const key = record.node.id;
  let t = ds.heightTexByTerrain.get(key);
  if (t) return t;
  const g = record.grid;
  if (!g) return null;
  const out = new Float32Array(g.heights.length * 4);
  for (let i = 0; i < g.heights.length; i += 1) out[i * 4] = g.heights[i]!;
  t = new Texture({ width: g.columns, height: g.rows, format: "rgba32f", colorSpace: "linear", label: `prd10.grass.${key}.height`, data: out });
  ds.heightTexByTerrain.set(key, t);
  return t;
}

function maskTexture(st: GrassNodeState): Texture {
  if (st.maskTex) return st.maskTex;
  const mask = st.mask;
  const data = new Uint8Array((mask ? mask.data.length : 1) * 4).fill(255);
  if (mask) for (let i = 0; i < mask.data.length; i += 1) data[i * 4] = mask.data[i]!;
  return st.maskTex = new Texture({ width: mask?.columns ?? 1, height: mask?.rows ?? 1, format: "rgba8", colorSpace: "linear", label: `prd10.grass.${st.node.id}.mask`, data });
}

/** False when no blade of the chunk can grow: it lies outside the terrain rectangle or on masked ground only. */
export function grassChunkGrows(chunk: { readonly originX: number; readonly originZ: number; readonly size: number },
  record: Pick<TerrainRecord, "origin" | "size">, mask: GrassGrowthMask | null | undefined): boolean {
  const u0 = (chunk.originX - record.origin[0]) / record.size[0], u1 = u0 + chunk.size / record.size[0];
  const v0 = (chunk.originZ - record.origin[2]) / record.size[1], v1 = v0 + chunk.size / record.size[1];
  if (u1 < 0 || v1 < 0 || u0 > 1 || v0 > 1) return false;
  if (!mask) return true;
  const cell = (value: number, count: number): number => Math.max(0, Math.min(count - 1, Math.floor(value * count)));
  for (let row = cell(v0, mask.rows); row <= cell(v1, mask.rows); row += 1) {
    for (let column = cell(u0, mask.columns); column <= cell(u1, mask.columns); column += 1) if (mask.data[row * mask.columns + column] !== 0) return true;
  }
  return false;
}

function terrainHeights(st: GrassNodeState): readonly [number, number] {
  let low = Infinity, high = -Infinity;
  for (const height of st.record.grid!.heights) { if (height < low) low = height; if (height > high) high = height; }
  const a = low * st.record.heightScale, b = high * st.record.heightScale;
  return [Math.min(a, b), Math.max(a, b)];
}

/**
 * True when a chunk's blades can reach the view: some corner of its box lies inside each side plane of the frustum. The
 * box is the chunk grown by `reach` (lean, wind and width) between two heights. The near and far planes are not tested,
 * so the answer does not depend on the depth convention.
 */
export function grassChunkInView(chunk: { readonly originX: number; readonly originZ: number; readonly size: number },
  heights: readonly [number, number], reach: number, viewProjection: ArrayLike<number>): boolean {
  const m = viewProjection;
  let left = 0, right = 0, below = 0, above = 0, behind = 0;
  for (let corner = 0; corner < 8; corner += 1) {
    const x = corner & 1 ? chunk.originX + chunk.size + reach : chunk.originX - reach;
    const y = corner & 2 ? heights[1] : heights[0];
    const z = corner & 4 ? chunk.originZ + chunk.size + reach : chunk.originZ - reach;
    const cx = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
    const cy = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
    const cw = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
    if (cx < -cw) left += 1;
    if (cx > cw) right += 1;
    if (cy < -cw) below += 1;
    if (cy > cw) above += 1;
    if (cw <= 0) behind += 1;
  }
  return left < 8 && right < 8 && below < 8 && above < 8 && behind < 8;
}

function tierOpts(node: AuraGrassNode, tier: string): { radius: number; density: number; bladeHeight: readonly [number, number]; bladeWidth: number } {
  const o = node.options as AuraGrassOptions;
  return {
    radius: resolveTierValue<number>(o.radius ?? { low: 15, medium: 30, high: 45, ultra: 60 }, tier as AuraWorldQualityTier) ?? 30,
    density: resolveTierValue<number>(o.density ?? { low: 0, medium: 10, high: 20, ultra: 32 }, tier as AuraWorldQualityTier) ?? 0,
    bladeHeight: o.bladeHeight ?? [0.18, 0.42],
    bladeWidth: o.bladeWidth ?? 0.035
  };
}

function grassProgram(device: RenderDevice, ds: GrassDeviceState): RenderShaderProgram | null {
  if (ds.program && !ds.program.disposed) return ds.program;
  ds.program = null;
  if (ds.programFailure !== null) return null;
  try {
    ds.program = device.createShaderProgram(grassPathSShaderSources());
  } catch (error) {
    ds.programFailure = error instanceof Error ? error.message : String(error);
  }
  return ds.program;
}

/**
 * The Path S grass pass (`prd10.grass`), emitted by the `prd10.world` contributor right after the terrain pass when a
 * grass node is registered. One instanced draw per 64 visible 8 m chunks of the ring around the camera: `density` blades per m²
 * (capped at 1024 per chunk) on Medium+, an eighth as many camera-facing cards on Low. Blades root on the node's
 * terrain (or the heightfield baked from `world.grass({ heightAt, bounds })`) and are dropped outside its rectangle.
 * Wind comes from the first `world.wind` node (else the defaults) and the frame time.
 */
export function grassOpaquePass(ctx: FrameContributorContext): RenderPass {
  return {
    name: "prd10.grass",
    reads: [],
    writes: ["prd10.grass.color"],
    execute(rp: RenderPassContext) {
      const device = rp.device;
      const camera = ctx.camera;
      if (!camera || nodes.size === 0) return;
      const ds = stateFor(device);
      const program = grassProgram(device, ds);
      if (!program) return;
      const tier = tierForSettings(ctx.tier);
      const wind = windRecords.values().next().value?.wind ?? normalizeWind();
      const windDirStrength = new Float32Array([wind.direction[0], wind.direction[2], wind.strength, ctx.timeSeconds ?? 0]);
      const windGust = new Float32Array([wind.gust, wind.gustFrequency, wind.turbulence, 0]);
      for (const st of nodes.values()) {
        const o = tierOpts(st.node, tier);
        const useCards = tier === "low";
        if (o.density <= 0 && !useCards) continue;
        const heightTex = st.heightTex ??= heightTexture(ds, st.record);
        if (!heightTex) continue;
        const g = st.record.grid!;
        if (st.mask === undefined) st.mask = grassGrowthMask(st.node.options, st.record);
        const maskTex = maskTexture(st);
        const tallest = Math.max(o.bladeHeight[0], o.bladeHeight[1]);
        // Furthest a blade tip leaves its root: lean, wind (gust and sway at their peak) and its own width.
        const sway = 0.35 * tallest * (1.25 * Math.abs(wind.strength) + Math.abs(wind.gust));
        const reach = tallest * 0.5 + sway + o.bladeWidth * 3;
        const heights = st.heights ??= terrainHeights(st);
        const span: readonly [number, number] = [heights[0] - (sway * sway) / (2 * Math.max(0.01, Math.min(o.bladeHeight[0], o.bladeHeight[1]))), heights[1] + tallest];
        const ring = grassChunkRing([camera.position[0], camera.position[2]], o.radius, GRASS_CHUNK_SIZE)
          .filter((chunk) => grassChunkInView(chunk, span, reach, camera.viewProjectionMatrix) && grassChunkGrows(chunk, st.record, st.mask));
        if (ring.length === 0) continue;
        // Low tier with density 0 (the default) still draws sparse cards: 1.25 cards per m² before the 1/8 thinning.
        const density = o.density > 0 ? o.density : 10;
        const perChunk = Math.min(1024, Math.max(1, Math.round(density * GRASS_CHUNK_SIZE * GRASS_CHUNK_SIZE * (useCards ? 0.125 : 1))));
        const vb = useCards
          ? (st.cardVB ??= device.createBuffer("vertex", grassCardVertices().byteLength, grassCardVertices()))
          : (st.bladeVB ??= device.createBuffer("vertex", grassBladeVertices().byteLength, grassBladeVertices()));
        const ib = useCards
          ? (st.cardIB ??= device.createBuffer("index", grassCardIndices().byteLength, grassCardIndices()))
          : (st.bladeIB ??= device.createBuffer("index", grassBladeIndices().byteLength, grassBladeIndices()));
        const base = st.node.options.colorFromTerrain === false ? [0.4, 0.5, 0.2] : [0.25, 0.42, 0.14];
        const tip = st.node.options.tipColor ? colorToLinearRgba(st.node.options.tipColor) : [0.55, 0.7, 0.3, 1] as const;
        for (let first = 0; first < ring.length; first += GRASS_MAX_CHUNKS_PER_DRAW) {
          const count = Math.min(GRASS_MAX_CHUNKS_PER_DRAW, ring.length - first);
          const chunks = new Float32Array(GRASS_MAX_CHUNKS_PER_DRAW * 4);
          for (let i = 0; i < count; i += 1) {
            const chunk = ring[first + i]!;
            chunks.set([chunk.originX, chunk.originZ, chunk.size, chunk.seed], i * 4);
          }
          const uniforms = new Map<string, UniformValue>([
            ["u_viewProjection", camera.viewProjectionMatrix],
            ["u_cameraPosition", new Float32Array([camera.position[0], camera.position[1], camera.position[2]])],
            ["u_grassChunks", chunks],
            ["u_grassBladeCount", perChunk],
            ["u_grassRadius", o.radius],
            ["u_grassBladeHeight", new Float32Array(o.bladeHeight)],
            ["u_grassBladeWidth", o.bladeWidth],
            ["u_terrain", new Float32Array([st.record.origin[0], st.record.origin[2], st.record.size[0], st.record.size[1]])],
            ["u_heightScale", st.record.heightScale],
            ["u_heightTexSize", new Float32Array([g.columns, g.rows])],
            ["u_height", new TextureBinding({ name: "u_height", texture: heightTex, sampler: NEAREST })],
            ["u_grassMaskSize", new Float32Array([maskTex.width, maskTex.height])],
            ["u_grassMask", new TextureBinding({ name: "u_grassMask", texture: maskTex, sampler: NEAREST })],
            ["u_windDirStrength", windDirStrength],
            ["u_windGust", windGust],
            ["u_grassColor", new Float32Array([base[0]!, base[1]!, base[2]!, 0.8])],
            ["u_tipColor", new Float32Array([tip[0] ?? 0.55, tip[1] ?? 0.7, tip[2] ?? 0.3])],
            ["u_cards", useCards ? 1 : 0]
          ]);
          device.draw({
            label: `prd10.grass.${st.node.id}`,
            topology: "triangles",
            renderState: { depthTest: true, depthWrite: true, cullMode: "none", blend: false, depthCompare: "less-equal" },
            vertexBuffer: vb,
            vertexFormat: useCards ? CARD_FORMAT : BLADE_FORMAT,
            vertexCount: useCards ? 4 : 7,
            indexBuffer: ib,
            indexType: "uint16",
            indexCount: useCards ? 6 : 15,
            instanceCount: perChunk * count,
            shader: program,
            uniforms
          });
        }
      }
    }
  };
}
