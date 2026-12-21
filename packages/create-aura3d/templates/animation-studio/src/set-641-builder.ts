/**
 * set-641-builder.ts — Aura3D 6.4.1 deterministic procedural set builder for all 10 stages:
 *   7 upgraded classic sets (studio, garage, office, kitchen, moon-garden, space-station, meadow)
 *   + 3 YouTube Broadcast stages (cosmic-stage, history-diorama, broadcast-desk).
 *
 * Clean-room invariant: all rendering primitives flow through `@aura3d/engine/renderer`
 * and `@aura3d/engine/scene` (via `set-641-textures.ts`). Zero Math.random() / Date.now().
 */

import type { Geometry, RenderItem, RenderMaterial } from "@aura3d/engine/renderer";
import type { CosmicStagePreset, DioramaArchetype, SetSpec, SetTemplate641Id, Vec3, Vec4 } from "./episode-document";
import {
  getAuroraRibbonGeom,
  getCurvedDeskGeom,
  getCycloramaGeom,
  getGrassClusterGeom,
  getPrimitives,
  getReliefSlabGeom,
  getRingDiscGeom,
  getTacticalSplineGeom,
  getTiledPlaneGeom,
  makeSet641Material,
  mulberry32,
  setSet641MaterialFamilyRemap,
  xform,
  type SharedPrimitives
} from "./set-641-textures";

export interface Set641BuildOptions {
  readonly quality?: "preview" | "final";
  readonly style?: "toon" | "pbr";
  readonly aspect?: "16:9" | "9:16";
}

interface BuildCtx {
  readonly setSpec: SetSpec;
  readonly t: number;
  readonly seed: number;
  readonly quality: "preview" | "final";
  readonly style: "toon" | "pbr";
  readonly aspect: "16:9" | "9:16";
  readonly prim: SharedPrimitives;
  readonly items: RenderItem[];
}

function pushItem(
  ctx: BuildCtx,
  label: string,
  geometry: Geometry,
  material: RenderMaterial,
  pos: Vec3,
  rot: Vec3 = [0, 0, 0],
  scale: Vec3 = [1, 1, 1],
  opts?: { readonly includeInAutoFrame?: boolean; readonly castShadow?: boolean; readonly receiveShadow?: boolean }
): void {
  ctx.items.push({
    label,
    geometry,
    material,
    modelMatrix: xform(pos, rot, scale),
    includeInAutoFrame: opts?.includeInAutoFrame ?? false,
    castShadow: opts?.castShadow ?? true,
    receiveShadow: opts?.receiveShadow ?? true
  });
}

function addBranchingTree(ctx: BuildCtx, id: string, basePos: Vec3, scale: number, seedOffset: number, aspen: boolean): void {
  const { prim, style, seed } = ctx;
  const rng = mulberry32(seed + seedOffset);
  const barkCol: Vec4 = aspen ? [0.36, 0.34, 0.3, 1] : [0.1, 0.055, 0.025, 1];
  const leafDark: Vec4 = aspen ? [0.06, 0.18, 0.03, 1] : [0.015, 0.08, 0.02, 1];
  const leafMid: Vec4 = aspen ? [0.1, 0.26, 0.045, 1] : [0.03, 0.14, 0.03, 1];
  const leafTop: Vec4 = aspen ? [0.16, 0.34, 0.06, 1] : [0.06, 0.2, 0.04, 1];
  const trunkMat = makeSet641Material({ name: `${id}-bark`, baseColor: barkCol, family: "wood", style, seed });
  const canopyDarkMat = makeSet641Material({ name: `${id}-leaf-d`, baseColor: leafDark, family: "meadowClover", style, seed });
  const canopyMidMat = makeSet641Material({ name: `${id}-leaf-m`, baseColor: leafMid, family: "meadowClover", style, seed });
  const canopyTopMat = makeSet641Material({ name: `${id}-leaf-t`, baseColor: leafTop, family: "meadowClover", style, seed });
  const h = 2.5 * scale;
  // Grounded tapered base + trunk.
  pushItem(ctx, `${id}-root`, prim.cone, trunkMat, [basePos[0], basePos[1] + 0.24 * scale, basePos[2]], [0, 0, 0], [0.46 * scale, 0.48 * scale, 0.46 * scale]);
  pushItem(ctx, `${id}-trunk`, prim.cylinder, trunkMat, [basePos[0], basePos[1] + h * 0.46, basePos[2]], [0, 0, 0], [0.26 * scale, h, 0.26 * scale]);
  // Attached upward-forking limbs tucked cleanly inside the foliage crown.
  for (let b = 0; b < 3; b += 1) {
    const ang = (b / 3) * Math.PI * 2 + rng() * 0.45;
    const tilt = 0.38 + rng() * 0.12;
    const limbLen = 0.92 * scale;
    const bx = basePos[0] + Math.cos(ang) * 0.2 * scale;
    const bz = basePos[2] + Math.sin(ang) * 0.2 * scale;
    pushItem(
      ctx,
      `${id}-branch-${b}`,
      prim.cylinder,
      trunkMat,
      [bx, basePos[1] + h * 0.78, bz],
      [Math.sin(ang) * tilt, ang, -Math.cos(ang) * tilt],
      [0.12 * scale, limbLen, 0.12 * scale]
    );
  }
  // Dense layered botanical foliage crown (10 overlapping shaded clusters — natural organic silhouette).
  const sway = Math.sin(ctx.t * 1.4 + seedOffset) * 0.04;
  const puffs: readonly [number, number, number, number, number, number, RenderMaterial][] = [
    [-0.78, 0.92, 0.25, 1.25, 0.92, 1.15, canopyDarkMat],
    [0.82, 0.94, 0.2, 1.22, 0.9, 1.18, canopyDarkMat],
    [0.05, 0.88, -0.58, 1.32, 0.95, 1.2, canopyDarkMat],
    [0.0, 0.96, 0.56, 1.26, 0.92, 1.12, canopyMidMat],
    [-0.58, 1.16, -0.22, 1.2, 0.96, 1.15, canopyMidMat],
    [0.56, 1.18, -0.18, 1.18, 0.94, 1.16, canopyMidMat],
    [-0.28, 1.24, 0.36, 1.12, 0.88, 1.08, canopyMidMat],
    [0.34, 1.28, 0.28, 1.08, 0.88, 1.04, canopyTopMat],
    [-0.18, 1.42, -0.12, 1.18, 0.92, 1.12, canopyTopMat],
    [0.12, 1.5, 0.08, 0.96, 0.78, 0.96, canopyTopMat]
  ];
  puffs.forEach(([ox, oyF, oz, sx, sy, sz, mat], idx) => {
    pushItem(
      ctx,
      `${id}-canopy-${idx}`,
      prim.sphere,
      mat,
      [basePos[0] + ox * scale + sway * (oyF - 0.6), basePos[1] + h * oyF, basePos[2] + oz * scale],
      [0, idx * 0.6, sway * 0.5],
      [sx * scale, sy * scale, sz * scale]
    );
  });
}

