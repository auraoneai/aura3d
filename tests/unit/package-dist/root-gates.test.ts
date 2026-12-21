import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, test } from "vitest";
import { importEnginePackageViaNode } from "./package-dist-helpers.js";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const tempDirs: string[] = [];
/**
 * Importing the CLI dist graph cold (vite-node transforms every emitted module) and running release validation on a
 * scratch project takes ~5 s on the shared ACR runner; these cases do real work, so they get an explicit budget.
 */
const CLI_DIST_TIMEOUT_MS = 60_000;

/**
 * Every case imports or runs built output: the CLI dist, the asset-index dist and the root engine dist
 * (`@aura3d/engine` resolves to dist/engine/public/index.js). The remote runner builds first and runs this
 * file in its packed stage (tools/remote-acr/source5-run.sh `package-dist-unit`, after `pnpm build`); the
 * source unit shards exclude it. A local source checkout without `pnpm build` skips with the reason. With
 * `CI` set a missing dist is not skipped, so a broken build cannot pass as a skip.
 */
const REQUIRED_DIST = [
  "packages/aura3d-cli/dist/index.js",
  "packages/aura3d-cli/dist/cli.js",
  "packages/asset-index/dist/index.js",
  "dist/engine/public/index.js"
];
const missingDist = REQUIRED_DIST.filter((path) => !existsSync(join(repoRoot, path)));
const skipWithoutDist = missingDist.length > 0 && !process.env.CI;
const distSkipNote = skipWithoutDist ? ` [skipped: built dist missing (${missingDist.join(", ")}); run \`pnpm build\` first]` : "";

