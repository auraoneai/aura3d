// C-17 `createAuraApp({ assets: { variant } })`: the requested variant picks the file a model fetches,
// is SHA-256 checked against its own digest, falls back visibly, and is reported in diagnostics.
import "@aura3d/engine";
import "../../../../packages/engine/src/lanes/prd15";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { compileScene, DIAGNOSTIC_ONLY_FIELDS } from "@aura3d/engine-runtime/contracts";
import { resolveQrFlags } from "../../../../packages/engine/src/contracts/flags";
import type { AuraAssetsOption } from "../../../../packages/engine/src/contracts/assets";
import type { MountSceneCompileContext } from "../../../../packages/engine/src/agent-api/compiler/compileScene";
import { scene } from "../../../../packages/engine/src/agent-api/nodes/scene";
import { model } from "../../../../packages/engine/src/agent-api/nodes/model";
import { defineAuraAssets } from "../../../../packages/engine/src/agent-api/nodes/assets";
import { validateSceneAssets } from "../../../../packages/engine/src/agent-api/diagnostics";
import { typedGLBActorDecoderOptions } from "../../../../packages/engine/src/agent-api/AssetDecoders";
import { normalizeAssetVariant, resolveAssetVariant } from "../../../../packages/engine/src/production-runtime/actor/assetVariant";
import { createTypedGLBActor } from "../../../../packages/engine/src/production-runtime/TypedGLBActor";
import { clearAssetVariantPins, pinAssetVariantDigest, pinnedAssetVariantDigest, resetAssetVariantPinsForTests } from "../../../../packages/engine/src/production-runtime/actor/variantDigestPin";
import type { AuraAssetLoadState, AuraAssetRef, ProductionRuntimeActorEntry } from "../../../../packages/engine/src/agent-api/nodes/types";

const car = new Uint8Array(readFileSync("tests/fixtures/gltf-multipart/body-and-four-wheels.glb"));
const morphCube = new Uint8Array(readFileSync("fixtures/asset-corpus/animated-morph-cube.glb"));
const digest = (bytes: Uint8Array): string => `sha256-${createHash("sha256").update(bytes).digest("hex")}`;
// Optimized = car, mobile = morph cube, source = car under its source URL: distinct bytes per file.
const FILES: Record<string, Uint8Array> = {
  "/aura-assets/car.opt.glb": car,
  "/aura-assets/car.mobile.glb": morphCube,
  "/assets/car.source.glb": car,
  "/aura-assets/swapped.mobile.glb": morphCube
};

const refs = defineAuraAssets({
  car: {
    type: "model", format: "glb", url: "/aura-assets/car.opt.glb", hash: digest(car),
    metadata: { boundsMetadata: { min: [-1.5, 0, -2], max: [1.5, 1, 2] } },
    variants: { source: "/assets/car.source.glb", mobile: "/aura-assets/car.mobile.glb", sourceHash: digest(car), mobileHash: digest(morphCube) }
  },
  carNoMobileHash: {
    type: "model", format: "glb", url: "/aura-assets/car.opt.glb", hash: digest(car),
    variants: { mobile: "/aura-assets/car.mobile.glb" }
  },
  carWrongMobileHash: {
    type: "model", format: "glb", url: "/aura-assets/car.opt.glb", hash: digest(car),
    variants: { mobile: "/aura-assets/car.mobile.glb", mobileHash: digest(car) }
  },
  plain: { type: "model", format: "glb", url: "/aura-assets/car.opt.glb", hash: digest(car) }
}) as unknown as Record<string, AuraAssetRef<"model">>;

let fetched: string[] = [];
const nativeFetch = globalThis.fetch;
beforeEach(() => {
  fetched = [];
  resetAssetVariantPinsForTests();
  globalThis.fetch = (async (url: unknown) => {
    const path = new URL(String(url instanceof Request ? url.url : url), "http://localhost/").pathname;
    fetched.push(path);
    const bytes = FILES[path];
    return bytes ? new Response(new Uint8Array(bytes), { status: 200 }) : new Response("missing", { status: 404 });
  }) as unknown as typeof fetch;
});
afterEach(() => { globalThis.fetch = nativeFetch; FILES["/aura-assets/swapped.mobile.glb"] = morphCube; });

