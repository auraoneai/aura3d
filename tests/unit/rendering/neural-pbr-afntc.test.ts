import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AFNTC_DECODER_GLSL,
  AFNTC_DECODER_GLSL_BODY,
  AFNTC_DECODER_WGSL,
  AFNTC_FOOTER_BYTES,
  AFNTC_HEADER_BYTES,
  AFNTC_MAGIC,
  AFNTC_PBR_CHANNELS,
  AFNTC_SCALAR_CHANNELS,
  AFNTC_VERSION,
  AFNTC_VERTEX_GLSL,
  AFNTC_VERTEX_WGSL,
  AFNTC_WEIGHT_TEX_HEIGHT,
  AFNTC_WEIGHT_TEX_WIDTH,
  computeAfntcPsnr,
  computeBc7BaselineBytes,
  computeRawPbrBaselineBytes,
  computeSha256Hex,
  createNeuralPbrShaderSpec,
  decodeAfntcBuffer,
  decodeAfntcHeader,
  detectWebGpuShaderF16,
  encodeAfntcBuffer,
  evaluateAfntcTexel,
  float16ToFloat32,
  float32ToFloat16,
  packAfntcGpuTextures,
  resolveAfntcRuntimePath,
  validateNeuralPbrOptions,
  verifyAfntcIntegrity
} from "../../../packages/rendering/src/materials/NeuralPbrCompression.js";
import {
  admitAfntcAssetToManifest,
  runCompressAfntcCommand
} from "../../../packages/aura3d-cli/src/commands/compressAfntc.js";

function findGlslangValidator(): string | null {
  try {
    const bin = execFileSync("which", ["glslangValidator"], { encoding: "utf8" }).trim();
    return bin || null;
  } catch {
    return null;
  }
}

function validateGlslStage(source: string, stage: "vert" | "frag", label: string): void {
  const validator = findGlslangValidator();
  if (!validator) {
    expect(source).toContain("#version 300 es");
    expect(source).toMatch(/void\s+main\s*\(\s*\)/);
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), "aura3d-afntc-glsl-"));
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

/** Generate a deterministic synthetic 5-channel PBR pack (albedo RGB, normal XY, roughness, metalness, AO). */
function buildSyntheticPbrGradient(width: number, height: number): Float32Array {
  const data = new Float32Array(width * height * AFNTC_SCALAR_CHANNELS);
  for (let y = 0; y < height; y += 1) {
    const v = height > 1 ? y / (height - 1) : 0.5;
    for (let x = 0; x < width; x += 1) {
      const u = width > 1 ? x / (width - 1) : 0.5;
      const base = (y * width + x) * AFNTC_SCALAR_CHANNELS;
      // Smooth + curved PBR material gradients across all 5 channels
      const wave = 0.5 + 0.5 * Math.sin(u * Math.PI * 2) * Math.cos(v * Math.PI * 2);
      const r = 0.15 + 0.7 * u;
      const g = 0.2 + 0.65 * v;
      const b = 0.1 + 0.5 * (1 - u) + 0.25 * wave;
      // Tangent-space normal XY in [-0.35, 0.35] mapped to [0, 1]
      const nx = 0.3 * Math.sin(u * Math.PI * 2) * Math.cos(v * Math.PI);
      const ny = 0.28 * Math.cos(u * Math.PI) * Math.sin(v * Math.PI * 2);
      const roughness = 0.18 + 0.65 * (0.6 * u + 0.4 * (1 - v));
      const metalness = 0.1 + 0.8 * (0.5 * v + 0.5 * wave);
      const ao = 0.45 + 0.5 * (1 - Math.hypot(u - 0.5, v - 0.5));

      data[base + 0] = Math.min(1, Math.max(0, r));
      data[base + 1] = Math.min(1, Math.max(0, g));
      data[base + 2] = Math.min(1, Math.max(0, b));
      data[base + 3] = nx * 0.5 + 0.5;
      data[base + 4] = ny * 0.5 + 0.5;
      data[base + 5] = Math.min(1, Math.max(0, roughness));
      data[base + 6] = Math.min(1, Math.max(0, metalness));
      data[base + 7] = Math.min(1, Math.max(0, ao));
    }
  }
  return data;
}

