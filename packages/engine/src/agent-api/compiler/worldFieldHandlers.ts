/**
 * Scene-compiler handlers for the runtime-updated world fields and weather volumes:
 *
 * - `paintSurface` (`world.paintSurface`): a flat surface shaded by the paint material; every frame it stamps the
 *   `splatBy` runtime nodes, advances drying and ripples and re-uploads the atlas / ripple textures when they changed.
 * - `groundTrail` (`world.groundTrail`): a displaced snow / sand / mud grid; footprints for `trampleBy`, ruts for
 *   `rutsBy`, infill each frame, trail texture upload on change, optional `follow` recentring.
 * - `tireTrails` (`effects.tireTrails`): the ring-buffer ribbon as one transparent world-space draw; `wheels` runtime
 *   nodes lay marks, vertices re-upload when the ribbon changed.
 * - `volumetricTornado` (`effects.tornado`): a bounding-cylinder proxy shaded by the raymarched funnel, plus instanced
 *   orbiting debris from the vortex simulation.
 * - `occludedRain` (`weather.rain`): instanced streaks and splash rings animated in the vertex stage, occluded by a
 *   top-down height map that a collect-phase frame contributor bakes from the frame's opaque render items.
 *
 * Loaded lazily by `compiler/handlers.ts` (`ensureWorldFieldHandlers`), so apps that use none of these pay nothing.
 */

import {
  Geometry,
  IndexBuffer,
  InstancedPBRMaterial,
  VertexBuffer,
  VertexFormat,
  computeBounds,
  type RenderItem
} from "@aura3d/rendering";
import { registerFrameContributor, type FrameContributor } from "@aura3d/rendering/contracts";
import type { NodeHandler } from "../../contracts/compiler.js";
import { AuraRuntimeError } from "../../contracts/runtimeError.js";
import type { AuraCustomMaterialSpec, AuraVec3 } from "../nodes/types.js";
import { runtimeNodeQueryState } from "../runtimeNodeQuerySeam.js";
import { createCustomShaderMaterial, type AuraCustomShaderMaterial } from "./customMaterial.js";
import { frameDelta, registryOf, runtimeWorldPosition, visible, worldMatrixOf, type TimeTracker, type TransformNode } from "./worldHandlerShared.js";
import {
  groundTrailRecordFor,
  paintSurfaceRecordFor,
  tireTrailsRecordFor,
  type AuraGroundTrailNode,
  type AuraPaintSurfaceNode,
  type AuraTireTrailsNode
} from "../world/trails.js";
import { createVolumetricTornadoShaderSpec, occludedRainRecordFor, tornadoRecordFor, type AuraOccludedRainNode, type AuraTornadoNode, type OccludedRainRecord } from "../world/weatherSystems.js";
import {
  RAIN_SPLASH_FRAGMENT_GLSL,
  RAIN_SPLASH_FRAGMENT_WGSL,
  RAIN_SPLASH_VERTEX_GLSL,
  RAIN_SPLASH_VERTEX_WGSL,
  RAIN_STREAK_FRAGMENT_GLSL,
  RAIN_STREAK_FRAGMENT_WGSL,
  RAIN_STREAK_VERTEX_GLSL,
  RAIN_STREAK_VERTEX_WGSL
} from "../world/occludedRainMaterial.js";
import { setMaterialInstanceColorTarget } from "../../production-runtime/ModelMaterialOverrides.js";

const OWNER = "prd10" as const;

const P3N3U2 = new VertexFormat([
  { semantic: "position", components: 3, offset: 0 },
  { semantic: "normal", components: 3, offset: 12 },
  { semantic: "uv", components: 2, offset: 24 }
]);

const P3N3U2C4 = new VertexFormat([
  { semantic: "position", components: 3, offset: 0 },
  { semantic: "normal", components: 3, offset: 12 },
  { semantic: "uv", components: 2, offset: 24 },
  { semantic: "color", components: 4, offset: 32 }
]);

/** Flat `sizeX × sizeZ` grid in XZ centred on the origin, facing +Y, `segments` cells per side, uv in [0, 1]. */
export function buildFlatGridGeometry(sizeX: number, sizeZ: number, segments: number): Geometry {
  const n = Math.max(1, Math.floor(segments));
  const count = (n + 1) * (n + 1);
  const vb = new VertexBuffer(P3N3U2, count);
  const f = vb.floats;
  for (let j = 0; j <= n; j += 1) {
    for (let i = 0; i <= n; i += 1) {
      const o = (j * (n + 1) + i) * 8;
      const u = i / n, v = j / n;
      f[o] = (u - 0.5) * sizeX; f[o + 1] = 0; f[o + 2] = (v - 0.5) * sizeZ;
      f[o + 3] = 0; f[o + 4] = 1; f[o + 5] = 0;
      f[o + 6] = u; f[o + 7] = v;
    }
  }
  const indices = new Uint32Array(n * n * 6);
  let k = 0;
  for (let j = 0; j < n; j += 1) {
    for (let i = 0; i < n; i += 1) {
      const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
      indices[k++] = a; indices[k++] = c; indices[k++] = b;
      indices[k++] = b; indices[k++] = c; indices[k++] = d;
    }
  }
  vb.markDirtyRange(0, vb.data.byteLength);
  return new Geometry(vb, new IndexBuffer(indices, count), "triangles", computeBounds(vb));
}

/** Unit quad in XY (uv in [0, 1]) for vertex-stage expanded billboards. */
function billboardQuadGeometry(): Geometry {
  const vb = new VertexBuffer(P3N3U2, 4);
  const corners = [[0, 0], [1, 0], [1, 1], [0, 1]] as const;
  corners.forEach(([u, v], i) => {
    vb.setAttribute(i, "position", [u - 0.5, v - 0.5, 0]);
    vb.setAttribute(i, "normal", [0, 0, 1]);
    vb.setAttribute(i, "uv", [u, v]);
  });
  return new Geometry(vb, new IndexBuffer([0, 1, 2, 0, 2, 3], 4), "triangles", computeBounds(vb));
}

