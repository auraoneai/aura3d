import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildBlackbodyLut,
  convertAbcToWebAbc,
  convertVdbToWvdb,
  createOpenVdbShaderSpec,
  decodeWebAbcBuffer,
  decodeWvdbBuffer,
  detectMeshCacheFormat,
  detectVdbFormat,
  encodeWebAbcBuffer,
  encodeWvdbBuffer,
  evaluateBlackbodyRadiance,
  evaluateBlackbodyRgb,
  extractFrameEmissionLight,
  extractVdbLevelSetMesh,
  MeshCachePlayer,
  NANOVDB_MAGIC_HI,
  NANOVDB_MAGIC_LO,
  OPENVDB_MAGIC_HI,
  OPENVDB_MAGIC_LO,
  OPENVDB_RAYMARCH_GLSL,
  OPENVDB_RAYMARCH_WGSL,
  OpenVdbVolume,
  parseOpenVdbHeader,
  SparseVdbGrid,
  VDB_MEDIUM_PRESETS,
  type MeshCacheFrame,
  type OpenVdbVolumeData,
  type WebAbcCacheData
} from "../../../packages/rendering/src/vfx/OpenVdbVolume.js";
import {
  computeFroxelTemporalJitter,
  createFroxelFallbackShaderSpec,
  createFroxelGridConfig,
  depthToFroxelSlice,
  evaluateFroxelVolumeDensity,
  FROXEL_ACCUMULATE_WGSL,
  FROXEL_APPLY_WGSL,
  FROXEL_DEFAULT_DEPTH,
  FROXEL_DEFAULT_HEIGHT,
  FROXEL_DEFAULT_WIDTH,
  FROXEL_FALLBACK_GLSL,
  FROXEL_FALLBACK_WGSL,
  FROXEL_INJECT_WGSL,
  FroxelFogVolumeSystem,
  froxelSliceToDepth,
  froxelUvzToWorld,
  henyeyGreensteinPhase,
  normalizeFroxelFogVolume,
  packFroxelFogVolumeBuffer,
  packFroxelSpotLightBuffer,
  rayConeSegment,
  toPrd07FogVolume,
  toVolumetricFogPassGridSpec,
  worldToFroxelUvz,
  type FroxelCameraMatrices
} from "../../../packages/rendering/src/vfx/FroxelFogVolumes.js";

function findGlslangValidator(): string | null {
  try {
    const bin = execFileSync("which", ["glslangValidator"], { encoding: "utf8" }).trim();
    return bin || null;
  } catch {
    return null;
  }
}

