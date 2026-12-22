/** branchingLightning, snowCover and aeolianSurface handlers. */
import { Geometry, InstancedPBRMaterial, PBRMaterial, type CollectedLight, type RenderItem } from "@aura3d/rendering";
import { AeolianSurfaceSystem, SnowAccumulationSystem, buildLightningRibbonMesh, generateLightningBolt, type LightningBoltGeometry } from "@aura3d/rendering/world";
import { PointLight } from "@aura3d/scene";
import { type NodeHandler } from "../../../contracts/compiler.js";
import { type AuraVec3 } from "../../nodes/types.js";
import { type AuraAeolianSurfaceNode, type AuraLightningNode, type AuraSnowCoverNode } from "../../world/weatherSystems.js";
import { drawStateOf } from "../../sceneMath.js";
import { setMaterialInstanceColorTarget } from "../../../production-runtime/ModelMaterialOverrides.js";
import { V64_OWNER } from "./core.js";
import { createCrystalGlintGeometry, createDiscGeometry } from "./geometry.js";
import { type Rgb3, type TimeTracker, buildIndexedPbrGeometry, clamp01, isVisible, mulberry32, nodeLabel, resolveLinearRgb3, resolveNodeWorldMatrix, stepTimeTracker, transformPointMat4, writeMatrixTRS } from "./shared.js";

/* -------------------------------------------------------------------------- */
/* 8. branchingLightning (`effects.lightning`)                                */
/* -------------------------------------------------------------------------- */

export interface LightningRecord {
  readonly bolt: LightningBoltGeometry;
  readonly ribbonGeometry: Geometry;
  readonly ribbonMaterial: PBRMaterial;
  readonly baseEmissive: number;
  readonly decalGeometry: Geometry | null;
  readonly decalMaterial: PBRMaterial | null;
  readonly decalMatrix: Float32Array | null;
  /** Still-glowing strike point in the middle of the scorch. */
  readonly emberGeometry: Geometry | null;
  readonly emberMaterial: PBRMaterial | null;
  readonly flashLight: PointLight;
  readonly midpoint: readonly [number, number, number];
  readonly label: string;
  readonly time: TimeTracker;
  dispose(): void;
}

export const lightningRecords = new WeakMap<object, LightningRecord>();