function translation(x: number, y: number, z: number): Float32Array {
  const m = new Float32Array(16);
  m[0] = 1; m[5] = 1; m[10] = 1; m[15] = 1;
  m[12] = x; m[13] = y; m[14] = z;
  return m;
}

function material(spec: AuraCustomMaterialSpec, label: string): AuraCustomShaderMaterial {
  return createCustomShaderMaterial(spec, label);
}

/* ------------------------------------------------------------ paint surface -- */

interface PaintGpu {
  readonly geometry: Geometry;
  readonly material: AuraCustomShaderMaterial;
  readonly time: TimeTracker;
  readonly lastSplat: Map<string, AuraVec3>;
  readonly label: string;
}

const paintGpu = new WeakMap<object, PaintGpu>();

export const paintSurfaceHandler: NodeHandler<{ readonly kind: "paintSurface" }> = {
  kind: "paintSurface",
  owner: OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraPaintSurfaceNode;
    const record = paintSurfaceRecordFor(node.id);
    if (!record) throw new AuraRuntimeError("unknown-node-kind", `world.paintSurface "${node.id}": no paint field is registered for this id; build the node with world.paintSurface(...)`);
    const { field } = record;
    const label = `world.paint-surface.${node.id}`;
    const segments = Math.max(4, Math.min(64, Math.round(Math.max(field.width, field.depth) / 2)));
    paintGpu.set(rawNode, {
      geometry: buildFlatGridGeometry(field.width, field.depth, segments),
      material: material(record.handle.shaderSpec(), label),
      time: { last: null },
      lastSplat: new Map(),
      label
    });
    out.feature("world.paintSurface");
  },
  update(rawNode, handle, ctx, out, timeMs) {
    const node = rawNode as unknown as AuraPaintSurfaceNode & TransformNode;
    const gpu = paintGpu.get(rawNode);
    const record = paintSurfaceRecordFor(node.id);
    if (!gpu || !record) return;
    const dt = frameDelta(gpu.time, timeMs);
    const world = worldMatrixOf(node, handle);
    const surfaceY = world[13]!;
    for (const splatter of node.options.splatBy ?? []) {
      const p = runtimeWorldPosition(ctx, splatter.node);
      if (!p) continue;
      const radius = splatter.radius ?? 0.6;
      if (Math.abs(p[1] - surfaceY) > (splatter.maxHeight ?? 1.5)) continue;
      const last = gpu.lastSplat.get(splatter.node);
      if (last && Math.hypot(p[0] - last[0], p[2] - last[2]) < radius * 0.5) continue;
      if (record.handle.splat(p[0], p[2], radius, splatter.team)) gpu.lastSplat.set(splatter.node, [p[0], p[1], p[2]]);
    }
    record.handle.step(dt);
    record.handle.flush();
    if (!visible(node, handle)) return;
    out.addItems([{
      geometry: gpu.geometry,
      material: gpu.material,
      // The atlas is addressed in world XZ over the field rectangle; the surface lies flat at the node's height.
      modelMatrix: translation(record.field.originX, surfaceY + 0.002, record.field.originZ),
      castShadow: false,
      receiveShadow: true,
      label: gpu.label
    } satisfies RenderItem]);
  },
  dispose(rawNode) {
    const gpu = paintGpu.get(rawNode);
    if (!gpu) return;
    gpu.geometry.dispose();
    gpu.material.dispose();
    paintGpu.delete(rawNode);
  }
};

/* ------------------------------------------------------------- ground trail -- */

interface TrailGpu {
  readonly geometry: Geometry;
  readonly material: AuraCustomShaderMaterial;
  readonly time: TimeTracker;
  readonly lastFoot: Map<string, AuraVec3>;
  readonly lastRut: Map<string, AuraVec3>;
  readonly cell: number;
  readonly label: string;
}

const trailGpu = new WeakMap<object, TrailGpu>();

