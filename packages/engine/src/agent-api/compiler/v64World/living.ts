/** living-flock, living-fireflies, living-leaves, living-understory and living-crowd handlers. */
import { Geometry, InstancedPBRMaterial, type RenderItem } from "@aura3d/rendering";
import { BotanicalUnderstoryField, GpuCrowdController, KuramotoFirefliesField, LEAF_PRESETS, SpatialHashBoidsSystem, SwirlingLeavesField, createBoidMeshGeometry, createSpectatorProxyMesh, type BoidsBounds, type LeafPreset } from "@aura3d/rendering/world";
import { type NodeHandler } from "../../../contracts/compiler.js";
import { type AuraVec3 } from "../../nodes/types.js";
import { type AuraWorldCrowdNode, type AuraWorldFirefliesNode, type AuraWorldFlockNode, type AuraWorldLeavesNode, type AuraWorldUnderstoryNode } from "../../world/livingWorlds.js";
import { drawStateOf } from "../../sceneMath.js";
import { setMaterialInstanceColorTarget } from "../../../production-runtime/ModelMaterialOverrides.js";
import { V64_OWNER } from "./core.js";
import { createBoulderGeometry, createCurvedLeafGeometry, createFernRosetteGeometry, createIvyTendrilGeometry, createShrubClusterGeometry, createUvSphereGeometry } from "./geometry.js";
import { type Rgb3, type TimeTracker, buildIndexedPbrGeometry, clamp01, clampCount, isVisible, mulberry32, nodeLabel, resolveLinearRgb3, resolveNodeWorldMatrix, stepTimeTracker, writeMatrixForward, writeMatrixTRS } from "./shared.js";

/* -------------------------------------------------------------------------- */
/* 1. living-flock (`world.flock`)                                            */
/* -------------------------------------------------------------------------- */

export interface FlockRecord {
  readonly system: SpatialHashBoidsSystem;
  readonly geometry: Geometry;
  readonly material: InstancedPBRMaterial;
  readonly instanceTransforms: Float32Array;
  readonly instanceColors: Float32Array;
  readonly label: string;
  readonly time: TimeTracker;
  dispose(): void;
}

export const flockRecords = new WeakMap<object, FlockRecord>();

export const FLOCK_PALETTES: Readonly<Record<"birds" | "fish-school" | "butterflies", readonly Rgb3[]>> = {
  birds: [
    [0.16, 0.20, 0.27],
    [0.86, 0.84, 0.78],
    [0.44, 0.34, 0.24],
    [0.24, 0.31, 0.42]
  ],
  "fish-school": [
    [0.20, 0.62, 0.78],
    [0.48, 0.82, 0.86],
    [0.16, 0.45, 0.72],
    [0.72, 0.88, 0.92]
  ],
  butterflies: [
    [0.95, 0.48, 0.08],
    [0.18, 0.52, 0.96],
    [0.96, 0.80, 0.16],
    [0.84, 0.36, 0.88]
  ]
};

export function updateFlockTransforms(record: FlockRecord, elapsed: number): void {
  const { system, instanceTransforms } = record;
  const count = system.count;
  const pos = system.positions;
  const vel = system.velocities;
  const scales = system.scales;
  const phases = system.wingPhases;
  const flapSpeed = system.wingFlapSpeed;
  const baseScale = system.preset === "birds" ? 0.68 : system.preset === "fish-school" ? 0.55 : 0.48;

  for (let i = 0; i < count; i += 1) {
    const p = i * 3;
    const vx = vel[p]!, vy = vel[p + 1]!, vz = vel[p + 2]!;
    const s = (scales[i] ?? 1) * baseScale;
    const phase = (phases[i] ?? 0) + elapsed * flapSpeed;
    const flap = Math.sin(phase);
    // Bank smoothly into turns and subtly articulate wing-beat thickness/glide.
    const bank = Math.max(-0.55, Math.min(0.55, (vx * 0.09 - vz * 0.05) + flap * 0.12));
    const sy = s * (0.78 + 0.42 * flap);
    const sx = s * (1.0 - 0.12 * Math.abs(flap));
    writeMatrixForward(
      instanceTransforms,
      i * 16,
      pos[p]!,
      pos[p + 1]! + flap * 0.04 * s,
      pos[p + 2]!,
      vx,
      vy,
      vz,
      bank,
      sx,
      sy,
      s
    );
  }
}