function buildMeadow(ctx: BuildCtx): void {
  const { prim, style, seed, t, quality, aspect } = ctx;
  const rng = mulberry32(seed + 101);
  const spreadX = aspect === "9:16" ? 0.72 : 1;

  // Saturated cerulean summer sky dome (front face at z=-24) + layered fluffy sunlit cumulus clouds.
  const skyMat = makeSet641Material({ name: "meadow-sky", baseColor: [0.04, 0.17, 0.46, 1], emissiveColor: [0.08, 0.28, 0.68], emissiveStrength: 0.75, style: "pbr" });
  pushItem(ctx, "meadow-sky-dome", prim.sphere, skyMat, [0, 6, -30], [0, 0, 0], [120, 68, 12], { castShadow: false, receiveShadow: false });
  const cloudMat = makeSet641Material({ name: "meadow-cloud", baseColor: [0.96, 0.94, 0.9, 1], family: "subsurface", emissiveColor: [0.94, 0.91, 0.85], emissiveStrength: 0.72, style: "pbr" });
  for (let i = 0; i < 5; i += 1) {
    const cx = (-9.5 + i * 4.8 + Math.sin(t * 0.12 + i) * 0.45) * spreadX;
    const cy = 4.4 + (i % 2) * 0.85;
    const cz = -16.5 - (i % 3) * 1.4;
    pushItem(ctx, `meadow-cumulus-${i}-a`, prim.sphere, cloudMat, [cx, cy, cz], [0, 0, 0], [3.6, 1.25, 1.8], { castShadow: false });
    pushItem(ctx, `meadow-cumulus-${i}-b`, prim.sphere, cloudMat, [cx + 1.1, cy + 0.35, cz + 0.15], [0, 0, 0], [2.4, 1.1, 1.5], { castShadow: false });
    pushItem(ctx, `meadow-cumulus-${i}-c`, prim.sphere, cloudMat, [cx - 1.0, cy + 0.2, cz + 0.1], [0, 0, 0], [2.2, 0.95, 1.4], { castShadow: false });
  }

  // Rich emerald tiled clover meadow ground + deep forest rolling hills.
  const groundMat = makeSet641Material({ name: "meadow-ground", baseColor: [0.16, 0.32, 0.12, 1], family: "meadowClover", textureKind: "clover", seed, style });
  pushItem(ctx, "meadow-clover-ground", getTiledPlaneGeom(10, 10), groundMat, [0, 0, 0], [0, 0, 0], [64, 1, 64], { includeInAutoFrame: true, castShadow: false });
  const hillMat = makeSet641Material({ name: "meadow-hill", baseColor: [0.03, 0.12, 0.035, 1], family: "meadowClover", style });
  const farHillMat = makeSet641Material({ name: "meadow-hill-far", baseColor: [0.05, 0.15, 0.08, 1], family: "meadowClover", style });
  pushItem(ctx, "meadow-hill-l", prim.sphere, hillMat, [-9.5 * spreadX, -0.7, -12], [0, 0, 0], [14, 4.2, 9], { castShadow: false });
  pushItem(ctx, "meadow-hill-c", prim.sphere, farHillMat, [0.5 * spreadX, -1.1, -15.5], [0, 0, 0], [18, 4.6, 10], { castShadow: false });
  pushItem(ctx, "meadow-hill-r", prim.sphere, hillMat, [10.0 * spreadX, -0.8, -13], [0, 0, 0], [15, 4.4, 9.5], { castShadow: false });

  // Crystal turquoise brook + river bank pebbles.
  const brookMat = makeSet641Material({ name: "meadow-brook", baseColor: [0.02, 0.22, 0.32, 1], family: "wetPavement", roughness: 0.1, emissiveColor: [0.03, 0.2, 0.3], emissiveStrength: 0.32 + Math.sin(t * 2.2) * 0.05, style: "pbr" });
  pushItem(ctx, "meadow-turquoise-brook", getTiledPlaneGeom(2, 8), brookMat, [2.2 * spreadX, 0.015, -1.2], [0, 0.28, 0], [1.7, 1, 14], { castShadow: false });
  const pebbleMat = makeSet641Material({ name: "meadow-pebble", baseColor: [0.16, 0.15, 0.14, 1], family: "ceramic", roughness: 0.52, style });
  for (let i = 0; i < 16; i += 1) {
    const side = i % 2 === 0 ? -0.92 : 0.92;
    const pz = -5.8 + i * 0.72;
    const px = 2.2 * spreadX + side + Math.sin(pz * 0.4) * 0.25;
    pushItem(ctx, `meadow-pebble-${i}`, prim.sphere, pebbleMat, [px, 0.045, pz], [0, rng() * 3, 0], [0.26 + rng() * 0.14, 0.11, 0.22 + rng() * 0.12]);
  }

  // Dense sculpted 7-blade swaying grass clusters (WebGPU + WebGL2 native).
  const grassGeom = getGrassClusterGeom(seed + 7);
  const grassMat = makeSet641Material({ name: "meadow-grass7", baseColor: [0.03, 0.15, 0.03, 1], family: "meadowClover", style });
  const grassCount = quality === "preview" ? 28 : 56;
  for (let i = 0; i < grassCount; i += 1) {
    const gx = ((rng() - 0.5) * 11.5) * spreadX;
    const gz = -5.6 + rng() * 8.2;
    if (Math.abs(gx - (2.2 * spreadX + Math.sin(gz * 0.28) * 0.6)) < 1.15) continue;
    const sway = Math.sin(t * 1.9 + gx * 0.8 + gz * 0.5) * 0.11;
    const sc = 0.95 + rng() * 0.75;
    pushItem(ctx, `meadow-grass-${i}`, grassGeom, grassMat, [gx, 0, gz], [sway * 0.5, rng() * Math.PI * 2, sway], [sc, sc, sc], { castShadow: false });
  }

  // Layered botanical oak & aspen trees + organic emerald hedgerow bushes + vibrant wildflowers.
  addBranchingTree(ctx, "meadow-oak-l", [-4.6 * spreadX, 0, -5.8], 1.18, 21, false);
  addBranchingTree(ctx, "meadow-aspen-r", [5.0 * spreadX, 0, -6.4], 1.08, 37, true);
  const bushDark = makeSet641Material({ name: "meadow-bush-d", baseColor: [0.02, 0.1, 0.03, 1], family: "meadowClover", style });
  const bushMid = makeSet641Material({ name: "meadow-bush-m", baseColor: [0.04, 0.16, 0.045, 1], family: "meadowClover", style });
  const bushSpots: readonly [number, number, number][] = [
    [-4.1, -3.5, 1.05],
    [-2.5, -4.0, 0.9],
    [-1.1, -3.8, 0.95],
    [3.8, -3.9, 1.0],
    [4.9, -3.4, 0.88]
  ];
  bushSpots.forEach(([bx, bz, bs], idx) => {
    pushItem(ctx, `meadow-bush-${idx}-a`, prim.sphere, bushDark, [bx * spreadX, 0.34 * bs, bz], [0, 0, 0], [1.15 * bs, 0.74 * bs, 0.95 * bs]);
    pushItem(ctx, `meadow-bush-${idx}-b`, prim.sphere, bushMid, [(bx + 0.34) * spreadX, 0.44 * bs, bz + 0.14], [0, 0, 0], [0.82 * bs, 0.62 * bs, 0.78 * bs]);
  });
  const petalColors: readonly Vec4[] = [
    [0.98, 0.78, 0.08, 1],
    [0.88, 0.22, 0.48, 1],
    [0.44, 0.32, 0.92, 1]
  ];
  const stemMat = makeSet641Material({ name: "meadow-stem", baseColor: [0.09, 0.28, 0.08, 1], family: "meadowClover", style });
  for (let i = 0; i < 18; i += 1) {
    const fx = ((rng() - 0.5) * 8.2) * spreadX;
    const fz = -2.4 + rng() * 4.4;
    if (Math.abs(fx - 2.2 * spreadX) < 1.1) continue;
    const sway = Math.sin(t * 2.1 + i) * 0.08;
    const pMat = makeSet641Material({ name: `meadow-petal-${i}`, baseColor: petalColors[i % petalColors.length]!, family: "subsurface", style });
    pushItem(ctx, `meadow-flower-stem-${i}`, prim.cylinder, stemMat, [fx, 0.12, fz], [0, 0, sway], [0.025, 0.24, 0.025], { castShadow: false });
    pushItem(ctx, `meadow-flower-head-${i}`, prim.sphere, pMat, [fx + sway * 0.12, 0.25, fz], [0, i, 0], [0.13, 0.07, 0.13], { castShadow: false });
  }
}

function buildMoonGarden(ctx: BuildCtx): void {
  const { prim, style, seed, t, quality, aspect } = ctx;
  const rng = mulberry32(seed + 202);
  const spreadX = aspect === "9:16" ? 0.75 : 1;

  // Deep velvety midnight-indigo sky dome (front face at z=-24 so all stars & aurora sit cleanly in front!) + moon.
  const domeMat = makeSet641Material({ name: "moon-dome", baseColor: [0.008, 0.014, 0.045, 1], family: "velvet", emissiveColor: [0.012, 0.022, 0.065], emissiveStrength: 0.42, style: "pbr" });
  pushItem(ctx, "moon-sky-dome", prim.sphere, domeMat, [0, 6, -30], [0, 0, 0], [120, 68, 12], { castShadow: false, receiveShadow: false });
  const moonMat = makeSet641Material({ name: "moon-orb", baseColor: [0.82, 0.92, 1, 1], family: "subsurface", emissiveColor: [0.68, 0.88, 1], emissiveStrength: 1.15, style: "pbr" });
  pushItem(ctx, "moon-orb", prim.sphere, moonMat, [2.4 * spreadX, 2.95, -9.8], [0, t * 0.05, 0], [1.95, 1.95, 1.95], { castShadow: false });

  // 80 crisp twinkling 3D stars spanning the visible night sky.
  for (let i = 0; i < 80; i += 1) {
    const sx = (rng() - 0.5) * 24 * spreadX;
    const sy = 1.0 + rng() * 6.4;
    const sz = -10.5 - rng() * 8;
    const twinkle = 0.65 + 0.35 * Math.sin(t * (2.2 + (i % 5) * 0.6) + i * 1.3);
    const szScale = (0.048 + rng() * 0.055) * (0.85 + twinkle * 0.35);
    const starMat = makeSet641Material({ name: `moon-star-${i}`, baseColor: [0.92, 0.96, 1, 1], emissiveColor: [0.82, 0.92, 1], emissiveStrength: 1.2 + twinkle * 0.95, style: "pbr" });
    pushItem(ctx, `moon-star-${i}`, prim.sphere, starMat, [sx, sy, sz], [0, 0, 0], [szScale, szScale, szScale], { castShadow: false, receiveShadow: false });
  }

  // 3 graceful tapered teal/violet/rose aurora arcs curving across the upper midnight sky.
  const auroraPalette: readonly [Vec4, Vec3][] = [
    [[0.08, 0.82, 0.74, 1], [0.06, 0.76, 0.68]],
    [[0.46, 0.24, 0.88, 1], [0.42, 0.22, 0.85]],
    [[0.82, 0.26, 0.56, 1], [0.76, 0.22, 0.52]]
  ];
  for (let i = 0; i < 3; i += 1) {
    const [baseColor, emissiveColor] = auroraPalette[i]!;
    const pulse = 0.82 + 0.24 * Math.sin(t * (0.9 + i * 0.3) + i * 2.1);
    const aMat = makeSet641Material({ name: `moon-aurora-${i}`, baseColor, family: "velvet", emissiveColor, emissiveStrength: pulse, style: "pbr" });
    pushItem(
      ctx,
      `moon-aurora-ribbon-${i}`,
      getAuroraRibbonGeom(seed + i * 17),
      aMat,
      [-0.8 + i * 0.9 + Math.sin(t * 0.3 + i) * 0.5, 3.35 + i * 0.62, -13.8 - i * 1.1],
      [0.18, Math.sin(t * 0.2 + i) * 0.08, 0.06 - i * 0.04],
      [1.05 * spreadX, 0.72, 1],
      { castShadow: false, receiveShadow: false }
    );
  }

  // Rich midnight-emerald moonlit clover floor + distant silhouette garden hills + shimmering pond + glowing lily pads.
  const floorMat = makeSet641Material({ name: "moon-floor", baseColor: [0.06, 0.16, 0.17, 1], family: "meadowClover", textureKind: "moon-clover", seed, style });
  pushItem(ctx, "moon-clover-floor", getTiledPlaneGeom(10, 10), floorMat, [0, 0, 0], [0, 0, 0], [60, 1, 60], { includeInAutoFrame: true, castShadow: false });
  const hillMat = makeSet641Material({ name: "moon-hill", baseColor: [0.015, 0.06, 0.07, 1], family: "meadowClover", style });
  pushItem(ctx, "moon-hill-l", prim.sphere, hillMat, [-7.5 * spreadX, -0.5, -8.5], [0, 0, 0], [9.5, 3.0, 6.5], { castShadow: false });
  pushItem(ctx, "moon-hill-r", prim.sphere, hillMat, [7.8 * spreadX, -0.6, -9.2], [0, 0, 0], [10.5, 3.3, 7.0], { castShadow: false });
  const pondMat = makeSet641Material({ name: "moon-pond", baseColor: [0.04, 0.24, 0.38, 1], family: "wetPavement", roughness: 0.08, emissiveColor: [0.06, 0.36, 0.56], emissiveStrength: 0.45 + Math.sin(t * 1.8) * 0.06, style: "pbr" });
  pushItem(ctx, "moon-pond", prim.cylinder, pondMat, [0, 0.01, -1.6], [0, 0, 0], [4.4 * spreadX, 0.025, 2.7], { castShadow: false });
  const padMat = makeSet641Material({ name: "moon-lilypad", baseColor: [0.1, 0.42, 0.34, 1], emissiveColor: [0.14, 0.65, 0.55], emissiveStrength: 0.48, style: "pbr" });
  for (let i = 0; i < 6; i += 1) {
    const a = (i / 6) * Math.PI * 2 + t * 0.08;
    const lx = Math.cos(a) * 1.25 * spreadX;
    const lz = -1.6 + Math.sin(a) * 0.78;
    pushItem(ctx, `moon-lilypad-${i}`, prim.cylinder, padMat, [lx, 0.035, lz], [0, a, 0], [0.42, 0.02, 0.38], { castShadow: false });
  }

  // Bioluminescent mushrooms + dense swaying midnight clover + warm drifting golden fireflies.
  const capCyan = makeSet641Material({ name: "moon-shroom-cap-c", baseColor: [0.22, 0.88, 1, 1], family: "subsurface", emissiveColor: [0.18, 0.85, 1], emissiveStrength: 1.05 + Math.sin(t * 2) * 0.16, style: "pbr" });
  const capViolet = makeSet641Material({ name: "moon-shroom-cap-v", baseColor: [0.74, 0.42, 1, 1], family: "subsurface", emissiveColor: [0.68, 0.35, 1], emissiveStrength: 0.95 + Math.cos(t * 2) * 0.15, style: "pbr" });
  const stemMat = makeSet641Material({ name: "moon-shroom-stem", baseColor: [0.32, 0.44, 0.48, 1], family: "subsurface", style });
  for (let i = 0; i < 8; i += 1) {
    const mx = (-3.2 + i * 0.92) * spreadX;
    const mz = i % 2 === 0 ? -0.35 : 0.95;
    const sc = 0.78 + (i % 3) * 0.28;
    pushItem(ctx, `moon-shroom-stem-${i}`, prim.cylinder, stemMat, [mx, 0.15 * sc, mz], [0, 0, 0], [0.065 * sc, 0.3 * sc, 0.065 * sc]);
    pushItem(ctx, `moon-shroom-cap-${i}`, prim.sphere, i % 3 === 0 ? capViolet : capCyan, [mx, 0.3 * sc, mz], [0, 0, 0], [0.3 * sc, 0.15 * sc, 0.3 * sc]);
  }
  const grassGeom = getGrassClusterGeom(seed + 19);
  const cloverMat = makeSet641Material({ name: "moon-clover-tuft", baseColor: [0.05, 0.22, 0.22, 1], family: "meadowClover", style });
  const tuftCount = quality === "preview" ? 20 : 38;
  for (let i = 0; i < tuftCount; i += 1) {
    const gx = ((rng() - 0.5) * 9.2) * spreadX;
    const gz = -4.2 + rng() * 6.4;
    if (Math.hypot(gx / spreadX, gz + 1.6) < 2.0) continue;
    const sway = Math.sin(t * 1.6 + i) * 0.09;
    const sc = 0.95 + rng() * 0.55;
    pushItem(ctx, `moon-tuft-${i}`, grassGeom, cloverMat, [gx, 0, gz], [0, rng() * 6, sway], [sc, sc, sc], { castShadow: false });
  }
  const fireflyMat = makeSet641Material({ name: "moon-firefly", baseColor: [1, 0.88, 0.38, 1], emissiveColor: [1, 0.82, 0.28], emissiveStrength: 1.8, style: "pbr" });
  for (let i = 0; i < 16; i += 1) {
    const fx = Math.sin(t * (0.6 + (i % 4) * 0.18) + i * 1.7) * 3.4 * spreadX;
    const fy = 0.45 + (i % 4) * 0.36 + Math.sin(t * 1.9 + i) * 0.18;
    const fz = -2.2 + Math.cos(t * 0.55 + i * 2.3) * 1.9;
    pushItem(ctx, `moon-firefly-${i}`, prim.sphere, fireflyMat, [fx, fy, fz], [0, 0, 0], [0.055, 0.055, 0.055], { castShadow: false });
  }
}