export const groundTrailHandler: NodeHandler<{ readonly kind: "groundTrail" }> = {
  kind: "groundTrail",
  owner: OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraGroundTrailNode & TransformNode;
    const record = groundTrailRecordFor(node.id);
    if (!record) throw new AuraRuntimeError("unknown-node-kind", `world.groundTrail "${node.id}": no trail field is registered for this id; build the node with world.groundTrail(...)`);
    const segments = Math.max(16, Math.min(320, Math.floor(node.options.meshSegments ?? 160)));
    const world = worldMatrixOf(node, undefined);
    record.field.recenter(world[12]!, world[14]!);
    const label = `world.ground-trail.${node.id}`;
    trailGpu.set(rawNode, {
      geometry: buildFlatGridGeometry(record.field.span, record.field.span, segments),
      material: material(record.handle.shaderSpec(), label),
      time: { last: null },
      lastFoot: new Map(),
      lastRut: new Map(),
      cell: record.field.span / segments,
      label
    });
    out.feature("world.groundTrail");
  },
  update(rawNode, handle, ctx, out, timeMs) {
    const node = rawNode as unknown as AuraGroundTrailNode & TransformNode;
    const gpu = trailGpu.get(rawNode);
    const record = groundTrailRecordFor(node.id);
    if (!gpu || !record) return;
    const options = node.options;
    const dt = frameDelta(gpu.time, timeMs);
    const world = worldMatrixOf(node, handle);
    const groundY = world[13]!;
    let centerX = world[12]!, centerZ = world[14]!;
    if (options.follow) {
      const focus = runtimeWorldPosition(ctx, options.follow);
      if (focus) {
        record.handle.recenter(focus[0], focus[2]);
        // Snap the mesh to its own grid so vertices do not swim over the world-locked trail texture.
        centerX = Math.round(focus[0] / gpu.cell) * gpu.cell;
        centerZ = Math.round(focus[2] / gpu.cell) * gpu.cell;
      }
    }
    const footRadius = options.footprintRadius ?? 0.16;
    for (const id of options.trampleBy ?? []) {
      const p = runtimeWorldPosition(ctx, id);
      if (!p || p[1] - groundY > 1.5) continue;
      const last = gpu.lastFoot.get(id);
      const dx = last ? p[0] - last[0] : 0, dz = last ? p[2] - last[2] : 0;
      const moved = Math.hypot(dx, dz);
      if (last && moved < footRadius * 2.6) continue;
      record.handle.stampFootprint(p[0], p[2], footRadius, undefined, moved > 1e-4 ? Math.atan2(dx, dz) : 0);
      gpu.lastFoot.set(id, [p[0], p[1], p[2]]);
    }
    for (const id of options.rutsBy ?? []) {
      const p = runtimeWorldPosition(ctx, id);
      if (!p) continue;
      const last = gpu.lastRut.get(id);
      gpu.lastRut.set(id, [p[0], p[1], p[2]]);
      if (!last || p[1] - groundY > 1.5) continue;
      const moved = Math.hypot(p[0] - last[0], p[2] - last[2]);
      if (moved > 1e-3 && moved < 5) record.handle.stampTireRut(last[0], last[2], p[0], p[2], options.rutWidth ?? 0.3);
    }
    record.handle.step(dt);
    record.handle.flush();
    if (!visible(node, handle)) return;
    out.addItems([{
      geometry: gpu.geometry,
      material: gpu.material,
      modelMatrix: translation(centerX, groundY, centerZ),
      castShadow: false,
      receiveShadow: true,
      frustumCulled: false,
      label: gpu.label
    } satisfies RenderItem]);
  },
  dispose(rawNode) {
    const gpu = trailGpu.get(rawNode);
    if (!gpu) return;
    gpu.geometry.dispose();
    gpu.material.dispose();
    trailGpu.delete(rawNode);
  }
};

/* -------------------------------------------------------------- tire trails -- */

interface TireGpu {
  readonly geometry: Geometry;
  readonly vertexBuffer: VertexBuffer;
  readonly material: AuraCustomShaderMaterial;
  readonly time: TimeTracker;
  readonly lastWheel: Map<string, AuraVec3>;
  revision: number;
  readonly label: string;
}

const tireGpu = new WeakMap<object, TireGpu>();

/** Copy the ribbon ring buffer into the interleaved position / normal / uv / colour vertex buffer. */
export function writeTireRibbonVertices(target: VertexBuffer, buffers: { readonly positions: Float32Array; readonly normals: Float32Array; readonly uvs: Float32Array; readonly colors: Float32Array }): void {
  const f = target.floats;
  const count = target.vertexCount;
  for (let i = 0; i < count; i += 1) {
    const o = i * 12;
    f[o] = buffers.positions[i * 3]!; f[o + 1] = buffers.positions[i * 3 + 1]!; f[o + 2] = buffers.positions[i * 3 + 2]!;
    f[o + 3] = buffers.normals[i * 3]!; f[o + 4] = buffers.normals[i * 3 + 1]!; f[o + 5] = buffers.normals[i * 3 + 2]!;
    f[o + 6] = buffers.uvs[i * 2]!; f[o + 7] = buffers.uvs[i * 2 + 1]!;
    f[o + 8] = buffers.colors[i * 4]!; f[o + 9] = buffers.colors[i * 4 + 1]!; f[o + 10] = buffers.colors[i * 4 + 2]!; f[o + 11] = buffers.colors[i * 4 + 3]!;
  }
  target.markDirtyRange(0, target.data.byteLength);
}

/** Sideways share of a node's planar velocity relative to its facing (+Z of its world matrix), in [0, 1]. */
export function measuredSlip(world: Float32Array | undefined, vx: number, vz: number): number {
  const speed = Math.hypot(vx, vz);
  if (speed < 0.5) return 0;
  const fx = world ? world[8]! : 0, fz = world ? world[10]! : 1;
  const fl = Math.hypot(fx, fz) || 1;
  return Math.min(1, Math.abs((fx / fl) * (vz / speed) - (fz / fl) * (vx / speed)));
}