describe("resolveAssetVariant", () => {
  it("keeps the optimized file by default and for non-model assets", () => {
    expect(resolveAssetVariant(refs.car!, undefined)).toMatchObject({ used: "optimized", url: "/aura-assets/car.opt.glb", verified: true });
    expect(resolveAssetVariant(refs.car!, "optimized").asset).toBe(refs.car);
    const texture = { id: "t", type: "texture", url: "/t.png", variants: { mobile: "/t.mobile.png" } };
    expect(resolveAssetVariant(texture, "mobile").asset).toBe(texture);
  });

  it("switches url and digest to the variant's own", () => {
    const mobile = resolveAssetVariant(refs.car!, "mobile");
    expect(mobile).toMatchObject({ requested: "mobile", used: "mobile", url: "/aura-assets/car.mobile.glb", verified: true });
    expect(mobile.warning).toBeUndefined();
    expect(mobile.asset.url).toBe("/aura-assets/car.mobile.glb");
    expect(mobile.asset.hash).toBe(digest(morphCube));
    const source = resolveAssetVariant(refs.car!, "source");
    expect(source.asset).toMatchObject({ url: "/assets/car.source.glb", hash: digest(car) });
  });

  it("falls back to url with ASSET_VARIANT_UNAVAILABLE when the variant is missing", () => {
    const result = resolveAssetVariant(refs.plain!, "mobile");
    expect(result).toMatchObject({ requested: "mobile", used: "optimized", url: "/aura-assets/car.opt.glb" });
    expect(result.asset).toBe(refs.plain);
    expect(result.warning?.code).toBe("ASSET_VARIANT_UNAVAILABLE");
    expect(result.warning?.message).toContain('"plain"');
  });

  it("drops the optimized digest for an unhashed variant and asks the loader to pin one (ASSET_VARIANT_DIGEST_PINNED)", () => {
    const result = resolveAssetVariant(refs.carNoMobileHash!, "mobile");
    expect(result).toMatchObject({ used: "mobile", verified: true, verification: "pin-on-first-load" });
    expect(result.asset.hash).toBeUndefined();
    expect(result.asset.integrity).toBeUndefined();
    expect(result.warning?.code).toBe("ASSET_VARIANT_DIGEST_PINNED");
  });

  it("reports the manifest digest as the verification source", () => {
    expect(resolveAssetVariant(refs.car!, "mobile").verification).toBe("manifest");
    expect(resolveAssetVariant(refs.car!, undefined).verification).toBe("optimized");
  });

  it("uses an existing pin synchronously", async () => {
    await pinAssetVariantDigest("/aura-assets/car.mobile.glb");
    const result = resolveAssetVariant(refs.carNoMobileHash!, "mobile");
    expect(result).toMatchObject({ verification: "pinned", verified: true });
    expect(result.asset.hash).toBe(digest(morphCube));
  });

  it("refuses to switch an asset whose integrity binds dependencies (ASSET_VARIANT_UNVERIFIABLE)", () => {
    const gltf = { id: "g", type: "model", url: "/g.gltf", hash: digest(car),
      integrity: { version: 1, digest: digest(car), dependencies: { "g.bin": digest(car) } },
      variants: { mobile: "/g.mobile.glb" } };
    const result = resolveAssetVariant(gltf, "mobile");
    expect(result).toMatchObject({ used: "optimized", url: "/g.gltf" });
    expect(result.warning?.code).toBe("ASSET_VARIANT_UNVERIFIABLE");
  });

  it("rejects values outside the option type", () => {
    expect(() => normalizeAssetVariant("high")).toThrow(/assets\.variant/);
    expect(normalizeAssetVariant(undefined)).toBe("optimized");
  });
});

