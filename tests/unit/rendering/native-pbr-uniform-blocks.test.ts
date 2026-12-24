import { describe, expect, it } from "vitest";
import type { UniformValue } from "../../../packages/rendering/src/RenderDevice";
import {
  GENERATED_PBR_MATERIAL_LAYOUT, GENERATED_PBR_OBJECT_BLOCK, GENERATED_PBR_SHARED_BINDING, GENERATED_PBR_SHARED_BLOCK, generatedPbrBlockBytes,
  isGeneratedPbrSharedUniform, packGeneratedPbrMaterialUniforms, splitGeneratedPbrBlocks
} from "../../../packages/rendering/src/webgpu/GeneratedPbrProgram";
import { PbrUniformBlocks } from "../../../packages/rendering/src/webgpu/PbrUniformBlocks";
import { UniformArena, type UniformArenaImageTag } from "../../../packages/rendering/src/webgpu/UniformArena";
import { GENERATED_PROGRAM_MARKER, generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import { createNativeShaderSources } from "../../../packages/rendering/src/WebGPUDevice";
import type { QrFlags } from "../../../packages/rendering/src/contracts/core";

const flags: QrFlags = { values: {}, on: () => true };
const seq = (length: number, seed: number): Float32Array => Float32Array.from({ length }, (_, index) => seed + index / 16);
const lights = (count: number, seed: number): Float32Array => Float32Array.from({ length: count * 24 }, (_, index) => index % 24 === 11 ? 0 : seed + index / 9);

/** Every shared uniform the packer reads, and a few of the draw's own. */
function uniformsOf(seed: number, view: number, options: { fog?: boolean; wide?: boolean } = {}): Map<string, UniformValue> {
  const map = new Map<string, UniformValue>([
    ["u_modelMatrix", seq(16, seed)], ["u_normalMatrix", seq(16, seed * 2)], ["u_baseColor", [seed / 50, 0.4, 0.6, 1]], ["u_metallic", seed / 40],
    ["u_roughness", 0.6], ["u_lightCount", 2], ["u_unread", [seed]], ["u_lightData", lights(2, view)], ["u_lightSH", seq(28, view)], ["u_envSH", seq(28, 3)],
    ["u_hemiSky", [0.1, 0.2, view / 10]], ["u_shadowMapMatrix", seq(16, view)], ["u_shadowPcfSamples", seq(128, 0)], ["u_shadowPcss", [view + 1, 1, 32, 2]],
    ["u_csmMatrices", seq(64, view)], ["u_csmFar", seq(4, view)], ["u_fogColor", [0.1, 0.2, 0.3]], ["u_fogRange", [view, view + 90]], ["u_cameraPosition", [view, 2, 3]]
  ]);
  if (options.fog) for (const [name, value] of [["u_fogMode", 1], ["u_fogA", seq(4, view)], ["u_fogNear", view], ["u_sunDirection", [0, 1, view]]] as const) map.set(name, value as UniformValue);
  if (options.wide) map.set("u_csmMatrices2", seq(64, view * 3));
  return map;
}

describe("two-block generated PBR material", () => {
  it("covers every byte of the one-block layout once, with the shared uniforms in the shared block only", () => {
    const covered = new Uint8Array(GENERATED_PBR_MATERIAL_LAYOUT.size);
    for (const block of [GENERATED_PBR_OBJECT_BLOCK, GENERATED_PBR_SHARED_BLOCK]) {
      for (const [from, to, length] of block.runs) { covered.fill(covered[from]! + 1, from, from + length); expect(to + length).toBeLessThanOrEqual(block.size); }
    }
    expect(covered.every((count) => count === 1)).toBe(true);
    const base = uniformsOf(1, 1, { fog: true, wide: true });
    const before = packGeneratedPbrMaterialUniforms(base);
    for (const [name, value] of base) {
      if (name === "u_fogMode" || name === "u_unread" || name === "u_lightCount") continue;
      const next = new Map(base).set(name, typeof value === "number" ? value + 0.25 : Array.from(value as ArrayLike<number>, (item, index) => name === "u_lightData" && index % 24 === 11 ? 0 : item + 0.25));
      const after = packGeneratedPbrMaterialUniforms(next);
      const changed = (block: typeof GENERATED_PBR_OBJECT_BLOCK): boolean => Buffer.compare(generatedPbrBlockBytes(before, block), generatedPbrBlockBytes(after, block)) !== 0;
      expect([name, changed(GENERATED_PBR_OBJECT_BLOCK), changed(GENERATED_PBR_SHARED_BLOCK)]).toEqual([name, !isGeneratedPbrSharedUniform(name), isGeneratedPbrSharedUniform(name)]);
    }
  });

  it("moves the shared fields of a program to the second block in both stages", () => {
    const generated = generateProgramImpl(normalizeProgramFeatures({ lighting: "lit", maps: {}, extensions: [], environment: "none", fog: "linear" }), { flags });
    const source = createNativeShaderSources({ label: "generated", marker: GENERATED_PROGRAM_MARKER, vertex: generated.vertex, fragment: generated.fragment, generatedProgram: generated.descriptor! });
    expect(source.uniformLayout).toBe("generated-program-pbr");
    for (const stage of [source.vertex, source.fragment]) {
      const split = splitGeneratedPbrBlocks(stage)!;
      expect(split).toContain(`@group(0) @binding(${GENERATED_PBR_SHARED_BINDING}) var<uniform> materialShared: GeneratedPbrShared;`);
      for (const field of GENERATED_PBR_SHARED_BLOCK.offsets.keys()) expect(split).not.toMatch(new RegExp(`\\bmaterial\\.${field}\\b`));
      for (const field of GENERATED_PBR_OBJECT_BLOCK.offsets.keys()) expect(split).not.toMatch(new RegExp(`\\bmaterialShared\\.${field}\\b`));
    }
    expect(splitGeneratedPbrBlocks("fn vs_main() {}")).toBeNull();
  });

  it("gives every draw the bytes of a full pack, and uploads a change of the view once", () => {
    const versions = new Map<Uint8Array, number>(), patches = new Map<Uint8Array, UniformArenaImageTag["patch"]>();
    const blocks = new PbrUniformBlocks({
      bump: (image) => { versions.set(image, (versions.get(image) ?? 0) + 1); patches.delete(image); },
      patched: (image, base, start, end) => { patches.set(image, { base, baseVersion: versions.get(base)!, start, end }); }
    });
    const gpu = new Map<object, Uint8Array>();
    const arena = new UniformArena<object>({ createChunk: (size) => { const buffer = {}; gpu.set(buffer, new Uint8Array(size)); return buffer; },
      write: (buffer, offset, bytes) => gpu.get(buffer)!.set(bytes, offset) }, { alignment: 256, mergeGap: 0 });
    const stage = (image: Uint8Array) => { const patch = patches.get(image); return arena.stage(image, { image, version: versions.get(image)!, ...(patch ? { patch } : {}) })!; };
    const slots: (object | undefined)[] = [];
    let random = 7;
    const chance = (n: number): boolean => (random = (random * 1103515245 + 12345) % 2147483648) % n === 0;
    const seeds = Array.from({ length: 12 }, (_, index) => index + 1);
    for (let frame = 0; frame < 40; frame += 1) {
      const token = {}, view = chance(4) ? frame - 1 : frame;
      arena.rewind();
      const expected: { region: ReturnType<typeof stage>; bytes: Uint8Array }[] = [];
      const used = new Set<object>();
      for (const [ordinal, seed] of seeds.entries()) {
        if (chance(9)) seeds[ordinal] = seed + 20;
        // Now and then a draw of another view, other light rows, another set of names or another order.
        const uniforms = uniformsOf(seeds[ordinal]!, chance(11) ? view + 500 : view, { fog: ordinal % 5 === 0 !== chance(17), wide: ordinal % 4 === 0 });
        if (chance(13)) { uniforms.set("u_lightCount", 1); uniforms.set("u_lightData", lights(1, view)); }
        const map = chance(15) ? new Map([...uniforms].reverse()) : uniforms;
        const packed = packGeneratedPbrMaterialUniforms(map);
        const { bytes, shared } = blocks.pack(slots, ordinal, token, map, false);
        const own = generatedPbrBlockBytes(packed, GENERATED_PBR_OBJECT_BLOCK), common = generatedPbrBlockBytes(packed, GENERATED_PBR_SHARED_BLOCK);
        expect(Buffer.compare(bytes, own)).toBe(0);
        expect(Buffer.compare(shared.bytes, common)).toBe(0);
        used.add(shared);
        expected.push({ region: stage(bytes), bytes: own }, { region: stage(shared.bytes), bytes: common });
      }
      arena.flush();
      for (const { region, bytes } of expected) expect(Buffer.compare(gpu.get(region.buffer)!.subarray(region.offset, region.offset + region.size), bytes)).toBe(0);
      expect(used.size).toBeLessThan(12);
    }
    // A camera move with still objects: only shared blocks are rewritten.
    const still = (view: number, token: object) => [1, 2, 3].map((seed) => blocks.pack(slots, seed, token, uniformsOf(seed, view), false));
    still(1000, {});
    const [a, b, c] = still(1001, {}), before = [a!.bytes, b!.bytes, c!.bytes].map((image) => versions.get(image));
    const next = still(1002, {});
    expect(next.map(({ bytes }) => versions.get(bytes))).toEqual(before);
    expect(new Set(next.map(({ shared }) => shared)).size).toBe(1);
  });

  it("packs again after a value the packer refuses", () => {
    const blocks = new PbrUniformBlocks({ bump: () => undefined, patched: () => undefined });
    const slots: (object | undefined)[] = [];
    for (const seed of [0, 1]) blocks.pack(slots, seed, {}, uniformsOf(seed + 1, 1), false);
    const bad = uniformsOf(1, 2); bad.set("u_csmFar", [0, 0, Number.NaN, 0]);
    expect(() => blocks.pack(slots, 0, {}, bad, false)).toThrow(/u_csmFar/);
    for (const seed of [0, 1]) {
      const uniforms = uniformsOf(seed + 1, 1);
      expect(Buffer.compare(blocks.pack(slots, seed, {}, uniforms, false).shared.bytes, generatedPbrBlockBytes(packGeneratedPbrMaterialUniforms(uniforms), GENERATED_PBR_SHARED_BLOCK))).toBe(0);
    }
  });
});
