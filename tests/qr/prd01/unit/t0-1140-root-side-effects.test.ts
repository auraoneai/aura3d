/**
 * #1140 follow-up: the published `@aura3d/engine` tarball ships every
 * workspace package under the ROOT `dist/<pkg>/` tree with its imports
 * rewritten to relative paths (tools/finalize-dist). Those files are governed
 * by the root package.json, so a root `"sideEffects": false` dropped the lane
 * barrels from every scaffolded app's production bundle: createAuraApp then
 * mounted on the stub program cache ("program-generator-missing").
 *
 * The lane globs alone are not enough: `public/index.ts` reaches the lanes
 * through a bare `import "../lanes/index.js"`, and Rollup/esbuild never
 * execute a side-effect-free barrel's own imports (L4 bundle diag on run
 * 38276326492: lanes `hasModuleSideEffects: true`, `isIncluded: false`). The
 * public entry itself must be side-effectful.
 *
 * Since the 6.1 lean-bundle split (67548f711e, 8bf5ddc769) the public entry
 * has no bare imports at all: `createAuraApp` loads the lane barrels through
 * `import("../../lanes/core.js")` in its lazily booting runtime, and a
 * dynamically imported module always executes. The public entry is then
 * side-effect free by design (so unused exports tree-shake); the guard is
 * that it carries no bare import (which would need the allowlist again) and
 * that the boot path really awaits the side-effectful lane core.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

/** package.json `sideEffects` glob semantics (`*` within a segment, `**` across segments). */
function globToRegExp(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\//g, "\u0000")
    .replace(/\*\*/g, "\u0001")
    .replace(/\*/g, "[^/]*")
    .replace(/\u0000/g, "(?:.*/)?")
    .replace(/\u0001/g, ".*");
  return new RegExp(`^${escaped}$`);
}

/** Every file a concrete (or glob) path would name is matched by some allowlist glob. */
function covers(globs: readonly string[], path: string): boolean {
  if (globs.includes(path)) return true;
  // A glob path is covered when an allowlist glob matches a representative file of it.
  const sample = path.replace(/\*\*\//g, "x/").replace(/\*/g, "x");
  return globs.some((glob) => globToRegExp(glob).test(sample));
}

describe("#1140: root @aura3d/engine manifest keeps the lane side effects", () => {
  it("re-roots every package dist sideEffects glob under ./dist/<pkg>/", () => {
    const root = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as { sideEffects?: unknown };
    expect(Array.isArray(root.sideEffects)).toBe(true);
    const globs = root.sideEffects as string[];
    const missing: string[] = [];
    for (const dir of readdirSync(join(repoRoot, "packages"))) {
      const manifest = join(repoRoot, "packages", dir, "package.json");
      if (!existsSync(manifest)) continue;
      const sideEffects = (JSON.parse(readFileSync(manifest, "utf8")) as { sideEffects?: unknown }).sideEffects;
      if (!Array.isArray(sideEffects)) continue;
      for (const glob of sideEffects as string[]) {
        if (!glob.startsWith("./dist/")) continue;
        const rerooted = `./dist/${dir}/${glob.slice("./dist/".length)}`;
        if (!covers(globs, rerooted)) missing.push(rerooted);
      }
    }
    expect(missing).toEqual([]);
    expect(globs).toContain("./dist/engine/lanes/**/*.js");
    expect(globs).toContain("./dist/rendering/lanes/**/*.js");
  });

  it("the public entry reaches the lanes only through the awaited lane-core import (no droppable bare import)", () => {
    // Rollup (Vite) drops a side-effect-free module's bare imports (proven on L4), so any bare import in the
    // public entry would need the entry allowlisted again (src for apps aliasing source, dist for the tarball).
    const engine = JSON.parse(readFileSync(join(repoRoot, "packages/engine/package.json"), "utf8")) as { sideEffects?: string[] };
    const root = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as { sideEffects: string[] };
    const publicEntry = readFileSync(join(repoRoot, "packages/engine/src/public/index.ts"), "utf8");
    const bareImports = [...publicEntry.matchAll(/^\s*import\s+["']([^"']+)["']/gm)].map((m) => m[1]);
    if (bareImports.length > 0) {
      expect(engine.sideEffects).toEqual(expect.arrayContaining(["./src/public/index.ts", "./dist/public/index.js"]));
      expect(root.sideEffects).toContain("./dist/engine/public/index.js");
    }
    // The lane barrels themselves stay side-effectful in every manifest that governs them...
    expect(covers(engine.sideEffects ?? [], "./src/lanes/core.ts")).toBe(true);
    expect(covers(engine.sideEffects ?? [], "./dist/lanes/core.js")).toBe(true);
    expect(covers(root.sideEffects, "./dist/engine/lanes/core.js")).toBe(true);
    // ...and createAuraApp's full runtime awaits them before any app is created.
    expect(publicEntry).toMatch(/export \{ createAuraApp \} from "\.\.\/agent-api\/app\/createAuraApp\.js"/);
    const facade = readFileSync(join(repoRoot, "packages/engine/src/agent-api/app/deferredFullApp.ts"), "utf8");
    expect(facade).toMatch(/import\("\.\.\/\.\.\/lanes\/core\.js"\)/);
  });
});
