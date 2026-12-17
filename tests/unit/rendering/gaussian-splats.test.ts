import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import {
  GAUSSIAN_RADIX_SORT_WGSL,
  GAUSSIAN_SPLAT_FRAGMENT_GLSL,
  GAUSSIAN_SPLAT_FRAGMENT_WGSL,
  GAUSSIAN_SPLAT_VERTEX_GLSL,
  GAUSSIAN_SPLAT_VERTEX_WGSL,
  GaussianSplatEngine,
  SPLAT_FORMATS,
  SPLAT_PROJECTION_MODES,
  SplatSortScratch,
  createGaussianSplatShaderSpec,
  detectSplatFormat,
  encodeSortableDepthKey,
  encodeSplatPlyBuffer,
  encodeSplatRadBuffer,
  encodeSplatRdxBuffer,
  encodeSplatSpzBuffer,
  inflateGzipBytes,
  parseGaussianSplatBuffer,
  projectSplatCovariance2D,
  sortSplatsByCameraDepth,
  validateSplatFormat,
  validateSplatProjectionMode,
  type GaussianSplatPackedCloud
} from "../../../packages/rendering/src/splats/GaussianSplatEngine.js";

import {
  SDF_PIXEL_DIORAMA_FRAGMENT_GLSL,
  SDF_PIXEL_DIORAMA_FRAGMENT_WGSL,
  SDF_PIXEL_DIORAMA_VERTEX_GLSL,
  SDF_PIXEL_DIORAMA_VERTEX_WGSL,
  SDF_PIXEL_PALETTES,
  SDF_PIXEL_SHADOW_FRAGMENT_GLSL,
  SDF_PIXEL_SHADOW_FRAGMENT_WGSL,
  SDF_PIXEL_SHADOW_VERTEX_GLSL,
  SDF_PIXEL_SHADOW_VERTEX_WGSL,
  bakeSdfPixelSplatDiorama,
  computeSdfAo,
  computeSdfNormal,
  createSdfPixelDioramaShaderSpec,
  evaluateSdf,
  quantizeColorToPalette,
  resolveSdfPixelPalette,
  sdfBox,
  sdfCapsule,
  sdfCylinder,
  sdfIntersect,
  sdfRoundBox,
  sdfSmoothUnion,
  sdfSphere,
  sdfSubtract,
  sdfTorus,
  sdfUnion
} from "../../../packages/rendering/src/splats/SdfPixelSplatDiorama.js";

function findGlslangValidator(): string | null {
  try {
    const bin = execFileSync("which", ["glslangValidator"], { encoding: "utf8" }).trim();
    return bin || null;
  } catch {
    return null;
  }
}

const GLSLANG_BIN = findGlslangValidator();

function assertBalancedDelimiters(source: string, label: string): void {
  let braces = 0, parens = 0, brackets = 0;
  for (const ch of source) {
    if (ch === "{") braces++; else if (ch === "}") braces--;
    else if (ch === "(") parens++; else if (ch === ")") parens--;
    else if (ch === "[") brackets++; else if (ch === "]") brackets--;
    expect(braces, `${label}: negative brace depth`).toBeGreaterThanOrEqual(0);
    expect(parens, `${label}: negative paren depth`).toBeGreaterThanOrEqual(0);
    expect(brackets, `${label}: negative bracket depth`).toBeGreaterThanOrEqual(0);
  }
  expect(braces, `${label}: unbalanced braces`).toBe(0);
  expect(parens, `${label}: unbalanced parens`).toBe(0);
  expect(brackets, `${label}: unbalanced brackets`).toBe(0);
}

