/** flowerMeadow and neon-sign handlers. */
import { Geometry, InstancedPBRMaterial, PBRMaterial, type CollectedLight, type RenderItem } from "@aura3d/rendering";
import { FlowerMeadowField, createNeonSignSpec, type NeonSignSpec } from "@aura3d/rendering/world";
import { PointLight } from "@aura3d/scene";
import { type NodeHandler } from "../../../contracts/compiler.js";
import { type AuraNeonSignNode } from "../../world/urbanSystems.js";
import { type AuraFlowerMeadowNode } from "../../world/weatherSystems.js";
import { drawStateOf } from "../../sceneMath.js";
import { V64_OWNER } from "./core.js";
import { createGrassTuftGeometry, createWildflowerBlossomGeometry } from "./geometry.js";
import { type TimeTracker, buildIndexedPbrGeometry, clamp01, isVisible, mulberry32, nodeLabel, resolveLinearRgb3, resolveNodeWorldMatrix, stepTimeTracker, transformPointMat4, writeMatrixTRS } from "./shared.js";

/* -------------------------------------------------------------------------- */
/* 6. flowerMeadow (`world.flowerMeadow`)                                     */
/* -------------------------------------------------------------------------- */

export interface MeadowFlowerSlot {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly height: number;
  readonly phase: number;
}

export interface FlowerMeadowRecord {
  readonly field: FlowerMeadowField;
  readonly flowers: readonly MeadowFlowerSlot[];
  readonly tufts: readonly MeadowFlowerSlot[];
  readonly flowerGeometry: Geometry;
  readonly flowerMaterial: InstancedPBRMaterial;
  readonly flowerTransforms: Float32Array;
  readonly flowerColors: Float32Array;
  readonly tuftGeometry: Geometry;
  readonly tuftMaterial: InstancedPBRMaterial;
  readonly tuftTransforms: Float32Array;
  readonly tuftColors: Float32Array;
  readonly label: string;
  readonly time: TimeTracker;
  dispose(): void;
}

export const flowerMeadowRecords = new WeakMap<object, FlowerMeadowRecord>();

export function updateFlowerMeadowSway(record: FlowerMeadowRecord, elapsed: number): void {
  const [wdx, wdz] = record.field.windDirection;
  const windAmp = Math.min(0.42, record.field.windStrength * 0.22);

  for (let i = 0; i < record.flowers.length; i += 1) {
    const f = record.flowers[i]!;
    const gust = Math.sin(elapsed * 2.1 + f.x * 0.28 + f.z * 0.22 + f.phase) * windAmp;
    const rx = wdz * gust;
    const rz = -wdx * gust;
    const stemScale = Math.max(0.32, f.height * 1.45);
    writeMatrixTRS(
      record.flowerTransforms,
      i * 16,
      f.x, f.y, f.z,
      rx, f.yaw, rz,
      stemScale, stemScale, stemScale
    );
  }
  for (let i = 0; i < record.tufts.length; i += 1) {
    const t = record.tufts[i]!;
    const gust = Math.sin(elapsed * 1.9 + t.x * 0.26 + t.z * 0.24 + t.phase) * windAmp * 0.85;
    writeMatrixTRS(
      record.tuftTransforms,
      i * 16,
      t.x, t.y, t.z,
      wdz * gust, t.yaw, -wdx * gust,
      t.height, t.height, t.height
    );
  }
}

