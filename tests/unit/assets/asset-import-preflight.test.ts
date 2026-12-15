import { describe, expect, it, vi } from "vitest";
import {
  BUILTIN_MODEL_FORMATS,
  createAssetImportPreflightReport,
  createBuiltinFormatRegistry,
  createDefaultFormatRegistry,
  createGLTFFormatAdapter,
  detectAssetImportFormat,
  GLTFLoader,
  Model3MFLoader,
  OBJLoader,
  PLYLoader,
  STLLoader
} from "../../../packages/assets/src";
import { VOXLoader } from "../../../packages/assets/src/importers";

describe("asset import preflight", () => {
  it("detects supported glTF and publishes old-import-profile settings", () => {
    const report = createAssetImportPreflightReport("fixtures/asset-corpus/damaged-helmet.glb?cache=1", {
      profile: "web",
      fileBytes: 12345.4
    });

    expect(report).toMatchObject({
      source: "origin-master-asset-importer-adapted",
      format: "glb",
      profile: "web",
      status: "supported",
      supportedByCurrentLoader: true,
      adapterRegistered: true,
      fileBytes: 12345,
      settings: {
        texture: { maxSize: 2048, compression: "basis", generateMipmaps: true, colorSpace: "srgb" },
        mesh: { optimize: true, generateNormals: true, generateTangents: true, weldVertices: true, targetTriangleCount: 60000 }
      },
      diagnostics: [expect.objectContaining({ code: "ASSET_IMPORT_GLTF_SUPPORTED", severity: "info" })]
    });
    expect(report.stages).toEqual(["identify-format", "normalize-import-settings", "dependency-scan", "gltf-load", "texture-decode", "mesh-optimization", "render-resource-validation"]);
    expect(report.claimBoundary).toContain("rendered results and format parity require separate evidence");
  });

  it("recognizes OBJ as bounded native geometry import", () => {
    const report = createAssetImportPreflightReport("mesh.obj", { profile: "web" });
    expect(report).toMatchObject({
      format: "obj",
      status: "supported",
      supportedByCurrentLoader: true,
      adapterRegistered: true,
      selectedAdapter: "obj",
      parserId: "obj",
      diagnostics: [expect.objectContaining({ code: "ASSET_IMPORT_OBJ_NATIVE_BOUNDED", severity: "info" })]
    });
    expect(report.stages).toEqual(["identify-format", "normalize-import-settings", "dependency-scan", "obj-geometry-parse", "obj-to-gltf-render-resource-path", "mesh-optimization", "render-resource-validation"]);
    expect(report.projectedLosses).toEqual([expect.stringContaining("skinning and animation")]);
  });

  it("separates native parser availability from a renderer-capable registered adapter", () => {
    const registry = createDefaultFormatRegistry();
    const cases = [
      ["OBJ", "obj", () => registry.register(createGLTFFormatAdapter("obj", ["obj"], new OBJLoader()))],
      ["PLY", "ply", () => registry.register(createGLTFFormatAdapter("ply", ["ply"], new PLYLoader()))],
      ["STL", "stl", () => registry.register(createGLTFFormatAdapter("stl", ["stl"], new STLLoader()))],
      ["3MF", "3mf", () => registry.register(createGLTFFormatAdapter("model3mf", ["3mf"], new Model3MFLoader()))]
    ] as const;
    for (const [suffix, format, install] of cases) {
      const url = `asset.${suffix}?download=1#fragment`;
      expect(detectAssetImportFormat(url)).toBe(format);
      expect(createAssetImportPreflightReport(url, { formatRegistry: registry })).toMatchObject({
        format, status: "blocked", supportedByCurrentLoader: true, adapterRegistered: false,
        diagnostics: expect.arrayContaining([expect.objectContaining({ code: "ASSET_IMPORT_ADAPTER_REGISTRATION_REQUIRED" })])
      });
      install();
      const registered = createAssetImportPreflightReport(url, { formatRegistry: registry });
      expect(registered.adapterRegistered).toBe(true);
      expect(registered.diagnostics.map((item) => item.code)).not.toContain("ASSET_IMPORT_ADAPTER_REGISTRATION_REQUIRED");
      expect(registered.headerCheck).toBeUndefined();
    }
  });

  it("does not report a parser-only adapter as renderer-capable", () => {
    const registry = createDefaultFormatRegistry();
    registry.register({ id: "ply", extensions: ["ply"], loader: new PLYLoader() });
    expect(createAssetImportPreflightReport("asset.ply", { formatRegistry: registry })).toMatchObject({
      adapterRegistered: false, selectedAdapter: "ply", parserId: "ply", status: "blocked"
    });
  });

  it("recognizes VOX without reading bytes and distinguishes parser availability from adapter registration", () => {
    const url = "models/scene.VoX?download=.obj#fragment";
    const registry = createDefaultFormatRegistry();
    const loader = new VOXLoader();
    const parse = vi.spyOn(loader, "parse");
    const load = vi.spyOn(loader, "load");

    expect(detectAssetImportFormat(url)).toBe("vox");
    expect(detectAssetImportFormat("models/scene.vox.png")).toBe("unknown");
    const builtin = createAssetImportPreflightReport(url);
    expect(builtin.stages).toEqual(["identify-format", "normalize-import-settings", "dependency-scan", "vox-bounded-parse", "vox-to-gltf-render-resource-path", "render-resource-validation"]);
    expect(builtin.headerCheck).toBeUndefined();
    expect(createAssetImportPreflightReport(url, { formatRegistry: registry })).toMatchObject({
      format: "vox", status: "blocked", supportedByCurrentLoader: true, adapterRegistered: false, parserId: "vox",
      stages: ["identify-format", "adapter-selection-blocked"]
    });

    registry.register({ id: "vox", extensions: ["vox"], loader });
    expect(createAssetImportPreflightReport(url, { formatRegistry: registry }).adapterRegistered).toBe(false);
    registry.unregister("vox");
    registry.register(createGLTFFormatAdapter("vox", ["vox"], loader));
    const registered = createAssetImportPreflightReport(url, { formatRegistry: registry });
    expect(registered.adapterRegistered).toBe(true);
    expect(registered.diagnostics.map((item) => item.code)).not.toContain("ASSET_IMPORT_ADAPTER_REGISTRATION_REQUIRED");
    expect(registered.headerCheck).toBeUndefined();
    expect(parse).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });

  it("reports the loader bound to the selected adapter, without probing it with a synthetic URL", () => {
    const registry = createDefaultFormatRegistry();
    registry.register(createGLTFFormatAdapter("custom", ["mesh"], new STLLoader()));
    const report = createAssetImportPreflightReport("/signed/123", { format: "mesh", formatRegistry: registry });
    expect(report).toMatchObject({ selectedAdapter: "custom", parserId: "stl", adapterRegistered: true, status: "supported" });
  });

  it("uses the selected parser for headers, stages and diagnostics even when the adapter and suffix differ", () => {
    const registry = createDefaultFormatRegistry();
    registry.register(createGLTFFormatAdapter("wrapped-glb", ["glb"], new GLTFLoader()));
    const report = createAssetImportPreflightReport("asset.obj", {
      formatRegistry: registry,
      formatMetadata: { adapter: "wrapped-glb" },
      headerBytes: new TextEncoder().encode(JSON.stringify({
        asset: { version: "2.0" },
        extensionsUsed: ["EXT_meshopt_compression"],
        extensionsRequired: ["VENDOR_missing"]
      }))
    });
    expect(report).toMatchObject({
      format: "obj", selectedAdapter: "wrapped-glb", parserId: "gltf",
      headerCheck: { status: "incompatible", detail: expect.stringContaining("VENDOR_missing") },
      decoderRequirements: ["meshopt"],
      diagnostics: [expect.objectContaining({ code: "ASSET_IMPORT_GLTF_SUPPORTED" })],
      projectedLosses: []
    });
    expect(report.stages).toContain("gltf-load");
    expect(report.stages).not.toContain("obj-geometry-parse");
  });

  it("reports the same routes as the app defaults and respects a glTF-only registry", () => {
    const builtin = createBuiltinFormatRegistry();
    const gltfOnly = createDefaultFormatRegistry();
    const extensions = ["gltf", "glb", ...BUILTIN_MODEL_FORMATS.flatMap((entry) => entry.extensions)];
    expect(new Set(extensions).size).toBe(extensions.length);
    expect(extensions).toEqual(expect.arrayContaining(
      "gltf glb obj lwo fbx usd usda usdc usdz dae 3mf amf 3ds wrl vrml ldr mpd dat kmz ply stl vox pcd pdb vtk vtp xyz gcode gco nc md2 svg".split(" ")
    ));
    for (const extension of extensions) {
      const url = `/asset.${extension.toUpperCase()}?download=1#fragment`;
      const adapter = builtin.select({ url });
      expect(createAssetImportPreflightReport(url)).toMatchObject({
        selectedAdapter: adapter.id, parserId: adapter.loader.type, adapterRegistered: true, status: "supported"
      });
      const report = createAssetImportPreflightReport(url, { formatRegistry: gltfOnly });
      if (adapter.id === "gltf") {
        expect(report).toMatchObject({ selectedAdapter: gltfOnly.select({ url }).id, adapterRegistered: true, status: "supported" });
      } else {
        expect(report).toMatchObject({ adapterRegistered: false, status: "blocked", supportedByCurrentLoader: true });
        expect(report.selectedAdapter).toBeUndefined();
      }
    }
    expect(createAssetImportPreflightReport("asset.usdc", { profile: "mobile" })).toMatchObject({
      format: "usd", status: "supported", supportedByCurrentLoader: true, selectedAdapter: "usd",
      settings: { texture: { maxSize: 1024, compression: "etc2" } }
    });
  });

  it("uses the active resolver for data URLs, explicit formats and metadata", () => {
    expect(createAssetImportPreflightReport("data:model/stl,example")).toMatchObject({ selectedAdapter: "stl" });
    expect(createAssetImportPreflightReport("/signed/123", { format: "DAE" })).toMatchObject({ selectedAdapter: "collada" });
    expect(createAssetImportPreflightReport("/signed/123", { formatMetadata: { adapter: "vox", version: "200" } }))
      .toMatchObject({ selectedAdapter: "vox", status: "supported" });
    expect(createAssetImportPreflightReport("/signed/123", { formatMetadata: { adapter: "vox", version: "201" } }))
      .toMatchObject({ parserId: "vox", status: "blocked", adapterRegistered: false });
  });

  it("discovers suffixes without importing any on-demand parser modules", async () => {
    const chunks = ["obj", "fbx", "usd", "collada", "model3mf", "legacy", "mesh", "vox", "scientific", "md2", "svg"];
    const paths = chunks.map((chunk) => `../../../packages/assets/src/builtin-formats/${chunk}.js`);
    const imported = vi.fn(() => ({}));
    for (const path of paths) vi.doMock(path, imported);
    try {
      for (const entry of BUILTIN_MODEL_FORMATS) {
        for (const extension of entry.extensions) createAssetImportPreflightReport(`model.${extension}`);
      }
      await vi.dynamicImportSettled();
      expect(imported).not.toHaveBeenCalled();
      await import("../../../packages/assets/src/builtin-formats/obj.js");
      expect(imported).toHaveBeenCalledOnce();
    } finally {
      for (const path of paths) vi.doUnmock(path);
    }
  });

  it("reads bounded glTF and GLB headers for declared decoders and extension losses", () => {
    const encoded = new TextEncoder().encode(JSON.stringify({
      asset: { version: "2.0" },
      extensionsUsed: ["KHR_draco_mesh_compression", "EXT_meshopt_compression", "KHR_meshopt_compression", "VENDOR_ignored"],
      extensionsRequired: ["KHR_texture_basisu"]
    }));
    const padded = Math.ceil(encoded.byteLength / 4) * 4;
    const glb = new Uint8Array(20 + padded);
    const header = new DataView(glb.buffer);
    for (const [index, value] of [0x46546c67, 2, glb.length + 1024, padded, 0x4e4f534a].entries()) header.setUint32(index * 4, value, true);
    glb.fill(0x20, 20);
    glb.set(encoded, 20);
    for (const [url, headerBytes] of [["asset.gltf", encoded], ["asset.glb", glb]] as const) {
      const report = createAssetImportPreflightReport(url, { headerBytes });
      expect(report).toMatchObject({
        headerCheck: { status: "recognized" },
        decoderRequirements: ["meshopt", "draco", "ktx2-basis"],
        projectedLosses: [expect.stringContaining("VENDOR_ignored")],
        suggestedAction: expect.stringContaining("Make the declared decoders available")
      });
    }
    expect(createAssetImportPreflightReport("asset.glb", { headerBytes: glb.subarray(0, 20) })).toMatchObject({
      headerCheck: { status: "incomplete" }
    });
    expect(createAssetImportPreflightReport("asset.glb", { headerBytes: encoded }).headerCheck?.status).toBe("recognized");
    expect(createAssetImportPreflightReport("asset.gltf", { headerBytes: glb }).headerCheck?.status).toBe("recognized");
    expect(createAssetImportPreflightReport("asset.gltf", { format: "gltf", headerBytes: glb }).headerCheck?.status).toBe("incompatible");
    expect(createAssetImportPreflightReport("asset.glb", { format: "glb", headerBytes: encoded }).headerCheck?.status).toBe("incompatible");
    const malformed = glb.slice();
    malformed[20] = 0x3f;
    expect(createAssetImportPreflightReport("asset.glb", { headerBytes: malformed })).toMatchObject({
      headerCheck: { status: "incompatible", detail: expect.stringContaining("invalid JSON") }
    });
    const oversized = new Uint8Array(65_536 + encoded.length).fill(0x20);
    oversized.set(encoded, 65_536);
    expect(createAssetImportPreflightReport("asset.gltf", { headerBytes: oversized })).toMatchObject({
      headerCheck: { status: "incomplete" }
    });
    expect(createAssetImportPreflightReport("asset.gltf", {
      headerBytes: new TextEncoder().encode('{"asset":{"version":"2.0"},"extensionsRequired":["VENDOR_missing"]}')
    })).toMatchObject({ headerCheck: { status: "incompatible" }, suggestedAction: expect.stringContaining("VENDOR_missing") });
    expect(createAssetImportPreflightReport("asset.usd", { headerBytes: new TextEncoder().encode("PXR-USDC") })).toMatchObject({
      headerCheck: { status: "incomplete" }
    });
    expect(createAssetImportPreflightReport("asset.usdc", { headerBytes: new TextEncoder().encode("PXR-USDC\x00\x08\x00") })).toMatchObject({
      headerCheck: { status: "recognized" }, selectedAdapter: "usd"
    });
  });

  it("blocks unknown inputs and rejects invalid preflight data", () => {
    expect(detectAssetImportFormat("asset.bin")).toBe("unknown");
    const unknown = createAssetImportPreflightReport("asset.bin");
    expect(unknown).toMatchObject({
      format: "unknown",
      status: "blocked",
      supportedByCurrentLoader: false,
      diagnostics: [expect.objectContaining({ code: "ASSET_IMPORT_FORMAT_BLOCKED", severity: "error" })]
    });
    expect(() => createAssetImportPreflightReport(" ")).toThrow(/URL/);
    expect(() => createAssetImportPreflightReport("model.glb", { fileBytes: -1 })).toThrow(/fileBytes/);
  });

  it.each([
    ["\n#usda\t1.0\n", "recognized"], ["#usda 2.0\n", "incompatible"], ["#usda 1.", "incomplete"]
  ])("checks the USDA header and version in %j", (prefix, status) => {
    expect(createAssetImportPreflightReport("asset.usda", { headerBytes: new TextEncoder().encode(prefix) }))
      .toMatchObject({ headerCheck: { status } });
  });
});