export const tireTrailsHandler: NodeHandler<{ readonly kind: "tireTrails" }> = {
  kind: "tireTrails",
  owner: OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraTireTrailsNode;
    const record = tireTrailsRecordFor(node.id);
    if (!record) throw new AuraRuntimeError("unknown-node-kind", `effects.tireTrails "${node.id}": no ribbon is registered for this id; build the node with effects.tireTrails(...)`);
    const buffers = record.buffer.getGeometryBuffers();
    const vertexBuffer = new VertexBuffer(P3N3U2C4, buffers.maxSegments * 4);
    writeTireRibbonVertices(vertexBuffer, buffers);
    const label = `effects.tire-trails.${node.id}`;
    tireGpu.set(rawNode, {
      geometry: new Geometry(vertexBuffer, new IndexBuffer(buffers.indices, buffers.maxSegments * 4), "triangles", { min: [-1e4, -1e3, -1e4], max: [1e4, 1e3, 1e4] }),
      vertexBuffer,
      material: material(record.handle.shaderSpec(), label),
      time: { last: null },
      lastWheel: new Map(),
      revision: buffers.revision,
      label
    });
    out.feature("vfx.tireTrails");
  },
  update(rawNode, handle, ctx, out, timeMs) {
    const node = rawNode as unknown as AuraTireTrailsNode & TransformNode;
    const gpu = tireGpu.get(rawNode);
    const record = tireTrailsRecordFor(node.id);
    if (!gpu || !record) return;
    const dt = frameDelta(gpu.time, timeMs);
    const groundY = worldMatrixOf(node, handle)[13]!;
    const registry = registryOf(ctx);
    for (const wheel of node.options.wheels ?? []) {
      const p = runtimeWorldPosition(ctx, wheel.node);
      if (!p) continue;
      const last = gpu.lastWheel.get(wheel.node);
      gpu.lastWheel.set(wheel.node, [p[0], p[1], p[2]]);
      if (!last || dt <= 0) continue;
      if (p[1] - groundY > (wheel.maxHeight ?? 0.6)) { record.handle.breakTrack(wheel.node); continue; }
      const vx = (p[0] - last[0]) / dt, vz = (p[2] - last[2]) / dt;
      const wheelHandle = registry?.get(wheel.node);
      const facing = wheelHandle && "snapshot" in wheelHandle ? runtimeNodeQueryState(wheelHandle)?.worldMatrix : undefined;
      record.handle.addSample({
        trackId: wheel.node,
        x: p[0], y: p[1], z: p[2],
        slip: wheel.slip ?? measuredSlip(facing, vx, vz),
        speed: Math.hypot(vx, vz),
        surface: wheel.surface ?? "tarmac",
        ...(wheel.width !== undefined ? { width: wheel.width } : {})
      });
    }
    record.handle.step(dt);
    const buffers = record.buffer.getGeometryBuffers();
    if (buffers.revision !== gpu.revision) {
      gpu.revision = buffers.revision;
      writeTireRibbonVertices(gpu.vertexBuffer, buffers);
    }
    if (!visible(node, handle) || buffers.activeSegments === 0) return;
    out.addItems([{
      geometry: gpu.geometry,
      material: gpu.material,
      modelMatrix: translation(0, 0, 0),
      castShadow: false,
      receiveShadow: false,
      frustumCulled: false,
      label: gpu.label
    } satisfies RenderItem]);
  },
  dispose(rawNode) {
    const gpu = tireGpu.get(rawNode);
    if (!gpu) return;
    gpu.geometry.dispose();
    gpu.material.dispose();
    tireGpu.delete(rawNode);
  }
};

/* ---------------------------------------------------------------- tornado -- */

interface TornadoGpu {
  readonly proxy: Geometry;
  readonly material: AuraCustomShaderMaterial;
  readonly debris: Geometry | null;
  readonly debrisMaterial: InstancedPBRMaterial | null;
  readonly debrisTransforms: Float32Array | null;
  readonly time: TimeTracker;
  readonly label: string;
}

const tornadoGpu = new WeakMap<object, TornadoGpu>();

/** Closed cylinder of `radius` from y = 0 to `height` (outward normals; drawn back faces only by the funnel material). */
export function buildProxyCylinderGeometry(radius: number, height: number, segments = 32): Geometry {
  const ring = segments + 1;
  const count = ring * 2 + 2;
  const vb = new VertexBuffer(P3N3U2, count);
  for (let i = 0; i <= segments; i += 1) {
    const a = (i / segments) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    vb.setAttribute(i, "position", [c * radius, 0, s * radius]);
    vb.setAttribute(i, "normal", [c, 0, s]);
    vb.setAttribute(i, "uv", [i / segments, 0]);
    vb.setAttribute(ring + i, "position", [c * radius, height, s * radius]);
    vb.setAttribute(ring + i, "normal", [c, 0, s]);
    vb.setAttribute(ring + i, "uv", [i / segments, 1]);
  }
  const bottom = ring * 2, top = bottom + 1;
  vb.setAttribute(bottom, "position", [0, 0, 0]); vb.setAttribute(bottom, "normal", [0, -1, 0]); vb.setAttribute(bottom, "uv", [0.5, 0]);
  vb.setAttribute(top, "position", [0, height, 0]); vb.setAttribute(top, "normal", [0, 1, 0]); vb.setAttribute(top, "uv", [0.5, 1]);
  const indices: number[] = [];
  for (let i = 0; i < segments; i += 1) {
    const a = i, b = i + 1, c = ring + i, d = ring + i + 1;
    indices.push(a, c, b, b, c, d);
    indices.push(bottom, a, b);
    indices.push(top, d, c);
  }
  return new Geometry(vb, new IndexBuffer(indices, count), "triangles", computeBounds(vb));
}

function debrisChunkGeometry(): Geometry {
  const s = 0.5;
  const positions = [[s, 0, 0], [-s, 0, 0], [0, s, 0], [0, -s, 0], [0, 0, s * 0.6], [0, 0, -s * 0.6]] as const;
  const faces = [[0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4], [2, 0, 5], [1, 2, 5], [3, 1, 5], [0, 3, 5]] as const;
  const format = new VertexFormat([{ semantic: "position", components: 3, offset: 0 }, { semantic: "normal", components: 3, offset: 12 }]);
  const vb = new VertexBuffer(format, faces.length * 3);
  let v = 0;
  for (const [a, b, c] of faces) {
    const pa = positions[a], pb = positions[b], pc = positions[c];
    const ux = pb[0] - pa[0], uy = pb[1] - pa[1], uz = pb[2] - pa[2];
    const wx = pc[0] - pa[0], wy = pc[1] - pa[1], wz = pc[2] - pa[2];
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    for (const p of [pa, pb, pc]) {
      vb.setAttribute(v, "position", [p[0], p[1], p[2]]);
      vb.setAttribute(v, "normal", [nx, ny, nz]);
      v += 1;
    }
  }
  return new Geometry(vb, null, "triangles", computeBounds(vb));
}

/** Funnel proxy radius: the shader's bounding-cylinder radius (`maxR`) plus a margin. */
export function tornadoProxyRadius(system: { readonly baseRadius: number; readonly topRadius: number; readonly bendAmplitude: number }): number {
  return Math.max(system.topRadius * 1.9, system.baseRadius * 4.2) + system.bendAmplitude + 2.5;
}

