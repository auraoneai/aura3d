import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import type { RecastModule } from "../../../packages/navigation-recast/src/index.js";

describe("optional Recast navigation boundary", () => {
  it("enters the engine only as an optional peer and stays out of recommended runtime dependencies", () => {
    const engine = JSON.parse(readFileSync("packages/engine/package.json", "utf8"));
    expect(engine.dependencies).not.toHaveProperty("@aura3d/navigation-recast");
    expect(engine.peerDependencies).toEqual(expect.objectContaining({ "@aura3d/navigation-recast": "workspace:*" }));
    expect(engine.peerDependenciesMeta?.["@aura3d/navigation-recast"]).toEqual({ optional: true });

    const root = JSON.parse(readFileSync("package.json", "utf8"));
    expect(root.dependencies).not.toHaveProperty("recast-navigation");
    // 3bce07cb7 moved recast-navigation from optionalDependencies to an
    // optional peer (runtime lazy-loads it); docs/migration/4-to-5.md §3
    // records the optional peer `recast-navigation` `0.43.1` for 5.0.
    expect(root.optionalDependencies ?? {}).not.toHaveProperty("recast-navigation");
    expect(root.peerDependencies).toEqual(expect.objectContaining({ "recast-navigation": "0.43.1" }));
    expect(root.peerDependenciesMeta?.["recast-navigation"]).toEqual({ optional: true });

    for (const path of ["packages/rendering/package.json", "packages/product-studio/package.json"]) {
      // invariant: source must keep `@aura3d/navigation-recast` — enters the engine only as an optional peer and stays out of recommended runtime dependenci
      expect(readFileSync(path, "utf8"), path).not.toContain("@aura3d/navigation-recast");
      expect(readFileSync(path, "utf8"), path).not.toContain("recast-navigation");
    }
  });

  it("pins the selected external implementation exactly", () => {
    const manifest = JSON.parse(readFileSync("packages/navigation-recast/package.json", "utf8"));
    expect(manifest.dependencies).toEqual({ "recast-navigation": "0.43.1" });
    expect(manifest.sideEffects).toBe(false);
  });

  it("bundles without Recast installed and defers the missing peer error to explicit use", async () => {
    const entry = mkdtempSync(join(tmpdir(), "aura3d-recast-optional-"));
    try {
      const result = await build({
        stdin: {
          contents: readFileSync("packages/navigation-recast/src/index.ts", "utf8"),
          resolveDir: entry,
          loader: "ts"
        },
        platform: "browser",
        format: "esm",
        bundle: true,
        write: false
      });
      const script = Buffer.from(result.outputFiles[0]!.text).toString("base64");
      const { createRecastNavigation } = await import(/* @vite-ignore */ `data:text/javascript;base64,${script}`) as
        typeof import("../../../packages/navigation-recast/src/index.js");
      await expect(createRecastNavigation()).rejects.toThrow(/peer unavailable.*recast-navigation/);
      await expect(createRecastNavigation({
        moduleLoader: async () => ({ init: async () => {} }) as RecastModule
      })).rejects.toThrow(/generators unavailable.*recast-navigation\/generators/);
    } finally {
      rmSync(entry, { recursive: true, force: true });
    }
  });
});