describe("diagnostics and wiring", () => {
  it("reports the loaded variant per asset and warns once per asset", () => {
    const snapshot = scene().add(model(refs.car!)).add(model(refs.plain!)).add(model(refs.plain!, { name: "again" })).toJSON();
    const assets: AuraAssetLoadState[] = [];
    const warnings: string[] = [];
    validateSceneAssets(snapshot, assets, undefined, "mobile", warnings);
    expect(assets.map((asset) => [asset.id, asset.variant, asset.url])).toEqual([
      ["car", "mobile", "/aura-assets/car.mobile.glb"],
      ["plain", "optimized", "/aura-assets/car.opt.glb"],
      ["plain", "optimized", "/aura-assets/car.opt.glb"]
    ]);
    expect(warnings.filter((warning) => warning.startsWith("ASSET_VARIANT_UNAVAILABLE"))).toHaveLength(1);
  });

  it("forwards a non-default variant on either A3D_QR_ASSETS state", () => {
    expect(typedGLBActorDecoderOptions(resolveQrFlags({ options: "none" }), { variant: "source" })).toEqual({ variant: "source" });
    expect(typedGLBActorDecoderOptions(resolveQrFlags({}), { variant: "mobile" }, { astc: false, bptc: false, etc2: false, s3tc: false, s3tcSrgb: false }).variant).toBe("mobile");
    expect(typedGLBActorDecoderOptions(resolveQrFlags({ options: "none" }), { variant: "optimized" })).toEqual({});
  });

  it("is no longer listed as diagnostic-only", () => {
    expect(DIAGNOSTIC_ONLY_FIELDS["createAuraApp.assets.variant"]).toBeUndefined();
  });
});