export const livingFlockHandler: NodeHandler<{ readonly kind: "living-flock" }> = {
  kind: "living-flock",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraWorldFlockNode;
    const opts = node.options ?? {};
    const count = clampCount(opts.count, 64, 256);
    const boundsInput = opts.bounds;
    const resolvedBounds: readonly [number, number, number] | BoidsBounds | undefined =
      boundsInput === undefined
        ? undefined
        : Array.isArray(boundsInput)
          ? [boundsInput[0], boundsInput[1], boundsInput[2]]
          : (boundsInput as BoidsBounds);

    const system = new SpatialHashBoidsSystem({
      ...opts,
      count,
      ...(resolvedBounds ? { bounds: resolvedBounds } : {})
    });
    // Warm up a few frames so flock formation is naturally spaced on frame 0.
    for (let s = 0; s < 4; s += 1) system.step(1 / 60);

    const mesh = createBoidMeshGeometry(system.preset);
    // Add crisp dihedral V-wing lift on birds so silhouettes pop against bright skies.
    const positions = Float32Array.from(mesh.positions);
    if (system.preset === "birds") {
      positions[4 * 3 + 1] = 0.24;
      positions[6 * 3 + 1] = 0.24;
      positions[5 * 3 + 1] = 0.14;
      positions[7 * 3 + 1] = 0.14;
    }
    const geometry = buildIndexedPbrGeometry(positions, mesh.normals, mesh.indices);
    const label = nodeLabel(node);
    const isMetallicFish = system.preset === "fish-school";
    const material = new InstancedPBRMaterial({
      name: `${label}.mat`,
      baseColor: [1, 1, 1, 1],
      metallic: isMetallicFish ? 0.55 : 0.05,
      roughness: isMetallicFish ? 0.26 : 0.58,
      renderState: { cullMode: "none" }
    });

    const palette = FLOCK_PALETTES[system.preset];
    const instanceColors = new Float32Array(count * 4);
    const rng = mulberry32(system.seed ^ 0x464c4f43);
    for (let i = 0; i < count; i += 1) {
      const c = palette[(system.speciesIds[i] ?? i) % palette.length]!;
      const jitter = 0.88 + rng() * 0.22;
      const o = i * 4;
      instanceColors[o] = clamp01(c[0] * jitter);
      instanceColors[o + 1] = clamp01(c[1] * jitter);
      instanceColors[o + 2] = clamp01(c[2] * jitter);
      instanceColors[o + 3] = 1;
    }

    const record: FlockRecord = {
      system,
      geometry,
      material,
      instanceTransforms: new Float32Array(count * 16),
      instanceColors,
      label,
      time: { lastSeconds: null, elapsed: 0 },
      dispose() {
        geometry.dispose();
        material.dispose();
      }
    };
    updateFlockTransforms(record, 0);
    flockRecords.set(rawNode, record);
    out.feature("world.livingFlock");
  },
  update(rawNode, handle, _ctx, out, timeMs) {
    const record = flockRecords.get(rawNode);
    if (!record || !isVisible(rawNode as { readonly visible?: boolean }, handle)) return;
    const { dt, seconds } = stepTimeTracker(record.time, timeMs);
    if (dt > 0) record.system.step(dt);
    updateFlockTransforms(record, seconds);
    out.addItems([
      {
        geometry: record.geometry,
        material: record.material,
        ...drawStateOf(rawNode as never),
        modelMatrix: resolveNodeWorldMatrix(rawNode as never, handle),
        instanceTransforms: record.instanceTransforms,
        instanceColors: record.instanceColors,
        castShadow: true,
        receiveShadow: true,
        frustumCulled: false,
        label: record.label
      } satisfies RenderItem
    ]);
  },
  dispose(rawNode) {
    const record = flockRecords.get(rawNode);
    if (record) {
      record.dispose();
      flockRecords.delete(rawNode);
    }
  }
};

/* -------------------------------------------------------------------------- */
/* 2. living-fireflies (`world.fireflies`)                                    */
/* -------------------------------------------------------------------------- */

export interface FirefliesRecord {
  readonly field: KuramotoFirefliesField;
  readonly geometry: Geometry;
  readonly material: InstancedPBRMaterial;
  readonly instanceTransforms: Float32Array;
  readonly instanceColors: Float32Array;
  readonly label: string;
  readonly time: TimeTracker;
  dispose(): void;
}