export const tornadoHandler: NodeHandler<{ readonly kind: "volumetricTornado" }> = {
  kind: "volumetricTornado",
  owner: OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraTornadoNode;
    const record = tornadoRecordFor(node.id);
    if (!record) throw new AuraRuntimeError("unknown-node-kind", `effects.tornado "${node.id}": no tornado is registered for this id; build the node with effects.tornado(...)`);
    const system = record.system;
    const label = `effects.tornado.${node.id}`;
    const debrisCount = system.debrisCount;
    let debrisMaterial: InstancedPBRMaterial | null = null;
    if (debrisCount > 0) {
      debrisMaterial = new InstancedPBRMaterial({ name: `${label}.debris.mat`, baseColor: [0.32, 0.27, 0.22, 1], metallic: 0, roughness: 0.9 });
      setMaterialInstanceColorTarget(debrisMaterial, "both");
    }
    tornadoGpu.set(rawNode, {
      proxy: buildProxyCylinderGeometry(tornadoProxyRadius(system), system.height * 1.08 + 1),
      // Scene depth: debris and scenery inside the funnel are veiled by it, and the skirt stands on the ground.
      material: material(createVolumetricTornadoShaderSpec({ system, sceneDepth: true }) as unknown as AuraCustomMaterialSpec, label),
      debris: debrisCount > 0 ? debrisChunkGeometry() : null,
      debrisMaterial,
      debrisTransforms: debrisCount > 0 ? new Float32Array(debrisCount * 16) : null,
      time: { last: null },
      label
    });
    out.feature("vfx.tornado");
  },
  update(rawNode, handle, _ctx, out, timeMs) {
    const node = rawNode as unknown as AuraTornadoNode & TransformNode;
    const gpu = tornadoGpu.get(rawNode);
    const record = tornadoRecordFor(node.id);
    if (!gpu || !record) return;
    const system = record.system;
    const dt = frameDelta(gpu.time, timeMs);
    if (dt > 0) record.step(dt);
    // `options.position` is where the vortex system already stands. Only the node's own transform offsets it, so the
    // helper must not fall back to that option as well.
    const world = worldMatrixOf({ ...node, options: undefined }, handle);
    const ox = world[12]!, oy = world[13]!, oz = world[14]!;
    const [px, py, pz] = system.position;
    gpu.material.setParameter("u_tornadoOrigin", [px + ox, py + oy, pz + oz, system.height]);
    gpu.material.setParameter("u_tornadoStyle", [system.timeSeconds, system.dustSkirt ? 1 : 0, 1, 32]);
    if (!visible(node, handle)) return;
    const items: RenderItem[] = [{
      geometry: gpu.proxy,
      material: gpu.material,
      modelMatrix: translation(px + ox, py + oy - 0.5, pz + oz),
      castShadow: false,
      receiveShadow: false,
      frustumCulled: false,
      label: gpu.label
    }];
    if (gpu.debris && gpu.debrisMaterial && gpu.debrisTransforms) {
      const pos = system.debrisPositions;
      const t = gpu.debrisTransforms;
      const spin = system.timeSeconds * 3.1;
      for (let i = 0; i < system.debrisCount; i += 1) {
        const o = i * 16;
        // Many small chunks and a few large ones; heavy pieces stay low, so the debris thickens toward the skirt.
        const pick = (i * 0.6180339) % 1;
        const low = 1 - Math.min(1, Math.max(0, (pos[i * 3 + 1]! - py) / (system.height * 0.45)));
        const scale = (0.13 + 0.5 * pick * pick * pick) * (0.75 + 0.75 * low);
        const a = spin + i * 1.7;
        const c = Math.cos(a) * scale, s = Math.sin(a) * scale;
        t[o] = c; t[o + 1] = 0; t[o + 2] = -s; t[o + 3] = 0;
        t[o + 4] = 0; t[o + 5] = scale; t[o + 6] = 0; t[o + 7] = 0;
        t[o + 8] = s; t[o + 9] = 0; t[o + 10] = c; t[o + 11] = 0;
        t[o + 12] = pos[i * 3]!; t[o + 13] = pos[i * 3 + 1]!; t[o + 14] = pos[i * 3 + 2]!; t[o + 15] = 1;
      }
      items.push({
        geometry: gpu.debris,
        material: gpu.debrisMaterial,
        modelMatrix: translation(ox, oy, oz),
        instanceTransforms: t,
        castShadow: true,
        receiveShadow: true,
        frustumCulled: false,
        label: `${gpu.label}.debris`
      });
    }
    out.addItems(items);
  },
  dispose(rawNode) {
    const gpu = tornadoGpu.get(rawNode);
    if (!gpu) return;
    gpu.proxy.dispose();
    gpu.material.dispose();
    gpu.debris?.dispose();
    gpu.debrisMaterial?.dispose();
    tornadoGpu.delete(rawNode);
  }
};

/* ------------------------------------------------------------ occluded rain -- */

interface RainGpu {
  readonly record: OccludedRainRecord;
  readonly quad: Geometry;
  readonly streaks: AuraCustomShaderMaterial;
  readonly splashes: AuraCustomShaderMaterial | null;
  readonly streakSeeds: Float32Array;
  readonly splashSeeds: Float32Array | null;
  readonly label: string;
  /** Scene height-map bake state (the collect contributor fills it). */
  bake: { signature: string; atSeconds: number } | null;
}

const rainGpu = new WeakMap<object, RainGpu>();
/** Streak material → its rain, so the collect contributor finds the mounted rains among the frame's items. */
const rainByMaterial = new WeakMap<object, RainGpu>();
let rainMounts = 0;
let releaseRainContributor: (() => void) | null = null;