export const flowerMeadowHandler: NodeHandler<{ readonly kind: "flowerMeadow" }> = {
  kind: "flowerMeadow",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraFlowerMeadowNode;
    const opts = (node.options ?? {}) as AuraFlowerMeadowNode["options"] & { readonly radius?: number };
    const field = new FlowerMeadowField({
      ...(opts.budget !== undefined ? { budget: opts.budget } : {}),
      ...(opts.species !== undefined ? { species: opts.species } : {}),
      ...(opts.worldExtent !== undefined ? { worldExtent: opts.worldExtent } : {}),
      ...(opts.originX !== undefined ? { originX: opts.originX } : {}),
      ...(opts.originZ !== undefined ? { originZ: opts.originZ } : {}),
      ...(opts.windStrength !== undefined ? { windStrength: opts.windStrength } : {}),
      ...(opts.windDirection !== undefined ? { windDirection: opts.windDirection } : {}),
      ...(opts.lodDistances !== undefined ? { lodDistances: opts.lodDistances } : {}),
      ...(opts.heightAt !== undefined ? { heightAt: opts.heightAt } : {}),
      ...(opts.seed !== undefined ? { seed: opts.seed } : {})
    });

    const flowerCount = 280;
    const tuftCount = 220;
    const rng = mulberry32(field.seed ^ 0x4d454144);
    const palette = field.getSpeciesPalette();
    const heightAt = opts.heightAt ?? (() => 0);
    // Concentrate meadow sampling into a lush visible area around origin (honoring explicit radius / worldExtent).
    const effectiveSpan =
      typeof opts.radius === "number" && Number.isFinite(opts.radius) && opts.radius > 0
        ? opts.radius * 2
        : opts.worldExtent !== undefined
          ? Math.min(field.worldExtent, 96)
          : 36;
    const halfSpan = effectiveSpan * 0.5;
    const ox = field.originX;
    const oz = field.originZ;

    const flowers: MeadowFlowerSlot[] = [];
    const flowerColors = new Float32Array(flowerCount * 4);
    for (let i = 0; i < flowerCount; i += 1) {
      const tx = Math.floor(rng() * field.tileGrid);
      const tz = Math.floor(rng() * field.tileGrid);
      const sampled = field.sampleFlower(tx, tz, i, 0);
      const fx = ox + (rng() - 0.5) * effectiveSpan;
      const fz = oz + (rng() - 0.5) * effectiveSpan;
      const fy = heightAt(fx, fz);
      const sp = palette[sampled.speciesIndex % palette.length]!;
      flowers.push({
        x: fx,
        y: fy,
        z: fz,
        yaw: sampled.yawRad,
        height: sampled.height,
        phase: rng() * Math.PI * 2
      });
      const c = i * 4;
      const v = 0.9 + rng() * 0.18;
      flowerColors[c] = clamp01(sp.petalColor[0] * v);
      flowerColors[c + 1] = clamp01(sp.petalColor[1] * v);
      flowerColors[c + 2] = clamp01(sp.petalColor[2] * v);
      flowerColors[c + 3] = 1;
    }

    const tufts: MeadowFlowerSlot[] = [];
    const tuftColors = new Float32Array(tuftCount * 4);
    for (let i = 0; i < tuftCount; i += 1) {
      const gx = ox + (rng() * 2 - 1) * halfSpan;
      const gz = oz + (rng() * 2 - 1) * halfSpan;
      const gy = heightAt(gx, gz);
      tufts.push({
        x: gx,
        y: gy,
        z: gz,
        yaw: rng() * Math.PI * 2,
        height: 0.75 + rng() * 0.7,
        phase: rng() * Math.PI * 2
      });
      const c = i * 4;
      const gVar = 0.85 + rng() * 0.3;
      tuftColors[c] = clamp01(0.18 * gVar);
      tuftColors[c + 1] = clamp01(0.46 * gVar);
      tuftColors[c + 2] = clamp01(0.12 * gVar);
      tuftColors[c + 3] = 1;
    }

    const label = nodeLabel(node);
    const flowerGeometry = createWildflowerBlossomGeometry();
    const flowerMaterial = new InstancedPBRMaterial({
      name: `${label}.blossoms.mat`,
      baseColor: [1, 1, 1, 1],
      metallic: 0.02,
      roughness: 0.56,
      renderState: { cullMode: "none" }
    });
    const tuftGeometry = createGrassTuftGeometry();
    const tuftMaterial = new InstancedPBRMaterial({
      name: `${label}.tufts.mat`,
      baseColor: [1, 1, 1, 1],
      metallic: 0.02,
      roughness: 0.74,
      renderState: { cullMode: "none" }
    });

    const record: FlowerMeadowRecord = {
      field,
      flowers,
      tufts,
      flowerGeometry,
      flowerMaterial,
      flowerTransforms: new Float32Array(flowerCount * 16),
      flowerColors,
      tuftGeometry,
      tuftMaterial,
      tuftTransforms: new Float32Array(tuftCount * 16),
      tuftColors,
      label,
      time: { lastSeconds: null, elapsed: 0 },
      dispose() {
        flowerGeometry.dispose();
        flowerMaterial.dispose();
        tuftGeometry.dispose();
        tuftMaterial.dispose();
      }
    };
    updateFlowerMeadowSway(record, 0);
    flowerMeadowRecords.set(rawNode, record);
    out.feature("world.flowerMeadow");
  },
  update(rawNode, handle, _ctx, out, timeMs) {
    const record = flowerMeadowRecords.get(rawNode);
    if (!record || !isVisible(rawNode as { readonly visible?: boolean }, handle)) return;
    const { seconds } = stepTimeTracker(record.time, timeMs);
    updateFlowerMeadowSway(record, seconds);
    const modelMatrix = resolveNodeWorldMatrix(rawNode as never, handle);
    const draw = drawStateOf(rawNode as never);
    out.addItems([
      {
        geometry: record.tuftGeometry,
        material: record.tuftMaterial,
        ...draw,
        modelMatrix,
        instanceTransforms: record.tuftTransforms,
        instanceColors: record.tuftColors,
        castShadow: false,
        receiveShadow: true,
        frustumCulled: false,
        label: `${record.label}.tufts`
      } satisfies RenderItem,
      {
        geometry: record.flowerGeometry,
        material: record.flowerMaterial,
        ...draw,
        modelMatrix,
        instanceTransforms: record.flowerTransforms,
        instanceColors: record.flowerColors,
        castShadow: true,
        receiveShadow: true,
        frustumCulled: false,
        label: `${record.label}.blossoms`
      } satisfies RenderItem
    ]);
  },
  dispose(rawNode) {
    const record = flowerMeadowRecords.get(rawNode);
    if (record) {
      record.dispose();
      flowerMeadowRecords.delete(rawNode);
    }
  }
};