function validateGlslStage(source: string, stage: "vert" | "frag", label: string): void {
  expect(source).toContain("#version 300 es");
  expect(source).toMatch(/void\s+main\s*\(\s*\)/);
  const validator = findGlslangValidator();
  if (!validator) return;
  const dir = mkdtempSync(join(tmpdir(), "aura3d-wp15-"));
  const filePath = join(dir, `${label}.${stage}`);
  try {
    writeFileSync(filePath, source, "utf8");
    execFileSync(validator, ["-S", stage, filePath], { encoding: "utf8", stdio: "pipe" });
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; message?: string };
    throw new Error(
      `glslangValidator failed for ${label}.${stage}:\n${err.stdout ?? ""}\n${err.stderr ?? ""}\n${err.message ?? ""}`
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function assertBalancedDelimiters(source: string, label: string): void {
  let braces = 0;
  let parens = 0;
  for (const ch of source) {
    if (ch === "{") braces += 1;
    else if (ch === "}") braces -= 1;
    else if (ch === "(") parens += 1;
    else if (ch === ")") parens -= 1;
    expect(braces, `${label}: negative brace depth`).toBeGreaterThanOrEqual(0);
    expect(parens, `${label}: negative paren depth`).toBeGreaterThanOrEqual(0);
  }
  expect(braces, `${label}: unbalanced braces`).toBe(0);
  expect(parens, `${label}: unbalanced parens`).toBe(0);
}

function assertValidWgsl(
  source: string,
  kind: "material-vertex" | "material-fragment" | "compute" | "fullscreen-post",
  label: string
): void {
  assertBalancedDelimiters(source, label);
  expect(source, `${label}: leaked GLSL #version`).not.toContain("#version");
  expect(source, `${label}: leaked GLSL sampler2D`).not.toContain("sampler2D");
  expect(source, `${label}: leaked GLSL gl_Position`).not.toContain("gl_Position");
  expect(source, `${label}: leaked GLSL inversesqrt`).not.toContain("inversesqrt");
  expect(source, `${label}: leaked GLSL atan(`).not.toMatch(/\batan\s*\(/);
  expect(source, `${label}: leaked GLSL mod(`).not.toMatch(/\bmod\s*\(/);

  if (kind === "material-vertex") {
    expect(source).toContain("/* @aura3d-bindings */");
    expect(source).toMatch(/@vertex\s+fn\s+vs_main\s*\(/);
    expect(source).toContain("@builtin(position)");
  } else if (kind === "material-fragment") {
    expect(source).toContain("/* @aura3d-bindings */");
    expect(source).toMatch(/@fragment\s+fn\s+fs_main\s*\(/);
    expect(source).toContain("@location(0) vec4<f32>");
  } else if (kind === "compute") {
    expect(source).toMatch(/@compute\s+@workgroup_size\(\s*8\s*,\s*8\s*,\s*1\s*\)/);
    expect(source).toContain("texture_storage_3d<rgba16float, write>");
    expect(source).toContain("@builtin(global_invocation_id)");
  } else {
    expect(source).toMatch(/@vertex\s+fn\s+vs_main\s*\(/);
    expect(source).toMatch(/@fragment\s+fn\s+fs_main\s*\(/);
    expect(source).toContain("texture_3d<f32>");
    expect(source).toContain("textureSampleLevel");
  }
}

function makePerspectiveMatrix(fovYRad: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1 / Math.tan(fovYRad * 0.5);
  const nf = 1 / (near - far);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) * nf;
  m[11] = -1;
  m[14] = 2 * far * near * nf;
  return m;
}

function makeLookAtViewMatrix(
  eye: readonly [number, number, number],
  target: readonly [number, number, number],
  up: readonly [number, number, number] = [0, 1, 0]
): Float32Array {
  let zx = eye[0] - target[0];
  let zy = eye[1] - target[1];
  let zz = eye[2] - target[2];
  const zLen = Math.hypot(zx, zy, zz);
  zx /= zLen; zy /= zLen; zz /= zLen;

  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  const xLen = Math.hypot(xx, xy, xz);
  xx /= xLen; xy /= xLen; xz /= xLen;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  const m = new Float32Array(16);
  m[0] = xx; m[1] = yx; m[2] = zx; m[3] = 0;
  m[4] = xy; m[5] = yy; m[6] = zy; m[7] = 0;
  m[8] = xz; m[9] = yz; m[10] = zz; m[11] = 0;
  m[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  m[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  m[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  m[15] = 1;
  return m;
}

describe("WP-15: Sparse OpenVDB (.vdb/.wvdb) Volumes, Streaming .webabc Mesh Caches & Compute Froxel Fog", () => {
  /* ----------------------------------------------------------------------- */
  /* 1. Sparse .wvdb Encode/Decode Round-Trip & Trilinear Sampling           */
  /* ----------------------------------------------------------------------- */
  it("round-trips multi-leaf sparse .wvdb density & temperature grids with accurate trilinear sampling", () => {
    const density = new SparseVdbGrid({ kind: "density", voxelSize: 0.25, backgroundValue: 0 });
    const temperature = new SparseVdbGrid({ kind: "temperature", voxelSize: 0.25, backgroundValue: 300 });

    // Populate a 2×2×2 cube spanning positive coordinates + a second distant negative leaf tile
    const cubeSamples: Array<[number, number, number, number, number]> = [
      [0, 0, 0, 0.2, 1400],
      [1, 0, 0, 0.4, 1800],
      [0, 1, 0, 0.6, 2200],
      [1, 1, 0, 0.8, 2600],
      [0, 0, 1, 0.3, 1600],
      [1, 0, 1, 0.5, 2000],
      [0, 1, 1, 0.7, 2400],
      [1, 1, 1, 0.9, 3200],
      [-10, 9, -3, 1.5, 4200]
    ];

    for (const [x, y, z, rho, temp] of cubeSamples) {
      density.setVoxel(x, y, z, rho);
      temperature.setVoxel(x, y, z, temp);
    }

    expect(density.activeVoxelCount).toBe(9);
    expect(density.leafTileCount).toBe(2);
    expect(density.isActive(-10, 9, -3)).toBe(true);
    expect(density.isActive(50, 50, 50)).toBe(false);
    expect(density.getVoxel(50, 50, 50)).toBe(0);
    expect(temperature.getVoxel(50, 50, 50)).toBe(300);

    // Clearing a voxel to background deactivates its bit & reclaims empty leaf
    density.setVoxel(30, 30, 30, 0.75);
    expect(density.leafTileCount).toBe(3);
    density.setVoxel(30, 30, 30, 0);
    expect(density.leafTileCount).toBe(2);
    expect(density.activeVoxelCount).toBe(9);

    const volumeData: OpenVdbVolumeData = {
      version: 1,
      fps: 30,
      voxelSize: 0.25,
      frames: [{ frameIndex: 0, density, temperature }],
      bounds: density.bounds
    };

    const encoded = encodeWvdbBuffer(volumeData);
    expect(detectVdbFormat(encoded)).toBe("wvdb");

    const decoded = decodeWvdbBuffer(encoded);
    expect(decoded.fps).toBe(30);
    expect(decoded.voxelSize).toBeCloseTo(0.25, 6);
    expect(decoded.frames.length).toBe(1);

    const dDec = decoded.frames[0]!.density;
    const tDec = decoded.frames[0]!.temperature!;
    expect(dDec.activeVoxelCount).toBe(9);
    expect(dDec.leafTileCount).toBe(2);

    for (const [x, y, z, rho, temp] of cubeSamples) {
      expect(dDec.getVoxel(x, y, z)).toBeCloseTo(rho, 3);
      expect(tDec.getVoxel(x, y, z)).toBeCloseTo(temp, 1);
    }

    // Center of 2×2×2 cube in voxel space (0.5, 0.5, 0.5) => average of 8 corners = 0.55
    const expectedMeanDensity = (0.2 + 0.4 + 0.6 + 0.8 + 0.3 + 0.5 + 0.7 + 0.9) / 8;
    expect(dDec.sampleTrilinearVoxel(0.5, 0.5, 0.5)).toBeCloseTo(expectedMeanDensity, 3);
    // In world space: voxel center (0.5, 0.5, 0.5) corresponds to (0.5 + 0.5) * 0.25 = 0.25
    expect(dDec.sampleTrilinear(0.25, 0.25, 0.25)).toBeCloseTo(expectedMeanDensity, 3);
    expect(dDec.sampleTrilinear(100, 100, 100)).toBe(0);

    // GPU sparse leaf buffer & dense atlas packing
    const gpuBuffers = dDec.packSparseLeafBuffers();
    expect(gpuBuffers.leafCount).toBe(2);
    expect(gpuBuffers.leafMasks.length).toBe(32);
    expect(gpuBuffers.leafVoxels.length).toBe(1024);
    const atlas = dDec.packDenseAtlas(16);
    expect(atlas.data.length).toBe(atlas.dims[0] * atlas.dims[1] * atlas.dims[2]);
  });

  it("detects OpenVDB .vdb and NanoVDB headers and converts to compact .wvdb via convertVdbToWvdb", () => {
    // Build a synthetic OpenVDB header + 4×4×4 inline float density payload
    const nx = 4, ny = 4, nz = 4;
    const count = nx * ny * nz;
    const rawVdb = new Uint8Array(70 + count * 4);
    const view = new DataView(rawVdb.buffer);
    view.setUint32(0, OPENVDB_MAGIC_LO, true);
    view.setUint32(4, OPENVDB_MAGIC_HI, true);
    view.setUint32(8, 224, true);   // fileVersion
    view.setUint32(12, 11, true);   // libraryMajor
    view.setUint32(16, 0, true);    // libraryMinor
    view.setUint8(20, 1);           // hasGridOffsets
    view.setUint8(21, 0);           // compressionFlags
    const uuid = "12345678-1234-5678-1234-567812345678";
    for (let i = 0; i < uuid.length; i += 1) rawVdb[22 + i] = uuid.charCodeAt(i);
    view.setUint32(58, nx, true);
    view.setUint32(62, ny, true);
    view.setUint32(66, nz, true);
    // Activate 2 center voxels
    view.setFloat32(70 + (1 + 1 * 4 + 1 * 16) * 4, 0.85, true);
    view.setFloat32(70 + (2 + 2 * 4 + 2 * 16) * 4, 0.65, true);

    expect(detectVdbFormat(rawVdb)).toBe("vdb");
    const hdr = parseOpenVdbHeader(rawVdb);
    expect(hdr.format).toBe("vdb");
    expect(hdr.fileVersion).toBe(224);
    expect(hdr.libraryMajor).toBe(11);
    expect(hdr.hasGridOffsets).toBe(true);
    expect(hdr.uuid).toBe(uuid);

    const converted = convertVdbToWvdb(rawVdb, { fps: 24, voxelSize: 0.2 });
    expect(converted.sourceFormat).toBe("vdb");
    expect(converted.activeVoxelCount).toBe(2);
    expect(converted.leafTileCount).toBe(1);
    expect(detectVdbFormat(converted.bytes)).toBe("wvdb");

    const vol = new OpenVdbVolume(converted.bytes);
    expect(vol.frameCount).toBe(1);
    expect(vol.getFrame(0).density.getVoxel(1, 1, 1)).toBeCloseTo(0.85, 3);
    expect(vol.getFrame(0).density.getVoxel(2, 2, 2)).toBeCloseTo(0.65, 3);

    // Also verify NanoVDB header detection
    const nano = new Uint8Array(24);
    const nv = new DataView(nano.buffer);
    nv.setUint32(0, NANOVDB_MAGIC_LO, true);
    nv.setUint32(4, NANOVDB_MAGIC_HI, true);
    nv.setUint32(16, (32 << 21) | (6 << 10), true);
    expect(detectVdbFormat(nano)).toBe("nanovdb");
    const nHdr = parseOpenVdbHeader(nano);
    expect(nHdr.format).toBe("nanovdb");
    expect(nHdr.libraryMajor).toBe(32);
    expect(nHdr.libraryMinor).toBe(6);
  });

  it("extracts a watertight oriented level-set iso-surface mesh from a sparse SDF sphere", () => {
    const sdf = new SparseVdbGrid({ kind: "levelSet", voxelSize: 0.25, backgroundValue: 4.0 });
    const radiusVoxels = 3.2;
    for (let z = -4; z <= 4; z += 1) {
      for (let y = -4; y <= 4; y += 1) {
        for (let x = -4; x <= 4; x += 1) {
          const dist = Math.hypot(x, y, z) - radiusVoxels;
          if (Math.abs(dist) <= 2.2 || dist < 0) {
            sdf.setVoxel(x, y, z, dist);
          }
        }
      }
    }

    const mesh = extractVdbLevelSetMesh(sdf, 0);
    expect(mesh.triangleCount).toBeGreaterThan(64);
    expect(mesh.vertexCount).toBeGreaterThan(32);
    expect(mesh.indices.length).toBe(mesh.triangleCount * 3);

    const centerWorld = 0.5 * sdf.voxelSize;
    const expectedR = radiusVoxels * sdf.voxelSize;
    let radialDotSum = 0;
    for (let i = 0; i < mesh.vertexCount; i += 1) {
      const px = mesh.positions[i * 3]! - centerWorld;
      const py = mesh.positions[i * 3 + 1]! - centerWorld;
      const pz = mesh.positions[i * 3 + 2]! - centerWorld;
      const r = Math.hypot(px, py, pz);
      expect(Math.abs(r - expectedR)).toBeLessThan(0.18);

      const nx = mesh.normals[i * 3]!;
      const ny = mesh.normals[i * 3 + 1]!;
      const nz = mesh.normals[i * 3 + 2]!;
      expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 3);
      radialDotSum += (px * nx + py * ny + pz * nz) / Math.max(r, 1e-6);
    }
    expect(radialDotSum / mesh.vertexCount).toBeGreaterThan(0.92);
  });

  /* ----------------------------------------------------------------------- */
  /* 2. Blackbody Kelvin Progression & LUT                                   */
  /* ----------------------------------------------------------------------- */
  it("evaluates blackbody Kelvin-to-linear-RGB progression (1500K red -> 6500K white -> 12000K blue-white)", () => {
    // Below Draper point -> black
    expect(evaluateBlackbodyRgb(500)).toEqual([0, 0, 0]);
    expect(evaluateBlackbodyRgb(798)).toEqual([0, 0, 0]);

    const k1500 = evaluateBlackbodyRgb(1500);
    const k3000 = evaluateBlackbodyRgb(3000);
    const k6500 = evaluateBlackbodyRgb(6500);
    const k12000 = evaluateBlackbodyRgb(12000);

    // 1500K: deep red-orange (R dominant, B == 0)
    expect(k1500[0]).toBeGreaterThan(0.95);
    expect(k1500[1]).toBeGreaterThan(0.05);
    expect(k1500[1]).toBeLessThan(0.3);
    expect(k1500[2]).toBe(0);

    // 3000K: warm amber (R > G > B > 0)
    expect(k3000[0]).toBeGreaterThan(k3000[1]);
    expect(k3000[1]).toBeGreaterThan(k3000[2]);
    expect(k3000[2]).toBeGreaterThan(0.05);

    // 6500K: neutral D65 white (all channels near 1.0)
    expect(k6500[0]).toBeGreaterThan(0.95);
    expect(k6500[1]).toBeGreaterThan(0.95);
    expect(k6500[2]).toBeGreaterThan(0.93);
    expect(Math.abs(k6500[0] - k6500[2])).toBeLessThan(0.06);

    // 12000K: cool blue-white (B > G > R)
    expect(k12000[2]).toBeGreaterThan(0.98);
    expect(k12000[2]).toBeGreaterThan(k12000[1]);
    expect(k12000[1]).toBeGreaterThan(k12000[0]);

    // Radiance increases monotonically across typical fire temperatures
    expect(evaluateBlackbodyRadiance(1500)).toBeLessThan(evaluateBlackbodyRadiance(3500));
    expect(evaluateBlackbodyRadiance(3500)).toBeLessThan(evaluateBlackbodyRadiance(6500));

    // 1D RGBA32F LUT sanity
    const lut = buildBlackbodyLut(128, 800, 15000);
    expect(lut.length).toBe(128 * 4);
    for (let i = 0; i < lut.length; i += 1) {
      expect(Number.isFinite(lut[i]!)).toBe(true);
    }
    expect(lut[3]!).toBeLessThan(lut[(127 * 4) + 3]!);
  });

  /* ----------------------------------------------------------------------- */
  /* 3. Self-Shadowing FrameEmissionLight Extraction                         */
  /* ----------------------------------------------------------------------- */
  it("extracts weighted FrameEmissionLight centroid, color, radius and intensity from hot active voxels", () => {
    const density = new SparseVdbGrid({ kind: "density", voxelSize: 0.5 });
    const temperature = new SparseVdbGrid({ kind: "temperature", voxelSize: 0.5 });

    // Cool smoke voxel at x = 0, very hot fireball core at x = 4, y = 2, z = 0
    density.setVoxel(0, 0, 0, 1.0);
    temperature.setVoxel(0, 0, 0, 1200);

    density.setVoxel(4, 2, 0, 2.0);
    temperature.setVoxel(4, 2, 0, 4800);

    const light = extractFrameEmissionLight(
      { frameIndex: 0, density, temperature },
      { blackbodyScale: 1.5, worldOffset: [10, 0, -5] }
    );

    expect(light.active).toBe(true);
    expect(light.hotVoxelCount).toBe(2);
    expect(light.peakTemperatureK).toBe(4800);
    expect(light.intensity).toBeGreaterThan(0);
    expect(light.radius).toBeGreaterThan(0.5);
    // Centroid must be strongly pulled toward the 4800K core at local (2.25, 1.25, 0.25) + offset (10, 0, -5)
    expect(light.position[0]).toBeGreaterThan(12.0);
    expect(light.position[1]).toBeGreaterThan(1.0);
    expect(light.position[2]).toBeCloseTo(-4.75, 2);
    // Normalized linear color with warm red/orange dominance
    expect(Math.max(light.color[0], light.color[1], light.color[2])).toBeCloseTo(1, 5);
    expect(light.color[0]).toBeGreaterThanOrEqual(light.color[2]);

    // Cold volume produces inactive emission light
    const coldTemp = new SparseVdbGrid({ kind: "temperature", voxelSize: 0.5 });
    coldTemp.setVoxel(0, 0, 0, 400);
    const coldLight = extractFrameEmissionLight({ frameIndex: 0, density, temperature: coldTemp });
    expect(coldLight.active).toBe(false);
    expect(coldLight.intensity).toBe(0);
    expect(coldLight.hotVoxelCount).toBe(0);
  });

  /* ----------------------------------------------------------------------- */
  /* 4. Streaming .webabc Mesh Cache Encode/Decode & Sub-Frame Interpolation */
  /* ----------------------------------------------------------------------- */
  it("encodes/decodes multi-frame delta-quantized .webabc caches and interpolates sub-frames with zero drift", () => {
    const vertexCount = 4;
    const indices = new Uint32Array([0, 1, 2, 0, 2, 3]);
    const uvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
    const frameCount = 14;
    const frames: MeshCacheFrame[] = [];

    for (let f = 0; f < frameCount; f += 1) {
      const t = f / (frameCount - 1);
      const lift = Math.sin(t * Math.PI) * 1.4;
      const spread = 1 + t * 0.6;
      const positions = new Float32Array([
        -spread, lift * 0.5, -spread,
        spread, lift, -spread,
        spread, lift * 1.25, spread,
        -spread, lift * 0.75, spread
      ]);
      const angle = t * Math.PI * 0.45;
      const nx = Math.sin(angle);
      const ny = Math.cos(angle);
      const normals = new Float32Array([
        nx, ny, 0,
        nx, ny, 0,
        nx, ny, 0,
        nx, ny, 0
      ]);
      frames.push({ positions, normals });
    }

    const encoded = encodeWebAbcBuffer({
      fps: 60,
      vertexCount,
      indices,
      uvs,
      keyframeInterval: 5, // exercises keyframes (0, 5, 10) + P-frame deltas (1..4, 6..9, 11..13)
      frames
    });

    expect(detectMeshCacheFormat(encoded)).toBe("webabc");

    const decoded = decodeWebAbcBuffer(encoded);
    expect(decoded.fps).toBe(60);
    expect(decoded.vertexCount).toBe(vertexCount);
    expect(decoded.frames.length).toBe(frameCount);
    expect(decoded.uvs?.length).toBe(8);

    // Assert every single frame (including deepest P-frames) matches original within < 1e-3
    for (let f = 0; f < frameCount; f += 1) {
      const srcPos = frames[f]!.positions;
      const decPos = decoded.frames[f]!.positions;
      for (let i = 0; i < srcPos.length; i += 1) {
        expect(Math.abs(decPos[i]! - srcPos[i]!)).toBeLessThan(1e-3);
      }
      const srcNrm = frames[f]!.normals!;
      const decNrm = decoded.frames[f]!.normals!;
      for (let i = 0; i < srcNrm.length; i += 3) {
        const dot = srcNrm[i]! * decNrm[i]! + srcNrm[i + 1]! * decNrm[i + 1]! + srcNrm[i + 2]! * decNrm[i + 2]!;
        expect(dot).toBeGreaterThan(0.999);
      }
    }

    // Sub-frame interpolation & buffer reuse (zero steady-frame allocation)
    const player = new MeshCachePlayer(encoded, { fps: 60, loop: true });
    const posBufRef = player.positions;
    const nrmBufRef = player.normals;

    const mid = player.sampleAtFrame(3.5);
    expect(mid.frameA).toBe(3);
    expect(mid.frameB).toBe(4);
    expect(mid.alpha).toBeCloseTo(0.5, 6);
    expect(mid.positions).toBe(posBufRef);
    expect(mid.normals).toBe(nrmBufRef);

    const f3 = decoded.frames[3]!.positions;
    const f4 = decoded.frames[4]!.positions;
    for (let i = 0; i < f3.length; i += 1) {
      expect(mid.positions[i]!).toBeCloseTo((f3[i]! + f4[i]!) * 0.5, 4);
    }
    for (let i = 0; i < mid.normals.length; i += 3) {
      expect(Math.hypot(mid.normals[i]!, mid.normals[i + 1]!, mid.normals[i + 2]!)).toBeCloseTo(1, 5);
    }

    // Loop wraparound at frameCount - 0.5 interpolates between last frame and frame 0
    const wrap = player.sampleAtFrame(frameCount - 0.5);
    expect(wrap.frameA).toBe(frameCount - 1);
    expect(wrap.frameB).toBe(0);
    expect(wrap.alpha).toBeCloseTo(0.5, 6);

    // Non-looping player clamps at final frame
    const clampedPlayer = new MeshCachePlayer(decoded, { fps: 60, loop: false });
    const endSample = clampedPlayer.sampleAtTime(10);
    expect(endSample.frameA).toBe(frameCount - 1);
    expect(endSample.frameB).toBe(frameCount - 1);

    // Alembic Ogawa / HDF5 detection & CLI convertAbcToWebAbc helper
    const ogawaHeader = new Uint8Array([0x4f, 0x67, 0x61, 0x77, 0x61, 0, 0, 0]);
    const hdf5Header = new Uint8Array([0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(detectMeshCacheFormat(ogawaHeader)).toBe("abc-ogawa");
    expect(detectMeshCacheFormat(hdf5Header)).toBe("abc-hdf5");
    const conv = convertAbcToWebAbc(decoded, { fps: 60 });
    expect(conv.compressedBytes).toBeGreaterThan(52);
    expect(conv.compressionRatio).toBeLessThan(1.0);
  });

  /* ----------------------------------------------------------------------- */
  /* 5. Froxel Depth-Slice Round-Trip & World <-> Froxel UVZ                 */
  /* ----------------------------------------------------------------------- */
  it("preserves exact exponential-Z froxel depth-slice round-trip and worldToFroxelUvz inverse accuracy", () => {
    const near = 0.5;
    const far = 96.0;
    const depthSlices = FROXEL_DEFAULT_DEPTH;
    expect(FROXEL_DEFAULT_WIDTH).toBe(160);
    expect(FROXEL_DEFAULT_HEIGHT).toBe(90);
    expect(FROXEL_DEFAULT_DEPTH).toBe(64);

    // Exact slice -> depth -> slice round-trip & geometric spacing monotonicity
    let prevDepth = 0;
    let prevDz = 0;
    for (const slice of [0, 1, 8, 16, 32, 48, 63, 64]) {
      const depth = froxelSliceToDepth(slice, near, far, depthSlices);
      const recovered = depthToFroxelSlice(depth, near, far, depthSlices);
      expect(recovered).toBeCloseTo(slice, 9);
      if (slice === 0) expect(depth).toBeCloseTo(near, 9);
      if (slice === depthSlices) expect(depth).toBeCloseTo(far, 9);
      expect(depth).toBeGreaterThan(prevDepth);
      prevDepth = depth;
    }

    for (let s = 1; s < depthSlices; s += 1) {
      const dz = froxelSliceToDepth(s + 1, near, far, depthSlices) - froxelSliceToDepth(s, near, far, depthSlices);
      expect(dz).toBeGreaterThan(prevDz);
      prevDz = dz;
    }

    // World -> Froxel UVZ -> World round-trip with realistic perspective camera
    const camera: FroxelCameraMatrices = {
      viewMatrix: makeLookAtViewMatrix([2, 3, 12], [0, 1, 0], [0, 1, 0]),
      projectionMatrix: makePerspectiveMatrix(Math.PI / 3, 16 / 9, near, far),
      near,
      far,
      depthSlices
    };

    const testPoints: Array<readonly [number, number, number]> = [
      [0, 1, 0],
      [-2.5, 2.0, -4.0],
      [3.2, 0.4, 4.5],
      [1.0, 2.5, -18.0]
    ];

    for (const p of testPoints) {
      const uvz = worldToFroxelUvz(p, camera);
      expect(uvz.inFrustum).toBe(true);
      expect(uvz.u).toBeGreaterThanOrEqual(0);
      expect(uvz.u).toBeLessThanOrEqual(1);
      expect(uvz.v).toBeGreaterThanOrEqual(0);
      expect(uvz.v).toBeLessThanOrEqual(1);
      expect(uvz.z).toBeGreaterThanOrEqual(0);
      expect(uvz.z).toBeLessThanOrEqual(1);

      const roundTrip = froxelUvzToWorld([uvz.u, uvz.v, uvz.z], camera);
      expect(roundTrip[0]).toBeCloseTo(p[0], 4);
      expect(roundTrip[1]).toBeCloseTo(p[1], 4);
      expect(roundTrip[2]).toBeCloseTo(p[2], 4);
    }

    // Point behind camera is out of frustum
    const behind = worldToFroxelUvz([2, 3, 25], camera);
    expect(behind.inFrustum).toBe(false);

    // Deterministic Halton temporal jitter
    const j0 = computeFroxelTemporalJitter(0, 1.0);
    const j1 = computeFroxelTemporalJitter(1, 1.0);
    expect(j0).not.toEqual(j1);
    for (const c of [...j0, ...j1]) {
      expect(c).toBeGreaterThan(0);
      expect(c).toBeLessThan(1);
    }
    expect(computeFroxelTemporalJitter(5, 0)).toEqual([0.5, 0.5, 0.5]);
  });

  it("evaluates box, ellipsoid, and cone fog volumes, spotlight packing, and Beer-Lambert accumulation", () => {
    const sys = new FroxelFogVolumeSystem({ width: 160, height: 90, depth: 64, near: 0.5, far: 64 });
    const boxVol = sys.addVolume({
      shape: "box",
      position: [0, 2, -10],
      size: [6, 4, 6],
      density: 0.25,
      anisotropy: 0.6,
      color: [0.8, 0.85, 0.92],
      noiseSpeed: 0.2,
      noiseStrength: 0
    });
    const ellipVol = sys.addVolume({
      shape: "ellipsoid",
      position: [0, 2, -20],
      size: [8, 4, 8],
      density: 0.2,
      noiseStrength: 0
    });
    const coneVol = sys.addVolume({
      shape: "cone",
      position: [0, 5, -14],
      size: [6, 8, 6],
      direction: [0, -1, 0],
      density: 0.3,
      noiseStrength: 0
    });
    sys.addSpotLight({
      position: [0, 9, -14],
      direction: [0, -1, 0],
      intensity: 12,
      range: 20,
      innerConeRad: 0.25,
      outerConeRad: 0.55
    });

    expect(evaluateFroxelVolumeDensity([0, 2, -10], boxVol)).toBeCloseTo(0.25, 4);
    expect(evaluateFroxelVolumeDensity([20, 2, -10], boxVol)).toBe(0);
    expect(evaluateFroxelVolumeDensity([0, 2, -20], ellipVol)).toBeCloseTo(0.2, 4);
    expect(evaluateFroxelVolumeDensity([0, 5, -14], coneVol)).toBeGreaterThan(0.25);
    expect(evaluateFroxelVolumeDensity([12, 5, -14], coneVol)).toBe(0);

    // Analytical ray-cone intersection
    const coneHit = rayConeSegment([0, 5, 0], [0, 0, -1], [0, 9, -14], [0, -1, 0], 8, 3);
    expect(coneHit).not.toBeNull();
    expect(coneHit![1] - coneHit![0]).toBeGreaterThan(2.5);

    // Zero steady-frame allocations when packing GPU buffers
    const pack1 = sys.packGpuBuffers();
    const pack2 = sys.packGpuBuffers();
    expect(pack1.volumes).toBe(pack2.volumes);
    expect(pack1.spotLights).toBe(pack2.spotLights);
    expect(pack1.volumeCount).toBe(3);
    expect(pack1.spotLightCount).toBe(1);

    // Interop with legacy PRD-07 VolumetricFogPass / FogVolumes
    const prd07 = sys.toPrd07FogVolumes();
    expect(prd07.length).toBe(3);
    expect(toPrd07FogVolume(boxVol).shape).toBe("box");
    const gridSpec = toVolumetricFogPassGridSpec(sys.config);
    expect(gridSpec.tileWidth).toBe(160);
    expect(gridSpec.tileHeight).toBe(90);
    expect(gridSpec.slices).toBe(64);

    // CPU reference ray accumulation produces physically bounded transmittance & positive inscatter
    const acc = sys.accumulateRay([0, 2, 0], [0, 0, -1], 40);
    expect(acc.opticalDepth).toBeGreaterThan(1.0);
    expect(acc.transmittance).toBeGreaterThan(0);
    expect(acc.transmittance).toBeLessThan(1);
    expect(acc.transmittance).toBeCloseTo(Math.exp(-acc.opticalDepth), 6);
    expect(acc.inscatter[0]).toBeGreaterThan(0);

    // Direct standalone pack helpers
    expect(packFroxelFogVolumeBuffer([boxVol]).length).toBe(32 * 16);
    expect(packFroxelSpotLightBuffer(sys.getSpotLights()).length).toBe(16 * 12);
  });

  /* ----------------------------------------------------------------------- */
  /* 6. Henyey-Greenstein Phase Normalization & Symmetry                     */
  /* ----------------------------------------------------------------------- */
  it("satisfies Henyey-Greenstein spherical normalization, isotropy, and forward/back symmetry", () => {
    const iso = 1 / (4 * Math.PI);
    for (const mu of [-1, -0.5, 0, 0.5, 1]) {
      expect(henyeyGreensteinPhase(mu, 0)).toBeCloseTo(iso, 9);
    }

    // Spherical integration: 2*pi * integral_{-1}^{1} P(mu, g) dmu == 1
    const N = 2000;
    const dMu = 2 / N;
    for (const g of [-0.85, -0.4, 0, 0.4, 0.85]) {
      let integral = 0;
      for (let i = 0; i < N; i += 1) {
        const mu = -1 + (i + 0.5) * dMu;
        integral += henyeyGreensteinPhase(mu, g) * dMu;
      }
      expect(2 * Math.PI * integral).toBeCloseTo(1, 3);
    }

    // Exact symmetry: P(mu, -g) === P(-mu, g)
    for (const g of [0.25, 0.6, 0.85]) {
      for (const mu of [-0.9, -0.3, 0.2, 0.75, 1.0]) {
        expect(henyeyGreensteinPhase(mu, -g)).toBeCloseTo(henyeyGreensteinPhase(-mu, g), 10);
      }
      // Forward scattering peaks at mu = +1
      expect(henyeyGreensteinPhase(1, g)).toBeGreaterThan(henyeyGreensteinPhase(0, g));
      expect(henyeyGreensteinPhase(0, g)).toBeGreaterThan(henyeyGreensteinPhase(-1, g));
      // Backward scattering peaks at mu = -1
      expect(henyeyGreensteinPhase(-1, -g)).toBeGreaterThan(henyeyGreensteinPhase(0, -g));
      expect(henyeyGreensteinPhase(0, -g)).toBeGreaterThan(henyeyGreensteinPhase(1, -g));
    }
  });

  /* ----------------------------------------------------------------------- */
  /* 7. Dual WGSL + GLSL ES 3.00 Shader Validity                             */
  /* ----------------------------------------------------------------------- */
  it("validates all OpenVDB and Froxel Fog dual GLSL ES 3.00 (glslangValidator) and WGSL shaders", () => {
    // OpenVDB dual raymarcher
    validateGlslStage(OPENVDB_RAYMARCH_GLSL.vertex, "vert", "openvdb-raymarch");
    validateGlslStage(OPENVDB_RAYMARCH_GLSL.fragment, "frag", "openvdb-raymarch");
    assertValidWgsl(OPENVDB_RAYMARCH_WGSL.vertex, "material-vertex", "openvdb-raymarch.vs.wgsl");
    assertValidWgsl(OPENVDB_RAYMARCH_WGSL.fragment, "material-fragment", "openvdb-raymarch.fs.wgsl");
    expect(OPENVDB_RAYMARCH_WGSL.fragment).toContain("vdbBlackbodyLinear");
    expect(OPENVDB_RAYMARCH_GLSL.fragment).toContain("vdbBlackbodyLinear");

    // Verify all 4 medium presets construct clean shader specs
    for (const medium of Object.keys(VDB_MEDIUM_PRESETS) as Array<keyof typeof VDB_MEDIUM_PRESETS>) {
      const spec = createOpenVdbShaderSpec({ medium });
      expect(spec.medium).toBe(medium);
      expect(spec.uniforms.vdbMediumA?.type).toBe("vec4");
    }

    // Froxel 3-pass WebGPU compute + fullscreen apply WGSL shaders
    assertValidWgsl(FROXEL_INJECT_WGSL, "compute", "froxel-inject.wgsl");
    expect(FROXEL_INJECT_WGSL).toContain("henyeyGreensteinPhase");
    expect(FROXEL_INJECT_WGSL).toContain("froxelSliceToDepth");
    expect(FROXEL_INJECT_WGSL).toContain("textureSampleCompareLevel");

    assertValidWgsl(FROXEL_ACCUMULATE_WGSL, "compute", "froxel-accumulate.wgsl");
    expect(FROXEL_ACCUMULATE_WGSL).toContain("cs_accumulate");

    assertValidWgsl(FROXEL_APPLY_WGSL, "fullscreen-post", "froxel-apply.wgsl");
    expect(FROXEL_APPLY_WGSL).toContain("linearizeDepth");

    // WebGL2 GLSL ES 3.00 analytical Fresnel fallback + portable WGSL twin
    validateGlslStage(FROXEL_FALLBACK_GLSL.vertex, "vert", "froxel-fallback");
    validateGlslStage(FROXEL_FALLBACK_GLSL.fragment, "frag", "froxel-fallback");
    assertValidWgsl(FROXEL_FALLBACK_WGSL.vertex, "material-vertex", "froxel-fallback.vs.wgsl");
    assertValidWgsl(FROXEL_FALLBACK_WGSL.fragment, "material-fragment", "froxel-fallback.fs.wgsl");

    const fbSpec = createFroxelFallbackShaderSpec({
      shape: "cone",
      position: [0, 4, 0],
      size: [4, 6, 4],
      density: 0.22
    });
    expect(fbSpec.uniforms.fogVolParamsA?.value[0]).toBe(2); // cone code = 2
  });

  /* ----------------------------------------------------------------------- */
  /* 8. Comprehensive RangeError Validation Guards                           */
  /* ----------------------------------------------------------------------- */
  it("enforces strict RangeError guards on invalid VDB, mesh cache, blackbody, phase, and froxel inputs", () => {
    // Blackbody
    expect(() => evaluateBlackbodyRgb(-1)).toThrow(RangeError);
    expect(() => evaluateBlackbodyRgb(Number.NaN)).toThrow(RangeError);
    expect(() => buildBlackbodyLut(1)).toThrow(RangeError);
    expect(() => buildBlackbodyLut(64, 5000, 3000)).toThrow(RangeError);

    // SparseVdbGrid & .wvdb / .vdb
    expect(() => new SparseVdbGrid({ voxelSize: 0 })).toThrow(RangeError);
    expect(() => new SparseVdbGrid({ voxelSize: -0.5 })).toThrow(RangeError);
    expect(() => new SparseVdbGrid({ kind: "invalid" as unknown as "density" })).toThrow(RangeError);
    const g = new SparseVdbGrid();
    expect(() => g.setVoxel(1.5, 0, 0, 1)).toThrow(RangeError);
    expect(() => g.setVoxel(0, 0, 0, Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => decodeWvdbBuffer(new Uint8Array(8))).toThrow(RangeError);
    expect(() => decodeWvdbBuffer(new Uint8Array(64))).toThrow(RangeError);
    expect(() => parseOpenVdbHeader(new Uint8Array(64))).toThrow(RangeError);
    expect(() => convertVdbToWvdb(new Uint8Array(32))).toThrow(RangeError);
    expect(() => createOpenVdbShaderSpec({ medium: "lava" as unknown as "fireball" })).toThrow(RangeError);
    expect(() => createOpenVdbShaderSpec({ blackbodyScale: -1 })).toThrow(RangeError);

    // .webabc MeshCache
    expect(() =>
      encodeWebAbcBuffer({
        fps: 0,
        vertexCount: 3,
        indices: new Uint32Array([0, 1, 2]),
        frames: [{ positions: new Float32Array(9) }]
      })
    ).toThrow(RangeError);
    expect(() =>
      encodeWebAbcBuffer({
        fps: 60,
        vertexCount: 3,
        indices: new Uint32Array([0, 1, 9]),
        frames: [{ positions: new Float32Array(9) }]
      })
    ).toThrow(RangeError);
    expect(() =>
      encodeWebAbcBuffer({
        fps: 60,
        vertexCount: 3,
        indices: new Uint32Array([0, 1, 2]),
        frames: [{ positions: new Float32Array([0, Number.NaN, 0, 1, 0, 0, 0, 1, 0]) }]
      })
    ).toThrow(RangeError);
    expect(() => decodeWebAbcBuffer(new Uint8Array(12))).toThrow(RangeError);
    expect(() => decodeWebAbcBuffer(new Uint8Array(64))).toThrow(RangeError);

    // Froxel math & Henyey-Greenstein
    expect(() => froxelSliceToDepth(-1, 0.5, 64, 64)).toThrow(RangeError);
    expect(() => froxelSliceToDepth(65, 0.5, 64, 64)).toThrow(RangeError);
    expect(() => froxelSliceToDepth(4, 10, 5, 64)).toThrow(RangeError);
    expect(() => depthToFroxelSlice(0, 0.5, 64, 64)).toThrow(RangeError);
    expect(() => henyeyGreensteinPhase(0.5, 1.0)).toThrow(RangeError);
    expect(() => henyeyGreensteinPhase(0.5, -1.0)).toThrow(RangeError);
    expect(() => henyeyGreensteinPhase(1.5, 0.3)).toThrow(RangeError);
    expect(() => henyeyGreensteinPhase(Number.NaN, 0.3)).toThrow(RangeError);

    // Froxel grid config & localized volumes
    expect(() => createFroxelGridConfig({ width: 4 })).toThrow(RangeError);
    expect(() => createFroxelGridConfig({ near: 10, far: 10 })).toThrow(RangeError);
    expect(() => createFroxelGridConfig({ temporalBlend: 1.0 })).toThrow(RangeError);
    expect(() =>
      normalizeFroxelFogVolume({
        shape: "pyramid" as unknown as "box",
        position: [0, 0, 0],
        size: [2, 2, 2]
      })
    ).toThrow(RangeError);
    expect(() =>
      normalizeFroxelFogVolume({
        shape: "box",
        position: [0, 0, 0],
        size: [2, 0, 2]
      })
    ).toThrow(RangeError);
    expect(() =>
      normalizeFroxelFogVolume({
        shape: "ellipsoid",
        position: [0, 0, 0],
        size: [2, 2, 2],
        density: -0.1
      })
    ).toThrow(RangeError);
    expect(() =>
      normalizeFroxelFogVolume({
        shape: "cone",
        position: [0, 0, 0],
        size: [2, 4, 2],
        anisotropy: 1.0
      })
    ).toThrow(RangeError);
  });
});