export const firefliesRecords = new WeakMap<object, FirefliesRecord>();

export function updateFirefliesBuffers(record: FirefliesRecord): void {
  const { field, instanceTransforms, instanceColors } = record;
  const count = field.count;
  const pos = field.positions;
  const intensities = field.intensities;
  const sizes = field.sizes;
  const [cr, cg, cb] = field.color;

  for (let i = 0; i < count; i += 1) {
    const p = i * 3;
    const pulse = clamp01(intensities[i] ?? 0.5);
    const scale = Math.max(0.45, (sizes[i] ?? 0.08) * 14) * (0.55 + 0.85 * pulse);
    writeMatrixTRS(instanceTransforms, i * 16, pos[p]!, pos[p + 1]!, pos[p + 2]!, 0, 0, 0, scale, scale, scale);
    const glow = 0.25 + 0.75 * pulse;
    const c = i * 4;
    instanceColors[c] = clamp01(cr * glow);
    instanceColors[c + 1] = clamp01(cg * glow);
    instanceColors[c + 2] = clamp01(cb * glow);
    instanceColors[c + 3] = 1;
  }
}

export const livingFirefliesHandler: NodeHandler<{ readonly kind: "living-fireflies" }> = {
  kind: "living-fireflies",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraWorldFirefliesNode;
    const opts = node.options ?? {};
    const count = clampCount(opts.count, 96, 384);
    const rgb = resolveLinearRgb3(opts.color, [0.85, 1.0, 0.32]);
    const field = new KuramotoFirefliesField({
      ...opts,
      count,
      color: rgb,
      ...(opts.area ? { area: [opts.area[0], opts.area[1], opts.area[2]] } : {})
    });
    for (let s = 0; s < 6; s += 1) field.step(0.04);

    const geometry = createUvSphereGeometry(0.065, 10, 8);
    const label = nodeLabel(node);
    const material = new InstancedPBRMaterial({
      name: `${label}.mat`,
      baseColor: [rgb[0], rgb[1], rgb[2], 1],
      emissiveColor: rgb,
      emissiveStrength: 2.6,
      metallic: 0,
      roughness: 0.22
    });
    // Per-instance colors modulate both albedo and HDR emissive pulse cleanly on WebGPU + WebGL2.
    setMaterialInstanceColorTarget(material, "both");

    const record: FirefliesRecord = {
      field,
      geometry,
      material,
      instanceTransforms: new Float32Array(count * 16),
      instanceColors: new Float32Array(count * 4),
      label,
      time: { lastSeconds: null, elapsed: 0 },
      dispose() {
        geometry.dispose();
        material.dispose();
      }
    };
    updateFirefliesBuffers(record);
    firefliesRecords.set(rawNode, record);
    out.feature("world.livingFireflies");
  },
  update(rawNode, handle, _ctx, out, timeMs) {
    const record = firefliesRecords.get(rawNode);
    if (!record || !isVisible(rawNode as { readonly visible?: boolean }, handle)) return;
    const { dt } = stepTimeTracker(record.time, timeMs);
    if (dt > 0) record.field.step(dt);
    updateFirefliesBuffers(record);
    out.addItems([
      {
        geometry: record.geometry,
        material: record.material,
        ...drawStateOf(rawNode as never),
        modelMatrix: resolveNodeWorldMatrix(rawNode as never, handle),
        instanceTransforms: record.instanceTransforms,
        instanceColors: record.instanceColors,
        castShadow: false,
        receiveShadow: false,
        frustumCulled: false,
        label: record.label
      } satisfies RenderItem
    ]);
  },
  dispose(rawNode) {
    const record = firefliesRecords.get(rawNode);
    if (record) {
      record.dispose();
      firefliesRecords.delete(rawNode);
    }
  }
};

/* -------------------------------------------------------------------------- */
/* 3. living-leaves (`world.leaves`)                                          */
/* -------------------------------------------------------------------------- */

export interface LeavesRecord {
  readonly field: SwirlingLeavesField;
  readonly geometry: Geometry;
  readonly material: InstancedPBRMaterial;
  readonly instanceTransforms: Float32Array;
  readonly instanceColors: Float32Array;
  readonly label: string;
  readonly time: TimeTracker;
  dispose(): void;
}

export const leavesRecords = new WeakMap<object, LeavesRecord>();