/* -------------------------------------------------------------------------- */
/* 7. neon-sign (`prefabs.neonSign`)                                          */
/* -------------------------------------------------------------------------- */

export interface NeonSignRecord {
  readonly spec: NeonSignSpec;
  readonly tubeGeometry: Geometry;
  readonly tubeMaterial: PBRMaterial;
  readonly baseEmissive: number;
  readonly backingGeometry: Geometry | null;
  readonly backingMaterial: PBRMaterial | null;
  readonly pointLight: PointLight | null;
  readonly label: string;
  readonly time: TimeTracker;
  dispose(): void;
}

export const neonSignRecords = new WeakMap<object, NeonSignRecord>();

export const neonSignHandler: NodeHandler<{ readonly kind: "neon-sign" }> = {
  kind: "neon-sign",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraNeonSignNode;
    const opts = node.options ?? { text: "AURA" };
    const colorRgb = resolveLinearRgb3(opts.color, [1.0, 0.12, 0.45]);
    const text = typeof opts.text === "string" && opts.text.trim().length > 0 ? opts.text : "AURA";
    const spec = createNeonSignSpec({
      ...opts,
      text,
      color: colorRgb
    });

    const tubeGeometry = buildIndexedPbrGeometry(
      spec.tubeGeometry.positions,
      spec.tubeGeometry.normals,
      spec.tubeGeometry.indices
    );
    const label = nodeLabel(node);
    const baseEmissive = Math.max(2.4, Math.min(10, spec.emissive));
    const tubeMaterial = new PBRMaterial({
      name: `${label}.tubes.mat`,
      baseColor: [spec.colorLinear[0], spec.colorLinear[1], spec.colorLinear[2], 1],
      emissiveColor: spec.colorLinear,
      emissiveStrength: baseEmissive,
      metallic: 0.05,
      roughness: 0.15
    });

    let backingGeometry: Geometry | null = null;
    let backingMaterial: PBRMaterial | null = null;
    if (spec.backingGeometry && spec.backingGeometry.vertexCount > 0) {
      backingGeometry = buildIndexedPbrGeometry(
        spec.backingGeometry.positions,
        spec.backingGeometry.normals,
        spec.backingGeometry.indices
      );
      backingMaterial = new PBRMaterial({
        name: `${label}.backing.mat`,
        baseColor: [0.05, 0.055, 0.07, 1],
        metallic: 0.72,
        roughness: 0.42
      });
    }

    const pointLight = spec.tubeLight ? new PointLight(`${label}.light`) : null;
    const record: NeonSignRecord = {
      spec,
      tubeGeometry,
      tubeMaterial,
      baseEmissive,
      backingGeometry,
      backingMaterial,
      pointLight,
      label,
      time: { lastSeconds: null, elapsed: 0 },
      dispose() {
        tubeGeometry.dispose();
        tubeMaterial.dispose();
        backingGeometry?.dispose();
        backingMaterial?.dispose();
      }
    };
    neonSignRecords.set(rawNode, record);
    out.feature("world.neonSign");
  },
  update(rawNode, handle, _ctx, out, timeMs) {
    const record = neonSignRecords.get(rawNode);
    if (!record || !isVisible(rawNode as { readonly visible?: boolean }, handle)) return;
    const { seconds } = stepTimeTracker(record.time, timeMs);
    const flicker = record.spec.sampleFlicker(seconds);
    const mult = Math.max(0.08, flicker.intensityMultiplier);
    record.tubeMaterial.setParameter("u_emissiveStrength", record.baseEmissive * mult);

    const modelMatrix = resolveNodeWorldMatrix(rawNode as never, handle);
    const draw = drawStateOf(rawNode as never);
    const items: RenderItem[] = [];
    if (record.backingGeometry && record.backingMaterial) {
      items.push({
        geometry: record.backingGeometry,
        material: record.backingMaterial,
        ...draw,
        modelMatrix,
        castShadow: true,
        receiveShadow: true,
        label: `${record.label}.backing`
      });
    }
    items.push({
      geometry: record.tubeGeometry,
      material: record.tubeMaterial,
      ...draw,
      modelMatrix,
      castShadow: false,
      receiveShadow: false,
      label: `${record.label}.tubes`
    });
    out.addItems(items);

    if (record.pointLight && record.spec.tubeLight) {
      const localPos = record.spec.tubeLight.position;
      const worldPos = transformPointMat4(modelMatrix, localPos[0], localPos[1], localPos[2] + 0.35);
      const light: CollectedLight = {
        kind: "point",
        color: record.spec.colorLinear,
        intensity: Math.max(0.2, Math.min(8, record.spec.tubeLight.intensity * 0.55 * mult)),
        position: worldPos,
        direction: [0, 0, 1],
        range: Math.max(6, record.spec.bounds.width * 3.5),
        spotAngle: 0,
        penumbra: 0,
        decay: 2,
        castsShadow: false,
        layerMask: 1,
        source: record.pointLight
      };
      out.addLights([light]);
    }
  },
  dispose(rawNode) {
    const record = neonSignRecords.get(rawNode);
    if (record) {
      record.dispose();
      neonSignRecords.delete(rawNode);
    }
  }
};
