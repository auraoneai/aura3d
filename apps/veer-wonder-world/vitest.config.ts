import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const appDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(appDir, "..", "..");
const exportsFile = path.join(repoRoot, "aura.exports.json");

type ResolutionRow = readonly [string, string, unknown?];

function loadWorkspaceAliases(): readonly { readonly find: string | RegExp; readonly replacement: string }[] {
  if (!existsSync(exportsFile)) return [];
  const registry = JSON.parse(readFileSync(exportsFile, "utf8")) as { paths: ResolutionRow[] };
  return registry.paths
    .filter(([specifier, target]) => !specifier.includes("*") && !target.includes("*"))
    .map(([find, target]) => ({ find, replacement: path.resolve(repoRoot, target) }))
    .sort((a, b) => b.find.length - a.find.length);
}

const sourceAliases = loadWorkspaceAliases();
const testHookNoop = {
  name: "wonder-world-node-test-hook-noop",
  enforce: "pre" as const,
  resolveId(source: string, importer: string | undefined) {
    if (source === "./testHook" && importer?.includes("packages/game/src/createGameCore")) {
      return "\0wonder-world-node-test-hook-noop";
    }
    return null;
  },
  load(id: string) {
    if (id === "\0wonder-world-node-test-hook-noop") {
      return "export function installGameTestHook() { return { presentLog: [], stepFrames: async () => {} }; }";
    }
    return null;
  }
};

export default defineConfig({
  root: appDir,
  plugins: [testHookNoop],
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts"],
    testTimeout: 30000,
    ...(sourceAliases.length > 0 ? { server: { deps: { inline: [/^@aura3d\//, /^@aura3d$/] } } } : {})
  },
  ...(sourceAliases.length > 0 ? { resolve: { alias: sourceAliases } } : {})
});