export const SPECIES_LEAF_PALETTES: Readonly<Record<string, readonly Rgb3[]>> = {
  oak: [
    [0.58, 0.30, 0.11],
    [0.68, 0.42, 0.14],
    [0.46, 0.24, 0.09],
    [0.74, 0.50, 0.16]
  ],
  maple: [
    [0.86, 0.18, 0.07],
    [0.94, 0.42, 0.08],
    [0.74, 0.11, 0.08],
    [0.96, 0.64, 0.12]
  ],
  birch: [
    [0.96, 0.80, 0.16],
    [0.90, 0.72, 0.14],
    [0.98, 0.88, 0.28],
    [0.78, 0.66, 0.16]
  ]
};

export function updateLeavesTransforms(record: LeavesRecord): void {
  const { field, instanceTransforms } = record;
  const count = field.count;
  const pos = field.positions;
  const rot = field.rotations;
  const sizes = field.sizes;
  for (let i = 0; i < count; i += 1) {
    const p = i * 3;
    const s = Math.max(0.12, (sizes[i] ?? 0.12) * 2.1);
    writeMatrixTRS(
      instanceTransforms,
      i * 16,
      pos[p]!, pos[p + 1]!, pos[p + 2]!,
      rot[p]!, rot[p + 1]!, rot[p + 2]!,
      s, s, s
    );
  }
}

export const livingLeavesHandler: NodeHandler<{ readonly kind: "living-leaves" }> = {
  kind: "living-leaves",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraWorldLeavesNode;
    const opts = node.options ?? {};
    const count = clampCount(opts.count, 140, 384);
    const rawPreset = String(opts.preset ?? "autumn").toLowerCase();
    const simPreset: LeafPreset = (LEAF_PRESETS as readonly string[]).includes(rawPreset)
      ? (rawPreset as LeafPreset)
      : "autumn";

    const field = new SwirlingLeavesField({
      ...opts,
      preset: simPreset,
      count,
      ...(opts.windDirection ? { windDirection: [opts.windDirection[0], opts.windDirection[1], opts.windDirection[2]] } : {})
    });
    for (let s = 0; s < 4; s += 1) field.step(1 / 30);

    const geometry = createCurvedLeafGeometry();
    const label = nodeLabel(node);
    const material = new InstancedPBRMaterial({
      name: `${label}.mat`,
      baseColor: [1, 1, 1, 1],
      metallic: 0.02,
      roughness: 0.56,
      renderState: { cullMode: "none" }
    });

    const palette = SPECIES_LEAF_PALETTES[rawPreset] ?? field.config.palette;
    const instanceColors = new Float32Array(count * 4);
    const rng = mulberry32(field.seed ^ 0x4c454146);
    for (let i = 0; i < count; i += 1) {
      const c = palette[(field.paletteIndices[i] ?? i) % palette.length]!;
      const tint = 0.88 + rng() * 0.22;
      const o = i * 4;
      instanceColors[o] = clamp01(c[0] * tint);
      instanceColors[o + 1] = clamp01(c[1] * tint);
      instanceColors[o + 2] = clamp01(c[2] * tint);
      instanceColors[o + 3] = 1;
    }

    const record: LeavesRecord = {
      field,
      geometry,
      material,
      instanceTransforms: new Float32Array(count * 16),
      instanceColors,
      label,
      time: { lastSeconds: null, elapsed: 0 },
      dispose() {
        geometry.dispose();
        material.dispose();
      }
    };
    updateLeavesTransforms(record);
    leavesRecords.set(rawNode, record);
    out.feature("world.livingLeaves");
  },
  update(rawNode, handle, _ctx, out, timeMs) {
    const record = leavesRecords.get(rawNode);
    if (!record || !isVisible(rawNode as { readonly visible?: boolean }, handle)) return;
    const { dt } = stepTimeTracker(record.time, timeMs);
    if (dt > 0) record.field.step(dt);
    updateLeavesTransforms(record);
    out.addItems([
      {
        geometry: record.geometry,
        material: record.material,
        ...drawStateOf(rawNode as never),
        modelMatrix: resolveNodeWorldMatrix(rawNode as never, handle),
        instanceTransforms: record.instanceTransforms,
        instanceColors: record.instanceColors,
        castShadow: true,
        receiveShadow: true,
        frustumCulled: false,
        label: record.label
      } satisfies RenderItem
    ]);
  },
  dispose(rawNode) {
    const record = leavesRecords.get(rawNode);
    if (record) {
      record.dispose();
      leavesRecords.delete(rawNode);
    }
  }
};