function validateGlslStage(source: string, stage: "vert" | "frag", label: string): void {
  expect(source, `${label}: missing #version 300 es`).toContain("#version 300 es");
  expect(source, `${label}: missing void main()`).toMatch(/void\s+main\s*\(\s*\)/);
  assertBalancedDelimiters(source, label);
  if (!GLSLANG_BIN) return;
  const dir = mkdtempSync(join(tmpdir(), "aura3d-wp12-glsl-"));
  const filePath = join(dir, `${label}.${stage}`);
  try {
    writeFileSync(filePath, source, "utf8");
    execFileSync(GLSLANG_BIN, ["-S", stage, filePath], { encoding: "utf8", stdio: "pipe" });
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; message?: string };
    throw new Error(`glslangValidator failed for ${label}.${stage}:\n${err.stdout ?? ""}\n${err.stderr ?? ""}\n${err.message ?? ""}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function makePerspective(fovYRad: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1 / Math.tan(fovYRad * 0.5);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0
  ]);
}

function makeTranslationView(tx: number, ty: number, tz: number): Float32Array {
  return new Float32Array([
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    tx, ty, tz, 1
  ]);
}

function buildTestCloud(count: number, shDegree: 0 | 1 | 2 | 3 = 1): GaussianSplatPackedCloud {
  const shPerSplat = shDegree === 0 ? 0 : shDegree === 1 ? 3 : shDegree === 2 ? 8 : 15;
  const positions = new Float32Array(count * 3);
  const scales = new Float32Array(count * 3);
  const rotations = new Float32Array(count * 4);
  const opacities = new Float32Array(count);
  const colors = new Float32Array(count * 3);
  const shCoeffs = new Float32Array(count * shPerSplat * 3);
  const normals = new Float32Array(count * 3);

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < count; i++) {
    const t = i / Math.max(1, count - 1);
    const px = Math.sin(i * 1.7 + 0.3) * 3.5;
    const py = Math.cos(i * 1.1 - 0.4) * 2.2;
    const pz = -1.5 - t * 18.0 + Math.sin(i * 2.9) * 0.6;
    positions[i * 3] = px; positions[i * 3 + 1] = py; positions[i * 3 + 2] = pz;
    if (px < minX) minX = px; if (py < minY) minY = py; if (pz < minZ) minZ = pz;
    if (px > maxX) maxX = px; if (py > maxY) maxY = py; if (pz > maxZ) maxZ = pz;

    scales[i * 3] = 0.04 + (i % 5) * 0.015;
    scales[i * 3 + 1] = 0.06 + (i % 3) * 0.02;
    scales[i * 3 + 2] = 0.02 + (i % 4) * 0.01;

    const ang = i * 0.45;
    const ax = 0.36, ay = 0.48, az = 0.8;
    const s = Math.sin(ang * 0.5), c = Math.cos(ang * 0.5);
    const qLen = Math.hypot(ax * s, ay * s, az * s, c);
    const sgn = c < 0 ? -1 : 1;
    rotations[i * 4] = (ax * s * sgn) / qLen;
    rotations[i * 4 + 1] = (ay * s * sgn) / qLen;
    rotations[i * 4 + 2] = (az * s * sgn) / qLen;
    rotations[i * 4 + 3] = (c * sgn) / qLen;

    opacities[i] = 0.25 + 0.7 * ((i * 7 % 10) / 10);
    colors[i * 3] = 0.15 + 0.75 * ((i * 3 % 11) / 10);
    colors[i * 3 + 1] = 0.1 + 0.8 * ((i * 5 % 11) / 10);
    colors[i * 3 + 2] = 0.2 + 0.7 * ((i * 7 % 11) / 10);
    normals[i * 3] = 0; normals[i * 3 + 1] = 1; normals[i * 3 + 2] = 0;

    for (let k = 0; k < shPerSplat * 3; k++) {
      shCoeffs[i * shPerSplat * 3 + k] = Math.sin(i * 0.5 + k * 0.3) * 0.25;
    }
  }
  return {
    count, format: "ply", positions, scales, rotations, opacities, colors,
    shDegree, shCoeffs, bounds: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] }, normals
  };
}

describe("WP-12 GaussianSplatEngine — Formats, Radix Sort, Projections & Shaders", () => {
  it("round-trips binary LE and ASCII .ply buffers with positions, scales, rotations, opacities, DC colors, normals & SH", () => {
    const src = buildTestCloud(24, 1);

    for (const fmt of ["binary_little_endian", "ascii"] as const) {
      const encoded = encodeSplatPlyBuffer(src, { format: fmt });
      expect(detectSplatFormat(encoded)).toBe("ply");
      const decoded = parseGaussianSplatBuffer(encoded);
      expect(decoded.format).toBe("ply");
      expect(decoded.count).toBe(src.count);
      expect(decoded.shDegree).toBe(1);
      expect(decoded.normals).toBeDefined();

      const tol = fmt === "ascii" ? 2e-3 : 1e-4;
      for (let i = 0; i < src.count; i++) {
        for (let k = 0; k < 3; k++) {
          expect(decoded.positions[i * 3 + k]).toBeCloseTo(src.positions[i * 3 + k]!, 3);
          expect(Math.abs(decoded.scales[i * 3 + k]! - src.scales[i * 3 + k]!)).toBeLessThan(tol);
          expect(Math.abs(decoded.colors[i * 3 + k]! - src.colors[i * 3 + k]!)).toBeLessThan(tol);
        }
        expect(Math.abs(decoded.opacities[i]! - src.opacities[i]!)).toBeLessThan(tol);
        const qDot = Math.abs(
          decoded.rotations[i * 4]! * src.rotations[i * 4]! +
          decoded.rotations[i * 4 + 1]! * src.rotations[i * 4 + 1]! +
          decoded.rotations[i * 4 + 2]! * src.rotations[i * 4 + 2]! +
          decoded.rotations[i * 4 + 3]! * src.rotations[i * 4 + 3]!
        );
        expect(qDot).toBeGreaterThan(0.999);
      }
      for (let k = 0; k < src.shCoeffs.length; k++) {
        expect(Math.abs(decoded.shCoeffs[k]! - src.shCoeffs[k]!)).toBeLessThan(tol);
      }
    }
  });

  it("round-trips .spz v2 & v3 buffers (raw, stored gzip, and real zlib dynamic-Huffman gzip)", () => {
    const src = buildTestCloud(32, 1);

    for (const version of [2, 3] as const) {
      const rawSpz = encodeSplatSpzBuffer(src, { version, fractionalBits: 12, gzip: false });
      expect(detectSplatFormat(rawSpz)).toBe("spz");

      const storedGz = encodeSplatSpzBuffer(src, { version, fractionalBits: 12, gzip: true });
      expect(storedGz[0]).toBe(0x1f);
      expect(storedGz[1]).toBe(0x8b);
      expect(detectSplatFormat(storedGz)).toBe("spz");

      const zlibGz = new Uint8Array(gzipSync(rawSpz));
      expect(detectSplatFormat(zlibGz)).toBe("spz");
      expect(inflateGzipBytes(zlibGz)).toEqual(rawSpz);

      for (const payload of [rawSpz, storedGz, zlibGz]) {
        const decoded = parseGaussianSplatBuffer(payload);
        expect(decoded.format).toBe("spz");
        expect(decoded.count).toBe(src.count);
        expect(decoded.shDegree).toBe(1);
        for (let i = 0; i < src.count; i++) {
          for (let k = 0; k < 3; k++) {
            expect(Math.abs(decoded.positions[i * 3 + k]! - src.positions[i * 3 + k]!)).toBeLessThan(1e-3);
            expect(Math.abs(decoded.colors[i * 3 + k]! - src.colors[i * 3 + k]!)).toBeLessThan(0.03);
            expect(Math.abs(decoded.scales[i * 3 + k]! - src.scales[i * 3 + k]!) / src.scales[i * 3 + k]!).toBeLessThan(0.1);
          }
          expect(Math.abs(decoded.opacities[i]! - src.opacities[i]!)).toBeLessThan(0.01);
          const qNorm = Math.hypot(
            decoded.rotations[i * 4]!, decoded.rotations[i * 4 + 1]!,
            decoded.rotations[i * 4 + 2]!, decoded.rotations[i * 4 + 3]!
          );
          expect(qNorm).toBeCloseTo(1, 4);
        }
      }
    }
  });

  it("round-trips .rad and .rdx binary containers with auto-detection", () => {
    const src = buildTestCloud(20, 2);

    const radBytes = encodeSplatRadBuffer(src);
    expect(detectSplatFormat(radBytes)).toBe("rad");
    const radCloud = parseGaussianSplatBuffer(radBytes);
    expect(radCloud.format).toBe("rad");
    expect(radCloud.count).toBe(src.count);
    expect(radCloud.shDegree).toBe(2);
    expect(radCloud.positions).toEqual(src.positions);
    expect(radCloud.scales).toEqual(src.scales);

    const rdxBytes = encodeSplatRdxBuffer(src, { lodLevels: 4 });
    expect(detectSplatFormat(rdxBytes)).toBe("rdx");
    const rdxCloud = parseGaussianSplatBuffer(rdxBytes);
    expect(rdxCloud.format).toBe("rdx");
    expect(rdxCloud.count).toBe(src.count);
    expect(rdxCloud.shDegree).toBe(2);
    expect(rdxCloud.positions).toEqual(src.positions);
    expect(rdxCloud.opacities).toEqual(src.opacities);
    expect(rdxCloud.shCoeffs).toEqual(src.shCoeffs);
  });

  it("sorts splats monotonically back-to-front with 4-pass LSD radix sort and supports single-sort stereoXr", () => {
    const cloud = buildTestCloud(1200, 0);
    const viewLeft = makeTranslationView(-0.032, 0, 0);
    const viewRight = makeTranslationView(0.032, 0, 0);
    const scratch = new SplatSortScratch();

    // Order-preserving IEEE-754 float32 radix key verification (back-to-front descending)
    expect(encodeSortableDepthKey(50.0, true)).toBeLessThan(encodeSortableDepthKey(10.0, true));
    expect(encodeSortableDepthKey(10.0, true)).toBeLessThan(encodeSortableDepthKey(0.5, true));

    const mono = sortSplatsByCameraDepth(cloud, viewLeft, { nearPlane: 0.1, farPlane: 100, scratch });
    expect(mono.visibleCount).toBe(cloud.count);
    expect(mono.stereoSingleSort).toBe(false);
    for (let i = 1; i < mono.visibleCount; i++) {
      const prevDepth = mono.depths[mono.order[i - 1]!]!;
      const curDepth = mono.depths[mono.order[i]!]!;
      expect(prevDepth).toBeGreaterThanOrEqual(curDepth);
    }

    // Single-sort stereoXr with rotated eye views produces monotonic midpoint cyclopean order
    const stereo = sortSplatsByCameraDepth(cloud, viewLeft, {
      stereoXr: true,
      rightViewMatrix: viewRight,
      nearPlane: 0.1,
      farPlane: 100,
      scratch
    });
    expect(stereo.stereoSingleSort).toBe(true);
    expect(stereo.visibleCount).toBe(cloud.count);
    for (let i = 1; i < stereo.visibleCount; i++) {
      expect(stereo.depths[stereo.order[i - 1]!]!).toBeGreaterThanOrEqual(stereo.depths[stereo.order[i]!]!);
    }

    // Engine wrapper reuses internal scratch cleanly
    const engine = new GaussianSplatEngine({ projection: "htgs", stereoXr: true, depthComposite: true });
    engine.loadBuffer(encodeSplatRadBuffer(cloud));
    const res = engine.sortByCameraDepth(viewLeft, { rightViewMatrix: viewRight });
    expect(res.visibleCount).toBe(cloud.count);
    expect(res.stereoSingleSort).toBe(true);
  });

  it("projects 3D Gaussians cleanly across all 3 covariance modes (ewa, 3dgut, htgs)", () => {
    const view = makeTranslationView(0, 0, -5);
    const proj = makePerspective(Math.PI / 3, 16 / 9, 0.1, 100);
    const viewport = [1280, 720] as const;
    // Off-axis elongated tilted Gaussian to exercise perspective nonlinearity & HTGS depth plane
    const pos: [number, number, number] = [2.4, 1.1, -1.2];
    const scale: [number, number, number] = [0.65, 0.22, 0.08];
    const rot: [number, number, number, number] = [0.25, 0.35, -0.15, 0.89];

    const results = Object.fromEntries(
      SPLAT_PROJECTION_MODES.map((mode) => [
        mode,
        projectSplatCovariance2D(pos, scale, rot, view, proj, viewport, mode)
      ])
    ) as Record<(typeof SPLAT_PROJECTION_MODES)[number], ReturnType<typeof projectSplatCovariance2D>>;

    for (const mode of SPLAT_PROJECTION_MODES) {
      const r = results[mode];
      expect(r.visible, `${mode}: visible`).toBe(true);
      const [cxx, cxy, cyy] = r.cov2d;
      const [a, b, c] = r.conic;
      expect(cxx).toBeGreaterThan(0);
      expect(cyy).toBeGreaterThan(0);
      expect(cxx * cyy - cxy * cxy).toBeGreaterThan(0);
      // Verify conic is exact inverse of cov2d
      expect(cxx * a + cxy * b).toBeCloseTo(1, 4);
      expect(cxy * b + cyy * c).toBeCloseTo(1, 4);
      expect(r.radiusPx).toBeGreaterThan(0);
      expect(Number.isFinite(r.majorAxisPx[0]) && Number.isFinite(r.minorAxisPx[1])).toBe(true);
    }

    // 3DGUT non-linear unscented projection differs from linearized EWA at off-axis angles
    expect(Math.abs(results["3dgut"].cov2d[0] - results.ewa.cov2d[0])).toBeGreaterThan(1e-3);
    // HTGS computes non-zero tangent depth-plane gradient for tilted off-axis splats
    expect(Math.hypot(results.htgs.depthPlaneGradient[0], results.htgs.depthPlaneGradient[1])).toBeGreaterThan(1e-6);
    expect(results.ewa.depthPlaneGradient).toEqual([0, 0]);
  });
});

describe("WP-12 SdfPixelSplatDiorama — Primitives, CSG, AO, Octree Baker & Pixel Shaders", () => {
  it("evaluates all SDF primitives, CSG ops, exact unit normals, and multi-step computeSdfAo in [0, 1]", () => {
    const sphere = sdfSphere({ center: [0, 0, 0], radius: 1, color: "#ff6644" });
    expect(evaluateSdf(sphere, 1, 0, 0).distance).toBeCloseTo(0, 6);
    expect(evaluateSdf(sphere, 0, 0, 0).distance).toBeCloseTo(-1, 6);

    const box = sdfBox({ halfExtents: [1, 1, 1], color: "#44aa88" });
    expect(evaluateSdf(box, 1, 0, 0).distance).toBeCloseTo(0, 6);
    expect(evaluateSdf(box, 2, 0, 0).distance).toBeCloseTo(1, 6);

    const rbox = sdfRoundBox({ halfExtents: [1, 1, 1], radius: 0.2 });
    expect(evaluateSdf(rbox, 1, 0, 0).distance).toBeCloseTo(0, 6);

    const cyl = sdfCylinder({ radius: 0.5, halfHeight: 1.0 });
    expect(evaluateSdf(cyl, 0.5, 0, 0).distance).toBeCloseTo(0, 6);
    expect(evaluateSdf(cyl, 0, 1, 0).distance).toBeCloseTo(0, 6);

    const tor = sdfTorus({ majorRadius: 1.0, minorRadius: 0.25 });
    expect(evaluateSdf(tor, 1.25, 0, 0).distance).toBeCloseTo(0, 6);

    const cap = sdfCapsule({ a: [0, -0.5, 0], b: [0, 0.5, 0], radius: 0.3 });
    expect(evaluateSdf(cap, 0.3, 0, 0).distance).toBeCloseTo(0, 6);

    // CSG: subtract creates hollow cavity; smoothUnion blends smoothly; intersect clips volume
    const carved = sdfSubtract(sphere, sdfSphere({ center: [0.8, 0, 0], radius: 0.5 }));
    expect(evaluateSdf(carved, 0.8, 0, 0).distance).toBeGreaterThan(0);

    const smooth = sdfSmoothUnion(0.3, [
      sdfSphere({ center: [-0.5, 0, 0], radius: 0.6, color: "#ff0000" }),
      sdfSphere({ center: [0.5, 0, 0], radius: 0.6, color: "#0000ff" })
    ]);
    expect(evaluateSdf(smooth, 0, 0, 0).distance).toBeLessThan(0);

    const inter = sdfIntersect(box, sphere);
    expect(evaluateSdf(inter, 0.9, 0.9, 0.9).distance).toBeGreaterThan(0);

    // Tetrahedral gradient produces exact unit normal
    const [nx, ny, nz] = computeSdfNormal(sphere, 1, 0, 0);
    expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 5);
    expect(nx).toBeCloseTo(1, 4);

    // Multi-step SDF AO: concave corner inside carved cavity is strictly darker than open convex peak
    const diorama = sdfUnion([
      sdfBox({ center: [0, -0.5, 0], halfExtents: [2, 0.2, 2], color: "#63c74d" }),
      sdfBox({ center: [0, 0.3, -0.5], halfExtents: [0.6, 0.6, 0.6], color: "#feae34" })
    ]);
    const aoOpenPeak = computeSdfAo(diorama, 0, 0.9, -0.5, 0, 1, 0, { steps: 6, stepSize: 0.1 });
    const aoCrevice = computeSdfAo(diorama, 0, -0.3, 0.12, 0, 1, 0, { steps: 6, stepSize: 0.1 });
    expect(aoOpenPeak).toBeGreaterThanOrEqual(0);
    expect(aoOpenPeak).toBeLessThanOrEqual(1);
    expect(aoCrevice).toBeGreaterThanOrEqual(0);
    expect(aoCrevice).toBeLessThanOrEqual(1);
    expect(aoCrevice).toBeLessThan(aoOpenPeak);
  });

  it("bakes oriented flat Gaussian splats via adaptive octree with unit normals, AO in [0,1], palette quantization & shadow flags", () => {
    const dioramaScene = sdfSmoothUnion(0.15, [
      sdfRoundBox({ center: [0, -0.35, 0], halfExtents: [0.9, 0.25, 0.9], radius: 0.08, color: "#63c74d" }),
      sdfSphere({ center: [0, 0.3, 0], radius: 0.55, color: "#e43b44" }),
      sdfCylinder({ center: [0.45, 0.15, 0.35], radius: 0.18, halfHeight: 0.4, color: "#0099db" })
    ]);

    const baked = bakeSdfPixelSplatDiorama(dioramaScene, {
      splats: 600,
      palette: "pico8",
      pixelHeight: 180,
      outline: true,
      castShadows: true,
      flatness: 0.08
    });

    expect(baked.cloud.count).toBeGreaterThan(64);
    expect(baked.cloud.count).toBeLessThanOrEqual(600);
    expect(baked.paletteName).toBe("pico8");
    expect(baked.pixelHeight).toBe(180);
    expect(baked.outline).toBe(true);
    expect(baked.castShadows).toBe(true);
    expect(baked.cloud.castShadow).toBe(true);
    expect(baked.octreeCellsVisited).toBeGreaterThan(0);

    const pico8 = SDF_PIXEL_PALETTES.pico8;
    for (let i = 0; i < baked.cloud.count; i++) {
      const px = baked.cloud.positions[i * 3]!;
      const py = baked.cloud.positions[i * 3 + 1]!;
      const pz = baked.cloud.positions[i * 3 + 2]!;
      // Zero-isosurface accuracy
      expect(Math.abs(evaluateSdf(dioramaScene, px, py, pz).distance)).toBeLessThan(0.06);

      // Oriented flat Gaussian disc (normal-axis thickness sz << tangent radius sx == sy)
      const sx = baked.cloud.scales[i * 3]!;
      const sy = baked.cloud.scales[i * 3 + 1]!;
      const sz = baked.cloud.scales[i * 3 + 2]!;
      expect(sx).toBeCloseTo(sy, 5);
      expect(sz / sx).toBeCloseTo(0.08, 4);

      // Unit-length normals & normal-aligned unit quaternions (q * (0,0,1) * q^-1 == n)
      const nx = baked.normals[i * 3]!, ny = baked.normals[i * 3 + 1]!, nz = baked.normals[i * 3 + 2]!;
      expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 4);
      const qx = baked.cloud.rotations[i * 4]!, qy = baked.cloud.rotations[i * 4 + 1]!;
      const qz = baked.cloud.rotations[i * 4 + 2]!, qw = baked.cloud.rotations[i * 4 + 3]!;
      expect(Math.hypot(qx, qy, qz, qw)).toBeCloseTo(1, 4);
      // Local +Z rotated by unit quaternion q
      const rzX = 2 * (qx * qz + qw * qy);
      const rzY = 2 * (qy * qz - qw * qx);
      const rzZ = 1 - 2 * (qx * qx + qy * qy);
      expect(rzX * nx + rzY * ny + rzZ * nz).toBeGreaterThan(0.999);

      // Multi-step SDF AO strictly in [0, 1]
      const aoVal = baked.ao[i]!;
      expect(aoVal).toBeGreaterThanOrEqual(0);
      expect(aoVal).toBeLessThanOrEqual(1);

      // Color quantized exactly to a swatch in pico8
      const swatch = pico8[baked.paletteIndices[i]!]!;
      expect(baked.cloud.colors[i * 3]).toBeCloseTo(swatch[0], 5);
      expect(baked.cloud.colors[i * 3 + 1]).toBeCloseTo(swatch[1], 5);
      expect(baked.cloud.colors[i * 3 + 2]).toBeCloseTo(swatch[2], 5);
    }

    // Shadow-casting toggle off propagates cleanly
    const noShadow = bakeSdfPixelSplatDiorama(sdfSphere({ radius: 0.7 }), { splats: 64, castShadows: false, outline: false });
    expect(noShadow.castShadows).toBe(false);
    expect(noShadow.cloud.castShadow).toBe(false);
    expect(noShadow.shaders.shadow.enabled).toBe(false);
  });

  it("quantizes colors to custom and built-in palettes cleanly", () => {
    const pal = resolveSdfPixelPalette(["#000000", "#ffffff", "#ff0000"]);
    expect(pal.name).toBe("custom");
    expect(quantizeColorToPalette([0.92, 0.08, 0.04], pal.colors).index).toBe(2);
    expect(quantizeColorToPalette([0.05, 0.04, 0.02], pal.colors).index).toBe(0);
  });
});

describe("WP-12 Dual WebGPU WGSL + WebGL2 GLSL ES 3.00 Shader Validation & RangeError Guards", () => {
  it("validates all WGSL compute/vertex/fragment shaders and compiles all GLSL ES 3.00 shaders with glslangValidator", () => {
    // 1. WGSL structural validation
    assertBalancedDelimiters(GAUSSIAN_RADIX_SORT_WGSL, "GAUSSIAN_RADIX_SORT_WGSL");
    expect(GAUSSIAN_RADIX_SORT_WGSL).toContain("fn compute_depth_keys");
    expect(GAUSSIAN_RADIX_SORT_WGSL).toContain("fn radix_histogram");
    expect(GAUSSIAN_RADIX_SORT_WGSL).toContain("fn radix_prefix_sum");
    expect(GAUSSIAN_RADIX_SORT_WGSL).toContain("fn radix_scatter");
    expect(GAUSSIAN_RADIX_SORT_WGSL).toContain("stereoXr");

    for (const [label, wgsl, entry] of [
      ["GAUSSIAN_SPLAT_VERTEX_WGSL", GAUSSIAN_SPLAT_VERTEX_WGSL, "@vertex"],
      ["GAUSSIAN_SPLAT_FRAGMENT_WGSL", GAUSSIAN_SPLAT_FRAGMENT_WGSL, "@fragment"],
      ["SDF_PIXEL_DIORAMA_VERTEX_WGSL", SDF_PIXEL_DIORAMA_VERTEX_WGSL, "@vertex"],
      ["SDF_PIXEL_DIORAMA_FRAGMENT_WGSL", SDF_PIXEL_DIORAMA_FRAGMENT_WGSL, "@fragment"],
      ["SDF_PIXEL_SHADOW_VERTEX_WGSL", SDF_PIXEL_SHADOW_VERTEX_WGSL, "@vertex"],
      ["SDF_PIXEL_SHADOW_FRAGMENT_WGSL", SDF_PIXEL_SHADOW_FRAGMENT_WGSL, "@fragment"]
    ] as const) {
      assertBalancedDelimiters(wgsl, label);
      expect(wgsl, `${label}: missing ${entry}`).toContain(entry);
    }

    // 2. Real GLSL ES 3.00 stage validation via glslangValidator
    validateGlslStage(GAUSSIAN_SPLAT_VERTEX_GLSL, "vert", "gaussian-splat-vert");
    validateGlslStage(GAUSSIAN_SPLAT_FRAGMENT_GLSL, "frag", "gaussian-splat-frag");
    validateGlslStage(SDF_PIXEL_DIORAMA_VERTEX_GLSL, "vert", "sdf-pixel-diorama-vert");
    validateGlslStage(SDF_PIXEL_DIORAMA_FRAGMENT_GLSL, "frag", "sdf-pixel-diorama-frag");
    validateGlslStage(SDF_PIXEL_SHADOW_VERTEX_GLSL, "vert", "sdf-pixel-shadow-vert");
    validateGlslStage(SDF_PIXEL_SHADOW_FRAGMENT_GLSL, "frag", "sdf-pixel-shadow-frag");

    // 3. Shader spec uniform plumbing checks
    const ewaSpec = createGaussianSplatShaderSpec({ projection: "ewa", depthComposite: true, stereoXr: false });
    const utSpec = createGaussianSplatShaderSpec({ projection: "3dgut", depthComposite: false, stereoXr: true });
    const htgsSpec = createGaussianSplatShaderSpec({ projection: "htgs", depthComposite: true, stereoXr: true });
    expect(ewaSpec.uniforms.uProjectionMode?.value).toBe(0);
    expect(utSpec.uniforms.uProjectionMode?.value).toBe(1);
    expect(htgsSpec.uniforms.uProjectionMode?.value).toBe(2);
    expect(utSpec.uniforms.uDepthComposite?.value).toBe(0);
    expect(htgsSpec.uniforms.uStereoXr?.value).toBe(1);

    const dioramaSpec = createSdfPixelDioramaShaderSpec({ pixelHeight: 240, outline: true, castShadows: true });
    expect(dioramaSpec.pixelHeight).toBe(240);
    expect(dioramaSpec.shadow.enabled).toBe(true);
    expect(SPLAT_FORMATS).toEqual(["auto", "spz", "ply", "rad", "rdx"]);
  });

  it("throws RangeError on invalid options, corrupt buffers, and out-of-range parameters", () => {
    expect(() => validateSplatFormat("ksplat")).toThrow(RangeError);
    expect(() => validateSplatProjectionMode("perspective")).toThrow(RangeError);
    expect(() => detectSplatFormat(new Uint8Array([0, 1]))).toThrow(RangeError);
    expect(() => detectSplatFormat(new Uint8Array([1, 2, 3, 4, 5]))).toThrow(RangeError);
    expect(() => parseGaussianSplatBuffer(new Uint8Array(8), { format: "spz" })).toThrow(RangeError);
    expect(() => parseGaussianSplatBuffer(new Uint8Array(12), { format: "rad" })).toThrow(RangeError);
    expect(() => parseGaussianSplatBuffer(new Uint8Array(12), { format: "rdx" })).toThrow(RangeError);
    expect(() => parseGaussianSplatBuffer(new TextEncoder().encode("ply\nformat ascii 1.0\n"), { format: "ply" })).toThrow(RangeError);
    expect(() => parseGaussianSplatBuffer(new Uint8Array(20), { maxSplats: 0 })).toThrow(RangeError);
    expect(() => inflateGzipBytes(new Uint8Array([0, 0, 0, 0]))).toThrow(RangeError);

    expect(() => createGaussianSplatShaderSpec({ sigmaCutoff: 0 })).toThrow(RangeError);
    expect(() => createGaussianSplatShaderSpec({ opacityCutoff: 1 })).toThrow(RangeError);
    expect(() => createGaussianSplatShaderSpec({ maxRadiusPx: -10 })).toThrow(RangeError);

    const cloud = buildTestCloud(4, 0);
    const badView = new Float32Array(16).fill(Number.NaN);
    const goodView = makeTranslationView(0, 0, -5);
    expect(() => sortSplatsByCameraDepth(cloud, badView)).toThrow(RangeError);
    expect(() => sortSplatsByCameraDepth(cloud, goodView, { nearPlane: 0 })).toThrow(RangeError);
    expect(() => sortSplatsByCameraDepth(cloud, goodView, { nearPlane: 10, farPlane: 5 })).toThrow(RangeError);

    const sphere = sdfSphere({ radius: 1 });
    expect(() => bakeSdfPixelSplatDiorama(sphere, { splats: 4 })).toThrow(RangeError);
    expect(() => bakeSdfPixelSplatDiorama(sphere, { pixelHeight: 16 })).toThrow(RangeError);
    expect(() => bakeSdfPixelSplatDiorama(sphere, { aoSteps: 0 })).toThrow(RangeError);
    expect(() => bakeSdfPixelSplatDiorama(sphere, { flatness: 0 })).toThrow(RangeError);
    expect(() => bakeSdfPixelSplatDiorama(sphere, { maxDepth: 12 })).toThrow(RangeError);
    expect(() => bakeSdfPixelSplatDiorama(sphere, { palette: "not-a-palette" })).toThrow(RangeError);
    expect(() => bakeSdfPixelSplatDiorama(sphere, { bounds: { min: [2, 0, 0], max: [1, 1, 1] } })).toThrow(RangeError);
    expect(() => computeSdfAo(sphere, 1, 0, 0, 1, 0, 0, { steps: 99 })).toThrow(RangeError);
    expect(() => createSdfPixelDioramaShaderSpec({ pixelHeight: 9999 })).toThrow(RangeError);
    expect(() => createSdfPixelDioramaShaderSpec({ ditherStrength: -1 })).toThrow(RangeError);
  });
});
