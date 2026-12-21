/**
 * `engine-entry-imports` codemod against the 6.4.2 root: names that are live root exports again
 * (`AURA_PRIMITIVE_AXES`, the viseme morph helpers, `navigation`) stay on "@aura3d/engine" and are not
 * reported as deleted, while names whose destination is a subpath still move.
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createEngineEntryImportsCodemod } from "../../../packages/aura3d-cli/src/codemods/engine-entry-imports";

const run = (src: string) => createEngineEntryImportsCodemod().transform(src, "sample.ts");
// invariant: the codemod rewrites imports to `@aura3d/engine`, so every name it emits there must be a named export of
// the public root barrel (packages/engine/src/public/index.ts); a codemod naming a non-export produces broken user code.
const rootSource = readFileSync("packages/engine/src/public/index.ts", "utf8");

describe("engine-entry-imports codemod (6.4.2 root)", () => {
  it("keeps the restored root exports on the root without a deleted-name row", () => {
    const names = ["AURA_PRIMITIVE_AXES", "applyVisemeMorphInfluences", "visemeSampleToMorphInfluences", "navigation"];
    for (const name of names) expect(rootSource, `${name} must be a root export`).toMatch(new RegExp(`\\b${name}\\b`));
    const src = `import { ${names.join(", ")} } from "@aura3d/engine";\n`;
    const { code, rows } = run(src);
    expect(code).toBe(src);
    expect((rows ?? []).filter((row) => row.mapping === "none")).toEqual([]);
  });

  it("keeps the restored root types on the root", () => {
    const src = 'import type { VisemeSample, AuraVoiceVisemeTrack, AuraNavMeshHandle } from "@aura3d/engine";\n';
    const { code, rows } = run(src);
    expect(code).toBe(src);
    expect(rows ?? []).toEqual([]);
  });

  it("still moves a subpath-destined name and leaves the live root name in place", () => {
    const { code, rows } = run('import { AURA_PRIMITIVE_AXES, collectAuraSceneEvidence } from "@aura3d/engine";\n');
    expect(code).toContain('import { AURA_PRIMITIVE_AXES } from "@aura3d/engine";');
    expect(code).toContain('import { collectAuraSceneEvidence } from "@aura3d/engine/devtools";');
    expect(rows).toEqual([expect.objectContaining({ mapping: "exact", target: "@aura3d/engine/devtools" })]);
  });
});