/* -------------------------------------------------------------------------- */
/* 4. living-understory (`world.understory`)                                  */
/* -------------------------------------------------------------------------- */

export interface UnderstoryLayerBatch {
  readonly geometry: Geometry;
  readonly material: InstancedPBRMaterial;
  readonly instanceTransforms: Float32Array;
  readonly instanceColors: Float32Array;
  readonly label: string;
}

export interface UnderstoryRecord {
  readonly field: BotanicalUnderstoryField;
  readonly fernsBatch: UnderstoryLayerBatch | null;
  readonly shrubsBatch: UnderstoryLayerBatch | null;
  readonly ivyBatch: UnderstoryLayerBatch | null;
  readonly pebblesBatch: UnderstoryLayerBatch | null;
  readonly time: TimeTracker;
  dispose(): void;
}

export const understoryRecords = new WeakMap<object, UnderstoryRecord>();

export function updateUnderstorySway(record: UnderstoryRecord, elapsed: number): void {
  const { field, fernsBatch, ivyBatch } = record;
  if (fernsBatch) {
    for (let i = 0; i < field.ferns.length; i += 1) {
      const f = field.ferns[i]!;
      const swayX = Math.sin(elapsed * 1.4 + f.position[0] * 0.45 + f.yaw) * 0.06;
      const swayZ = Math.cos(elapsed * 1.15 + f.position[2] * 0.45) * 0.05;
      writeMatrixTRS(
        fernsBatch.instanceTransforms,
        i * 16,
        f.position[0], f.position[1], f.position[2],
        swayX, f.yaw, swayZ,
        f.scale, f.scale, f.scale
      );
    }
  }
  if (ivyBatch) {
    for (let i = 0; i < field.ivyTendrils.length; i += 1) {
      const t = field.ivyTendrils[i]!;
      const rx = Math.max(-0.35, Math.min(0.35, t.swayOffset[1] * 0.45));
      const rz = Math.max(-0.35, Math.min(0.35, -t.swayOffset[0] * 0.45));
      writeMatrixTRS(
        ivyBatch.instanceTransforms,
        i * 16,
        t.anchor[0], t.anchor[1], t.anchor[2],
        rx, t.swayPhase, rz,
        1.0, t.length, 1.0
      );
    }
  }
}