/** Minimum seconds between two scene height-map bakes of one rain (moving geometry re-bakes at most this often). */
export const RAIN_REBAKE_INTERVAL_SECONDS = 0.25;
/** Above this many scene triangles the bake rasterises each item's world bounds (its top face) instead of its triangles. */
export const RAIN_BAKE_TRIANGLE_BUDGET = 400_000;

function seeds(count: number, salt: number): Float32Array {
  const out = new Float32Array(count * 16);
  let state = (0x9e3779b9 ^ salt) >>> 0;
  const rand = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = 0; i < count; i += 1) {
    const o = i * 16;
    out[o] = 1; out[o + 5] = 1; out[o + 10] = 1; out[o + 15] = 1;
    out[o + 12] = rand(); out[o + 13] = rand(); out[o + 14] = rand();
  }
  return out;
}

function rainUniforms(record: OccludedRainRecord): AuraCustomMaterialSpec["uniforms"] {
  const f = record.field;
  const streakLength = Math.min(1.4, Math.max(0.16, Math.hypot(f.wind[0], f.fallSpeed, f.wind[2]) * 0.03));
  return {
    roofHeightMap: { type: "texture2d", value: record.handle.heightMapTexture },
    rainBounds: { type: "vec4", value: [f.originX, f.originZ, f.worldExtent, 1 / f.worldExtent] },
    rainVertical: { type: "vec4", value: [f.groundY, f.ceilingY, f.occluded ? 1 : 0, f.fallSpeed] },
    rainWind: { type: "vec4", value: [f.wind[0], f.wind[1], f.wind[2], streakLength] },
    rainColor: { type: "vec4", value: [0.74, 0.84, 0.96, 0.62] },
    rainShape: { type: "vec4", value: [0.022, 1.7, 0.22, 0] }
  };
}

/** Item world matrix (the item's model matrix, identity when absent). */
function itemMatrix(item: RenderItem): ArrayLike<number> | null {
  return item.modelMatrix ?? null;
}

function transformPoint(m: ArrayLike<number> | null, x: number, y: number, z: number, out: number[]): void {
  if (!m) { out[0] = x; out[1] = y; out[2] = z; return; }
  out[0] = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
  out[1] = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
  out[2] = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
}

function multiply(a: ArrayLike<number> | null, b: ArrayLike<number>): ArrayLike<number> {
  if (!a) return b;
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c += 1) for (let r = 0; r < 4; r += 1) {
    out[c * 4 + r] = a[r]! * b[c * 4]! + a[4 + r]! * b[c * 4 + 1]! + a[8 + r]! * b[c * 4 + 2]! + a[12 + r]! * b[c * 4 + 3]!;
  }
  return out;
}

/**
 * Top-down height map of opaque render items over a square `extent` centred on `(originX, originZ)`: for each of the
 * `size²` texels the highest world Y of any triangle above it (`floorY` where nothing is). Triangles are rasterised at
 * texel centres with barycentric height interpolation; triangles smaller than a texel (and vertical walls) stamp their
 * vertices. Instanced items rasterise once per instance. Over `RAIN_BAKE_TRIANGLE_BUDGET` triangles in total, every item
 * contributes its world bounding box's top face instead.
 */
export function bakeTopDownHeightMap(items: readonly RenderItem[], originX: number, originZ: number, extent: number, size: number, floorY: number): Float32Array {
  const heights = new Float32Array(size * size).fill(floorY);
  const minX = originX - extent / 2, minZ = originZ - extent / 2;
  const toTexel = size / extent;
  let triangles = 0;
  for (const item of items) {
    const index = item.geometry.indexBuffer;
    const tris = (index ? index.data.length : item.geometry.vertexBuffer.vertexCount) / 3;
    triangles += tris * Math.max(1, (item.instanceTransforms?.length ?? 16) / 16);
  }
  const coarse = triangles > RAIN_BAKE_TRIANGLE_BUDGET;
  const a = [0, 0, 0], b = [0, 0, 0], c = [0, 0, 0];
  const stamp = (wx: number, wy: number, wz: number): void => {
    const tx = Math.floor((wx - minX) * toTexel), tz = Math.floor((wz - minZ) * toTexel);
    if (tx < 0 || tz < 0 || tx >= size || tz >= size) return;
    const i = tz * size + tx;
    if (wy > heights[i]!) heights[i] = wy;
  };
  const raster = (): void => {
    const ax = (a[0]! - minX) * toTexel, az = (a[2]! - minZ) * toTexel;
    const bx = (b[0]! - minX) * toTexel, bz = (b[2]! - minZ) * toTexel;
    const cx = (c[0]! - minX) * toTexel, cz = (c[2]! - minZ) * toTexel;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(size - 1, Math.ceil(Math.max(ax, bx, cx)));
    const z0 = Math.max(0, Math.floor(Math.min(az, bz, cz))), z1 = Math.min(size - 1, Math.ceil(Math.max(az, bz, cz)));
    if (x0 > x1 || z0 > z1) return;
    const area = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    if (Math.abs(area) < 1) {
      stamp(a[0]!, a[1]!, a[2]!); stamp(b[0]!, b[1]!, b[2]!); stamp(c[0]!, c[1]!, c[2]!);
      if (Math.abs(area) < 1e-9) return;
    }
    const inv = 1 / area;
    for (let tz = z0; tz <= z1; tz += 1) {
      const pz = tz + 0.5;
      for (let tx = x0; tx <= x1; tx += 1) {
        const px = tx + 0.5;
        const w0 = ((bx - px) * (cz - pz) - (bz - pz) * (cx - px)) * inv;
        const w1 = ((cx - px) * (az - pz) - (cz - pz) * (ax - px)) * inv;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;
        const y = w0 * a[1]! + w1 * b[1]! + w2 * c[1]!;
        const i = tz * size + tx;
        if (y > heights[i]!) heights[i] = y;
      }
    }
  };
  for (const item of items) {
    const base = itemMatrix(item);
    const instances = item.instanceTransforms;
    const count = instances ? instances.length / 16 : 1;
    const vb = item.geometry.vertexBuffer;
    const index = item.geometry.indexBuffer?.data;
    for (let n = 0; n < count; n += 1) {
      const m = instances ? multiply(base, Array.prototype.slice.call(instances, n * 16, n * 16 + 16) as number[]) : base;
      if (coarse) {
        const bounds = item.geometry.bounds;
        let topY = -Infinity, lx = Infinity, lz = Infinity, hx = -Infinity, hz = -Infinity;
        for (let k = 0; k < 8; k += 1) {
          transformPoint(m, k & 1 ? bounds.max[0] : bounds.min[0], k & 2 ? bounds.max[1] : bounds.min[1], k & 4 ? bounds.max[2] : bounds.min[2], a);
          topY = Math.max(topY, a[1]!); lx = Math.min(lx, a[0]!); hx = Math.max(hx, a[0]!); lz = Math.min(lz, a[2]!); hz = Math.max(hz, a[2]!);
        }
        const tx0 = Math.max(0, Math.floor((lx - minX) * toTexel)), tx1 = Math.min(size - 1, Math.floor((hx - minX) * toTexel));
        const tz0 = Math.max(0, Math.floor((lz - minZ) * toTexel)), tz1 = Math.min(size - 1, Math.floor((hz - minZ) * toTexel));
        for (let tz = tz0; tz <= tz1; tz += 1) for (let tx = tx0; tx <= tx1; tx += 1) {
          const i = tz * size + tx;
          if (topY > heights[i]!) heights[i] = topY;
        }
        continue;
      }
      const triCount = (index ? index.length : vb.vertexCount) / 3;
      for (let t = 0; t < triCount; t += 1) {
        const ia = index ? index[t * 3]! : t * 3, ib = index ? index[t * 3 + 1]! : t * 3 + 1, ic = index ? index[t * 3 + 2]! : t * 3 + 2;
        const pa = vb.getAttribute(ia, "position"), pb = vb.getAttribute(ib, "position"), pc = vb.getAttribute(ic, "position");
        transformPoint(m, pa[0]!, pa[1]!, pa[2]!, a);
        transformPoint(m, pb[0]!, pb[1]!, pb[2]!, b);
        transformPoint(m, pc[0]!, pc[1]!, pc[2]!, c);
        raster();
      }
    }
  }
  return heights;
}

