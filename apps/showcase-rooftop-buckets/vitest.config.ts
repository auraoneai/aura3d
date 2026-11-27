import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Route-local unit tests: the pure table/rules/session sim and the scene builder
// (art-direction audit). @aura3d specifiers resolve to workspace sources.
const appDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(appDir, "..", "..");
const exportsFile = path.join(repoRoot, "aura.exports.json");
type ResolutionRow = readonly [string, string, unknown?];
const aliases = existsSync(exportsFile)
  ? (JSON.parse(readFileSync(exportsFile, "utf8")) as { paths: ResolutionRow[] }).paths
    .filter(([specifier, target]) => !specifier.includes("*") && !target.includes("*"))
    .map(([find, target]) => ({ find, replacement: path.resolve(repoRoot, target) }))
    .sort((a, b) => b.find.length - a.find.length)
  : [];

export default defineConfig({
  root: appDir,
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts"],
    testTimeout: 60_000,
    server: { deps: { inline: [/^@aura3d\//, /^@aura3d$/] } }
  },
  resolve: { alias: aliases }
});