export const livingUnderstoryHandler: NodeHandler<{ readonly kind: "living-understory" }> = {
  kind: "living-understory",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraWorldUnderstoryNode;
    const opts = (node.options ?? {}) as AuraWorldUnderstoryNode["options"] & {
      readonly radius?: number;
      readonly bounds?: readonly [number, number] | readonly [number, number, number];
    };
    let area: readonly [number, number] | undefined = opts.area;
    if (!area && typeof opts.radius === "number" && Number.isFinite(opts.radius) && opts.radius > 0) {
      area = [opts.radius * 2, opts.radius * 2];
    } else if (!area && Array.isArray(opts.bounds) && opts.bounds.length >= 2) {
      const bx = Number(opts.bounds[0]);
      const bz = Number(opts.bounds[opts.bounds.length >= 3 ? 2 : 1]);
      if (Number.isFinite(bx) && bx > 0 && Number.isFinite(bz) && bz > 0) area = [bx, bz];
    }

    const ferns = opts.ferns === 0 ? 0 : clampCount(opts.ferns, 96, 160);
    const shrubs = opts.shrubs === 0 ? 0 : clampCount(opts.shrubs, 48, 96);
    const hangingIvy = opts.hangingIvy ?? false;
    const ivyTendrils = hangingIvy ? clampCount(opts.ivyTendrils, 28, 48) : 0;

    const field = new BotanicalUnderstoryField({
      ...opts,
      ...(area ? { area } : {}),
      ferns,
      shrubs,
      hangingIvy,
      ivyTendrils
    });
    const baseLabel = nodeLabel(node);

    let fernsBatch: UnderstoryLayerBatch | null = null;
    if (field.ferns.length > 0) {
      const geometry = createFernRosetteGeometry();
      const material = new InstancedPBRMaterial({
        name: `${baseLabel}.ferns.mat`,
        baseColor: [1, 1, 1, 1],
        metallic: 0.02,
        roughness: 0.68,
        renderState: { cullMode: "none" }
      });
      const instanceTransforms = new Float32Array(field.ferns.length * 16);
      const instanceColors = new Float32Array(field.ferns.length * 4);
      for (let i = 0; i < field.ferns.length; i += 1) {
        const f = field.ferns[i]!;
        const c = i * 4;
        instanceColors[c] = clamp01(f.tint[0]);
        instanceColors[c + 1] = clamp01(f.tint[1]);
        instanceColors[c + 2] = clamp01(f.tint[2]);
        instanceColors[c + 3] = 1;
      }
      fernsBatch = { geometry, material, instanceTransforms, instanceColors, label: `${baseLabel}.ferns` };
    }

    let shrubsBatch: UnderstoryLayerBatch | null = null;
    if (field.shrubs.length > 0) {
      const geometry = createShrubClusterGeometry();
      const material = new InstancedPBRMaterial({
        name: `${baseLabel}.shrubs.mat`,
        baseColor: [1, 1, 1, 1],
        metallic: 0.02,
        roughness: 0.78
      });
      const instanceTransforms = new Float32Array(field.shrubs.length * 16);
      const instanceColors = new Float32Array(field.shrubs.length * 4);
      for (let i = 0; i < field.shrubs.length; i += 1) {
        const s = field.shrubs[i]!;
        writeMatrixTRS(
          instanceTransforms,
          i * 16,
          s.position[0], s.position[1], s.position[2],
          0, s.yaw, 0,
          s.scale, s.scale, s.scale
        );
        const c = i * 4;
        instanceColors[c] = clamp01(s.tint[0]);
        instanceColors[c + 1] = clamp01(s.tint[1]);
        instanceColors[c + 2] = clamp01(s.tint[2]);
        instanceColors[c + 3] = 1;
      }
      shrubsBatch = { geometry, material, instanceTransforms, instanceColors, label: `${baseLabel}.shrubs` };
    }

    let ivyBatch: UnderstoryLayerBatch | null = null;
    if (field.ivyTendrils.length > 0) {
      const geometry = createIvyTendrilGeometry();
      const material = new InstancedPBRMaterial({
        name: `${baseLabel}.ivy.mat`,
        baseColor: [1, 1, 1, 1],
        metallic: 0.02,
        roughness: 0.66,
        renderState: { cullMode: "none" }
      });
      const instanceTransforms = new Float32Array(field.ivyTendrils.length * 16);
      const instanceColors = new Float32Array(field.ivyTendrils.length * 4);
      for (let i = 0; i < field.ivyTendrils.length; i += 1) {
        const c = i * 4;
        instanceColors[c] = 0.16;
        instanceColors[c + 1] = 0.44 + (i % 4) * 0.04;
        instanceColors[c + 2] = 0.14;
        instanceColors[c + 3] = 1;
      }
      ivyBatch = { geometry, material, instanceTransforms, instanceColors, label: `${baseLabel}.ivy` };
    }

    // Grounded mossy pebbles scattered beneath the understory for rich forest-floor detail.
    const pebbleCount = Math.min(48, Math.max(12, Math.floor((field.ferns.length + field.shrubs.length) * 0.35)));
    const pebbleGeo = createBoulderGeometry();
    const pebbleMat = new InstancedPBRMaterial({
      name: `${baseLabel}.pebbles.mat`,
      baseColor: [1, 1, 1, 1],
      metallic: 0.04,
      roughness: 0.86
    });
    const pebbleTransforms = new Float32Array(pebbleCount * 16);
    const pebbleColors = new Float32Array(pebbleCount * 4);
    const rng = mulberry32(field.seed ^ 0x50454242);
    const heightAt = opts.heightAt ?? (() => 0);
    for (let i = 0; i < pebbleCount; i += 1) {
      const px = (rng() - 0.5) * field.area[0];
      const pz = (rng() - 0.5) * field.area[1];
      const py = heightAt(px, pz);
      const sc = 0.12 + rng() * 0.24;
      writeMatrixTRS(pebbleTransforms, i * 16, px, py, pz, 0, rng() * Math.PI * 2, 0, sc * 1.25, sc * 0.65, sc);
      const shade = 0.28 + rng() * 0.18;
      const c = i * 4;
      pebbleColors[c] = shade * 0.9;
      pebbleColors[c + 1] = shade * 1.06;
      pebbleColors[c + 2] = shade * 0.86;
      pebbleColors[c + 3] = 1;
    }
    const pebblesBatch: UnderstoryLayerBatch = {
      geometry: pebbleGeo,
      material: pebbleMat,
      instanceTransforms: pebbleTransforms,
      instanceColors: pebbleColors,
      label: `${baseLabel}.pebbles`
    };

    const record: UnderstoryRecord = {
      field,
      fernsBatch,
      shrubsBatch,
      ivyBatch,
      pebblesBatch,
      time: { lastSeconds: null, elapsed: 0 },
      dispose() {
        fernsBatch?.geometry.dispose();
        fernsBatch?.material.dispose();
        shrubsBatch?.geometry.dispose();
        shrubsBatch?.material.dispose();
        ivyBatch?.geometry.dispose();
        ivyBatch?.material.dispose();
        pebblesBatch.geometry.dispose();
        pebblesBatch.material.dispose();
      }
    };
    updateUnderstorySway(record, 0);
    understoryRecords.set(rawNode, record);
    out.feature("world.livingUnderstory");
  },
  update(rawNode, handle, _ctx, out, timeMs) {
    const record = understoryRecords.get(rawNode);
    if (!record || !isVisible(rawNode as { readonly visible?: boolean }, handle)) return;
    const { dt, seconds } = stepTimeTracker(record.time, timeMs);
    if (dt > 0) record.field.step(dt, 0.8 + Math.sin(seconds * 0.7) * 0.4, 0.35);
    updateUnderstorySway(record, seconds);

    const modelMatrix = resolveNodeWorldMatrix(rawNode as never, handle);
    const draw = drawStateOf(rawNode as never);
    const items: RenderItem[] = [];
    for (const batch of [record.fernsBatch, record.shrubsBatch, record.ivyBatch, record.pebblesBatch]) {
      if (!batch) continue;
      items.push({
        geometry: batch.geometry,
        material: batch.material,
        ...draw,
        modelMatrix,
        instanceTransforms: batch.instanceTransforms,
        instanceColors: batch.instanceColors,
        castShadow: true,
        receiveShadow: true,
        frustumCulled: false,
        label: batch.label
      });
    }
    if (items.length > 0) out.addItems(items);
  },
  dispose(rawNode) {
    const record = understoryRecords.get(rawNode);
    if (record) {
      record.dispose();
      understoryRecords.delete(rawNode);
    }
  }
};