export const branchingLightningHandler: NodeHandler<{ readonly kind: "branchingLightning" }> = {
  kind: "branchingLightning",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraLightningNode;
    const opts = node.options ?? { from: [0, 18, 0] as const, to: [0.8, 0, -0.5] as const };
    const from: AuraVec3 = opts.from ?? [0, 18, 0];
    const to: AuraVec3 = opts.to ?? [0.8, 0, -0.5];
    const colorRgb = resolveLinearRgb3(opts.color, [0.76, 0.90, 1.0]);
    const bolt = generateLightningBolt({
      from,
      to,
      ...(opts.branches !== undefined ? { branches: opts.branches } : {}),
      ...(opts.jitter !== undefined ? { jitter: opts.jitter } : {}),
      ...(opts.subdivisions !== undefined ? { subdivisions: opts.subdivisions } : {}),
      ...(opts.baseRadius !== undefined ? { baseRadius: opts.baseRadius } : {}),
      ...(opts.flashIntensity !== undefined ? { flashIntensity: opts.flashIntensity } : {}),
      color: colorRgb,
      ...(opts.groundDecal !== undefined ? { groundDecal: opts.groundDecal } : {}),
      ...(opts.maxBranchDepth !== undefined ? { maxBranchDepth: opts.maxBranchDepth } : {}),
      ...(opts.seed !== undefined ? { seed: opts.seed } : {})
    });

    const ribbon = buildLightningRibbonMesh(bolt);
    const ribbonGeometry = buildIndexedPbrGeometry(ribbon.positions, ribbon.normals, ribbon.indices);
    const label = nodeLabel(node);
    const baseEmissive = 3.2;
    const ribbonMaterial = new PBRMaterial({
      name: `${label}.bolt.mat`,
      baseColor: [colorRgb[0], colorRgb[1], colorRgb[2], 1],
      emissiveColor: colorRgb,
      emissiveStrength: baseEmissive,
      metallic: 0,
      roughness: 0.1,
      renderState: { cullMode: "none" }
    });

    let decalGeometry: Geometry | null = null;
    let decalMaterial: PBRMaterial | null = null;
    let decalMatrix: Float32Array | null = null;
    let emberGeometry: Geometry | null = null;
    let emberMaterial: PBRMaterial | null = null;
    if (bolt.groundDecal) {
      decalGeometry = createDiscGeometry(Math.max(0.6, bolt.groundDecal.radius * 0.45), 20);
      decalMaterial = new PBRMaterial({
        name: `${label}.scorch.mat`,
        baseColor: [0.012, 0.011, 0.012, 1],
        metallic: 0,
        roughness: 0.95
      });
      emberGeometry = createDiscGeometry(Math.max(0.12, bolt.groundDecal.radius * 0.1), 16).translate(0, 0.01, 0);
      emberMaterial = new PBRMaterial({
        name: `${label}.ember.mat`,
        baseColor: [0.12, 0.14, 0.18, 1],
        emissiveColor: [colorRgb[0] * 0.65, colorRgb[1] * 0.72, colorRgb[2]],
        emissiveStrength: 1.4,
        metallic: 0,
        roughness: 0.85
      });
      decalMatrix = new Float32Array(16);
      writeMatrixTRS(
        decalMatrix,
        0,
        bolt.groundDecal.position[0],
        bolt.groundDecal.position[1] + 0.02,
        bolt.groundDecal.position[2],
        0, 0, 0,
        1, 1, 1
      );
    }

    const midpoint: readonly [number, number, number] = [
      (from[0] + to[0]) * 0.5,
      (from[1] + to[1]) * 0.5,
      (from[2] + to[2]) * 0.5
    ];
    const record: LightningRecord = {
      bolt,
      ribbonGeometry,
      ribbonMaterial,
      baseEmissive,
      decalGeometry,
      decalMaterial,
      decalMatrix,
      emberGeometry,
      emberMaterial,
      flashLight: new PointLight(`${label}.flash`),
      midpoint,
      label,
      time: { lastSeconds: null, elapsed: 0 },
      dispose() {
        ribbonGeometry.dispose();
        ribbonMaterial.dispose();
        decalGeometry?.dispose();
        decalMaterial?.dispose();
        emberGeometry?.dispose();
        emberMaterial?.dispose();
      }
    };
    lightningRecords.set(rawNode, record);
    out.feature("vfx.branchingLightning");
  },
  update(rawNode, handle, _ctx, out, timeMs) {
    const record = lightningRecords.get(rawNode);
    if (!record || !isVisible(rawNode as { readonly visible?: boolean }, handle)) return;
    const { seconds } = stepTimeTracker(record.time, timeMs);
    // Keep the plasma bolt brightly crackling with energetic electric surges across any capture time.
    const surge = 0.78 + 0.34 * Math.abs(Math.sin(seconds * 19.0 + 0.6) * Math.cos(seconds * 7.3));
    record.ribbonMaterial.setParameter("u_emissiveStrength", record.baseEmissive * surge);
    if (record.emberMaterial) record.emberMaterial.setParameter("u_emissiveStrength", 1.2 * surge);

    const modelMatrix = resolveNodeWorldMatrix(rawNode as never, handle);
    const draw = drawStateOf(rawNode as never);
    const items: RenderItem[] = [
      {
        geometry: record.ribbonGeometry,
        material: record.ribbonMaterial,
        ...draw,
        modelMatrix,
        castShadow: false,
        receiveShadow: false,
        frustumCulled: false,
        label: `${record.label}.bolt`
      }
    ];
    if (record.decalGeometry && record.decalMaterial && record.decalMatrix) {
      items.push({
        geometry: record.decalGeometry,
        material: record.decalMaterial,
        ...draw,
        modelMatrix: record.decalMatrix,
        castShadow: false,
        receiveShadow: true,
        label: `${record.label}.scorch`
      });
      if (record.emberGeometry && record.emberMaterial) {
        items.push({
          geometry: record.emberGeometry,
          material: record.emberMaterial,
          ...draw,
          modelMatrix: record.decalMatrix,
          castShadow: false,
          receiveShadow: false,
          label: `${record.label}.ember`
        });
      }
    }
    out.addItems(items);

    const lightPos = transformPointMat4(modelMatrix, record.midpoint[0], record.midpoint[1], record.midpoint[2]);
    const light: CollectedLight = {
      kind: "point",
      color: record.bolt.color,
      intensity: Math.min(12, Math.max(1.2, record.bolt.flashIntensity * 0.55 * surge)),
      position: lightPos,
      direction: [0, -1, 0],
      range: 36,
      spotAngle: 0,
      penumbra: 0,
      decay: 2,
      castsShadow: false,
      layerMask: 1,
      source: record.flashLight
    };
    out.addLights([light]);
  },
  dispose(rawNode) {
    const record = lightningRecords.get(rawNode);
    if (record) {
      record.dispose();
      lightningRecords.delete(rawNode);
    }
  }
};