function buildSpaceStation(ctx: BuildCtx): void {
  const { prim, style, seed, t, aspect } = ctx;
  const rng = mulberry32(seed + 303);
  const spreadX = aspect === "9:16" ? 0.78 : 1;

  // Deep obsidian-indigo space backdrop (front face at z=-24) + rich pinpoint starfield.
  const skyMat = makeSet641Material({ name: "station-nebula", baseColor: [0.02, 0.03, 0.08, 1], textureKind: "nebula-sky", seed, emissiveColor: [0.015, 0.025, 0.06], emissiveStrength: 0.3, style: "pbr" });
  pushItem(ctx, "station-starfield-dome", prim.sphere, skyMat, [0, 4, -30], [0, 0, 0], [120, 68, 12], { castShadow: false, receiveShadow: false });
  const starMat = makeSet641Material({ name: "station-star", baseColor: [0.94, 0.97, 1, 1], emissiveColor: [0.88, 0.94, 1], emissiveStrength: 1.5, style: "pbr" });
  const warmStarMat = makeSet641Material({ name: "station-star-w", baseColor: [1, 0.9, 0.74, 1], emissiveColor: [1, 0.86, 0.65], emissiveStrength: 1.35, style: "pbr" });
  for (let i = 0; i < 72; i += 1) {
    const s = 0.036 + rng() * 0.048;
    pushItem(ctx, `station-star-${i}`, prim.sphere, i % 4 === 0 ? warmStarMat : starMat, [(rng() - 0.5) * 26 * spreadX, 0.8 + rng() * 7.2, -13.5 - rng() * 8], [0, 0, 0], [s, s, s], { castShadow: false });
  }

  // Sleek beveled dark-titanium & galvanized command deck + luminous cyan perimeter ring.
  const deckMat = makeSet641Material({ name: "station-deck", baseColor: [0.22, 0.25, 0.31, 1], family: "brushedMetal", textureKind: "brushed-metal", seed, style });
  const rimMat = makeSet641Material({ name: "station-deck-rim", baseColor: [0.42, 0.46, 0.52, 1], family: "galvanizedZinc", textureKind: "galvanized-zinc", seed, style });
  const trimGlowMat = makeSet641Material({ name: "station-trim-glow", baseColor: [0.22, 0.84, 1, 1], emissiveColor: [0.18, 0.76, 1], emissiveStrength: 1.15, style: "pbr" });
  pushItem(ctx, "station-command-deck", prim.cylinder, deckMat, [0, -0.06, 0], [0, 0, 0], [10.6, 0.12, 10.6], { includeInAutoFrame: true, castShadow: false });
  pushItem(ctx, "station-deck-bevel", prim.torus, rimMat, [0, 0.03, 0], [Math.PI / 2, 0, 0], [9.6, 9.6, 0.42]);
  pushItem(ctx, "station-deck-glow-ring", prim.torus, trimGlowMat, [0, 0.055, 0], [Math.PI / 2, 0, 0], [8.8, 8.8, 0.12], { castShadow: false });

  // Sleek command console pylons + slanted glowing screens + holographic emitters.
  const holoPulse = 0.85 + 0.22 * Math.sin(t * 3.1);
  const holoMat = makeSet641Material({ name: "station-holo", baseColor: [0.2, 0.88, 1, 1], family: "subsurface", emissiveColor: [0.14, 0.82, 1], emissiveStrength: holoPulse, style: "pbr" });
  const panelMat = makeSet641Material({ name: "station-panel", baseColor: [0.14, 0.17, 0.22, 1], family: "brushedMetal", roughness: 0.32, style });
  for (const side of [-1, 1] as const) {
    const px = side * 2.9 * spreadX;
    pushItem(ctx, `station-pylon-base-${side > 0 ? "r" : "l"}`, prim.box, rimMat, [px, 0.1, -2.25], [0, -side * 0.28, 0], [0.76, 0.2, 0.68]);
    pushItem(ctx, `station-pylon-${side > 0 ? "r" : "l"}`, prim.box, panelMat, [px, 0.68, -2.25], [0, -side * 0.28, 0], [0.56, 1.16, 0.48]);
    pushItem(ctx, `station-pylon-screen-${side > 0 ? "r" : "l"}`, prim.box, trimGlowMat, [px - side * 0.06, 0.88, -1.99], [-0.2, -side * 0.28, 0], [0.42, 0.26, 0.03], { castShadow: false });
    pushItem(ctx, `station-holo-cone-${side > 0 ? "r" : "l"}`, prim.cone, holoMat, [px, 1.5, -2.25], [Math.PI, t * 0.8 * side, 0], [0.64, 0.48, 0.64], { castShadow: false });
  }

  // Clean ringed gas giant (no cartoon solid cyan torus hoop!).
  const giantMat = makeSet641Material({ name: "station-giant", baseColor: [0.68, 0.8, 0.98, 1], textureKind: "earth-surface", seed: seed + 13, emissiveColor: [0.08, 0.2, 0.44], emissiveStrength: 0.38, style: "pbr" });
  const ringMat = makeSet641Material({ name: "station-giant-ring", baseColor: [0.95, 0.88, 0.74, 1], textureKind: "saturn-rings", seed, emissiveColor: [0.36, 0.31, 0.23], emissiveStrength: 0.26, style: "pbr" });
  pushItem(ctx, "station-gas-giant", prim.sphere, giantMat, [2.6 * spreadX, 3.3, -11], [0.15, t * 0.08, 0.22], [4.1, 4.1, 4.1], { castShadow: false });
  pushItem(ctx, "station-giant-ring", getRingDiscGeom(2.55, 4.55, 64), ringMat, [2.6 * spreadX, 3.3, -11], [0.34, t * 0.04, 0.24], [1, 1, 1], { castShadow: false });
}