describe.skipIf(skipWithoutDist)(`package/dist root gate parity${distSkipNote}`, () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  test("CLI dist includes extracted root-gate modules and loads intended exports", async () => {
    const requiredFiles = [
      "asset-constants.js",
      "asset-core-types.js",
      "asset-inspection-types.js",
      "asset-manifest.js",
      "asset-readiness-types.js",
      "asset-source-ast.js",
      "asset-source-roles.js",
      "asset-source-validation.js",
      "character-assembly-types.js",
      "cli-options.js",
      "pull-bridge/scoring.js",
      "pull-bridge/types.js",
    ];

    for (const file of requiredFiles) {
      expect(existsSync(join(repoRoot, "packages/aura3d-cli/dist", file)), file).toBe(true);
    }

    const cli = await importDistModule("../../../packages/aura3d-cli/dist/index.js");
    expectExportedFunction(cli, "addAsset");
    expectExportedFunction(cli, "validateAssets");
    expectExportedFunction(cli, "readRenderedProbeMetadata");

    const bridge = await importDistModule("../../../packages/aura3d-cli/dist/pull-bridge.js");
    expectExportedFunction(bridge, "scoreResolveCandidate");
    expectExportedFunction(bridge, "rankResolveCandidates");
    expectExportedFunction(bridge, "selectPullable");
    expectExportedFunction(bridge, "toResolveConstraints");
  }, CLI_DIST_TIMEOUT_MS);

  test("CLI dist validation rejects rendered-probe, role-quality, and AST bypass failures", async () => {
    const cli = await importDistModule("../../../packages/aura3d-cli/dist/index.js");
    const projectDir = createProject();
    const sourceFile = join(projectDir, "assets", "dist-fighter.gltf");
    writeFileSync(sourceFile, JSON.stringify(createGltfFixture()));
    writeFileSync(join(projectDir, "public", "aura-assets", "fake-fighter.probe.png"), "not-a-png");

    const probeJson = {
      renderedProbe: {
        url: "/aura-assets/fake-fighter.probe.png",
        kind: "browser-screenshot",
        renderer: "createAuraApp",
        route: "dist-package-fixture",
        sha256: `sha256-${"0".repeat(64)}`,
        assetHash: `sha256-${"1".repeat(64)}`,
        width: 640,
        height: 360,
        nonBlankPixels: 42,
        colorBuckets: 1,
        checkedAt: "2026-06-20T00:00:00.000Z",
        foregroundBounds: { x: 0, y: 0, width: 16, height: 16 },
      },
    };
    writeFileSync(join(projectDir, "fake-fighter.probe.json"), `${JSON.stringify(probeJson, null, 2)}\n`);
    const renderedProbe = exportedFunction(cli, "readRenderedProbeMetadata")({ projectDir, file: "fake-fighter.probe.json" });

    exportedFunction(cli, "addAsset")({
      projectDir,
      file: "assets/dist-fighter.gltf",
      name: "distFighter",
      sourcePage: "https://example.test/dist-fighter",
      downloadUrl: "https://example.test/dist-fighter.glb",
      sourceUrl: "https://example.test/dist-fighter",
      license: "CC0-1.0",
      licenseName: "CC0 1.0 Universal",
      licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
      author: "Fixture Author",
      sourceFamily: "test-fixture",
      retrievedAt: "2026-06-20T00:00:00.000Z",
      quality: "release",
      role: "product",
      suitabilityReason: "Release product viewer candidate with retained rendered probe evidence.",
      renderedProbe,
    });
    patchManifestAsset(projectDir, "distFighter", {
      materials: [],
      materialMetadata: [],
      textures: [],
      hierarchy: { nodeCount: 1, meshCount: 1, materialCount: 0, textureCount: 0, animationClipCount: 0, skinCount: 0, morphTargetCount: 0, rootNodeNames: ["Root"], maxDepth: 1, messages: [] },
    });
    writeFileSync(join(projectDir, "src", "main.ts"), "import { model } from \"@aura3d/engine\";\nmodel(\"distFighter\");\n");

    const report = objectRecord(exportedFunction(cli, "validateAssets")({ projectDir, release: true, source: true }));
    const warnings = arrayStrings(report["warnings"]).join("\n");

    expect(report["ok"]).toBe(false);
    expect(warnings).toContain("renderedProbe artifact is not PNG screenshot proof");
    expect(warnings).toContain("role-aware release product validation requires readable material evidence");
    expect(warnings).toContain("role-aware release product validation requires texture evidence");
    expect(arrayStrings(report["failures"]).join("\n")).toContain("raw model string id \"distFighter\"");
  }, CLI_DIST_TIMEOUT_MS);

  test("asset-index and root engine dist exports preserve package metadata contracts", async () => {
    const assetIndex = await importDistModule("../../../packages/asset-index/dist/index.js");
    expectExportedFunction(assetIndex, "normalizeLicense");
    expectExportedFunction(assetIndex, "scoreAsset");
    expectExportedFunction(assetIndex, "matchesConstraints");
    // The hosted catalog adapter is retired; search runs over open, licence-clear sources only.
    expect(assetIndex["createAuraIndexAdapter"]).toBeUndefined();
    expect(assetIndex["IndexStore"]).toBeUndefined();
    const sample = {
      id: "poly-haven:street_lamp_01",
      source: "poly-haven",
      title: "Street Lamp 01",
      tags: ["street", "lamp"],
      format: "glb",
      license: { spdx: "CC0-1.0", redistributable: true, commercialUse: true, attributionRequired: false },
      downloadUrl: "https://cdn.example/street_lamp_01.glb",
    };
    expect(exportedFunction(assetIndex, "scoreAsset")(sample, "street lamp")).toBeGreaterThan(0);
    expect(exportedFunction(assetIndex, "matchesConstraints")(sample, { license: ["CC0"] })).toBe(true);

    const engine = importEnginePackageViaNode(repoRoot);
    expect(engine["createAuraApp"]).toBe("function");
    expect(engine["model"]).toBe("function");
    // QR-15 T5 public surface collapse (bf1789b06): the root `.` export is dist/engine/public/index.js.
    expect(engine["resolved"]).toContain("/dist/engine/public/index.js");
  });

  test("the legacy physics subpath also prepares the browser root's eager physics", () => {
    const script = `
      import assert from "node:assert/strict";
      import * as browser from "@aura3d/engine/physics";
      import * as legacy from "./dist/physics/index.js";
      const { ensurePhysics, PhysicsWorld } = browser;
      import { legacyPhysicsWorldAccess } from "#aura3d/legacy-physics-access";
      assert.match(import.meta.resolve("@aura3d/engine/physics"), /\\/dist\\/engine\\/public\\/browser-physics\\.js$/);
      assert.deepEqual(Object.keys(browser).sort(), Object.keys(legacy).sort());
      for (const name of Object.keys(legacy)) assert.equal(browser[name], legacy[name], name);
      assert.throws(() => legacyPhysicsWorldAccess.requireReady(), /preloadPhysics/);
      assert.ok(await ensurePhysics());
      assert.equal(legacyPhysicsWorldAccess.requireReady(), PhysicsWorld);
    `;
    execFileSync(process.execPath, ["--conditions=browser", "--input-type=module", "-e", script], { cwd: repoRoot });
  });

  test("built CLI bin exposes the public root-gate command surface", () => {
    const rootHelp = runCli("--help");
    const addHelp = runCli("assets", "add", "--help");

    // The role vocabulary grew after QR-05 (hero, enemy, backdrop, proxy, hdri, ...); the built help
    // must print the current source list (packages/aura3d-cli/src/cli-help.ts assetRoleUsage).
    const roleUsage = /export const assetRoleUsage =\s*"([^"]+)"/.exec(readFileSync(join(repoRoot, "packages/aura3d-cli/src/cli-help.ts"), "utf8"))?.[1];
    expect(roleUsage).toBeDefined();
    for (const role of ["character", "vehicle", "world", "environment", "track", "product", "weapon", "prop", "set-dressing", "debug", "abstract", "unknown"]) {
      // invariant: source must keep `<role>` in `assetRoleUsage` (cli-help.ts) — built CLI help advertises every asset role the root gates accept for `--role`
      expect(roleUsage!.split("|")).toContain(role);
    }
    expect(rootHelp).toContain("--rendered-probe-json");
    expect(rootHelp).toContain(`--role ${roleUsage}`);
    expect(addHelp).toContain("--rendered-probe-json");
    expect(addHelp).toContain(`--role ${roleUsage}`);
  });
});