/* -------------------------------------------------------------------------- */
/* 9. snowCover (`world.snowCover`)                                           */
/* -------------------------------------------------------------------------- */

export interface GlintPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly phase: number;
  readonly baseScale: number;
}

export interface SnowCoverRecord {
  readonly system: SnowAccumulationSystem;
  readonly crustGeometry: Geometry;
  readonly crustMaterial: PBRMaterial;
  readonly glintGeometry: Geometry | null;
  readonly glintMaterial: InstancedPBRMaterial | null;
  readonly glintTransforms: Float32Array | null;
  readonly glintColors: Float32Array | null;
  readonly glints: readonly GlintPoint[];
  readonly label: string;
  readonly time: TimeTracker;
  dispose(): void;
}

export const snowCoverRecords = new WeakMap<object, SnowCoverRecord>();

export function updateSparkleGlints(
  glints: readonly GlintPoint[],
  transforms: Float32Array,
  colors: Float32Array,
  tint: Rgb3,
  elapsed: number
): void {
  for (let i = 0; i < glints.length; i += 1) {
    const g = glints[i]!;
    const tw = 0.5 + 0.5 * Math.sin(elapsed * 3.4 + g.phase);
    const sparkle = tw * tw * tw;
    const sc = g.baseScale * (0.45 + 1.15 * sparkle);
    writeMatrixTRS(transforms, i * 16, g.x, g.y, g.z, 0, elapsed * 0.6 + g.phase, 0, sc, sc, sc);
    const c = i * 4;
    const lum = 0.35 + 0.65 * sparkle;
    colors[c] = clamp01(tint[0] * lum);
    colors[c + 1] = clamp01(tint[1] * lum);
    colors[c + 2] = clamp01(tint[2] * lum);
    colors[c + 3] = 1;
  }
}