function buildStudio(ctx: BuildCtx): void {
  const { prim, style, seed, aspect } = ctx;
  const spreadX = aspect === "9:16" ? 0.78 : 1;

  // Curved Pixar/cycles matte warm-charcoal cyclorama + grounded satin stage riser & floor.
  const cycMat = makeSet641Material({ name: "studio-cyc", baseColor: [0.15, 0.14, 0.135, 1], family: "velvet", roughness: 0.92, style });
  pushItem(ctx, "studio-cyclorama", getCycloramaGeom(), cycMat, [0, 0, -0.6], [0, 0, 0], [1.25, 1, 1], { includeInAutoFrame: true, castShadow: false });
  const matFloor = makeSet641Material({ name: "studio-spec-floor", baseColor: [0.12, 0.115, 0.11, 1], family: "wetPavement", roughness: 0.36, style });
  pushItem(ctx, "studio-specular-pad", getTiledPlaneGeom(4, 4), matFloor, [0, 0.008, 0.2], [0, 0, 0], [16, 1, 11], { castShadow: false });
  const riserMat = makeSet641Material({ name: "studio-riser", baseColor: [0.17, 0.16, 0.15, 1], family: "standard", roughness: 0.55, style });
  const brassTrim = makeSet641Material({ name: "studio-riser-trim", baseColor: [0.76, 0.58, 0.32, 1], family: "brushedMetal", roughness: 0.28, style });
  pushItem(ctx, "studio-stage-riser", prim.cylinder, riserMat, [0, 0.06, -1.2], [0, 0, 0], [4.4, 0.12, 3.0]);
  pushItem(ctx, "studio-stage-riser-rim", prim.torus, brassTrim, [0, 0.12, -1.2], [Math.PI / 2, 0, 0], [4.42, 3.02, 0.08], { castShadow: false });

  // Sleek anodized matte-black overhead softbox frames + practical rim light stands with tripod bases.
  const frameMat = makeSet641Material({ name: "studio-frame", baseColor: [0.09, 0.1, 0.11, 1], family: "standard", metallic: 0.45, roughness: 0.36, style });
  const diffMat = makeSet641Material({ name: "studio-softbox-diff", baseColor: [1, 0.95, 0.88, 1], family: "subsurface", emissiveColor: [1, 0.91, 0.78], emissiveStrength: 1.1, style: "pbr" });
  for (const sx of [-2.2, 0, 2.2]) {
    pushItem(ctx, `studio-softbox-frame-${sx}`, prim.box, frameMat, [sx * spreadX, 3.85, -0.8], [0.18, 0, 0], [1.65, 0.14, 1.08]);
    pushItem(ctx, `studio-softbox-panel-${sx}`, prim.box, diffMat, [sx * spreadX, 3.77, -0.8], [0.18, 0, 0], [1.5, 0.04, 0.94], { castShadow: false });
  }
  const rimDiff = makeSet641Material({ name: "studio-rim-glow", baseColor: [1, 0.84, 0.56, 1], emissiveColor: [1, 0.76, 0.44], emissiveStrength: 1.05, style: "pbr" });
  for (const side of [-1, 1] as const) {
    const rx = side * 3.3 * spreadX;
    pushItem(ctx, `studio-rim-base-${side}`, prim.cylinder, frameMat, [rx, 0.04, -2.2], [0, 0, 0], [0.46, 0.08, 0.46]);
    pushItem(ctx, `studio-rim-pole-${side}`, prim.cylinder, frameMat, [rx, 1.15, -2.2], [0, 0, 0], [0.055, 2.25, 0.055]);
    pushItem(ctx, `studio-rim-head-${side}`, prim.box, frameMat, [rx, 2.28, -2.16], [0, -side * 0.42, 0], [0.44, 0.68, 0.15]);
    pushItem(ctx, `studio-rim-face-${side}`, prim.box, rimDiff, [rx - side * 0.05, 2.28, -2.07], [0, -side * 0.42, 0], [0.36, 0.58, 0.04], { castShadow: false });
  }
  void seed;
}

function buildGarage(ctx: BuildCtx): void {
  const { prim, style, seed, aspect } = ctx;
  const spreadX = aspect === "9:16" ? 0.78 : 1;

  // Damp-sheen concrete bay + wide enclosing cinderblock walls (zero edge void!).
  const floorMat = makeSet641Material({ name: "garage-concrete", baseColor: [0.58, 0.6, 0.62, 1], family: "wetPavement", textureKind: "concrete-damp", seed, style });
  pushItem(ctx, "garage-concrete-floor", getTiledPlaneGeom(8, 8), floorMat, [0, 0, 0], [0, 0, 0], [44, 1, 44], { includeInAutoFrame: true, castShadow: false });
  const wallMat = makeSet641Material({ name: "garage-wall", baseColor: [0.22, 0.23, 0.25, 1], family: "standard", roughness: 0.85, style });
  const wainscotMat = makeSet641Material({ name: "garage-wainscot", baseColor: [0.15, 0.16, 0.18, 1], family: "standard", roughness: 0.78, style });
  pushItem(ctx, "garage-back-wall", prim.box, wallMat, [0, 3.2, -3.7], [0, 0, 0], [26, 6.8, 0.3], { castShadow: false });
  pushItem(ctx, "garage-wainscot-strip", prim.box, wainscotMat, [0, 0.55, -3.54], [0, 0, 0], [26, 1.1, 0.06], { castShadow: false });
  pushItem(ctx, "garage-side-wall-l", prim.box, wallMat, [-9.0, 3.2, 1.0], [0, 0, 0], [0.3, 6.8, 14], { castShadow: false });
  pushItem(ctx, "garage-side-wall-r", prim.box, wallMat, [9.0, 3.2, 1.0], [0, 0, 0], [0.3, 6.8, 14], { castShadow: false });

  // Crisp corrugated galvanized-zinc roll-up door + dark steel lintel & jambs.
  const doorMat = makeSet641Material({ name: "garage-door-zinc", baseColor: [0.78, 0.81, 0.86, 1], family: "galvanizedZinc", textureKind: "galvanized-zinc", seed, style });
  const trimSteel = makeSet641Material({ name: "garage-door-trim", baseColor: [0.14, 0.15, 0.17, 1], family: "standard", metallic: 0.55, roughness: 0.38, style });
  pushItem(ctx, "garage-rollup-door", prim.box, doorMat, [0, 1.65, -3.45], [0, 0, 0], [4.6, 3.2, 0.12]);
  pushItem(ctx, "garage-door-header", prim.box, trimSteel, [0, 3.3, -3.42], [0, 0, 0], [4.88, 0.14, 0.18]);
  pushItem(ctx, "garage-door-jamb-l", prim.box, trimSteel, [-2.36, 1.65, -3.42], [0, 0, 0], [0.14, 3.25, 0.18]);
  pushItem(ctx, "garage-door-jamb-r", prim.box, trimSteel, [2.36, 1.65, -3.42], [0, 0, 0], [0.14, 3.25, 0.18]);

  // Honey-oak workbench + steel legs + glossy red rolling tool chest with silver handles.
  const woodMat = makeSet641Material({ name: "garage-wood", baseColor: [0.85, 0.72, 0.54, 1], family: "wood", textureKind: "oak-planks", seed, style });
  const metalMat = makeSet641Material({ name: "garage-steel", baseColor: [0.56, 0.6, 0.66, 1], family: "brushedMetal", textureKind: "brushed-metal", seed, style });
  const bx = 3.25 * spreadX;
  pushItem(ctx, "garage-bench-top", prim.box, woodMat, [bx, 0.88, -2.2], [0, 0, 0], [2.4, 0.12, 0.96]);
  pushItem(ctx, "garage-bench-leg-l", prim.box, trimSteel, [bx - 1.05, 0.42, -2.2], [0, 0, 0], [0.1, 0.84, 0.84]);
  pushItem(ctx, "garage-bench-leg-r", prim.box, trimSteel, [bx + 1.05, 0.42, -2.2], [0, 0, 0], [0.1, 0.84, 0.84]);
  const toolboxMat = makeSet641Material({ name: "garage-toolbox", baseColor: [0.76, 0.1, 0.12, 1], family: "carPaint", style });
  pushItem(ctx, "garage-toolbox", prim.box, toolboxMat, [bx + 0.52, 1.15, -2.22], [0, -0.14, 0], [0.72, 0.42, 0.38]);
  pushItem(ctx, "garage-toolbox-pull-1", prim.box, metalMat, [bx + 0.52, 1.24, -2.01], [0, -0.14, 0], [0.46, 0.03, 0.03]);
  pushItem(ctx, "garage-toolbox-pull-2", prim.box, metalMat, [bx + 0.52, 1.08, -2.01], [0, -0.14, 0], [0.46, 0.03, 0.03]);
  pushItem(ctx, "garage-vise", prim.box, metalMat, [bx - 0.72, 1.04, -1.9], [0, 0.25, 0], [0.24, 0.2, 0.32]);

  // Left workshop bay: stacked rubber tires + glossy crimson mechanic rolling cabinet + blue oil drum + pegboard!
  const tireMat = makeSet641Material({ name: "garage-tire", baseColor: [0.07, 0.07, 0.08, 1], family: "standard", roughness: 0.92, style });
  const drumMat = makeSet641Material({ name: "garage-drum", baseColor: [0.12, 0.32, 0.58, 1], family: "carPaint", style });
  const pegMat = makeSet641Material({ name: "garage-pegboard", baseColor: [0.18, 0.22, 0.25, 1], family: "standard", roughness: 0.72, style });
  const lxBay = -3.35 * spreadX;
  pushItem(ctx, "garage-pegboard", prim.box, pegMat, [lxBay, 1.85, -3.5], [0, 0, 0], [1.9, 1.3, 0.06]);
  for (let w = 0; w < 5; w += 1) {
    pushItem(ctx, `garage-wrench-${w}`, prim.box, metalMat, [lxBay - 0.65 + w * 0.32, 1.85, -3.44], [0, 0, 0], [0.055, 0.44 + (w % 2) * 0.14, 0.03]);
  }
  pushItem(ctx, "garage-tool-cabinet", prim.box, toolboxMat, [lxBay + 0.25, 0.48, -2.55], [0, 0.22, 0], [0.95, 0.96, 0.56]);
  pushItem(ctx, "garage-cabinet-top", prim.box, metalMat, [lxBay + 0.25, 0.98, -2.55], [0, 0.22, 0], [0.98, 0.04, 0.58]);
  pushItem(ctx, "garage-oil-drum", prim.cylinder, drumMat, [lxBay - 0.72, 0.48, -2.35], [0, 0, 0], [0.58, 0.96, 0.58]);
  pushItem(ctx, "garage-tire-1", prim.cylinder, tireMat, [lxBay + 1.05, 0.14, -2.1], [0, 0, 0], [0.68, 0.26, 0.68]);
  pushItem(ctx, "garage-tire-2", prim.cylinder, tireMat, [lxBay + 1.02, 0.4, -2.12], [0, 0, 0], [0.68, 0.26, 0.68]);
  pushItem(ctx, "garage-tire-rim", prim.cylinder, metalMat, [lxBay + 1.02, 0.54, -2.12], [0, 0, 0], [0.34, 0.04, 0.34]);

  // Overhead industrial pendant shop-lamps with mounting stems.
  const lampGlow = makeSet641Material({ name: "garage-lamp-glow", baseColor: [1, 0.94, 0.8, 1], emissiveColor: [1, 0.88, 0.68], emissiveStrength: 1.2, style: "pbr" });
  for (const lx of [-1.8, 1.8]) {
    pushItem(ctx, `garage-lamp-cord-${lx}`, prim.cylinder, trimSteel, [lx * spreadX, 4.4, -1.4], [0, 0, 0], [0.03, 1.4, 0.03]);
    pushItem(ctx, `garage-lamp-hood-${lx}`, prim.cone, trimSteel, [lx * spreadX, 3.65, -1.4], [0, 0, 0], [0.68, 0.34, 0.68]);
    pushItem(ctx, `garage-lamp-bulb-${lx}`, prim.sphere, lampGlow, [lx * spreadX, 3.46, -1.4], [0, 0, 0], [0.24, 0.16, 0.24], { castShadow: false });
  }
}

