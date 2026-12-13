import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Metafile } from "esbuild";
import { esbuildDependencyReport, historicalEsbuildEntries } from "../../../tools/packed-consumer-check/r187-esbuild";

describe("r187 esbuild clean consumer", () => {
  it("replays the four documented browser entries and rejects ambiguous listings", () => {
    const path = new URL("../../../docs/comparisons/threejs-r187-parity/plan/evidence/probes.md", import.meta.url);
    const listing = readFileSync(path, "utf8");
    const entries = historicalEsbuildEntries(listing);
    expect(Object.keys(entries)).toEqual(["glass", "snap", "paired", "omit"]);
    for (const entry of Object.values(entries)) expect(entry).toContain("from '@aura3d/engine'");
    expect(entries.glass).toContain("thickness:1.2");
    expect(() => historicalEsbuildEntries(`${listing}\n${listing}`)).toThrow("exactly one glass.mjs listing");
  });

  it("records original and resolved optional edges, emitted externals and polyfills", () => {
    const recast = "node_modules/@aura3d/engine/dist/navigation-recast/index.js";
    const packedRapier = "node_modules/@aura3d/engine/dist/physics-rapier/runtime.js";
    const polyfill = "node_modules/node-stdlib-browser/index.js";
    const rapier = "node_modules/@dimforge/rapier3d-compat/rapier.js";
    const edges: Metafile["inputs"][string]["imports"] = [
      { kind: "dynamic-import", path: recast, original: "@aura3d/navigation-recast" },
      { kind: "dynamic-import", path: "node:fs", external: true },
      { kind: "import-statement", path: rapier, original: "@dimforge/rapier3d-compat" },
      { kind: "import-statement", path: polyfill, original: "path" },
      { kind: "dynamic-import", path: recast, original: "../../navigation-recast/index.js" },
      { kind: "import-statement", path: packedRapier, original: "../../physics-rapier/runtime.js" },
      { kind: "import-statement", path: "./mesh.js" }
    ];
    const graph: Metafile = {
      inputs: { "cube.mjs": { bytes: 10, imports: edges } },
      outputs: {
        "bundle.js": {
          bytes: 32, exports: [], imports: [{ kind: "dynamic-import", path: "node:fs", external: true }],
          inputs: { [recast]: { bytesInOutput: 5 }, [polyfill]: { bytesInOutput: 7 }, [rapier]: { bytesInOutput: 15 } }
        }
      }
    };
    expect(esbuildDependencyReport(graph)).toMatchObject({
      moduleEdges: edges.slice(0, -1).map(edge => ({ importer: "cube.mjs", ...edge })),
      outputExternals: [{ output: "bundle.js", kind: "dynamic-import", path: "node:fs", external: true }],
      retainedOptionalPackages: ["@dimforge/rapier3d-compat"],
      retainedNodePolyfills: ["node-stdlib-browser"],
      engineSubtrees: { "navigation-recast": 5 }
    });
  });
});
