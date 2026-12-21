/**
 * Leftovers item 5 (C-17 `assets.variant`): a mobile variant whose typed module records no digest must never load
 * unchecked. The runtime pins the SHA-256 of its first load and checks every later load against the pin.
 *
 * - `asset-variant-unhashed`: a fresh pin store; the morph cube loads as the car's unhashed mobile variant. The probe
 *   recomputes the file's SHA-256 in the page and compares it with the pin the runtime stored.
 * - `asset-variant-pinned`: the same load with the correct pin already stored (a later session): loads checked against the stored pin.
 * - `asset-variant-tampered`: a wrong pin is stored before mount, simulating a file swapped after its first load; the
 *   mount must fail with an integrity error (body[data-aura3d-ready="error"]).
 */
import { camera, defineAuraAssets, lights, model, primitives, material, scene } from "@aura3d/engine";
import type { LeftoverCase, LeftoverCaseTable } from "./types";

const OPTIMIZED = "/tests/fixtures/gltf-multipart/body-and-four-wheels.glb";
const MOBILE = "/fixtures/asset-corpus/animated-morph-cube.glb";
const PIN_KEY = "aura3d.assetVariantPins.v1";

async function sha256Of(url: string): Promise<string> {
  const bytes = await (await fetch(url, { cache: "no-store" })).arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return `sha256-${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

function readPins(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(PIN_KEY) ?? "{}") as Record<string, string>; } catch { return {}; }
}

async function variantCase(pin: "none" | "correct" | "wrong"): Promise<LeftoverCase> {
  const mobileAbs = new URL(MOBILE, location.href).href;
  const mobileDigest = await sha256Of(MOBILE);
  localStorage.removeItem(PIN_KEY);
  if (pin !== "none") {
    localStorage.setItem(PIN_KEY, JSON.stringify({ [mobileAbs]: pin === "correct" ? mobileDigest : `sha256-${"0".repeat(64)}` }));
  }
  const assets = defineAuraAssets({
    // No `mobileHash`: the shape of a typed module generated before variant digests were recorded.
    car: { type: "model", format: "glb", url: OPTIMIZED, hash: await sha256Of(OPTIMIZED), variants: { mobile: MOBILE } }
  });
  return {
    scene: scene()
      .background("#10141c")
      .camera(camera.perspective({ position: [0, 1.6, 4], target: [0, 0.4, 0], fov: 45 }))
      .add(lights.directional({ position: [4, 10, 6], target: [0, 0, 0], intensity: 2.5 }))
      .add(lights.ambient({ intensity: 0.4 }))
      .add(primitives.plane({ name: "floor", size: [10, 10], material: material.pbr({ color: "#2c3340", roughness: 0.9 }) }))
      .add(model(assets.car, { name: "variant-model" })),
    appOptions: { assets: { variant: "mobile" } },
    afterReady: (app) => {
      const diagnostics = app.diagnostics();
      const entry = diagnostics.assets.find((asset) => asset.id === "car");
      const pinned = readPins()[mobileAbs];
      return {
        url: entry?.url,
        variant: entry?.variant,
        pinWarning: diagnostics.warnings.some((warning) => warning.startsWith("ASSET_VARIANT_DIGEST_PINNED")),
        unverifiedWarning: diagnostics.warnings.some((warning) => warning.includes("ASSET_VARIANT_UNVERIFIED")),
        pinnedDigest: pinned,
        fileDigest: mobileDigest,
        pinMatchesFile: pinned === mobileDigest,
        errors: diagnostics.errors.map((error) => typeof error === "string" ? error : JSON.stringify(error))
      };
    }
  };
}

export const ASSET_CASES: LeftoverCaseTable = {
  "asset-variant-unhashed": () => variantCase("none"),
  "asset-variant-pinned": () => variantCase("correct"),
  "asset-variant-tampered": () => variantCase("wrong")
};