function buildOffice(ctx: BuildCtx): void {
  const { prim, style, seed, t, aspect } = ctx;
  const spreadX = aspect === "9:16" ? 0.78 : 1;

  // Tiled warm oak plank floor + wide architectural plaster walls + baseboards (zero edge void!).
  const floorMat = makeSet641Material({ name: "office-oak-floor", baseColor: [0.84, 0.76, 0.66, 1], family: "wood", textureKind: "oak-planks", seed, style });
  pushItem(ctx, "office-oak-floor", getTiledPlaneGeom(9, 9), floorMat, [0, 0, 0], [0, 0, 0], [44, 1, 44], { includeInAutoFrame: true, castShadow: false });
  const plasterMat = makeSet641Material({ name: "office-plaster", baseColor: [0.76, 0.78, 0.81, 1], family: "standard", roughness: 0.88, style });
  const trimMat = makeSet641Material({ name: "office-baseboard", baseColor: [0.9, 0.9, 0.92, 1], family: "standard", roughness: 0.6, style });
  pushItem(ctx, "office-back-wall-l", prim.box, plasterMat, [-7.2 * spreadX, 3.0, -3.5], [0, 0, 0], [9.6, 6.2, 0.24], { castShadow: false });
  pushItem(ctx, "office-back-wall-r", prim.box, plasterMat, [7.2 * spreadX, 3.0, -3.5], [0, 0, 0], [9.6, 6.2, 0.24], { castShadow: false });
  pushItem(ctx, "office-wall-sill", prim.box, plasterMat, [0, 0.55, -3.5], [0, 0, 0], [5.2, 1.1, 0.26], { castShadow: false });
  pushItem(ctx, "office-wall-header", prim.box, plasterMat, [0, 4.95, -3.5], [0, 0, 0], [5.2, 2.5, 0.26], { castShadow: false });
  pushItem(ctx, "office-baseboard", prim.box, trimMat, [0, 0.08, -3.36], [0, 0, 0], [24, 0.16, 0.05], { castShadow: false });

  // Sunlit botanical window vista with crisp architectural frame + distant skyline & deep-emerald foliage.
  const vistaSky = makeSet641Material({ name: "office-vista-sky", baseColor: [0.46, 0.72, 0.94, 1], emissiveColor: [0.42, 0.68, 0.9], emissiveStrength: 0.65, style: "pbr" });
  const skylineMat = makeSet641Material({ name: "office-skyline", baseColor: [0.34, 0.42, 0.52, 1], family: "standard", roughness: 0.7, style });
  const vistaLeaf = makeSet641Material({ name: "office-vista-leaf", baseColor: [0.1, 0.34, 0.14, 1], family: "meadowClover", style });
  const vistaLeafLight = makeSet641Material({ name: "office-vista-leaf-l", baseColor: [0.16, 0.44, 0.18, 1], family: "meadowClover", style });
  const mullionMat = makeSet641Material({ name: "office-mullion", baseColor: [0.16, 0.18, 0.21, 1], family: "standard", metallic: 0.5, roughness: 0.34, style });
  pushItem(ctx, "office-window-vista", prim.plane, vistaSky, [0, 2.4, -4.8], [Math.PI / 2, 0, 0], [7.2, 1, 3.8], { castShadow: false });
  // Distant subtle city silhouettes behind garden trees.
  pushItem(ctx, "office-bldg-1", prim.box, skylineMat, [-1.5, 2.1, -4.55], [0, 0, 0], [0.9, 2.0, 0.2], { castShadow: false });
  pushItem(ctx, "office-bldg-2", prim.box, skylineMat, [0.3, 2.35, -4.6], [0, 0, 0], [1.1, 2.5, 0.2], { castShadow: false });
  pushItem(ctx, "office-bldg-3", prim.box, skylineMat, [1.7, 1.95, -4.55], [0, 0, 0], [0.85, 1.7, 0.2], { castShadow: false });
  // Layered deep-green outdoor tree crowns along the window sill.
  for (let i = 0; i < 6; i += 1) {
    const fx = (-2.1 + i * 0.84) * spreadX;
    pushItem(ctx, `office-vista-bush-${i}`, prim.sphere, i % 2 === 0 ? vistaLeaf : vistaLeafLight, [fx, 1.32 + (i % 2) * 0.22, -4.2], [0, 0, 0], [1.05, 0.85, 0.7], { castShadow: false });
  }
  pushItem(ctx, "office-mullion-v", prim.box, mullionMat, [0, 2.4, -3.42], [0, 0, 0], [0.08, 2.8, 0.12]);
  pushItem(ctx, "office-mullion-h", prim.box, mullionMat, [0, 2.4, -3.42], [0, 0, 0], [4.9, 0.08, 0.12]);
  pushItem(ctx, "office-frame-b", prim.box, mullionMat, [0, 1.12, -3.4], [0, 0, 0], [4.96, 0.09, 0.16]);
  pushItem(ctx, "office-frame-t", prim.box, mullionMat, [0, 3.7, -3.4], [0, 0, 0], [4.96, 0.09, 0.16]);

  // Beveled oak desks + grounded monitor stands + glowing screens + keyboards + rich potted plants.
  const deskWood = makeSet641Material({ name: "office-desk-wood", baseColor: [0.84, 0.74, 0.62, 1], family: "wood", textureKind: "oak-planks", seed: seed + 3, style });
  const screenGlow = makeSet641Material({ name: "office-screen", baseColor: [0.14, 0.34, 0.58, 1], emissiveColor: [0.22, 0.54, 0.86], emissiveStrength: 0.68 + Math.sin(t * 1.4) * 0.05, style: "pbr" });
  for (const side of [-1, 1] as const) {
    const dx = side * 2.25 * spreadX;
    pushItem(ctx, `office-desk-top-${side}`, prim.box, deskWood, [dx, 0.78, -2.0], [0, 0, 0], [2.15, 0.08, 0.96]);
    pushItem(ctx, `office-desk-leg-a-${side}`, prim.box, mullionMat, [dx - 0.92, 0.38, -2.0], [0, 0, 0], [0.065, 0.76, 0.84]);
    pushItem(ctx, `office-desk-leg-b-${side}`, prim.box, mullionMat, [dx + 0.92, 0.38, -2.0], [0, 0, 0], [0.065, 0.76, 0.84]);
    // Grounded monitor base + neck stand + thin-bezel screen + keyboard.
    pushItem(ctx, `office-monitor-base-${side}`, prim.box, mullionMat, [dx, 0.835, -2.22], [0, -side * 0.14, 0], [0.3, 0.025, 0.2]);
    pushItem(ctx, `office-monitor-neck-${side}`, prim.box, mullionMat, [dx, 0.96, -2.24], [0, -side * 0.14, 0], [0.07, 0.24, 0.05]);
    pushItem(ctx, `office-monitor-bezel-${side}`, prim.box, mullionMat, [dx, 1.2, -2.22], [0, -side * 0.14, 0], [0.9, 0.52, 0.045]);
    pushItem(ctx, `office-monitor-screen-${side}`, prim.box, screenGlow, [dx, 1.2, -2.19], [0, -side * 0.14, 0], [0.84, 0.46, 0.02], { castShadow: false });
    pushItem(ctx, `office-keyboard-${side}`, prim.box, mullionMat, [dx, 0.83, -1.84], [0, -side * 0.1, 0], [0.46, 0.02, 0.16]);
  }
  const potMat = makeSet641Material({ name: "office-pot", baseColor: [0.62, 0.34, 0.22, 1], family: "ceramic", style });
  for (const side of [-1, 1] as const) {
    const px = side * 3.55 * spreadX;
    pushItem(ctx, `office-pot-${side}`, prim.cylinder, potMat, [px, 0.28, -1.45], [0, 0, 0], [0.42, 0.56, 0.42]);
    const leaves: readonly [number, number, number, number, RenderMaterial][] = [
      [-0.16, 0.72, -0.05, 0.4, vistaLeaf],
      [0.16, 0.76, 0.06, 0.42, vistaLeaf],
      [0.0, 0.88, -0.08, 0.44, vistaLeafLight],
      [-0.08, 0.98, 0.1, 0.34, vistaLeafLight],
      [0.12, 1.02, -0.02, 0.32, vistaLeaf]
    ];
    leaves.forEach(([ox, oy, oz, sc, mat], f) => {
      pushItem(ctx, `office-plant-${side}-${f}`, prim.sphere, mat, [px + ox, oy, -1.45 + oz], [0, f, 0], [sc, sc * 1.1, sc]);
    });
  }
}

