/**
 * NRRD beyond the base fixtures: multi-file detached data (printf-range, 4 gzip slabs), int32 and float64 samples
 * converted to float32 for the renderer, through parseNRRD, the ScalarVolumeLoader (fetching every data file with its
 * own dependency digest) and the CLI admission. Fixtures: fixtures/formats/nrrd/ (tools/formats-fixtures/exr-pvr-nrrd.mjs).
 */
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseNRRD } from "../../packages/assets/src/loaders/ScientificFormatLoaders";
import { inspectScalarVolume, ScalarVolumeLoader } from "../../packages/assets/src/loaders/ScalarVolumeLoader";
import { LoadContext } from "../../packages/assets/src/LoadContext";
import { addAssetAsync, validateAssets } from "../../packages/aura3d-cli/src/index";
import manifest from "../../fixtures/formats/nrrd/manifest.json";

const dir = path.resolve(__dirname, "../../fixtures/formats/nrrd");
const read = (name: string) => new Uint8Array(readFileSync(path.join(dir, name)));
const slabs = [0, 1, 2, 3].map((i) => `shells-slab${i}.raw.gz`);
afterEach(() => vi.unstubAllGlobals());

describe("NRRD extended", () => {
  it("parses a multi-file printf-range header from its 4 gzip slabs to the same samples as the single file", async () => {
    const reference = await parseNRRD(read("shells-raw.nrrd"));
    const multi = await parseNRRD(read("shells-multi.nhdr"), { detachedFiles: slabs.map(read) });
    expect(multi.samples).toEqual(reference.samples);
    await expect(parseNRRD(read("shells-multi.nhdr"))).rejects.toThrow(/every data file/);
    await expect(parseNRRD(read("shells-multi.nhdr"), { detachedFiles: slabs.slice(0, 3).map(read) })).rejects.toThrow(/names 4 data files but 3/);
  });

  it("loads the multi-file volume through ScalarVolumeLoader, verifying each slab digest", async () => {
    const origin = "https://assets.test/vol/";
    const files = new Map([["shells-multi.nhdr", read("shells-multi.nhdr")], ...slabs.map((name) => [name, read(name)] as const)]);
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const name = String(input).slice(origin.length);
      const bytes = files.get(name);
      if (!bytes) throw new Error(`unexpected ${String(input)}`);
      return new Response(bytes.slice());
    });
    vi.stubGlobal("fetch", fetch);
    const integrity = {
      version: 1 as const, digest: manifest["shells-multi.nhdr"].sha256, requireDependencies: true,
      dependencies: Object.fromEntries(slabs.map((name) => [name, manifest[name as keyof typeof manifest].sha256]))
    };
    const asset = await new ScalarVolumeLoader().load({ url: `${origin}shells-multi.nhdr`, integrity }, new LoadContext());
    const reference = inspectScalarVolume(await parseNRRD(read("shells-raw.nrrd")));
    expect(asset.data).toEqual(reference.data);
    expect(fetch).toHaveBeenCalledTimes(5);
    const tampered = { ...integrity, dependencies: { ...integrity.dependencies, [slabs[2]!]: "0".repeat(64) } };
    await expect(new ScalarVolumeLoader().load({ url: `${origin}shells-multi.nhdr`, integrity: tampered }, new LoadContext())).rejects.toThrow(/integrity mismatch/i);
  });

  it("converts int32 and float64 volumes to float32 storage", async () => {
    const reference = await parseNRRD(read("shells-raw.nrrd"));
    const ints = inspectScalarVolume(await parseNRRD(read("shells-int32.nrrd")));
    expect(ints.data).toBeInstanceOf(Float32Array);
    for (let i = 0; i < ints.data.length; i++) expect(ints.data[i]).toBe(reference.samples[i]! * 1000 + 17);
    expect(ints.diagnostics.map((d) => d.code)).toContain("SCALAR_VOLUME_CONVERTED");
    const doubles = inspectScalarVolume(await parseNRRD(read("shells-float64.nrrd")));
    for (let i = 0; i < doubles.data.length; i++) expect(doubles.data[i]).toBe(Math.fround(reference.samples[i]! / 250));
  });

  it("admits the multi-file volume through the CLI with one digest per data file", { timeout: 30_000 }, async () => {
    const root = mkdtempSync(path.join(tmpdir(), "aura-nrrd-multi-"));
    try {
      mkdirSync(path.join(root, "assets"), { recursive: true });
      for (const name of ["shells-multi.nhdr", ...slabs]) cpSync(path.join(dir, name), path.join(root, "assets", name));
      const result = await addAssetAsync({ projectDir: root, file: "assets/shells-multi.nhdr", name: "multi", type: "scalar-volume" });
      const entry = result.manifest.assets.find((item) => item.id === "multi")!;
      expect(entry.dependencies).toEqual(slabs);
      expect(Object.keys(entry.integrity?.dependencies ?? {}).sort()).toEqual([...slabs].sort());
      for (const name of slabs) expect(entry.integrity!.dependencies![name]).toBe(`sha256-${createHash("sha256").update(read(name)).digest("hex")}`);
      const report = validateAssets({ projectDir: root }) as { failures?: readonly string[] };
      expect((report.failures ?? []).filter((failure) => failure.includes("multi"))).toEqual([]);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