/** Opaque, non-skinned triangle items other than the rain itself: what blocks rain. */
function rainOccluderItems(items: readonly RenderItem[]): RenderItem[] {
  const out: RenderItem[] = [];
  for (const item of items) {
    if (item.skinning || item.geometry.topology !== "triangles") continue;
    const mat = item.material as { readonly renderState?: { readonly blend?: boolean; readonly depthWrite?: boolean }; readonly baseMaterial?: { readonly renderState?: { readonly blend?: boolean; readonly depthWrite?: boolean } } } | undefined;
    const state = mat?.renderState ?? mat?.baseMaterial?.renderState;
    if (state?.blend === true || state?.depthWrite === false) continue;
    if (!item.geometry.vertexBuffer.format.hasAttribute("position")) continue;
    out.push(item);
  }
  return out;
}

function occluderSignature(items: readonly RenderItem[]): string {
  let h = 2166136261 >>> 0;
  const mix = (v: number): void => { h = Math.imul(h ^ (Math.round(v * 1000) | 0), 16777619) >>> 0; };
  for (const item of items) {
    mix(item.geometry.vertexBuffer.vertexCount);
    mix(item.geometry.vertexBuffer.revision);
    const bounds = item.geometry.bounds;
    mix(bounds.min[0]); mix(bounds.min[1]); mix(bounds.min[2]); mix(bounds.max[0]); mix(bounds.max[1]); mix(bounds.max[2]);
    const m = item.modelMatrix;
    if (m) for (let i = 12; i < 15; i += 1) mix(m[i]!);
    if (m) { mix(m[0]!); mix(m[5]!); mix(m[10]!); }
    mix(item.instanceTransforms?.length ?? 0);
  }
  return `${items.length}:${h}`;
}

/** Bake one rain's height map from the frame's opaque items, then re-apply the app's own occluders on top. */
export function bakeRainOcclusion(rain: Pick<RainGpu, "record">, items: readonly RenderItem[]): void {
  const { field, user } = rain.record;
  const size = field.heightMapSize;
  const heights = bakeTopDownHeightMap(items, field.originX, field.originZ, field.worldExtent, size, field.groundY);
  const minX = field.originX - field.worldExtent / 2, minZ = field.originZ - field.worldExtent / 2;
  field.bakeHeightMap((wx, wz) => {
    const tx = Math.min(size - 1, Math.max(0, Math.floor(((wx - minX) / field.worldExtent) * size)));
    const tz = Math.min(size - 1, Math.max(0, Math.floor(((wz - minZ) / field.worldExtent) * size)));
    const scene = heights[tz * size + tx]!;
    return user.bake ? Math.max(scene, user.bake(wx, wz)) : scene;
  });
  for (const box of user.boxes) field.registerBoxOccluder(box);
  for (const disc of user.discs) field.registerDiscOccluder(disc);
  rain.record.handle.flush();
}

/**
 * Collect contributor (registered while a `weather.rain` is mounted): finds each mounted rain among the frame's items
 * and re-bakes its scene height map when the opaque items changed (count, vertex revisions, bounds, transforms), at most every
 * `RAIN_REBAKE_INTERVAL_SECONDS`. It never changes the item list.
 */