function buildKitchen(ctx: BuildCtx): void {
  const { prim, style, seed, t, aspect } = ctx;
  const spreadX = aspect === "9:16" ? 0.78 : 1;

  // Tiled warm travertine floor + full-width subway tile backsplash + enclosing plaster walls (zero void!).
  const floorMat = makeSet641Material({ name: "kitchen-floor", baseColor: [0.88, 0.82, 0.76, 1], family: "ceramic", textureKind: "terracotta", seed, style });
  pushItem(ctx, "kitchen-terracotta-floor", getTiledPlaneGeom(9, 9), floorMat, [0, 0, 0], [0, 0, 0], [42, 1, 42], { includeInAutoFrame: true, castShadow: false });
  const upperWallMat = makeSet641Material({ name: "kitchen-wall", baseColor: [0.76, 0.74, 0.7, 1], family: "standard", roughness: 0.86, style });
  pushItem(ctx, "kitchen-enclosure-wall", prim.box, upperWallMat, [0, 3.4, -3.25], [0, 0, 0], [26, 7.2, 0.2], { castShadow: false });
  pushItem(ctx, "kitchen-side-l", prim.box, upperWallMat, [-8.5, 3.4, 1.0], [0, 0, 0], [0.25, 7.2, 14], { castShadow: false });
  pushItem(ctx, "kitchen-side-r", prim.box, upperWallMat, [8.5, 3.4, 1.0], [0, 0, 0], [0.25, 7.2, 14], { castShadow: false });
  const tileMat = makeSet641Material({ name: "kitchen-subway", baseColor: [0.95, 0.95, 0.93, 1], family: "ceramic", textureKind: "subway-tile", seed, style });
  pushItem(ctx, "kitchen-backsplash", prim.box, tileMat, [0, 1.6, -3.1], [0, 0, 0], [10.4, 3.2, 0.12], { castShadow: false });

  // Honey-wood shaker cabinets + matte charcoal stone countertops + brass hardware pulls + prep island.
  const woodMat = makeSet641Material({ name: "kitchen-shaker-wood", baseColor: [0.86, 0.74, 0.58, 1], family: "wood", textureKind: "oak-planks", seed: seed + 9, style });
  const stoneMat = makeSet641Material({ name: "kitchen-stone", baseColor: [0.14, 0.15, 0.17, 1], family: "ceramic", roughness: 0.22, style });
  const brassPull = makeSet641Material({ name: "kitchen-brass", baseColor: [0.82, 0.66, 0.34, 1], family: "brushedMetal", roughness: 0.24, style });
  pushItem(ctx, "kitchen-base-cabinets", prim.box, woodMat, [-0.8 * spreadX, 0.45, -2.5], [0, 0, 0], [4.8, 0.9, 0.82]);
  pushItem(ctx, "kitchen-countertop", prim.box, stoneMat, [-0.8 * spreadX, 0.93, -2.48], [0, 0, 0], [4.94, 0.07, 0.88]);
  pushItem(ctx, "kitchen-upper-cabinets", prim.box, woodMat, [-0.9 * spreadX, 2.22, -2.8], [0, 0, 0], [4.4, 0.86, 0.46]);
  pushItem(ctx, "kitchen-island-base", prim.box, woodMat, [0.45 * spreadX, 0.45, -0.75], [0, 0, 0], [1.95, 0.9, 0.92]);
  pushItem(ctx, "kitchen-island-top", prim.box, stoneMat, [0.45 * spreadX, 0.93, -0.75], [0, 0, 0], [2.1, 0.07, 1.06]);
  for (let p = 0; p < 4; p += 1) {
    pushItem(ctx, `kitchen-pull-base-${p}`, prim.box, brassPull, [(-2.4 + p * 1.1) * spreadX, 0.72, -2.07], [0, 0, 0], [0.22, 0.025, 0.03]);
    pushItem(ctx, `kitchen-pull-upper-${p}`, prim.box, brassPull, [(-2.4 + p * 1.05) * spreadX, 1.94, -2.55], [0, 0, 0], [0.025, 0.18, 0.03]);
  }
  pushItem(ctx, "kitchen-island-pull-l", prim.box, brassPull, [0.05 * spreadX, 0.72, -0.27], [0, 0, 0], [0.26, 0.025, 0.03]);
  pushItem(ctx, "kitchen-island-pull-r", prim.box, brassPull, [0.85 * spreadX, 0.72, -0.27], [0, 0, 0], [0.26, 0.025, 0.03]);

  // Sleek stainless-steel fridge with door seams & chrome handles + hood + sink + warm glass pendants.
  const steelMat = makeSet641Material({ name: "kitchen-steel", baseColor: [0.76, 0.79, 0.83, 1], family: "brushedMetal", textureKind: "brushed-metal", seed, style });
  const darkSeamMat = makeSet641Material({ name: "kitchen-seam", baseColor: [0.08, 0.09, 0.11, 1], family: "standard", roughness: 0.4, style });
  const chromeMat = makeSet641Material({ name: "kitchen-chrome", baseColor: [0.88, 0.9, 0.94, 1], family: "brushedMetal", roughness: 0.18, style });
  const fx = 2.85 * spreadX;
  pushItem(ctx, "kitchen-fridge", prim.box, steelMat, [fx, 1.12, -2.45], [0, 0, 0], [1.08, 2.24, 0.86]);
  pushItem(ctx, "kitchen-fridge-seam-h", prim.box, darkSeamMat, [fx, 0.78, -2.01], [0, 0, 0], [1.09, 0.022, 0.02]);
  pushItem(ctx, "kitchen-fridge-seam-v", prim.box, darkSeamMat, [fx, 1.5, -2.01], [0, 0, 0], [0.022, 1.44, 0.02]);
  pushItem(ctx, "kitchen-fridge-handle-l", prim.box, chromeMat, [fx - 0.09, 1.42, -1.98], [0, 0, 0], [0.03, 0.56, 0.04]);
  pushItem(ctx, "kitchen-fridge-handle-r", prim.box, chromeMat, [fx + 0.09, 1.42, -1.98], [0, 0, 0], [0.03, 0.56, 0.04]);
  pushItem(ctx, "kitchen-range-hood", prim.cone, steelMat, [0.55 * spreadX, 2.02, -2.55], [0, 0, 0], [0.95, 0.52, 0.68]);
  pushItem(ctx, "kitchen-hood-flue", prim.box, steelMat, [0.55 * spreadX, 2.75, -2.72], [0, 0, 0], [0.34, 1.15, 0.3]);
  pushItem(ctx, "kitchen-sink-basin", prim.box, darkSeamMat, [-2.0 * spreadX, 0.96, -2.45], [0, 0, 0], [0.76, 0.02, 0.48]);
  pushItem(ctx, "kitchen-faucet", prim.torus, chromeMat, [-2.0 * spreadX, 1.16, -2.55], [0, Math.PI / 2, 0], [0.22, 0.22, 0.22]);
  const burnerMat = makeSet641Material({ name: "kitchen-cooktop-glow", baseColor: [1, 0.42, 0.14, 1], emissiveColor: [1, 0.36, 0.1], emissiveStrength: 1.05 + Math.sin(t * 2.5) * 0.12, style: "pbr" });
  pushItem(ctx, "kitchen-burner-l", prim.torus, burnerMat, [0.35 * spreadX, 0.98, -2.45], [Math.PI / 2, 0, 0], [0.24, 0.24, 0.15], { castShadow: false });
  pushItem(ctx, "kitchen-burner-r", prim.torus, burnerMat, [0.78 * spreadX, 0.98, -2.45], [Math.PI / 2, 0, 0], [0.2, 0.2, 0.15], { castShadow: false });
  const pendantMat = makeSet641Material({ name: "kitchen-pendant", baseColor: [1, 0.92, 0.74, 1], family: "subsurface", emissiveColor: [1, 0.84, 0.56], emissiveStrength: 1.05, style: "pbr" });
  for (const px of [-0.05, 0.95]) {
    pushItem(ctx, `kitchen-pendant-cord-${px}`, prim.cylinder, darkSeamMat, [px * spreadX, 3.15, -0.75], [0, 0, 0], [0.022, 1.55, 0.022]);
    pushItem(ctx, `kitchen-pendant-cap-${px}`, prim.cylinder, brassPull, [px * spreadX, 2.46, -0.75], [0, 0, 0], [0.1, 0.08, 0.1]);
    pushItem(ctx, `kitchen-pendant-shade-${px}`, prim.sphere, pendantMat, [px * spreadX, 2.32, -0.75], [0, 0, 0], [0.3, 0.26, 0.3], { castShadow: false });
  }
}

