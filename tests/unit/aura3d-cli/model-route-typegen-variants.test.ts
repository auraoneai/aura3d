// C-17: `aura3d assets typegen --route` records each model's alternate files with their own digests, so
// `createAuraApp({ assets: { variant: "source" | "mobile" } })` loads them SHA-256 checked.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { writeRouteTypedAssets } from "../../../packages/aura3d-cli/src/asset-route-typegen";
import type { AuraCliAssetManifest } from "../../../packages/aura3d-cli/src/asset-core-types";

const SOURCE = `sha256-${"a".repeat(64)}`;
const DERIVED = `sha256-${"b".repeat(64)}`;
const MOBILE = `sha256-${"c".repeat(64)}`;
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function generate(derived: Record<string, unknown>, files: Record<string, Uint8Array> = {}, sourceHash: string = SOURCE): string {
  const root = mkdtempSync(join(tmpdir(), "aura-route-variants-"));
  dirs.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  for (const [rel, bytes] of Object.entries(files)) {
    mkdirSync(join(root, rel, ".."), { recursive: true });
    writeFileSync(join(root, rel), bytes);
  }
  writeFileSync(join(root, "src", "main.ts"), 'import { assets } from "./aura-assets.route";\nvoid assets.robot;\n');
  const manifest = {
    schema: "aura3d.assets/1.0", assetBasePath: "/aura-assets", outputDir: "public/aura-assets", typegen: "src/aura-assets.ts",
    assets: [{
      id: "robot", type: "model", format: "glb", source: "x/robot.glb", outputPath: "public/aura-assets/robot.glb",
      url: "/aura-assets/robot.glb", hash: sourceHash, sizeBytes: 10, materials: [], animations: [], textures: [], warnings: [],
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

  it("hashes a mobile file the manifest recorded no digest for (older optimize output)", () => {
    const bytes = new TextEncoder().encode("mobile glb bytes");
    const expected = `sha256-${createHash("sha256").update(bytes).digest("hex")}`;
    const code = generate({ mobileUrl: "/aura-assets/robot.cccccccc.mobile.glb" }, { "public/aura-assets/robot.cccccccc.mobile.glb": bytes });
    expect(code).toContain(`"sourceHash":"${SOURCE}"`);
    expect(code).toContain(`"mobileHash":"${expected}"`);
  });

  it("finds the mobile file beside the derived output when it is outside assetBasePath", () => {
    const bytes = new TextEncoder().encode("sibling");
    const expected = `sha256-${createHash("sha256").update(bytes).digest("hex")}`;
    const code = generate({ mobileUrl: "/cdn/robot.mobile.glb" }, { "public/aura-assets/robot.mobile.glb": bytes });
    expect(code).toContain(`"mobileHash":"${expected}"`);
  });

  it("fails loudly when an unhashed mobile file is missing on disk", () => {
    expect(() => generate({ mobileUrl: "/aura-assets/robot.cccccccc.mobile.glb" })).toThrow(/mobile variant .* no recorded SHA-256 .* not found on disk/);
  });

  it("hashes the source file when the source digest is not a SHA-256", () => {
    const bytes = new TextEncoder().encode("source");
    const expected = `sha256-${createHash("sha256").update(bytes).digest("hex")}`;
    const code = generate({ mobileUrl: "/aura-assets/robot.cccccccc.mobile.glb", mobileHash: MOBILE }, { "public/aura-assets/robot.glb": bytes }, "md5-deadbeef");
    expect(code).toContain(`"sourceHash":"${expected}"`);
  });

  it("every emitted variant URL carries its digest", () => {
    const code = generate({ mobileUrl: "/aura-assets/robot.cccccccc.mobile.glb", mobileHash: MOBILE });
    const variants = JSON.parse(/variants: (\{.*\}),/.exec(code)![1]!) as Record<string, string>;
    expect(Object.keys(variants).sort()).toEqual(["mobile", "mobileHash", "source", "sourceHash"]);
  });
});

describe("assets optimize records variant digests", () => {
  it("writes mobileHash whenever it writes mobileUrl, and sourceHash on every derived record", () => {
    const source = readFileSync("tools/asset-optimize/index.ts", "utf8");
    const record = source.slice(source.indexOf("(target as { derived?: unknown }).derived = {"));
    expect(record).toMatch(/mobileUrl,\s*\.\.\.\(mobileDigest \? \{ mobileHash: mobileDigest \} : \{\}\)/);
    expect(record).toContain("sourceHash: `sha256-${sourceHash}`");
    // mobileDigest is assigned in the same branch that writes the mobile file and sets mobileUrl.
    const branch = source.slice(source.indexOf("if (result.mobile) {"), source.indexOf("let collisionUrl"));
    expect(branch).toContain("mobileUrl = ");
    expect(branch).toContain("mobileDigest = `sha256-${mobileFullHash}`");
  });
});