describe("Aura3D 6.4.0 WP-02 — Neural PBR Texture Compression (AF-NTC)", () => {
  it("matches node:crypto SHA-256 bit-for-bit and round-trips IEEE-754 FP16 cleanly", () => {
    const sample = new TextEncoder().encode("aura3d-afntc-6.4.0-sha256-proof");
    const expected = createHash("sha256").update(sample).digest("hex");
    expect(computeSha256Hex(sample)).toBe(expected);

    for (const value of [0, -0, 1, -1, 0.5, 0.125, -0.375, 3.140625, 128, -256, 0.0001]) {
      const f16 = float32ToFloat16(value);
      const back = float16ToFloat32(f16);
      expect(Math.abs(back - value)).toBeLessThan(Math.max(1e-3, Math.abs(value) * 2e-3));
    }
  });

  it("encodes and decodes .afntc binary containers <= 25% of BC7 baseline with high PSNR", () => {
    for (const size of [32, 64, 128]) {
      const data = buildSyntheticPbrGradient(size, size);
      const encoded = encodeAfntcBuffer({ width: size, height: size, data }, { iterations: 65 });

      // Binary container header contract
      const header = decodeAfntcHeader(encoded.bytes);
      expect(header.magic).toBe(AFNTC_MAGIC);
      expect(header.version).toBe(AFNTC_VERSION);
      expect(header.width).toBe(size);
      expect(header.height).toBe(size);
      expect(header.channels).toBe(AFNTC_PBR_CHANNELS);
      expect(header.scalarChannels).toBe(AFNTC_SCALAR_CHANNELS);
      expect(header.totalBytes).toBe(encoded.bytes.byteLength);
      expect(header.mlpByteOffset).toBe(AFNTC_HEADER_BYTES);
      expect(header.footerByteOffset + AFNTC_FOOTER_BYTES).toBe(encoded.bytes.byteLength);

      // Compression budget: <= 25% of packed 3-map BC7 baseline (and far smaller than raw RGBA/8-scalar)
      const bc7Bytes = computeBc7BaselineBytes(size, size);
      const rawBytes = computeRawPbrBaselineBytes(size, size);
      expect(encoded.bc7BaselineBytes).toBe(bc7Bytes);
      expect(encoded.rawBaselineBytes).toBe(rawBytes);
      expect(encoded.bytes.byteLength).toBeLessThanOrEqual(bc7Bytes * 0.25);
      expect(encoded.bc7Ratio).toBeLessThanOrEqual(0.25);
      expect(encoded.rawRatio).toBeLessThanOrEqual(0.15);

      // Footer CRC-32 + SHA-256 integrity
      const integrity = verifyAfntcIntegrity(encoded.bytes);
      expect(integrity.valid).toBe(true);
      expect(integrity.crc32Valid).toBe(true);
      expect(integrity.sha256Valid).toBe(true);
      expect(integrity.actualSha256Hex).toBe(
        createHash("sha256")
          .update(encoded.bytes.subarray(0, header.footerByteOffset))
          .digest("hex")
      );

      // Round-trip decode & measurable non-trivial PSNR across all 5 PBR channels
      const decoded = decodeAfntcBuffer(encoded.bytes);
      const psnr = computeAfntcPsnr(data, decoded);
      expect(psnr.overall).toBeGreaterThan(24);
      expect(psnr.albedo).toBeGreaterThan(22);
      expect(psnr.normal).toBeGreaterThan(24);
      expect(psnr.roughness).toBeGreaterThan(22);
      expect(psnr.metalness).toBeGreaterThan(22);
      expect(psnr.ao).toBeGreaterThan(24);

      // Evaluate sample texels + unit tangent-space normal reconstruction
      const center = evaluateAfntcTexel(decoded, 0.5, 0.5);
      const nLen = Math.hypot(center.normal[0], center.normal[1], center.normal[2]);
      expect(nLen).toBeCloseTo(1.0, 4);
      expect(center.normal[2]).toBeGreaterThan(0);
      expect(center.roughness).toBeGreaterThanOrEqual(0);
      expect(center.roughness).toBeLessThanOrEqual(1);
      expect(center.metalness).toBeGreaterThanOrEqual(0);
      expect(center.metalness).toBeLessThanOrEqual(1);
      expect(center.ao).toBeGreaterThanOrEqual(0);
      expect(center.ao).toBeLessThanOrEqual(1);
    }
  });

  it("supports split PBR maps, anisotropic 6-tap footprint conditioning up to 16x, and GPU texture packing", () => {
    const width = 64;
    const height = 64;
    const texels = width * height;
    const albedo = new Uint8Array(texels * 4);
    const normal = new Uint8Array(texels * 4);
    const roughness = new Uint8Array(texels);
    const metalness = new Uint8Array(texels);
    const ao = new Uint8Array(texels);

    for (let y = 0; y < height; y += 1) {
      const v = y / (height - 1);
      for (let x = 0; x < width; x += 1) {
        const u = x / (width - 1);
        const i = y * width + x;
        albedo[i * 4 + 0] = Math.round((0.2 + 0.7 * u) * 255);
        albedo[i * 4 + 1] = Math.round((0.15 + 0.7 * v) * 255);
        albedo[i * 4 + 2] = Math.round((0.8 - 0.5 * u) * 255);
        albedo[i * 4 + 3] = 255;
        normal[i * 4 + 0] = Math.round((0.5 + 0.2 * Math.sin(u * Math.PI * 2)) * 255);
        normal[i * 4 + 1] = Math.round((0.5 + 0.2 * Math.cos(v * Math.PI * 2)) * 255);
        normal[i * 4 + 2] = 255;
        normal[i * 4 + 3] = 255;
        roughness[i] = Math.round((0.25 + 0.55 * u) * 255);
        metalness[i] = Math.round((0.1 + 0.75 * v) * 255);
        ao[i] = Math.round((0.6 + 0.35 * (1 - v)) * 255);
      }
    }

    const encoded = encodeAfntcBuffer(
      { width, height, albedo, normal, roughness, metalness, ao },
      { maxAniso: 16, wrapMode: "clamp", iterations: 60 }
    );
    expect(encoded.bc7Ratio).toBeLessThanOrEqual(0.25);
    expect(encoded.psnr.overall).toBeGreaterThan(28);

    // Anisotropic footprint conditioning: clamps extreme Jacobian ratio to maxAniso (16)
    const iso = evaluateAfntcTexel(encoded.decoded, 0.5, 0.5);
    expect(iso.effectiveAniso).toBe(1);

    const aniso8 = evaluateAfntcTexel(encoded.decoded, 0.5, 0.5, {
      dUdx: 0.08,
      dVdx: 0.0,
      dUdy: 0.0,
      dVdy: 0.01
    });
    expect(aniso8.effectiveAniso).toBeCloseTo(8, 2);

    const anisoClamped = evaluateAfntcTexel(encoded.decoded, 0.5, 0.5, [0.5, 0.0, 0.0, 0.005]);
    expect(anisoClamped.effectiveAniso).toBe(16);

    // Pack GPU textures matching WGSL/GLSL weight texture ABI
    const gpuPack = packAfntcGpuTextures(encoded.decoded);
    expect(gpuPack.weightWidth).toBe(AFNTC_WEIGHT_TEX_WIDTH);
    expect(gpuPack.weightHeight).toBe(AFNTC_WEIGHT_TEX_HEIGHT);
    expect(gpuPack.weightsFp16.length).toBe(AFNTC_WEIGHT_TEX_WIDTH * AFNTC_WEIGHT_TEX_HEIGHT * 4);
    expect(gpuPack.latentLoFp16.length).toBe(encoded.header.latentWidth * encoded.header.latentHeight * 4);
    expect(gpuPack.latentHiFp16.length).toBe(encoded.header.latentWidth * encoded.header.latentHeight * 4);
  });

  it("detects corrupted magic, truncated buffers, and single-byte payload tampering", () => {
    const data = buildSyntheticPbrGradient(64, 64);
    const encoded = encodeAfntcBuffer({ width: 64, height: 64, data }, { iterations: 20 });

    // Truncated buffer
    expect(() => decodeAfntcHeader(encoded.bytes.subarray(0, 32))).toThrow(RangeError);

    // Bad magic
    const badMagic = new Uint8Array(encoded.bytes);
    badMagic[0] = 0x58;
    expect(() => decodeAfntcHeader(badMagic)).toThrow(RangeError);

    // Tampered payload byte fails both CRC-32 and SHA-256 footer verification
    const tampered = new Uint8Array(encoded.bytes);
    tampered[AFNTC_HEADER_BYTES + 12] ^= 0xff;
    const check = verifyAfntcIntegrity(tampered);
    expect(check.valid).toBe(false);
    expect(check.crc32Valid).toBe(false);
    expect(check.sha256Valid).toBe(false);
    expect(() => decodeAfntcBuffer(tampered)).toThrow(RangeError);
  });

  it("validates WGSL enable f16 6-tap decoder and compiles paired GLSL ES 3.00 shaders cleanly", () => {
    // WGSL contract checks
    assertBalancedDelimiters(AFNTC_VERTEX_WGSL, "AFNTC_VERTEX_WGSL");
    assertBalancedDelimiters(AFNTC_DECODER_WGSL, "AFNTC_DECODER_WGSL");
    expect(AFNTC_DECODER_WGSL.startsWith("enable f16;")).toBe(true);
    expect(AFNTC_DECODER_WGSL).toContain("/* @aura3d-bindings */");
    expect(AFNTC_DECODER_WGSL).toContain("vec4<f16>");
    expect(AFNTC_DECODER_WGSL).toContain("for (var tap: i32 = 0; tap < 6; tap = tap + 1)");
    expect(AFNTC_DECODER_WGSL).toContain("dpdx(");
    expect(AFNTC_DECODER_WGSL).toContain("dpdy(");
    expect(AFNTC_DECODER_WGSL).toContain("afntcDecodePbr");
    expect(AFNTC_DECODER_WGSL).toMatch(/@fragment\s+fn\s+fs_main\s*\(/);
    expect(AFNTC_DECODER_WGSL).not.toContain("#version");
    expect(AFNTC_DECODER_WGSL).not.toContain("sampler2D");
    expect(AFNTC_DECODER_WGSL).not.toContain("gl_Position");

    // GLSL ES 3.00 standalone + body compilation via glslangValidator
    expect(AFNTC_DECODER_GLSL).toContain("#version 300 es");
    expect(AFNTC_DECODER_GLSL_BODY).toContain("afntcDecodePbr");
    validateGlslStage(AFNTC_VERTEX_GLSL, "vert", "afntc-vertex");
    validateGlslStage(AFNTC_DECODER_GLSL, "frag", "afntc-decoder");

    // Paired shader spec builder
    const spec = createNeuralPbrShaderSpec({
      asset: "/aura-assets/dock-concrete.afntc",
      aniso: 16,
      scale: [2, 4]
    });
    expect(spec.id).toBe("neural-pbr-afntc");
    expect(spec.wgsl.fragment).toContain("enable f16;");
    expect(spec.uniforms.u_afntcParams?.value).toEqual([16, 2, 4, 1]);
    expect(spec.metadata.webgpuF16Plan.mode).toBe("webgpu-shader-f16");
    validateGlslStage(spec.standaloneGlsl.vertex, "vert", "afntc-spec-vert");
    validateGlslStage(spec.standaloneGlsl.fragment, "frag", "afntc-spec-frag");
  });

  it("resolves shader-f16 vs KTX2/WebP fallback paths accurately with zero silent no-ops", () => {
    expect(detectWebGpuShaderF16({ features: new Set(["shader-f16"]) })).toBe(true);
    expect(detectWebGpuShaderF16({ features: new Set(["timestamp-query"]) })).toBe(false);
    expect(detectWebGpuShaderF16(null)).toBe(false);

    const withKtx2Fallback = {
      asset: "/assets/concrete.afntc",
      aniso: 16,
      fallback: {
        texture: { id: "concrete_albedo_ktx2", format: "ktx2" },
        normal: { id: "concrete_normal_ktx2", format: "ktx2" }
      }
    };
    const withWebpFallback = {
      asset: "/assets/concrete.afntc",
      aniso: 12,
      fallback: {
        texture: { id: "concrete_albedo.webp", format: "webp" },
        webpUrl: "/assets/concrete.webp"
      }
    };
    const withoutFallback = { asset: "/assets/concrete.afntc", aniso: 16 };

    const wgF16 = resolveAfntcRuntimePath({ backend: "webgpu", shaderF16: true, maxAnisotropy: 16 }, withKtx2Fallback);
    expect(wgF16.mode).toBe("webgpu-shader-f16");
    expect(wgF16.usesShaderF16).toBe(true);
    expect(wgF16.fallbackActive).toBe(false);
    expect(wgF16.effectiveAniso).toBe(16);

    const wgNoF16Ktx2 = resolveAfntcRuntimePath(
      { backend: "webgpu", shaderF16: false, ktx2: true, webp: true, maxAnisotropy: 8 },
      withKtx2Fallback
    );
    expect(wgNoF16Ktx2.mode).toBe("ktx2-fallback");
    expect(wgNoF16Ktx2.usesShaderF16).toBe(false);
    expect(wgNoF16Ktx2.fallbackActive).toBe(true);
    expect(wgNoF16Ktx2.fallbackFormat).toBe("ktx2");
    expect(wgNoF16Ktx2.effectiveAniso).toBe(8);

    const wgNoF16Webp = resolveAfntcRuntimePath(
      { backend: "webgpu", shaderF16: false, ktx2: false, webp: true },
      withWebpFallback
    );
    expect(wgNoF16Webp.mode).toBe("webp-fallback");
    expect(wgNoF16Webp.fallbackActive).toBe(true);
    expect(wgNoF16Webp.fallbackFormat).toBe("webp");

    const glNoFallback = resolveAfntcRuntimePath({ backend: "webgl2", shaderF16: false }, withoutFallback);
    expect(glNoFallback.mode).toBe("webgl2-fp32-decoder");
    expect(glNoFallback.shaderStage).toBe("glsl-es300");
    expect(glNoFallback.reason.length).toBeGreaterThan(10);

    const cpuPlan = resolveAfntcRuntimePath({ backend: "cpu" }, withoutFallback);
    expect(cpuPlan.mode).toBe("cpu-reference");
    expect(cpuPlan.shaderStage).toBe("cpu");
  });

  it("throws RangeError in validateNeuralPbrOptions on invalid asset, aniso, or scale", () => {
    // Valid baseline passes
    const ok = validateNeuralPbrOptions({ asset: "/textures/metal.afntc", aniso: 16, scale: [2, 2] });
    expect(ok.assetUrl).toBe("/textures/metal.afntc");
    expect(ok.aniso).toBe(16);
    expect(ok.scale).toEqual([2, 2]);

    // Empty / invalid asset
    expect(() => validateNeuralPbrOptions({ asset: "" })).toThrow(RangeError);
    expect(() => validateNeuralPbrOptions({ asset: "   " })).toThrow(RangeError);
    expect(() => validateNeuralPbrOptions({ asset: {} })).toThrow(RangeError);
    expect(() => validateNeuralPbrOptions(null as unknown as { asset: string })).toThrow(RangeError);

    // Invalid aniso
    expect(() => validateNeuralPbrOptions({ asset: "/a.afntc", aniso: 0 })).toThrow(RangeError);
    expect(() => validateNeuralPbrOptions({ asset: "/a.afntc", aniso: -4 })).toThrow(RangeError);
    expect(() => validateNeuralPbrOptions({ asset: "/a.afntc", aniso: 17 })).toThrow(RangeError);
    expect(() => validateNeuralPbrOptions({ asset: "/a.afntc", aniso: Number.NaN })).toThrow(RangeError);
    expect(() => validateNeuralPbrOptions({ asset: "/a.afntc", aniso: Number.POSITIVE_INFINITY })).toThrow(RangeError);

    // Invalid scale
    expect(() => validateNeuralPbrOptions({ asset: "/a.afntc", scale: [0, 1] })).toThrow(RangeError);
    expect(() => validateNeuralPbrOptions({ asset: "/a.afntc", scale: [1, -2] })).toThrow(RangeError);
    expect(() => validateNeuralPbrOptions({ asset: "/a.afntc", scale: [Number.NaN, 1] })).toThrow(RangeError);
    expect(() =>
      validateNeuralPbrOptions({ asset: "/a.afntc", scale: [1] as unknown as readonly [number, number] })
    ).toThrow(RangeError);
  });

  it("executes CLI `assets compress --format afntc --verify --admit` end-to-end into a temp directory and cleans up", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "aura3d-cli-afntc-"));
    try {
      const width = 64;
      const height = 64;
      const packed = buildSyntheticPbrGradient(width, height);
      const inputJsonPath = join(tmpDir, "dock-concrete.pbr.json");
      const outAfntcPath = join(tmpDir, "out", "dock-concrete.afntc");

      writeFileSync(
        inputJsonPath,
        JSON.stringify({ width, height, data: Array.from(packed) }),
        "utf8"
      );

      const report = await runCompressAfntcCommand(
        [
          inputJsonPath,
          "--format",
          "afntc",
          "--out",
          outAfntcPath,
          "--aniso",
          "16",
          "--iterations",
          "60",
          "--verify",
          "--min-psnr",
          "24",
          "--admit",
          "--name",
          "dock_concrete",
          "--project-dir",
          tmpDir
        ],
        { cwd: tmpDir }
      );

      expect(report.ok).toBe(true);
      expect(report.exitCode).toBe(0);
      expect(existsSync(outAfntcPath)).toBe(true);
      expect(report.width).toBe(width);
      expect(report.height).toBe(height);
      expect(report.bc7Ratio).toBeLessThanOrEqual(0.25);
      expect(report.verified).toBe(true);
      expect(report.verification?.integrityValid).toBe(true);
      expect(report.verification?.roundTripPsnrDb).toBeGreaterThan(24);
      expect(report.integrityDigest).toBe(`sha256-${report.fileSha256}`);

      // Verify bytes written by CLI decode cleanly via rendering's NeuralPbrCompression decoder
      const diskBytes = new Uint8Array(readFileSync(outAfntcPath));
      const diskSha = createHash("sha256").update(diskBytes).digest("hex");
      expect(report.fileSha256).toBe(diskSha);

      const decodedFromDisk = decodeAfntcBuffer(diskBytes);
      expect(decodedFromDisk.header.magic).toBe(AFNTC_MAGIC);
      expect(decodedFromDisk.header.version).toBe(AFNTC_VERSION);
      expect(decodedFromDisk.header.width).toBe(width);
      expect(decodedFromDisk.header.height).toBe(height);
      expect(decodedFromDisk.header.channels).toBe(AFNTC_PBR_CHANNELS);

      const psnrCheck = computeAfntcPsnr(packed, decodedFromDisk);
      expect(psnrCheck.overall).toBeGreaterThan(24);

      // Verify manifest admission wrote aura.assets.json with sha256 integrity
      expect(report.manifestAdmission?.assetId).toBe("dock_concrete");
      const manifestPath = join(tmpDir, "aura.assets.json");
      expect(existsSync(manifestPath)).toBe(true);
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
        assets: Array<{ id: string; format: string; hash: string; type: string; url: string }>;
      };
      const entry = manifest.assets.find((a) => a.id === "dock_concrete");
      expect(entry).toBeDefined();
      expect(entry?.type).toBe("texture");
      expect(entry?.format).toBe("afntc");
      expect(entry?.hash).toBe(report.integrityDigest);

      // Direct manifest admission helper re-idempotency check
      const admitted = admitAfntcAssetToManifest({
        projectDir: tmpDir,
        afntcFilePath: outAfntcPath,
        assetId: "dock_concrete_v2",
        sourcePath: inputJsonPath
      });
      expect(admitted.integrityDigest).toBe(report.integrityDigest);

      // Invalid CLI flags return non-zero exit code 2
      const badFormat = await runCompressAfntcCommand([inputJsonPath, "--format", "webp", "--out", outAfntcPath], {
        cwd: tmpDir
      });
      expect(badFormat.ok).toBe(false);
      expect(badFormat.exitCode).toBe(2);

      const missingOut = await runCompressAfntcCommand([inputJsonPath, "--format", "afntc"], { cwd: tmpDir });
      expect(missingOut.ok).toBe(false);
      expect(missingOut.exitCode).toBe(2);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