function buildCosmicStage(ctx: BuildCtx): void {
  const { prim, seed, t, quality, setSpec } = ctx;
  const enh = setSpec.enhancement641;
  const preset: CosmicStagePreset = enh?.cosmicPreset ?? "earth-saturn-rings";
  const dyn = enh?.dynamicInputs;
  const rng = mulberry32(seed + 808);

  // Deep cosmic backdrop + 3D starfield.
  const skyMat = makeSet641Material({ name: "cosmic-sky", baseColor: [0.65, 0.74, 0.95, 1], textureKind: "nebula-sky", seed, emissiveColor: [0.08, 0.12, 0.24], emissiveStrength: 0.55, style: "pbr" });
  pushItem(ctx, "cosmic-nebula-dome", prim.sphere, skyMat, [0, 2, -26], [0, t * 0.01, 0], [110, 70, 32], { castShadow: false, receiveShadow: false });
  const starCount = quality === "preview" ? 45 : 85;
  const starMat = makeSet641Material({ name: "cosmic-star", baseColor: [0.95, 0.97, 1, 1], emissiveColor: [0.85, 0.92, 1], emissiveStrength: 1.25, style: "pbr" });
  for (let i = 0; i < starCount; i += 1) {
    const sx = (rng() - 0.5) * 36;
    const sy = -8 + rng() * 20;
    const sz = -10 - rng() * 14;
    const sc = 0.045 + rng() * 0.065;
    pushItem(ctx, `cosmic-star-${i}`, prim.sphere, starMat, [sx, sy, sz], [0, 0, 0], [sc, sc, sc], { castShadow: false, receiveShadow: false });
  }

  if (preset === "kerr-black-hole") {
    const spin = dyn?.blackHoleParams?.spin ?? 0.92;
    const inclRad = ((dyn?.blackHoleParams?.inclinationDeg ?? 18) * Math.PI) / 180;
    const horizonMat = makeSet641Material({ name: "kerr-horizon", baseColor: [0.01, 0.01, 0.015, 1], roughness: 1, metallic: 0, style: "pbr" });
    pushItem(ctx, "kerr-event-horizon", prim.sphere, horizonMat, [0, 1.4, -3.5], [0, 0, 0], [2.4, 2.4, 2.4], { includeInAutoFrame: true, castShadow: false });
    const discMat = makeSet641Material({ name: "kerr-accretion", baseColor: [1, 0.88, 0.68, 1], textureKind: "accretion-disc", seed, emissiveColor: [1, 0.64, 0.24], emissiveStrength: 1.45, style: "pbr" });
    pushItem(ctx, "kerr-accretion-disc", getRingDiscGeom(1.38, 5.2, 64), discMat, [0, 1.4, -3.5], [inclRad, t * (0.45 + Math.abs(spin) * 0.7), 0.14], [1, 1, 1], { castShadow: false });
    const einsteinMat = makeSet641Material({ name: "kerr-einstein-ring", baseColor: [1, 0.92, 0.78, 1], emissiveColor: [1, 0.78, 0.42], emissiveStrength: 1.75, style: "pbr" });
    pushItem(ctx, "kerr-photon-ring", prim.torus, einsteinMat, [0, 1.4, -3.5], [0, 0, t * 0.15], [3.15, 3.15, 0.18], { castShadow: false });
    const jetMat = makeSet641Material({ name: "kerr-jet", baseColor: [0.45, 0.78, 1, 1], emissiveColor: [0.35, 0.72, 1], emissiveStrength: 1.2, style: "pbr" });
    pushItem(ctx, "kerr-polar-jet-n", prim.cone, jetMat, [0, 4.6, -3.5], [Math.PI, t * 0.8, 0], [0.55, 4.4, 0.55], { castShadow: false });
    pushItem(ctx, "kerr-polar-jet-s", prim.cone, jetMat, [0, -1.8, -3.5], [0, -t * 0.8, 0], [0.55, 4.4, 0.55], { castShadow: false });
    if (dyn?.blackHoleParams?.warpLines !== false) {
      const warpMat = makeSet641Material({ name: "kerr-warp", baseColor: [0.72, 0.88, 1, 1], emissiveColor: [0.6, 0.82, 1], emissiveStrength: 1.1, style: "pbr" });
      for (let i = 0; i < 16; i += 1) {
        const ang = (i / 16) * Math.PI * 2;
        const r = 4.6 + (i % 3) * 1.4;
        const wz = -10 + ((t * 4.5 + i * 1.3) % 12);
        pushItem(ctx, `kerr-warp-line-${i}`, prim.cylinder, warpMat, [Math.cos(ang) * r, 1.4 + Math.sin(ang) * r * 0.65, wz], [Math.PI / 2, 0, 0], [0.025, 1.4, 0.025], { castShadow: false });
      }
    }
    return;
  }

  if (preset === "mars-orbit") {
    const marsMat = makeSet641Material({ name: "cosmic-mars", baseColor: [0.96, 0.72, 0.56, 1], textureKind: "mars-surface", seed, roughness: 0.85, style: "pbr" });
    const rimMat = makeSet641Material({ name: "cosmic-mars-atmo", baseColor: [0.95, 0.58, 0.36, 1], emissiveColor: [0.85, 0.44, 0.24], emissiveStrength: 0.48, style: "pbr" });
    pushItem(ctx, "cosmic-mars-globe", prim.sphere, marsMat, [0, 1.3, -3.6], [0.12, t * 0.14, 0.44], [4.2, 4.2, 4.2], { includeInAutoFrame: true, castShadow: false });
    pushItem(ctx, "cosmic-mars-rim", prim.torus, rimMat, [0, 1.3, -3.6], [0, 0, 0], [4.45, 4.45, 0.16], { castShadow: false });
    const moonMat = makeSet641Material({ name: "cosmic-phobos", baseColor: [0.52, 0.48, 0.44, 1], roughness: 0.92, style: "pbr" });
    pushItem(ctx, "cosmic-phobos", prim.sphere, moonMat, [Math.cos(t * 0.5) * 3.8, 2.0 + Math.sin(t * 0.5) * 0.4, -3.6 + Math.sin(t * 0.5) * 2.6], [0, t, 0], [0.46, 0.36, 0.42]);
    return;
  }

  if (preset === "nebula-deep") {
    const cloudPalette: readonly [Vec4, Vec3, Vec3, Vec3][] = [
      [[0.18, 0.74, 0.86, 1], [0.14, 0.68, 0.88], [-3.2, 2.2, -7.8], [6.4, 3.6, 3.2]],
      [[0.78, 0.28, 0.62, 1], [0.76, 0.24, 0.58], [3.4, 0.9, -8.5], [7.2, 3.8, 3.4]],
      [[0.36, 0.28, 0.82, 1], [0.32, 0.24, 0.78], [0, 3.4, -10.5], [9.5, 4.5, 3.5]]
    ];
    cloudPalette.forEach(([baseColor, emissiveColor, pos, sc], idx) => {
      const m = makeSet641Material({ name: `nebula-cloud-${idx}`, baseColor, family: "subsurface", emissiveColor, emissiveStrength: 0.65 + Math.sin(t * 0.8 + idx) * 0.12, style: "pbr" });
      pushItem(ctx, `nebula-cloud-${idx}`, prim.sphere, m, [pos[0] + Math.sin(t * 0.15 + idx) * 0.3, pos[1], pos[2]], [0, t * 0.04, 0], sc, { castShadow: false });
    });
    const coreMat = makeSet641Material({ name: "nebula-protostar", baseColor: [1, 0.96, 0.88, 1], emissiveColor: [1, 0.86, 0.58], emissiveStrength: 1.9, style: "pbr" });
    pushItem(ctx, "nebula-protostar", prim.sphere, coreMat, [0, 1.4, -4.2], [0, 0, 0], [1.1, 1.1, 1.1], { includeInAutoFrame: true, castShadow: false });
    const dustMat = makeSet641Material({ name: "nebula-dust-ring", baseColor: [0.82, 0.68, 0.95, 1], textureKind: "saturn-rings", seed: seed + 5, emissiveColor: [0.42, 0.3, 0.68], emissiveStrength: 0.5, style: "pbr" });
    pushItem(ctx, "nebula-proto-disc", getRingDiscGeom(1.3, 3.6, 56), dustMat, [0, 1.4, -4.2], [0.42, t * 0.18, 0.2], [1, 1, 1], { castShadow: false });
    return;
  }

  // Default: "earth-saturn-rings".
  const tiltRad = ((dyn?.planetParams?.axialTiltDeg ?? 23.4) * Math.PI) / 180;
  const earthMat = makeSet641Material({ name: "cosmic-earth", baseColor: [0.95, 0.97, 1, 1], textureKind: "earth-surface", seed, roughness: 0.55, style: "pbr" });
  const atmoMat = makeSet641Material({ name: "cosmic-earth-atmo", baseColor: [0.34, 0.72, 1, 1], emissiveColor: [0.28, 0.68, 1], emissiveStrength: 0.65, style: "pbr" });
  pushItem(ctx, "cosmic-earth-globe", prim.sphere, earthMat, [0, 1.35, -3.5], [0.1, t * 0.12, tiltRad], [4.2, 4.2, 4.2], { includeInAutoFrame: true, castShadow: false });
  pushItem(ctx, "cosmic-earth-atmo-rim", prim.torus, atmoMat, [0, 1.35, -3.5], [0, 0, 0], [4.45, 4.45, 0.18], { castShadow: false });
  if (dyn?.planetParams?.rings !== false) {
    const ringMat = makeSet641Material({ name: "cosmic-saturn-rings", baseColor: [0.98, 0.93, 0.84, 1], textureKind: "saturn-rings", seed, emissiveColor: [0.42, 0.36, 0.26], emissiveStrength: 0.28, style: "pbr" });
    pushItem(ctx, "cosmic-saturn-ring-disc", getRingDiscGeom(2.65, 5.4, 64), ringMat, [0, 1.35, -3.5], [0.34, t * 0.05, tiltRad], [1, 1, 1], { castShadow: false });
  }
  const moonMat = makeSet641Material({ name: "cosmic-luna", baseColor: [0.76, 0.78, 0.8, 1], roughness: 0.92, style: "pbr" });
  pushItem(ctx, "cosmic-moonlet", prim.sphere, moonMat, [Math.cos(t * 0.25) * 4.9, 2.2, -3.5 + Math.sin(t * 0.25) * 3.1], [0, t * 0.15, 0], [0.58, 0.58, 0.58]);
}

