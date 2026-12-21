// C-17: `aura3d assets typegen --route` records each model's alternate files with their own digests, so
// `createAuraApp({ assets: { variant: "source" | "mobile" } })` loads them SHA-256 checked.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { writeRouteTypedAssets } from "../../../packages/aura3d-cli/src/asset-route-typegen";
import type { AuraCliAssetManifest } from "../../../packages/aura3d-cli/src/asset-core-types";

const SOURCE = `sha256-${"a".repeat(64)}`;
const DERIVED = `sha256-${"b".repeat(64)}`;
const MOBILE = `sha256-${"c".repeat(64)}`;
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function generate(derived: Record<string, unknown>): string {
  const root = mkdtempSync(join(tmpdir(), "aura-route-variants-"));
  dirs.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "main.ts"), 'import { assets } from "./aura-assets.route";\nvoid assets.robot;\n');
  const manifest = {
    schema: "aura3d.assets/1.0", assetBasePath: "/aura-assets", outputDir: "public/aura-assets", typegen: "src/aura-assets.ts",
    assets: [{
      id: "robot", type: "model", format: "glb", source: "x/robot.glb", outputPath: "public/aura-assets/robot.glb",
      url: "/aura-assets/robot.glb", hash: SOURCE, sizeBytes: 10, materials: [], animations: [], textures: [], warnings: [],
      derived: { url: "/aura-assets/robot.bbbbbbbb.glb", hash: DERIVED, outputPath: "public/aura-assets/robot.bbbbbbbb.glb",
        profile: "web", steps: [], requiredDecoders: [], lods: [], measurements: { before: {}, after: {} }, ...derived }
    }]
  } as unknown as AuraCliAssetManifest;
  const result = writeRouteTypedAssets({ projectDir: root, route: ".", manifest });
  expect(result.ok).toBe(true);
  return readFileSync(result.path, "utf8");
}

describe("model route typegen variants", () => {
  it("emits source and mobile digests beside their URLs", () => {
    const code = generate({ mobileUrl: "/aura-assets/robot.cccccccc.mobile.glb", mobileHash: MOBILE });
    expect(code).toContain(`variants: {"source":"/aura-assets/robot.glb","mobile":"/aura-assets/robot.cccccccc.mobile.glb","sourceHash":"${SOURCE}","mobileHash":"${MOBILE}"}`);
    expect(code).toContain("readonly sourceHash?: string; readonly mobileHash?: string");
  });

  it("omits a mobile digest the manifest never recorded (older optimize output)", () => {
    const code = generate({ mobileUrl: "/aura-assets/robot.cccccccc.mobile.glb" });
    expect(code).toContain(`"sourceHash":"${SOURCE}"`);
    expect(code).not.toContain("mobileHash\":");
  });
});