export const snowCoverHandler: NodeHandler<{ readonly kind: "snowCover" }> = {
  kind: "snowCover",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraSnowCoverNode;
    const opts = node.options ?? {};
    const system = new SnowAccumulationSystem({
      ...(opts.amount !== undefined ? { amount: opts.amount } : {}),
      ...(opts.slopeBias !== undefined ? { slopeBias: opts.slopeBias } : {}),
      ...(opts.windDirection !== undefined ? { windDirection: opts.windDirection } : {}),
      ...(opts.sparkle !== undefined ? { sparkle: opts.sparkle } : {}),
      ...(opts.trails !== undefined ? { trails: opts.trails } : {}),
      ...(opts.meltRate !== undefined ? { meltRate: opts.meltRate } : {}),
      ...(opts.season !== undefined ? { season: opts.season } : {}),
      ...(opts.seasonPhase !== undefined ? { seasonPhase: opts.seasonPhase } : {}),
      ...(opts.resolution !== undefined ? { resolution: opts.resolution } : {}),
      ...(opts.span !== undefined ? { span: opts.span } : {}),
      ...(opts.maxDepth !== undefined ? { maxDepth: opts.maxDepth } : {}),
      ...(opts.rimHeight !== undefined ? { rimHeight: opts.rimHeight } : {})
    });

    const span = Math.max(6, Math.min(64, system.span));
    const half = span * 0.5;
    const segs = 40;
    const coverScale = Math.max(0.18, system.effectiveSnowAmount);
    const [wx, , wz] = system.windDirection;
    const wLen = Math.hypot(wx, wz) || 1;
    const wdx = wx / wLen, wdz = wz / wLen;

    const snowHeight = (x: number, z: number): number => {
      const along = x * wdx + z * wdz;
      const across = -x * wdz + z * wdx;
      const drift =
        Math.sin(along * 0.16 + Math.cos(across * 0.12) * 1.1) * 0.24 +
        Math.cos(across * 0.22 - along * 0.08) * 0.14 +
        Math.sin((x + z) * 0.45) * 0.04;
      const footprint = system.sampleAt(x, z).netHeight;
      return 0.02 + Math.max(0, (0.18 + drift * 0.55) * coverScale + footprint);
    };

    const vertCount = (segs + 1) * (segs + 1);
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 4);
    const eps = span / segs;

    let cursor = 0;
    for (let j = 0; j <= segs; j += 1) {
      const z = -half + (j / segs) * span;
      for (let i = 0; i <= segs; i += 1) {
        const x = -half + (i / segs) * span;
        const y = snowHeight(x, z);
        const hx = (snowHeight(x + eps, z) - snowHeight(x - eps, z)) / (2 * eps);
        const hz = (snowHeight(x, z + eps) - snowHeight(x, z - eps)) / (2 * eps);
        const inv = 1 / Math.hypot(-hx, 1, -hz);
        const nx = -hx * inv, ny = inv, nz = -hz * inv;

        const p = cursor * 3;
        positions[p] = x; positions[p + 1] = y; positions[p + 2] = z;
        normals[p] = nx; normals[p + 1] = ny; normals[p + 2] = nz;

        const cover = system.evaluateSurfaceCover([nx, ny, nz]);
        const crest = clamp01((y - 0.02) / (0.35 * coverScale + 0.05));
        const blend = clamp01(0.45 + 0.55 * crest * (0.6 + 0.4 * cover));
        const c = cursor * 4;
        // Crisp sunlit snow crests transitioning to cool glacier-blue drift troughs.
        colors[c] = 0.78 + 0.19 * blend;
        colors[c + 1] = 0.85 + 0.13 * blend;
        colors[c + 2] = 0.94 + 0.06 * blend;
        colors[c + 3] = 1;
        cursor += 1;
      }
    }

    const indices: number[] = [];
    const stride = segs + 1;
    for (let j = 0; j < segs; j += 1) {
      for (let i = 0; i < segs; i += 1) {
        const a = j * stride + i;
        indices.push(a, a + stride, a + 1, a + 1, a + stride, a + stride + 1);
      }
    }

    const label = nodeLabel(node);
    const crustGeometry = buildIndexedPbrGeometry(positions, normals, indices, colors);
    const crustMaterial = new PBRMaterial({
      name: `${label}.crust.mat`,
      baseColor: [1, 1, 1, 1],
      vertexColors: "on",
      metallic: 0.02,
      roughness: 0.44,
      clearcoatFactor: 0.24,
      clearcoatRoughnessFactor: 0.18
    });

    const glintCount = system.sparkle > 0.01 ? 160 : 0;
    let glintGeometry: Geometry | null = null;
    let glintMaterial: InstancedPBRMaterial | null = null;
    let glintTransforms: Float32Array | null = null;
    let glintColors: Float32Array | null = null;
    const glints: GlintPoint[] = [];

    if (glintCount > 0) {
      const rng = mulberry32(0x534e4f57);
      for (let i = 0; i < glintCount; i += 1) {
        const gx = (rng() - 0.5) * span * 0.92;
        const gz = (rng() - 0.5) * span * 0.92;
        glints.push({
          x: gx,
          y: snowHeight(gx, gz) + 0.018,
          z: gz,
          phase: rng() * Math.PI * 2,
          baseScale: 0.028 + rng() * 0.032
        });
      }
      glintGeometry = createCrystalGlintGeometry(1.0);
      glintMaterial = new InstancedPBRMaterial({
        name: `${label}.sparkle.mat`,
        baseColor: [0.92, 0.97, 1.0, 1],
        emissiveColor: [0.85, 0.94, 1.0],
        emissiveStrength: Math.max(1.2, 2.0 * system.sparkle),
        metallic: 0.1,
        roughness: 0.12
      });
      setMaterialInstanceColorTarget(glintMaterial, "both");
      glintTransforms = new Float32Array(glintCount * 16);
      glintColors = new Float32Array(glintCount * 4);
      updateSparkleGlints(glints, glintTransforms, glintColors, [0.88, 0.95, 1.0], 0);
    }

    const record: SnowCoverRecord = {
      system,
      crustGeometry,
      crustMaterial,
      glintGeometry,
      glintMaterial,
      glintTransforms,
      glintColors,
      glints,
      label,
      time: { lastSeconds: null, elapsed: 0 },
      dispose() {
        crustGeometry.dispose();
        crustMaterial.dispose();
        glintGeometry?.dispose();
        glintMaterial?.dispose();
      }
    };
    snowCoverRecords.set(rawNode, record);
    out.feature("world.snowCover");
  },
  update(rawNode, handle, _ctx, out, timeMs) {
    const record = snowCoverRecords.get(rawNode);
    if (!record || !isVisible(rawNode as { readonly visible?: boolean }, handle)) return;
    const { seconds } = stepTimeTracker(record.time, timeMs);
    const modelMatrix = resolveNodeWorldMatrix(rawNode as never, handle);
    const draw = drawStateOf(rawNode as never);
    const items: RenderItem[] = [
      {
        geometry: record.crustGeometry,
        material: record.crustMaterial,
        ...draw,
        modelMatrix,
        castShadow: false,
        receiveShadow: true,
        label: `${record.label}.crust`
      }
    ];
    if (record.glintGeometry && record.glintMaterial && record.glintTransforms && record.glintColors) {
      updateSparkleGlints(record.glints, record.glintTransforms, record.glintColors, [0.88, 0.95, 1.0], seconds);
      items.push({
        geometry: record.glintGeometry,
        material: record.glintMaterial,
        ...draw,
        modelMatrix,
        instanceTransforms: record.glintTransforms,
        instanceColors: record.glintColors,
        castShadow: false,
        receiveShadow: false,
        frustumCulled: false,
        label: `${record.label}.sparkle`
      });
    }
    out.addItems(items);
  },
  dispose(rawNode) {
    const record = snowCoverRecords.get(rawNode);
    if (record) {
      record.dispose();
      snowCoverRecords.delete(rawNode);
    }
  }
};