function buildHistoryDiorama(ctx: BuildCtx): void {
  const { prim, style, seed, t, setSpec } = ctx;
  const enh = setSpec.enhancement641;
  const archetype: DioramaArchetype = enh?.dioramaArchetype ?? "tactical-map";
  const vExag = enh?.dynamicInputs?.demTile?.verticalExaggeration ?? 1.15;

  // Gallery backdrop & obsidian war-room floor.
  const hallMat = makeSet641Material({ name: "diorama-hall", baseColor: [0.08, 0.075, 0.07, 1], family: "velvet", emissiveColor: [0.05, 0.045, 0.04], emissiveStrength: 0.35, style: "pbr" });
  pushItem(ctx, "diorama-gallery-backdrop", prim.sphere, hallMat, [0, 5, -20], [0, 0, 0], [64, 38, 16], { castShadow: false, receiveShadow: false });
  const floorMat = makeSet641Material({ name: "diorama-obsidian-floor", baseColor: [0.1, 0.09, 0.085, 1], family: "wetPavement", roughness: 0.42, style });
  pushItem(ctx, "diorama-room-floor", prim.plane, floorMat, [0, 0, 0], [0, 0, 0], [36, 1, 36], { castShadow: false });

  // Walnut war-room tabletop plinth with gleaming brushed-brass perimeter trim.
  const walnutMat = makeSet641Material({ name: "diorama-walnut", baseColor: [0.85, 0.72, 0.58, 1], family: "wood", textureKind: "walnut-wood", seed, style });
  const brassMat = makeSet641Material({ name: "diorama-brass", baseColor: [0.86, 0.68, 0.32, 1], family: "brushedMetal", metallic: 0.92, roughness: 0.24, style });
  pushItem(ctx, "diorama-walnut-plinth", prim.box, walnutMat, [0, 0.42, -0.6], [0, 0, 0], [5.4, 0.84, 3.6], { includeInAutoFrame: true });
  pushItem(ctx, "diorama-brass-trim-f", prim.box, brassMat, [0, 0.85, 1.2], [0, 0, 0], [5.48, 0.06, 0.07]);
  pushItem(ctx, "diorama-brass-trim-b", prim.box, brassMat, [0, 0.85, -2.4], [0, 0, 0], [5.48, 0.06, 0.07]);
  pushItem(ctx, "diorama-brass-trim-l", prim.box, brassMat, [-2.7, 0.85, -0.6], [0, 0, 0], [0.07, 0.06, 3.66]);
  pushItem(ctx, "diorama-brass-trim-r", prim.box, brassMat, [2.7, 0.85, -0.6], [0, 0, 0], [0.07, 0.06, 3.66]);

  // Eroded 3D relief terrain heightfield slab + miniature coastal water.
  const reliefMat = makeSet641Material({ name: "diorama-relief", baseColor: [0.94, 0.92, 0.86, 1], family: "standard", textureKind: "relief-terrain", seed, roughness: 0.82, style });
  pushItem(ctx, "diorama-relief-slab", getReliefSlabGeom(seed, archetype, vExag), reliefMat, [0, 0.84, -0.6], [0, 0, 0], [1, 1, 1]);
  const waterMat = makeSet641Material({ name: "diorama-coast-water", baseColor: [0.08, 0.36, 0.52, 1], family: "wetPavement", roughness: 0.14, emissiveColor: [0.04, 0.22, 0.36], emissiveStrength: 0.26 + Math.sin(t * 2.1) * 0.04, style: "pbr" });
  const waterDepth = archetype === "naval-coast" ? 1.55 : 0.95;
  pushItem(ctx, "diorama-coastal-water", prim.plane, waterMat, [0, 0.91, 0.22], [0, 0, 0], [4.55, 1, waterDepth], { castShadow: false });

  // Glowing tactical spline path + brass milestone pins.
  const routePts: readonly Vec3[] = [
    [-1.75, 1.18, 0.15],
    [-0.95, 1.24, -0.25],
    [-0.1, 1.32, -0.65],
    [0.85, 1.28, -0.95],
    [1.68, 1.22, -1.25]
  ];
  const splinePulse = 0.95 + Math.sin(t * 3.0) * 0.22;
  const splineMat = makeSet641Material({ name: "diorama-tactical-spline", baseColor: [1, 0.78, 0.28, 1], emissiveColor: [1, 0.68, 0.18], emissiveStrength: splinePulse, style: "pbr" });
  pushItem(ctx, "diorama-tactical-spline", getTacticalSplineGeom(archetype, routePts, 0.048), splineMat, [0, 0, 0], [0, 0, 0], [1, 1, 1], { castShadow: false });
  routePts.forEach((pt, idx) => {
    pushItem(ctx, `diorama-pin-shaft-${idx}`, prim.cylinder, brassMat, [pt[0], pt[1] + 0.12, pt[2]], [0, 0, 0], [0.03, 0.26, 0.03]);
    pushItem(ctx, `diorama-pin-head-${idx}`, prim.sphere, splineMat, [pt[0], pt[1] + 0.28, pt[2]], [0, 0, 0], [0.095, 0.095, 0.095], { castShadow: false });
  });

  // Museum relic pedestal (central hero in artifact-pedestal, flanking showcase otherwise) + archetype accents.
  const pedX = archetype === "artifact-pedestal" ? 0 : -1.95;
  const pedZ = archetype === "artifact-pedestal" ? -0.6 : -1.55;
  const pedMat = makeSet641Material({ name: "diorama-pedestal", baseColor: [0.14, 0.14, 0.16, 1], family: "ceramic", roughness: 0.3, style });
  pushItem(ctx, "diorama-relic-pedestal", prim.cylinder, pedMat, [pedX, 1.08, pedZ], [0, 0, 0], [0.56, 0.48, 0.56]);
  pushItem(ctx, "diorama-relic-artifact", prim.torus, brassMat, [pedX, 1.48, pedZ], [0.35, t * 0.6, 0], [0.34, 0.34, 0.34]);
  if (archetype === "architectural-relief") {
    for (let c = 0; c < 4; c += 1) {
      pushItem(ctx, `diorama-colonnade-${c}`, prim.cylinder, reliefMat, [-0.9 + c * 0.6, 1.26, -1.35], [0, 0, 0], [0.11, 0.52, 0.11]);
    }
  } else if (archetype === "timeline-zoom") {
    for (let r = 0; r < 3; r += 1) {
      pushItem(ctx, `diorama-timeline-ring-${r}`, prim.torus, brassMat, [-1.2 + r * 1.2, 1.32, -0.65], [Math.PI / 2, 0, t * 0.3], [0.42, 0.42, 0.1]);
    }
  }

  // Flickering deterministic flame beacons.
  const flamePositions: readonly Vec3[] = [
    [-1.4, 1.18, -0.4],
    [0.55, 1.28, -0.82],
    [1.65, 1.2, -1.2]
  ];
  flamePositions.forEach((fp, idx) => {
    const flicker = 0.85 + 0.22 * Math.sin(t * (7.5 + idx * 1.9) + idx * 2.1);
    const flameMat = makeSet641Material({ name: `diorama-flame-${idx}`, baseColor: [1, 0.66, 0.18, 1], emissiveColor: [1, 0.48, 0.1], emissiveStrength: 1.35 * flicker, style: "pbr" });
    pushItem(ctx, `diorama-brazier-${idx}`, prim.cylinder, brassMat, [fp[0], fp[1], fp[2]], [0, 0, 0], [0.14, 0.08, 0.14]);
    pushItem(ctx, `diorama-flame-${idx}`, prim.cone, flameMat, [fp[0], fp[1] + 0.14 * flicker, fp[2]], [Math.sin(t * 6 + idx) * 0.1, idx, 0], [0.1, 0.24 * flicker, 0.1], { castShadow: false });
  });
}

function buildBroadcastDesk(ctx: BuildCtx): void {
  const { prim, style, seed, t, aspect } = ctx;
  const spreadX = aspect === "9:16" ? 0.78 : 1;

  // Glossy dark studio deck + architectural slatted backdrop wall.
  const floorMat = makeSet641Material({ name: "broadcast-floor", baseColor: [0.09, 0.11, 0.15, 1], family: "wetPavement", roughness: 0.24, style });
  pushItem(ctx, "broadcast-stage-floor", prim.plane, floorMat, [0, 0, 0], [0, 0, 0], [44, 1, 44], { includeInAutoFrame: true, castShadow: false });
  const wallMat = makeSet641Material({ name: "broadcast-wall", baseColor: [0.07, 0.09, 0.14, 1], family: "velvet", style });
  pushItem(ctx, "broadcast-back-wall", prim.box, wallMat, [0, 2.8, -3.7], [0, 0, 0], [15, 5.6, 0.2], { castShadow: false });

  // Vertical architectural slats + depth glow strips.
  const slatWood = makeSet641Material({ name: "broadcast-slat-wood", baseColor: [0.68, 0.52, 0.38, 1], family: "wood", textureKind: "walnut-wood", seed, style });
  const stripMat = makeSet641Material({ name: "broadcast-depth-strip", baseColor: [0.22, 0.78, 1, 1], emissiveColor: [0.18, 0.74, 1], emissiveStrength: 0.85 + Math.sin(t * 1.5) * 0.1, style: "pbr" });
  for (let i = -5; i <= 5; i += 1) {
    if (Math.abs(i) <= 2) continue;
    const sx = i * 0.72 * spreadX;
    pushItem(ctx, `broadcast-slat-${i}`, prim.box, slatWood, [sx, 2.2, -3.48], [0, 0, 0], [0.16, 4.2, 0.14]);
  }
  pushItem(ctx, "broadcast-strip-l", prim.box, stripMat, [-2.45 * spreadX, 2.0, -3.42], [0, 0, 0], [0.05, 3.6, 0.05], { castShadow: false });
  pushItem(ctx, "broadcast-strip-r", prim.box, stripMat, [2.45 * spreadX, 2.0, -3.42], [0, 0, 0], [0.05, 3.6, 0.05], { castShadow: false });

  // Curved matte-wood & brushed-metal anchor desk.
  const deskWood = makeSet641Material({ name: "broadcast-desk-wood", baseColor: [0.76, 0.62, 0.48, 1], family: "wood", textureKind: "walnut-wood", seed: seed + 4, style });
  const metalMat = makeSet641Material({ name: "broadcast-metal", baseColor: [0.68, 0.72, 0.78, 1], family: "brushedMetal", textureKind: "brushed-metal", seed, style });
  pushItem(ctx, "broadcast-anchor-desk", getCurvedDeskGeom(), deskWood, [0, 0, 0], [0, 0, 0], [1, 1, 1]);
  pushItem(ctx, "broadcast-desk-accent", prim.box, stripMat, [0, 0.78, 0.56], [0, 0, 0], [2.4, 0.045, 0.05], { castShadow: false });
  pushItem(ctx, "broadcast-desk-inlay", prim.box, metalMat, [0, 0.46, 0.54], [0, 0, 0], [2.1, 0.24, 0.04]);

  // Clean 16:9 screen frame (ready for Remotion 2D editorial overlay compositing).
  const screenMat = makeSet641Material({ name: "broadcast-screen", baseColor: [0.05, 0.09, 0.16, 1], emissiveColor: [0.08, 0.18, 0.34], emissiveStrength: 0.45, style: "pbr" });
  pushItem(ctx, "broadcast-screen-frame", prim.box, metalMat, [0, 2.05, -3.28], [0, 0, 0], [3.56, 2.02, 0.1]);
  pushItem(ctx, "broadcast-screen-plate", prim.box, screenMat, [0, 2.05, -3.22], [0, 0, 0], [3.4, 1.9125, 0.03], { castShadow: false });

  // Overhead studio softboxes.
  const softMat = makeSet641Material({ name: "broadcast-softbox", baseColor: [1, 0.96, 0.9, 1], emissiveColor: [1, 0.92, 0.82], emissiveStrength: 1.0, style: "pbr" });
  for (const sx of [-1.8, 1.8]) {
    pushItem(ctx, `broadcast-softbox-housing-${sx}`, prim.box, metalMat, [sx * spreadX, 4.15, -0.4], [0.16, 0, 0], [1.45, 0.12, 0.95]);
    pushItem(ctx, `broadcast-softbox-panel-${sx}`, prim.box, softMat, [sx * spreadX, 4.08, -0.4], [0.16, 0, 0], [1.34, 0.03, 0.84], { castShadow: false });
  }
}

const BUILDERS: Record<SetTemplate641Id, (ctx: BuildCtx) => void> = {
  meadow: buildMeadow,
  "moon-garden": buildMoonGarden,
  "space-station": buildSpaceStation,
  studio: buildStudio,
  garage: buildGarage,
  office: buildOffice,
  kitchen: buildKitchen,
  "cosmic-stage": buildCosmicStage,
  "history-diorama": buildHistoryDiorama,
  "broadcast-desk": buildBroadcastDesk
};

/**
 * Build deterministic Aura3D 6.4.1 procedural RenderItems for any of the 10 built-in sets.
 * Guaranteed finite geometry & transforms, clean-room safe, zero Math.random() / Date.now().
 */
export function buildSet641RenderItems(
  setSpec: SetSpec,
  timeSec: number,
  opts: Set641BuildOptions = {}
): RenderItem[] {
  const templateId: SetTemplate641Id = setSpec.enhancement641?.templateId ?? "studio";
  const seed = Number.isFinite(setSpec.enhancement641?.seed) ? (setSpec.enhancement641!.seed as number) : 1001;
  const ctx: BuildCtx = {
    setSpec,
    t: Number.isFinite(timeSec) ? timeSec : 0,
    seed,
    quality: opts.quality ?? "final",
    style: opts.style ?? "pbr",
    aspect: opts.aspect ?? "16:9",
    prim: getPrimitives(),
    items: []
  };
  const builder = BUILDERS[templateId] ?? buildStudio;
  setSet641MaterialFamilyRemap(setSpec.enhancement641?.materialFamilyRemap);
  try {
    builder(ctx);
  } finally {
    setSet641MaterialFamilyRemap(undefined);
  }
  return ctx.items;
}