export const OCCLUDED_RAIN_CONTRIBUTOR: FrameContributor = {
  id: "prd10.occludedRain",
  owner: "prd10",
  flag: "A3D_QR_CORE",
  phases: ["collect"],
  order: 20,
  collect(items, ctx) {
    let rains: RainGpu[] | null = null;
    for (const item of items) {
      const rain = item.material ? rainByMaterial.get(item.material) : undefined;
      if (rain && rain.record.field.occluded && !(rains ??= []).includes(rain)) rains.push(rain);
    }
    if (!rains) return items;
    const occluders = rainOccluderItems(items.filter((item) => !(item.material && (rainByMaterial.has(item.material) || splashMaterials.has(item.material)))));
    const signature = occluderSignature(occluders);
    for (const rain of rains) {
      const due = !rain.bake || (rain.bake.signature !== signature && ctx.timeSeconds - rain.bake.atSeconds >= RAIN_REBAKE_INTERVAL_SECONDS);
      if (!due) continue;
      bakeRainOcclusion(rain, occluders);
      rain.bake = { signature, atSeconds: ctx.timeSeconds };
    }
    return items;
  }
};

const splashMaterials = new WeakSet<object>();

export const occludedRainHandler: NodeHandler<{ readonly kind: "occludedRain" }> = {
  kind: "occludedRain",
  owner: OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraOccludedRainNode & TransformNode;
    const record = occludedRainRecordFor(node.id);
    if (!record) throw new AuraRuntimeError("unknown-node-kind", `weather.rain "${node.id}": no rain field is registered for this id; build the node with weather.rain(...)`);
    if (node.options.originX === undefined && node.options.originZ === undefined) {
      const world = worldMatrixOf(node, undefined);
      if (world[12] !== 0 || world[14] !== 0) record.field.recenter(world[12]!, world[14]!);
    }
    const label = `weather.rain.${node.id}`;
    const uniforms = rainUniforms(record);
    const streaks = material({
      glsl: { vertex: RAIN_STREAK_VERTEX_GLSL, fragment: RAIN_STREAK_FRAGMENT_GLSL },
      wgsl: { vertex: RAIN_STREAK_VERTEX_WGSL, fragment: RAIN_STREAK_FRAGMENT_WGSL },
      uniforms,
      transparent: true,
      depthWrite: false,
      side: "double"
    }, `${label}.streaks`);
    const splashCount = record.field.splashes ? Math.min(1024, Math.max(32, Math.round(record.field.count / 12))) : 0;
    const splashes = splashCount > 0 ? material({
      glsl: { vertex: RAIN_SPLASH_VERTEX_GLSL, fragment: RAIN_SPLASH_FRAGMENT_GLSL },
      wgsl: { vertex: RAIN_SPLASH_VERTEX_WGSL, fragment: RAIN_SPLASH_FRAGMENT_WGSL },
      uniforms,
      transparent: true,
      depthWrite: false,
      side: "double"
    }, `${label}.splashes`) : null;
    const gpu: RainGpu = {
      record,
      quad: billboardQuadGeometry(),
      streaks,
      splashes,
      streakSeeds: seeds(record.field.count, record.field.seed),
      splashSeeds: splashCount > 0 ? seeds(splashCount, record.field.seed ^ 0x5a5a) : null,
      label,
      bake: null
    };
    rainGpu.set(rawNode, gpu);
    rainByMaterial.set(streaks, gpu);
    if (splashes) splashMaterials.add(splashes);
    rainMounts += 1;
    releaseRainContributor ??= registerFrameContributor(OCCLUDED_RAIN_CONTRIBUTOR);
    out.feature("weather");
  },
  update(rawNode, handle, _ctx, out) {
    const node = rawNode as unknown as AuraOccludedRainNode & TransformNode;
    const gpu = rainGpu.get(rawNode);
    if (!gpu) return;
    // App-registered occluders change the map between bakes; upload them on the next frame.
    gpu.record.handle.flush();
    if (!visible(node, handle)) return;
    const items: RenderItem[] = [{
      geometry: gpu.quad,
      material: gpu.streaks,
      modelMatrix: translation(0, 0, 0),
      instanceTransforms: gpu.streakSeeds,
      castShadow: false,
      receiveShadow: false,
      frustumCulled: false,
      label: `${gpu.label}.streaks`
    }];
    if (gpu.splashes && gpu.splashSeeds) {
      items.push({
        geometry: gpu.quad,
        material: gpu.splashes,
        modelMatrix: translation(0, 0, 0),
        instanceTransforms: gpu.splashSeeds,
        castShadow: false,
        receiveShadow: false,
        frustumCulled: false,
        label: `${gpu.label}.splashes`
      });
    }
    out.addItems(items);
  },
  dispose(rawNode) {
    const gpu = rainGpu.get(rawNode);
    if (!gpu) return;
    gpu.quad.dispose();
    gpu.streaks.dispose();
    gpu.splashes?.dispose();
    rainGpu.delete(rawNode);
    rainMounts -= 1;
    if (rainMounts <= 0) {
      rainMounts = 0;
      releaseRainContributor?.();
      releaseRainContributor = null;
    }
  }
};

/** Test hook: the runtime state a mounted rain node holds. */
export function mountedRainStateFor(node: object): { readonly bakedSignature: string | null; readonly streakCount: number; readonly splashCount: number } | null {
  const gpu = rainGpu.get(node);
  return gpu ? { bakedSignature: gpu.bake?.signature ?? null, streakCount: gpu.streakSeeds.length / 16, splashCount: (gpu.splashSeeds?.length ?? 0) / 16 } : null;
}

export const worldFieldNodeHandlers = {
  paintSurface: paintSurfaceHandler,
  groundTrail: groundTrailHandler,
  tireTrails: tireTrailsHandler,
  volumetricTornado: tornadoHandler,
  occludedRain: occludedRainHandler
} as const;
