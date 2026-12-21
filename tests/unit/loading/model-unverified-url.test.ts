import { describe, expect, test } from "vitest";
import { createAuraApp, defineAuraAssets, defineModelAssets, model, renderer, scene, unsafeModelUrl } from "../../../packages/engine/src";
import { analyzeProductionBridgeEligibility } from "../../../packages/engine/src/agent-api/compiler/observations";
import { createAssetProvenance, isBridgeLoadableModelAsset } from "../../../packages/engine/src/agent-api/diagnostics";

const HASH = "sha256-0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("model.unverifiedUrl", () => {
  test("declares a model asset from a URL with no hash", () => {
    const ref = model.unverifiedUrl("https://cdn.example.com/models/robot.glb?v=3#lod0");

    expect(ref.kind).toBe("aura-asset-ref");
    expect(ref.type).toBe("model");
    expect(ref.format).toBe("glb");
    expect(ref.url).toBe("https://cdn.example.com/models/robot.glb?v=3#lod0");
    expect(ref.hash).toBeUndefined();
    expect(ref.unverifiedUrl).toBe(true);
    expect(ref.id).toMatch(/^robot-[0-9a-f]{8}$/);
    expect(ref.metadata?.license).toBe("unknown");
  });

  test("reads the format from the extension, or from the option for an extensionless URL", () => {
    expect(model.unverifiedUrl("/models/scene.gltf").format).toBe("gltf");
    expect(model.unverifiedUrl("./tree.GLB").format).toBe("glb");
    expect(model.unverifiedUrl("blob:https://app.example.com/6f1c").format).toBe("glb");
    expect(model.unverifiedUrl("blob:https://app.example.com/6f1c", { format: "gltf" }).format).toBe("gltf");
    expect(model.unverifiedUrl("data:model/gltf-binary;base64,Z2xURg==").id).toMatch(/^model-[0-9a-f]{8}$/);
  });

  test("gives one file name on two hosts two different ids, and honours an explicit id", () => {
    const a = model.unverifiedUrl("https://a.example.com/robot.glb");
    const b = model.unverifiedUrl("https://b.example.com/robot.glb");

    expect(a.id).not.toBe(b.id);
    expect(model.unverifiedUrl("https://a.example.com/robot.glb").id).toBe(a.id);
    expect(model.unverifiedUrl("/robot.glb", { id: "hero" }).id).toBe("hero");
  });

  test("carries request policy, bounds, clip names and license", () => {
    const ref = model.unverifiedUrl("https://cdn.example.com/hero.glb", {
      request: { credentials: "include", headers: { Authorization: "Bearer t" }, maxBytes: 1_000_000 },
      bounds: [1, 2, 1],
      animations: ["Idle", "Run"],
      license: "CC0"
    });

    expect(ref.request).toEqual({ credentials: "include", headers: { Authorization: "Bearer t" }, maxBytes: 1_000_000 });
    expect(ref.bounds).toEqual([1, 2, 1]);
    expect(ref.metadata).toEqual({ animations: ["Idle", "Run"], license: "CC0" });
  });

  test("rejects an empty URL, a non-web scheme and the reserved id", () => {
    expect(() => model.unverifiedUrl("")).toThrow(/MODEL_UNVERIFIED_URL_INVALID/);
    expect(() => model.unverifiedUrl("file:///etc/model.glb")).toThrow(/MODEL_UNVERIFIED_URL_INVALID/);
    expect(() => model.unverifiedUrl("javascript:alert(1)")).toThrow(/MODEL_UNVERIFIED_URL_INVALID/);
    expect(() => model.unverifiedUrl("/robot.glb", { id: "unsafe" })).toThrow(/reserved/);
    try {
      model.unverifiedUrl("");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("MODEL_UNVERIFIED_URL_INVALID");
    }
  });

  test("is reported as an unverified URL with the opt-in, never as a typed manifest asset", () => {
    for (const url of ["https://cdn.example.com/robot.glb", "/models/robot.glb", "blob:https://app.example.com/6f1c"]) {
      const provenance = createAssetProvenance(model.unverifiedUrl(url));
      expect(provenance.source).toBe("unsafe-url");
      expect(provenance.unverifiedOptIn).toBe(true);
      expect(provenance.hash).toBeUndefined();
    }
  });

  test("the production bridge accepts a scene whose models opted in", () => {
    const remote = model.unverifiedUrl("https://cdn.example.com/robot.glb");
    const local = model.unverifiedUrl("/models/tree.glb");
    const nodes = scene().add(model(remote)).add(model(local)).toJSON().nodes;
    const eligibility = analyzeProductionBridgeEligibility(nodes);

    expect(eligibility.eligible).toBe(true);
    expect(eligibility.reasons).toEqual([]);
    expect(eligibility.unverifiedUrlModelCount).toBe(2);
    expect(eligibility.unsafeModelCount).toBe(0);
    expect(eligibility.inlineModelCount).toBe(0);
    expect(eligibility.typedModelCount).toBe(0);
    expect(isBridgeLoadableModelAsset(remote)).toBe(true);
    expect(isBridgeLoadableModelAsset(local)).toBe(true);
    expect(renderer.diagnostics(scene().add(model(remote))).warnings.join(" ")).not.toContain("cannot mount this scene");
  });

  test("the typed path is unchanged: a hashed manifest asset stays typed and carries no opt-in", () => {
    const typed = defineModelAssets({ robot: { url: "/aura-assets/robot.12345678.glb", sha256: HASH.slice(7) } }).refs.robot;
    const provenance = createAssetProvenance(typed);

    expect(provenance.source).toBe("typed-aura-assets-manifest");
    expect(provenance.hash).toBe(HASH);
    expect(provenance.unverifiedOptIn).toBeUndefined();
    expect(typed.unverifiedUrl).toBeUndefined();
    expect(analyzeProductionBridgeEligibility(scene().add(model(typed)).toJSON().nodes)).toMatchObject({
      eligible: true, typedModelCount: 1, unverifiedUrlModelCount: 0
    });
  });

  test("models that did not opt in stay blocked", () => {
    const inline = defineAuraAssets({ robot: { type: "model", format: "glb", url: "/models/robot.glb" } } as const).robot;
    const remoteHashed = defineAuraAssets({ robot: { type: "model", format: "glb", url: "https://example.invalid/robot.glb", hash: HASH } } as const).robot;
    const remoteBare = defineAuraAssets({ robot: { type: "model", format: "glb", url: "https://example.invalid/robot.glb" } } as const).robot;
    const legacy = unsafeModelUrl("https://example.invalid/robot.glb");

    for (const [asset, reason] of [
      [inline, "inline model definitions without manifest hashes are blocked"],
      [remoteHashed, "remote/raw model URLs are blocked"],
      [remoteBare, "remote/raw model URLs are blocked"],
      [legacy, "remote/raw model URLs are blocked"]
    ] as const) {
      const eligibility = analyzeProductionBridgeEligibility(scene().add(model(asset)).toJSON().nodes);
      expect(eligibility.eligible).toBe(false);
      expect(eligibility.reasons.join(" ")).toContain(reason);
      expect(eligibility.unverifiedUrlModelCount).toBe(0);
      expect(isBridgeLoadableModelAsset(asset)).toBe(false);
      expect(createAssetProvenance(asset).unverifiedOptIn).toBeUndefined();
    }
  });

  test("the legacy sentinel id cannot be turned into an opt-in by setting the flag", () => {
    const forged = defineAuraAssets({ unsafe: { type: "model", format: "glb", url: "/robot.glb", unverifiedUrl: true } } as const).unsafe;

    expect(createAssetProvenance(forged).unverifiedOptIn).toBeUndefined();
    expect(isBridgeLoadableModelAsset(forged)).toBe(false);
  });

  test("the opt-in applies to models only", () => {
    const texture = defineAuraAssets({ albedo: { type: "texture", format: "png", url: "https://example.invalid/a.png", unverifiedUrl: true } } as const).albedo;

    expect(createAssetProvenance(texture).unverifiedOptIn).toBeUndefined();
  });

  test("a mixed scene is still rejected for the model that did not opt in", () => {
    const optedIn = model.unverifiedUrl("https://cdn.example.com/robot.glb");
    const inline = defineAuraAssets({ tree: { type: "model", format: "glb", url: "/models/tree.glb" } } as const).tree;
    const eligibility = analyzeProductionBridgeEligibility(scene().add(model(optedIn)).add(model(inline)).toJSON().nodes);

    expect(eligibility.eligible).toBe(false);
    expect(eligibility.unverifiedUrlModelCount).toBe(1);
    expect(eligibility.inlineModelCount).toBe(1);
  });

  test("app diagnostics name the model and the skipped check, and list its provenance", async () => {
    const ref = model.unverifiedUrl("https://cdn.example.com/robot.glb");
    const app = createAuraApp(null, { scene: scene().add(model(ref, { name: "hero robot" })) });
    // Since 6.1.3 createAuraApp returns a facade that mounts the core app asynchronously; diagnostics are complete
    // once it has mounted.
    await app.ready();
    const diagnostics = app.diagnostics();
    const warnings = diagnostics.warnings.join("\n");

    expect(warnings).toContain('Model "hero robot" loads through model.unverifiedUrl with no SHA-256 check');
    expect(warnings).not.toContain("unsafeModelUrl(");
    expect(warnings).not.toContain("was skipped by the production GLTF bridge");
    expect(diagnostics.assets).toEqual([
      expect.objectContaining({
        id: ref.id,
        url: "https://cdn.example.com/robot.glb",
        provenance: expect.objectContaining({ source: "unsafe-url", unverifiedOptIn: true })
      })
    ]);
    app.dispose();
  });
});