describe("model loading fetches the variant file", () => {
  it("createTypedGLBActor loads and verifies the mobile file", async () => {
    const actor = await createTypedGLBActor({ asset: refs.car!, id: "car-mobile", width: 64, height: 64, variant: "mobile" });
    try {
      expect(fetched).toEqual(["/aura-assets/car.mobile.glb"]);
      expect(actor.assetVariant).toMatchObject({ requested: "mobile", used: "mobile", verified: true, verification: "manifest" });
      expect(actor.asset.url).toBe("/aura-assets/car.mobile.glb");
    } finally { actor.dispose(); }
  });

  it("fails the integrity check when the variant digest does not match", async () => {
    await expect(createTypedGLBActor({ asset: refs.carWrongMobileHash!, id: "bad", width: 64, height: 64, variant: "mobile" })).rejects.toThrow();
    expect(fetched).toEqual(["/aura-assets/car.mobile.glb"]);
  });

  it("pins the SHA-256 of an unhashed variant on first load and checks later loads against it", async () => {
    const first = await createTypedGLBActor({ asset: refs.carNoMobileHash!, id: "unhashed", width: 64, height: 64, variant: "mobile" });
    try {
      expect(first.assetVariant).toMatchObject({ used: "mobile", verified: true, verification: "first-load-pinned" });
      expect(first.assetVariant?.warning?.code).toBe("ASSET_VARIANT_DIGEST_PINNED");
      expect(first.asset.hash).toBe(digest(morphCube));
      expect(fetched.every((url) => url === "/aura-assets/car.mobile.glb")).toBe(true);
      expect(pinnedAssetVariantDigest("/aura-assets/car.mobile.glb")).toBe(digest(morphCube));
    } finally { first.dispose(); }
    fetched = [];
    const second = await createTypedGLBActor({ asset: refs.carNoMobileHash!, id: "unhashed-2", width: 64, height: 64, variant: "mobile" });
    try {
      expect(second.assetVariant).toMatchObject({ verified: true, verification: "pinned" });
      expect(second.asset.hash).toBe(digest(morphCube));
    } finally { second.dispose(); }
  });

  it("shares one pin fetch between concurrent first loads", async () => {
    const [a, b] = await Promise.all([pinAssetVariantDigest("/aura-assets/car.mobile.glb"), pinAssetVariantDigest("/aura-assets/car.mobile.glb")]);
    expect(a.digest).toBe(digest(morphCube));
    expect(b.digest).toBe(a.digest);
    expect(fetched).toEqual(["/aura-assets/car.mobile.glb"]);
  });

  it("rejects a later load whose bytes differ from the pinned digest", async () => {
    const swapped = defineAuraAssets({
      swapped: { type: "model", format: "glb", url: "/aura-assets/car.opt.glb", hash: digest(car), variants: { mobile: "/aura-assets/swapped.mobile.glb" } }
    }) as unknown as Record<string, AuraAssetRef<"model">>;
    await pinAssetVariantDigest("/aura-assets/swapped.mobile.glb");
    FILES["/aura-assets/swapped.mobile.glb"] = car;
    await expect(createTypedGLBActor({ asset: swapped.swapped!, id: "swapped", width: 64, height: 64, variant: "mobile" })).rejects.toThrow(/integrity|SHA-256/i);
    // After an explicit clear, the replaced file pins afresh.
    clearAssetVariantPins("/aura-assets/swapped.mobile.glb");
    expect(pinnedAssetVariantDigest("/aura-assets/swapped.mobile.glb")).toBeUndefined();
  });

  it("persists pins in localStorage across sessions", async () => {
    const store = new Map<string, string>();
    const local = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
    const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", { value: local, configurable: true, writable: true });
    try {
      await pinAssetVariantDigest("/aura-assets/car.mobile.glb");
      expect(JSON.parse(store.get("aura3d.assetVariantPins.v1")!)).toEqual({ "http://localhost/aura-assets/car.mobile.glb": digest(morphCube) });
      resetAssetVariantPinsForTests(); // a new page: memory empty, storage kept
      fetched = [];
      expect(pinnedAssetVariantDigest("/aura-assets/car.mobile.glb")).toBe(digest(morphCube));
      expect((await pinAssetVariantDigest("/aura-assets/car.mobile.glb")).verification).toBe("pinned");
      expect(fetched).toEqual([]);
      clearAssetVariantPins();
      expect(store.has("aura3d.assetVariantPins.v1")).toBe(false);
    } finally {
      if (previous) Object.defineProperty(globalThis, "localStorage", previous);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });

  async function compiledActors(assetOptions: AuraAssetsOption | undefined): Promise<readonly ProductionRuntimeActorEntry[]> {
    const ctx = {
      renderer: undefined, assets: undefined, quality: { tier: "high" }, strict: false,
      flags: resolveQrFlags({ options: ["compiler"] }), degrade: () => {},
      canvas: { width: 800, height: 600 } as unknown as HTMLCanvasElement,
      environmentLighting: () => ({ color: [0, 0, 0], intensity: 0 }), collectedLights: [],
      runtimeWarnings: new Set<string>(), ...(assetOptions ? { assetOptions } : {})
    } as unknown as MountSceneCompileContext;
    const compiled = await compileScene(scene().add(model(refs.car!)).toJSON(), ctx);
    const entries = [...(compiled as unknown as { readonly actorEntries: readonly ProductionRuntimeActorEntry[] }).actorEntries];
    expect(entries).toHaveLength(1);
    const out = entries.map((entry) => ({ ...entry, variant: entry.actor.assetVariant }));
    compiled.dispose();
    return out as unknown as readonly ProductionRuntimeActorEntry[];
  }

  it("the compiled model() node requests the app-selected variant", async () => {
    // Earlier specs may have parsed the same digest-keyed file, so the shared parse cache can serve it
    // without a new fetch; whatever is fetched must be the selected file, and the actor names it.
    const urlOf = (entries: readonly ProductionRuntimeActorEntry[]) => (entries[0] as unknown as { variant: { used: string; url: string } }).variant;
    const mobile = await compiledActors({ variant: "mobile" });
    expect(urlOf(mobile)).toMatchObject({ used: "mobile", url: "/aura-assets/car.mobile.glb" });
    expect(fetched.every((url) => url === "/aura-assets/car.mobile.glb")).toBe(true);
    fetched = [];
    const source = await compiledActors({ variant: "source" });
    expect(urlOf(source)).toMatchObject({ used: "source", url: "/assets/car.source.glb" });
    expect(fetched).toEqual(["/assets/car.source.glb"]);
    fetched = [];
    const optimized = await compiledActors(undefined);
    expect(urlOf(optimized)).toMatchObject({ used: "optimized", url: "/aura-assets/car.opt.glb" });
    expect(fetched).toEqual(["/aura-assets/car.opt.glb"]);
  });
});