/* -------------------------------------------------------------------------- */
/* 5. living-crowd (`world.crowd`)                                            */
/* -------------------------------------------------------------------------- */

export interface CrowdRecord {
  readonly controller: GpuCrowdController;
  readonly geometry: Geometry;
  readonly material: InstancedPBRMaterial;
  readonly instanceTransforms: Float32Array;
  readonly instanceColors: Float32Array;
  readonly label: string;
  readonly time: TimeTracker;
  dispose(): void;
}

export const crowdRecords = new WeakMap<object, CrowdRecord>();

export function updateCrowdTransforms(record: CrowdRecord, elapsed: number): void {
  const { controller, instanceTransforms } = record;
  const count = controller.count;
  const pos = controller.positions;
  const yaws = controller.yaws;
  const scales = controller.scales;
  const phases = controller.phaseOffsets;
  const weights = controller.blendWeights;

  for (let i = 0; i < count; i += 1) {
    const p = i * 3;
    const phase = (phases[i] ?? 0) * Math.PI * 2;
    const excitement = 0.45 + 0.55 * (weights[i] ?? 0.5);
    const cheerCycle = elapsed * 5.2 + phase;
    // Rhythmic stadium cheering bob + subtle energetic side sway.
    const hop = Math.max(0, Math.sin(cheerCycle)) * 0.14 * excitement;
    const sway = Math.sin(cheerCycle * 0.5) * 0.06 * excitement;
    const stretch = 1.0 + hop * 0.25;
    const s = scales[i] ?? 1.0;
    writeMatrixTRS(
      instanceTransforms,
      i * 16,
      pos[p]!, pos[p + 1]! + hop, pos[p + 2]!,
      0, yaws[i]!, sway,
      s, s * stretch, s
    );
  }
}

