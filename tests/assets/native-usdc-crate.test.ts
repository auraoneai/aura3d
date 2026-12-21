import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LoadContext } from "../../packages/assets/src/LoadContext";
import { decodeCrate } from "../../packages/assets/src/loaders/USDCrate";
import { USDLoader } from "../../packages/assets/src/loaders/USDLoader";
import { createBuiltinFormatRegistry } from "../../packages/assets/src/BuiltinFormatRegistry";

// fixtures/formats/usd/*.usdc were written by OpenUSD's own `usdcat` (Apple USD Tools 0.25.2) from the
// .usda next to them (tools/formats-fixtures/models-row40.mjs); the reader under test is independent.
const read = (name: string) => readFileSync(new URL(`../../fixtures/formats/usd/${name}`, import.meta.url));
const dataUrl = (bytes: Buffer) => `data:application/octet-stream;base64,${bytes.toString("base64")}`;
const limits = { maxFileBytes: 1e8, maxExpandedBytes: 1e8, maxArchiveEntries: 64, maxPrims: 1e5, maxVertices: 1e6, maxFaceIndices: 1e6, maxTokens: 1e6 };
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_k, v) => v instanceof Map ? Object.fromEntries(v) : v));

describe("USDC crate reader", () => {
  it("decodes dictionaries, 64-bit and half arrays, compressed doubles, list-op references and payloads", () => {
    const { stage } = decodeCrate(new Uint8Array(read("crate-values.usdc")), limits as never);
    expect(Object.fromEntries(stage.metadata)).toMatchObject({
      defaultPrim: "Root", metersPerUnit: 0.01, upAxis: "Z",
      customLayerData: { author: "aura3d-test (CC0)", nested: { depth: 2, weights: [0.25, 0.5] } }
    });
    const root = stage.prims.find((p) => p.name === "Root")!;
    expect(root.metadata?.get("kind")).toBe("component");
    // 18-element arrays use the crate's integer and float compression.
    expect(root.properties.get("bigIds")).toEqual([9007199254740991, -4, ...Array.from({ length: 16 }, (_, i) => i + 1)]);
    expect(root.properties.get("samples")).toEqual([...new Array(16).fill(0.5), 1.5, 2.5]);
    expect(root.properties.get("halves")).toEqual([0.5, -2, 65504]);
    expect(root.properties.get("labels")).toEqual(["a", "b", "c"]);
    expect(root.properties.get("note")).toBe("crate");
    const asset = root.children[0]!;
    expect(plain(asset.metadata)).toEqual({ references: ["/Proto"], payload: ["./missing.usda</Thing>"], active: true });
  });

  it("matches the USDA layer for variants, inherits, displayColor and xform animation", async () => {
    const parsed = decodeCrate(new Uint8Array(read("colour-cube.usdc")), limits as never);
    const cube = parsed.stage.prims.find((p) => p.name === "World")!.children.find((p) => p.name === "Cube")!;
    expect(plain(cube.metadata)).toMatchObject({ inherits: "/CubeProto", variants: { palette: "primaries" }, variantSets: ["palette"] });
    expect([...cube.variantSets!.get("palette")!.keys()].sort()).toEqual(["grey", "primaries"]);
    expect(cube.variantSets!.get("palette")!.get("primaries")!.properties.get("primvars:displayColor")).toEqual([[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [1, 0, 1], [0, 1, 1]]);
    expect(cube.properties.get("xformOp:rotateY.timeSamples")).toEqual({ 0: 0, 48: 360 });

    const load = (name: string) => new USDLoader().load({ url: dataUrl(read(name)), type: name.endsWith("c") ? "usdc" : "usda" }, new LoadContext());
    const [text, binary] = await Promise.all([load("colour-cube.usda"), load("colour-cube.usdc")]);
    expect(binary.loaderDiagnostics.features).toContain("usdc");
    const summary = (asset: typeof text) => asset.meshes.map((m) => [m.name, m.positions, m.colors, m.indices]);
    expect(summary(binary)).toEqual(summary(text));
    expect(binary.meshes.find((m) => m.name === "Cube")!.colors.slice(0, 5)).toEqual([[1, 0, 0, 1], [1, 0, 0, 1], [1, 0, 0, 1], [1, 0, 0, 1], [0, 1, 0, 1]]);
    expect(binary.animations).toHaveLength(1);
    expect(binary.usdDiagnostics.filter((d) => d.code === "USD_COMPOSITION_UNSUPPORTED")).toEqual([]);
  });

  it("loads .usdc through the built-in model format registry used by model(assets.x)", async () => {
    const registry = createBuiltinFormatRegistry({ formats: ["usdc"] });
    const lease = await registry.load({ url: dataUrl(read("colour-cube.usdc")), format: "usdc" }, new LoadContext());
    expect(lease.format).toBe("usd");
    const resources = await lease.createGLTFRenderResources();
    expect(resources.scene.collectRenderables()).toHaveLength(2);
    await lease.dispose();
  });

  it("rejects corrupt crates with a stable code", async () => {
    const bytes = Buffer.from(read("colour-cube.usdc"));
    bytes[bytes.readUInt32LE(16) + 8] = 0xff; // section count in the table of contents
    await expect(new USDLoader().load({ url: dataUrl(bytes), type: "usdc" }, new LoadContext())).rejects.toMatchObject({ code: "USD_CRATE_INVALID" });
  });
});