/* -------------------------------------------------------------------------- */
/* 10. aeolianSurface (`world.aeolianSurface`)                                */
/* -------------------------------------------------------------------------- */

export interface AeolianRecord {
  readonly system: AeolianSurfaceSystem;
  readonly duneGeometry: Geometry;
  readonly duneMaterial: PBRMaterial;
  readonly glintGeometry: Geometry | null;
  readonly glintMaterial: InstancedPBRMaterial | null;
  readonly glintTransforms: Float32Array | null;
  readonly glintColors: Float32Array | null;
  readonly glints: readonly GlintPoint[];
  readonly glintTint: Rgb3;
  readonly label: string;
  readonly time: TimeTracker;
  dispose(): void;
}

export const aeolianRecords = new WeakMap<object, AeolianRecord>();

export const aeolianSurfaceHandler: NodeHandler<{ readonly kind: "aeolianSurface" }> = {
  kind: "aeolianSurface",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraAeolianSurfaceNode;
    const opts = (node.options ?? { biome: "sand" }) as AuraAeolianSurfaceNode["options"] & { readonly span?: number };
    const biome = opts.biome === "snow" ? "snow" : "sand";
    const system = new AeolianSurfaceSystem({
      biome,
      ...(opts.glints !== undefined ? { glints: opts.glints } : {}),
      ...(opts.gusts !== undefined ? { gusts: opts.gusts } : {}),
      ...(opts.wind !== undefined ? { wind: opts.wind } : {}),
      ...(opts.rippleFrequency !== undefined ? { rippleFrequency: opts.rippleFrequency } : {}),
      ...(opts.rippleAmplitude !== undefined ? { rippleAmplitude: opts.rippleAmplitude } : {}),
      ...(opts.glintIntensity !== undefined ? { glintIntensity: opts.glintIntensity } : {}),
      ...(opts.seed !== undefined ? { seed: opts.seed } : {})
    });

    const span = Math.max(8, Math.min(64, typeof opts.span === "number" && Number.isFinite(opts.span) ? opts.span : 40));
    const half = span * 0.5;
    const segs = 48;
    const [wx, wz] = system.windDirXZ;
    const cx = -wz, cz = wx;
    const rippleAmp = Math.max(0.03, system.rippleAmplitude * 0.28);
    const rippleFreq = Math.min(4.2, Math.max(1.2, system.rippleFrequency * 0.32));

    const duneHeight = (x: number, z: number): number => {
      const along = x * wx + z * wz;
      const across = x * cx + z * cz;
      // Sweeping asymmetric barchan dune crest + wind-transverse aeolian ripples.
      const ridgePhase = along * 0.14 + Math.sin(across * 0.09) * 1.35;
      const macroDune = (Math.sin(ridgePhase) + 0.28 * Math.sin(ridgePhase * 2.0 + 0.6)) * 0.95;
      const microPhase = along * rippleFreq + Math.sin(across * 0.45) * 0.85;
      const microRipple = (Math.sin(microPhase) + 0.32 * Math.sin(microPhase * 2.0 + 0.5)) * rippleAmp;
      return Math.max(0, 0.95 + macroDune + microRipple);
    };

    const vertCount = (segs + 1) * (segs + 1);
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 4);
    const eps = span / segs;

    let cursor = 0;
    for (let j = 0; j <= segs; j += 1) {
      const z = -half + (j / segs) * span;
      for (let i = 0; i <= segs; i += 1) {
        const x = -half + (i / segs) * span;
        const y = duneHeight(x, z);
        const hx = (duneHeight(x + eps, z) - duneHeight(x - eps, z)) / (2 * eps);
        const hz = (duneHeight(x, z + eps) - duneHeight(x, z - eps)) / (2 * eps);
        const inv = 1 / Math.hypot(-hx, 1, -hz);
        const geoN: readonly [number, number, number] = [-hx * inv, inv, -hz * inv];
        const sample = system.sampleSurface([x, y, z], geoN, [0, 0.7, 0.7], [0.4, 0.85, 0.3], 0);
        const rn = sample.rippleNormal;

        const p = cursor * 3;
        positions[p] = x; positions[p + 1] = y; positions[p + 2] = z;
        normals[p] = rn[0]; normals[p + 1] = rn[1]; normals[p + 2] = rn[2];

        const crest = clamp01(y / 2.2);
        const stoss = sample.windExposure;
        const t = clamp01(0.35 + 0.45 * crest + 0.2 * stoss);
        const c = cursor * 4;
        if (biome === "sand") {
          // Warm sunlit golden sand crests fading to rich terracotta-ochre leeward slipfaces.
          colors[c] = 0.72 + 0.24 * t;
          colors[c + 1] = 0.50 + 0.28 * t;
          colors[c + 2] = 0.24 + 0.22 * t;
        } else {
          // Wind-sculpted snow sastrugi crests fading to arctic powder-blue shadows.
          colors[c] = 0.74 + 0.22 * t;
          colors[c + 1] = 0.82 + 0.15 * t;
          colors[c + 2] = 0.93 + 0.07 * t;
        }
        colors[c + 3] = 1;
        cursor += 1;
      }
    }

    const indices: number[] = [];
    const stride = segs + 1;
    for (let j = 0; j < segs; j += 1) {
      for (let i = 0; i < segs; i += 1) {
        const a = j * stride + i;
        indices.push(a, a + stride, a + 1, a + 1, a + stride, a + stride + 1);
      }
    }

    const label = nodeLabel(node);
    const duneGeometry = buildIndexedPbrGeometry(positions, normals, indices, colors);
    const duneMaterial = new PBRMaterial({
      name: `${label}.dune.mat`,
      baseColor: [1, 1, 1, 1],
      vertexColors: "on",
      metallic: 0.03,
      roughness: biome === "sand" ? 0.68 : 0.42,
      ...(biome === "snow" ? { clearcoatFactor: 0.22, clearcoatRoughnessFactor: 0.2 } : {})
    });

    const glintTint: Rgb3 = biome === "sand" ? [1.0, 0.92, 0.68] : [0.86, 0.95, 1.0];
    const glintCount = system.glints ? 160 : 0;
    let glintGeometry: Geometry | null = null;
    let glintMaterial: InstancedPBRMaterial | null = null;
    let glintTransforms: Float32Array | null = null;
    let glintColors: Float32Array | null = null;
    const glints: GlintPoint[] = [];

    if (glintCount > 0) {
      const rng = mulberry32(system.seed ^ 0x474c494e);
      for (let i = 0; i < glintCount; i += 1) {
        const gx = (rng() - 0.5) * span * 0.92;
        const gz = (rng() - 0.5) * span * 0.92;
        glints.push({
          x: gx,
          y: duneHeight(gx, gz) + 0.025,
          z: gz,
          phase: rng() * Math.PI * 2,
          baseScale: 0.03 + rng() * 0.035
        });
      }
      glintGeometry = createCrystalGlintGeometry(1.0);
      glintMaterial = new InstancedPBRMaterial({
        name: `${label}.glints.mat`,
        baseColor: [glintTint[0], glintTint[1], glintTint[2], 1],
        emissiveColor: glintTint,
        emissiveStrength: Math.max(1.4, 1.8 * system.glintIntensity),
        metallic: 0.15,
        roughness: 0.12
      });
      setMaterialInstanceColorTarget(glintMaterial, "both");
      glintTransforms = new Float32Array(glintCount * 16);
      glintColors = new Float32Array(glintCount * 4);
      updateSparkleGlints(glints, glintTransforms, glintColors, glintTint, 0);
    }

    const record: AeolianRecord = {
      system,
      duneGeometry,
      duneMaterial,
      glintGeometry,
      glintMaterial,
      glintTransforms,
      glintColors,
      glints,
      glintTint,
      label,
      time: { lastSeconds: null, elapsed: 0 },
      dispose() {
        duneGeometry.dispose();
        duneMaterial.dispose();
        glintGeometry?.dispose();
        glintMaterial?.dispose();
      }
    };
    aeolianRecords.set(rawNode, record);
    out.feature("world.aeolianSurface");
  },
  update(rawNode, handle, _ctx, out, timeMs) {
    const record = aeolianRecords.get(rawNode);
    if (!record || !isVisible(rawNode as { readonly visible?: boolean }, handle)) return;
    const { seconds } = stepTimeTracker(record.time, timeMs);
    const modelMatrix = resolveNodeWorldMatrix(rawNode as never, handle);
    const draw = drawStateOf(rawNode as never);
    const items: RenderItem[] = [
      {
        geometry: record.duneGeometry,
        material: record.duneMaterial,
        ...draw,
        modelMatrix,
        castShadow: false,
        receiveShadow: true,
        label: `${record.label}.dune`
      }
    ];
    if (record.glintGeometry && record.glintMaterial && record.glintTransforms && record.glintColors) {
      updateSparkleGlints(record.glints, record.glintTransforms, record.glintColors, record.glintTint, seconds);
      items.push({
        geometry: record.glintGeometry,
        material: record.glintMaterial,
        ...draw,
        modelMatrix,
        instanceTransforms: record.glintTransforms,
        instanceColors: record.glintColors,
        castShadow: false,
        receiveShadow: false,
        frustumCulled: false,
        label: `${record.label}.glints`
      });
    }
    out.addItems(items);
  },
  dispose(rawNode) {
    const record = aeolianRecords.get(rawNode);
    if (record) {
      record.dispose();
      aeolianRecords.delete(rawNode);
    }
  }
};