export const livingCrowdHandler: NodeHandler<{ readonly kind: "living-crowd" }> = {
  kind: "living-crowd",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraWorldCrowdNode;
    const opts = (node.options ?? {}) as AuraWorldCrowdNode["options"] & {
      readonly bounds?: AuraVec3 | { readonly min: AuraVec3; readonly max: AuraVec3 };
    };

    let seats: readonly (readonly [number, number, number])[] | undefined;
    if (opts.seats && opts.seats.length > 0) {
      const cap = Math.min(256, opts.seats.length);
      seats = opts.seats.slice(0, cap).map((s) => [s[0], s[1], s[2]] as const);
    } else if (opts.bounds) {
      const count = clampCount(opts.count, 96, 256);
      const bounds = opts.bounds;
      const minX = "min" in bounds ? bounds.min[0] : -Math.abs(bounds[0]);
      const maxX = "min" in bounds ? bounds.max[0] : Math.abs(bounds[0]);
      const minY = "min" in bounds ? bounds.min[1] : 0;
      const maxY = "min" in bounds ? bounds.max[1] : Math.abs(bounds[1]);
      const minZ = "min" in bounds ? bounds.min[2] : -Math.abs(bounds[2]);
      const maxZ = "min" in bounds ? bounds.max[2] : Math.abs(bounds[2]);
      const cols = Math.max(2, Math.ceil(Math.sqrt(count * 1.6)));
      const rows = Math.max(1, Math.ceil(count / cols));
      const generated: (readonly [number, number, number])[] = [];
      for (let i = 0; i < count; i += 1) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const u = cols > 1 ? col / (cols - 1) : 0.5;
        const v = rows > 1 ? row / (rows - 1) : 0.5;
        generated.push([
          minX + u * (maxX - minX),
          minY + v * Math.min(maxY - minY, rows * 0.45),
          minZ + v * (maxZ - minZ)
        ]);
      }
      seats = generated;
    }

    const count = seats ? seats.length : clampCount(opts.count, 96, 256);
    const controller = new GpuCrowdController({
      ...opts,
      count,
      ...(seats ? { seats } : {})
    });
    // Seed a travelling stadium wave so spectators have rich varied cheering energy.
    controller.triggerStadiumWave(0, 1.4, 1.1);
    controller.step(0.1);

    const mesh = createSpectatorProxyMesh();
    const geometry = buildIndexedPbrGeometry(mesh.positions, mesh.normals, mesh.indices);
    const label = nodeLabel(node);
    const material = new InstancedPBRMaterial({
      name: `${label}.mat`,
      baseColor: [1, 1, 1, 1],
      metallic: 0.04,
      roughness: 0.68
    });

    const instanceColors = new Float32Array(count * 4);
    for (let i = 0; i < count; i += 1) {
      const t = i * 3;
      const c = i * 4;
      instanceColors[c] = clamp01(controller.tints[t] ?? 0.65);
      instanceColors[c + 1] = clamp01(controller.tints[t + 1] ?? 0.35);
      instanceColors[c + 2] = clamp01(controller.tints[t + 2] ?? 0.25);
      instanceColors[c + 3] = 1;
    }

    const record: CrowdRecord = {
      controller,
      geometry,
      material,
      instanceTransforms: new Float32Array(count * 16),
      instanceColors,
      label,
      time: { lastSeconds: null, elapsed: 0 },
      dispose() {
        geometry.dispose();
        material.dispose();
      }
    };
    updateCrowdTransforms(record, 0);
    crowdRecords.set(rawNode, record);
    out.feature("world.livingCrowd");
  },
  update(rawNode, handle, _ctx, out, timeMs) {
    const record = crowdRecords.get(rawNode);
    if (!record || !isVisible(rawNode as { readonly visible?: boolean }, handle)) return;
    const { dt, seconds } = stepTimeTracker(record.time, timeMs);
    if (dt > 0) record.controller.step(dt);
    updateCrowdTransforms(record, seconds);
    out.addItems([
      {
        geometry: record.geometry,
        material: record.material,
        ...drawStateOf(rawNode as never),
        modelMatrix: resolveNodeWorldMatrix(rawNode as never, handle),
        instanceTransforms: record.instanceTransforms,
        instanceColors: record.instanceColors,
        castShadow: true,
        receiveShadow: true,
        frustumCulled: false,
        label: record.label
      } satisfies RenderItem
    ]);
  },
  dispose(rawNode) {
    const record = crowdRecords.get(rawNode);
    if (record) {
      record.dispose();
      crowdRecords.delete(rawNode);
    }
  }
};