function createProject(): string {
  const projectDir = mkdtempSync(join(tmpdir(), "aura3d-package-dist-"));
  tempDirs.push(projectDir);
  mkdirSync(join(projectDir, "assets"), { recursive: true });
  mkdirSync(join(projectDir, "public", "aura-assets"), { recursive: true });
  mkdirSync(join(projectDir, "src"), { recursive: true });
  return projectDir;
}

function createGltfFixture(): Record<string, unknown> {
  return {
    asset: { version: "2.0", extras: { aura3d: { orientation: { forwardAxis: "+z", upAxis: "+y" } } } },
    materials: [{ name: "body" }],
    meshes: [{ name: "Body", primitives: [{}] }],
    nodes: [{ name: "Root", mesh: 0 }],
    images: [{ uri: "data:image/png;base64,AA==" }],
    accessors: [{ min: [-1, 0, -1], max: [1, 2, 1] }],
  };
}

function patchManifestAsset(projectDir: string, id: string, patch: Record<string, unknown>): void {
  const manifestPath = join(projectDir, "aura.assets.json");
  const root = objectRecord(JSON.parse(readFileSync(manifestPath, "utf8")));
  const assets = arrayRecords(root["assets"]);
  root["assets"] = assets.map((asset) => asset["id"] === id ? { ...asset, ...patch } : asset);
  writeFileSync(manifestPath, `${JSON.stringify(root, null, 2)}\n`);
}

function objectRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Expected JSON object.");
  }
  return Object.fromEntries(Object.entries(value));
}

function arrayStrings(value: unknown): readonly string[] {
  if (!Array.isArray(value)) throw new Error("Expected JSON array.");
  return value.map((entry) => {
    if (typeof entry !== "string") throw new Error("Expected string array entry.");
    return entry;
  });
}

function arrayRecords(value: unknown): readonly Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new Error("Expected JSON array.");
  return value.map(objectRecord);
}

async function importDistModule(specifier: string): Promise<Record<string, unknown>> {
  return objectRecord(await import(specifier));
}

function expectExportedFunction(module: Record<string, unknown>, name: string): void {
  expect(module[name]).toBeTypeOf("function");
}

function exportedFunction(module: Record<string, unknown>, name: string): (...args: readonly unknown[]) => unknown {
  const value = module[name];
  if (!isUnknownFunction(value)) throw new Error(`Expected ${name} to be exported as a function.`);
  return value;
}

function isUnknownFunction(value: unknown): value is (...args: readonly unknown[]) => unknown {
  return typeof value === "function";
}

function runCli(...args: readonly string[]): string {
  return execFileSync(process.execPath, [join(repoRoot, "packages/aura3d-cli/dist/cli.js"), ...args], {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}
