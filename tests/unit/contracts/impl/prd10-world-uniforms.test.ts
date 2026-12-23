/**
 * PRD-10 world shaders only declare uniforms the RenderDevice can upload.
 *
 * WebGL2 MultiDraw (WebGL2DrawCallBinder.uploadUniforms) picks the GL setter
 * from the declared uniform type (GU47 phase 2, 90bbc7c2e7): `vec4[N]`
 * uploads with uniform4fv, `vec3[N]` with uniform3fv, `float[N]` with
 * uniform1fv and `mat4[N]` with uniformMatrix4fv, whatever N is (see
 * tests/unit/gu47/eb/uniform-array-upload.test.ts and
 * tests/unit/rendering/interactive-grass-ring-uniforms.test.ts). Before that,
 * the setter came from the value length alone, so this lint also banned
 * vec4[2..4] and non-vec4 arrays; that rule is gone with the length-only path.
 * World shaders feed JS numbers to every uniform, so an `int`/`bool` uniform
 * (lost its layer count / wave speeds on Path S terrain and water, #491) is
 * still banned. Raw-GL test helpers (terrainGpuHeightReadback) are exempt.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOTS = ["packages/rendering/src/world", "packages/engine/src/production-runtime/world"];
const EXEMPT = new Set(["packages/rendering/src/world/terrain/TerrainHeightTexture.ts"]);
const UNIFORM = /^\s*uniform\s+(?:highp\s+|mediump\s+|lowp\s+)?(\w+)\s+(\w+)\s*(?:\[\s*([^\]]+)\s*\])?\s*;/gm;
const ARRAY_CONSTANTS: Readonly<Record<string, number>> = { "${MAX_RULES}": 8, "${GRASS_MAX_CHUNKS_PER_DRAW}": 64 };

function* tsFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* tsFiles(path);
    else if (entry.endsWith(".ts")) yield path;
  }
}

function problem(type: string, arraySize: string | undefined): string | null {
  if (type.startsWith("sampler")) return null;
  if (type === "int" || type === "uint" || type === "bool" || /^[iub]vec\d$/.test(type)) return "integer/bool uniform";
  if (arraySize === undefined) return null;
  const n = ARRAY_CONSTANTS[arraySize] ?? Number(arraySize);
  if (!Number.isFinite(n) || n < 1) return `${type}[${arraySize}] with unknown size`;
  // Declared-type dispatch covers every float scalar/vector/matrix array.
  return /^(?:float|vec[234]|mat[234])$/.test(type) ? null : `${type}[] array`;
}

describe("prd10 world shader uniforms are device-uploadable", () => {
  it("declares no int/bool uniforms and no unsupported arrays", () => {
    const root = process.cwd();
    const offenders: string[] = [];
    for (const base of ROOTS) {
      for (const file of tsFiles(join(root, base))) {
        const rel = relative(root, file);
        if (EXEMPT.has(rel)) continue;
        for (const m of readFileSync(file, "utf8").matchAll(UNIFORM)) {
          const issue = problem(m[1]!, m[3]);
          if (issue) offenders.push(`${rel}: uniform ${m[1]} ${m[2]}${m[3] ? `[${m[3]}]` : ""} — ${issue}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
