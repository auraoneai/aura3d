// PRD-15 T3.9/T3.14 — arch-gates rules fixture tests: one known-bad and one
// clean fixture per rule (§13 exit: "arch-gates: one known-bad fixture per
// rule that must fail, and one clean fixture that must pass"), plus the live
// T3.9 assertion that agent-api/index.ts is ≤300 lines excluding the pending
// Q-01-5 range listed by line in the gate config.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { checkLayering } from "../../../tools/arch-gates/rules/layering";
import { checkNoCycles } from "../../../tools/arch-gates/rules/noCycles";
import { checkMaxFileLines } from "../../../tools/arch-gates/rules/maxFileLines";
import { checkSingleRenderer } from "../../../tools/arch-gates/rules/singleRenderer";
import { checkGlslLocation } from "../../../tools/arch-gates/rules/glslLocation";
import { checkUniqueOwnership } from "../../../tools/arch-gates/rules/uniqueOwnership";
import { checkDepsTruth } from "../../../tools/arch-gates/rules/depsTruth";

const REPO = join(__dirname, "../../..");
const tmp: string[] = [];

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "archgate-"));
  tmp.push(root);
  const dir = join(root, "packages/engine/src/agent-api");
  mkdirSync(dir, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    const p = join(root, rel);
    mkdirSync(join(p, ".."), { recursive: true });
    writeFileSync(p, content);
  }
  return root;
}

afterAll(() => {
  for (const d of tmp) rmSync(d, { recursive: true, force: true });
});

const AA = "packages/engine/src/agent-api";

describe("arch-gates unique-ownership", () => {
  function check(engine: string, extra: Record<string, string> = {}) {
    return checkUniqueOwnership(fixture({
      "tsconfig.base.json": JSON.stringify({ compilerOptions: { noLib: true, types: [] } }),
      "aura.exports.json": "{}",
      "packages/assets/src/index.ts": `
        export function loadDocument() {}
        export const scene = { load: loadDocument };
        export const geometry = { load() {}, parse() {} };
        export const other = { load: loadDocument };
      `,
      "packages/engine/src/index.ts": `
        import { geometry as json, loadDocument } from "../../assets/src/index";
        ${engine}
      `,
      ...extra
    }));
  }

  it("accepts builder namespaces forwarding every original loader", () => {
    expect(check(`
      export function scene() {}
      scene.load = loadDocument;
      export const geometry = { load: json.load, parse: json.parse, define() {} };
    `)).toEqual([]);
  });

  it("rejects wrappers, missing loaders, and unrelated duplications", () => {
    const failures = check(`
      export function scene() {}
      scene.load = () => loadDocument();
      export const geometry = { load: json.load };
      export const other = { load: loadDocument };
    `);
    expect(failures.map(f => f.detail.split('"')[1]).sort()).toEqual(["geometry", "other", "scene"]);
  });

  it("rejects substituted methods and third-package collisions", () => {
    expect(check(`export const geometry = { load: json.load, parse: json.load };`)).toHaveLength(1);
    expect(check(`export const scene = { load: loadDocument };`, {
      "packages/third/src/index.ts": "export const scene = { load() {} };"
    })).toHaveLength(1);
  });

  it("accepts a namespace module that reads the original loaders once, but not one that wraps or swaps them", () => {
    const module = (load: string) => check(`export * as geometry from "./geometry";`, {
      "packages/engine/src/geometry.ts": `
        import { geometry as loaders } from "../../assets/src/index";
        export const load: typeof loaders.load = ${load};
        export const parse: typeof loaders.parse = (() => loaders.parse)();
      `
    });
    expect(module("(() => loaders.load)()")).toEqual([]);
    expect(module("(() => loaders.parse)()")).toHaveLength(1);
    expect(module("() => loaders.load()")).toHaveLength(1);
    expect(module("(() => () => loaders.load())()")).toHaveLength(1);
  });

  it("treats a typed const identity alias as the same declaration, but not a wrapper", () => {
    const pkgs = (engine: string) => checkUniqueOwnership(fixture({
      "tsconfig.base.json": JSON.stringify({ compilerOptions: { noLib: true, types: [] } }),
      "aura.exports.json": "{}",
      "packages/assets/src/index.ts": "export function loadFont(url: string): string { return url; }\n",
      "packages/engine/src/index.ts": engine
    }));
    expect(pkgs(`import { loadFont as _loadFont } from "../../assets/src/index";
      export const loadFont: typeof _loadFont = _loadFont;`)).toEqual([]);
    expect(pkgs(`import { loadFont as _loadFont } from "../../assets/src/index";
      export const loadFont: typeof _loadFont = (url) => _loadFont(url);`)).toHaveLength(1);
  });

  it("does not count a deprecated type alias as an owner, only a live one", () => {
    const pkgs = (alias: string) => checkUniqueOwnership(fixture({
      "tsconfig.base.json": JSON.stringify({ compilerOptions: { noLib: true, types: [] } }),
      "aura.exports.json": "{}",
      "packages/game/src/index.ts": "export interface Options { readonly gain?: number }\n",
      "packages/rendering/src/index.ts": `export interface AnalyzerOptions { readonly bands?: number }\n${alias}\n`
    }));
    expect(pkgs("/** @deprecated Renamed to {@link AnalyzerOptions}. */\nexport type Options = AnalyzerOptions;")).toEqual([]);
    expect(pkgs("export type Options = AnalyzerOptions;")).toHaveLength(1);
    expect(pkgs("/** @deprecated */\nexport interface Options { readonly bands?: number }")).toHaveLength(1);
  });

  it("accepts a lean facade that forwards the original loader through a Symbol.for registry", () => {
    const run = (bound: string) => checkUniqueOwnership(fixture({
      "tsconfig.base.json": JSON.stringify({ compilerOptions: { noLib: true, types: [] } }),
      "aura.exports.json": "{}",
      "packages/assets/src/index.ts": "export function loadDocument() {}\nexport const scene = { load: loadDocument };\n",
      "packages/engine/src/public/fullSurface.ts": `import { loadDocument, scene as other } from "../../../assets/src/index";
        void other;
        (globalThis as any)[Symbol.for("fixture.loader")] = ${bound};`,
      "packages/engine/src/index.ts": `import "./public/fullSurface";
        const KEY = Symbol.for("fixture.loader");
        function make() {}
        Object.defineProperty(make, "load", { get() { return (globalThis as any)[KEY]; } });
        export const scene: { (): void; readonly load: () => void } = make as never;`
    }));
    expect(run("loadDocument")).toEqual([]);
    expect(run("() => loadDocument()")).toHaveLength(1);
  });
});

describe("arch-gates layering", () => {
  it("fails a nodes/ file that value-imports compiler/", () => {
    const root = fixture({
      [`${AA}/nodes/x.ts`]: `import { y } from "../compiler/y.js";\nexport const useY = () => y;\n`,
      [`${AA}/compiler/y.ts`]: `export const y = 1;\n`
    });
    const findings = checkLayering(root).filter((f) => f.enforced);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].file).toBe(`${AA}/nodes/x.ts`);
  });

  it("passes type-only edges and app→nodes value imports", () => {
    const root = fixture({
      [`${AA}/nodes/x.ts`]: `import type { T } from "../compiler/y.js";\nexport const useT = (t: T): T => t;\n`,
      [`${AA}/compiler/y.ts`]: `export type T = number;\n`,
      [`${AA}/app/z.ts`]: `import { w } from "../nodes/w.js";\nexport const useW = () => w;\n`,
      [`${AA}/nodes/w.ts`]: `export const w = 1;\n`
    });
    expect(checkLayering(root).filter((f) => f.enforced)).toEqual([]);
  });

  it("fails any devtools import except through public/devtools.ts", () => {
    const root = fixture({
      [`${AA}/app/x.ts`]: `import { d } from "../devtools/d.js";\nexport const useD = () => d;\n`,
      [`${AA}/devtools/d.ts`]: `export const d = 1;\n`,
      [`${AA}/public/devtools.ts`]: `export { d } from "../devtools/d.js";\n`
    });
    const findings = checkLayering(root).filter((f) => f.enforced);
    expect(findings.length).toBe(1);
    expect(findings[0].file).toBe(`${AA}/app/x.ts`);
  });
});

describe("arch-gates no-cycles", () => {
  it("fails an a↔b value-import cycle", () => {
    const root = fixture({
      [`${AA}/a.ts`]: `import { b } from "./b.js";\nexport const a = () => b;\n`,
      [`${AA}/b.ts`]: `import { a } from "./a.js";\nexport const b = () => a;\n`
    });
    const findings = checkNoCycles(root).filter((f) => f.enforced);
    expect(findings.length).toBe(1);
    expect(findings[0].detail).toContain("SCC size 2");
  });

  it("passes an acyclic graph and type-only cycles", () => {
    const root = fixture({
      [`${AA}/a.ts`]: `import type { TB } from "./b.js";\nexport const a = 1;\n`,
      [`${AA}/b.ts`]: `import type { TA } from "./a.js";\nexport type TB = number;\nexport type TA = string;\n`
    });
    expect(checkNoCycles(root).filter((f) => f.enforced)).toEqual([]);
  });
});

describe("arch-gates max-file-lines", () => {
  it("fails a 15-owned agent-api file over 2,500 lines", () => {
    const big = Array.from({ length: 2600 }, (_, i) => `// line ${i}`).join("\n");
    const root = fixture({ [`${AA}/big.ts`]: big });
    const findings = checkMaxFileLines(root).filter((f) => f.enforced);
    expect(findings.length).toBe(1);
    expect(findings[0].file).toBe(`${AA}/big.ts`);
  });

  it("passes a small file", () => {
    const root = fixture({ [`${AA}/small.ts`]: `export const s = 1;\n` });
    expect(checkMaxFileLines(root).filter((f) => f.enforced)).toEqual([]);
  });
});

describe("arch-gates single-renderer (T4.9 fail mode)", () => {
  it("fails a file calling canvas.getContext(\"webgl2\") outside the allowlist", () => {
    const root = fixture({
      "packages/engine/src/agent-api/harness.ts": `export const boot = (c: HTMLCanvasElement) => c.getContext("webgl2");\n`
    });
    const findings = checkSingleRenderer(root).filter((f) => f.enforced);
    expect(findings.length).toBe(1);
    expect(findings[0].file).toBe("packages/engine/src/agent-api/harness.ts");
    expect(findings[0].detail).toContain('getContext("webgl2")');
  });

  it("fails a file constructing a WebGPUDevice outside the device owners", () => {
    const root = fixture({
      "packages/rendering/src/effects/rogue.ts": `export const make = () => new WebGPUDevice();\n`
    });
    const findings = checkSingleRenderer(root).filter((f) => f.enforced);
    expect(findings.length).toBe(1);
    expect(findings[0].file).toBe("packages/rendering/src/effects/rogue.ts");
  });

  it("passes the device owner files themselves and clean files", () => {
    const root = fixture({
      "packages/rendering/src/WebGL2Device.ts": `const gl = canvas.getContext("webgl2");\nexport const make = () => new WebGL2Device();\n`,
      "packages/engine/src/agent-api/plain.ts": `export const p = 1;\n`
    });
    expect(checkSingleRenderer(root).filter((f) => f.enforced)).toEqual([]);
  });

  it("passes an allowlisted file while the entry is unexpired", () => {
    const root = fixture({
      "packages/engine/src/agent-api/compiler/webglRuntime.ts": `const gl = c.getContext("webgl2");\n`,
      "tools/arch-gates/allowlist.json": JSON.stringify([{
        rule: "single-renderer",
        file: "packages/engine/src/agent-api/compiler/webglRuntime.ts",
        expires: "2999-01-01",
        reason: "fixture"
      }])
    });
    expect(checkSingleRenderer(root).filter((f) => f.enforced)).toEqual([]);
  });
});

describe("arch-gates glsl-location (T4.9 fail mode)", () => {
  const glsl = "const v = `#version 300 es\nprecision highp float;\n`;\n";

  it("fails a GLSL template string outside the chunk/post/output dirs", () => {
    const root = fixture({
      "packages/engine/src/agent-api/app/inline.ts": `export ${glsl}`
    });
    const findings = checkGlslLocation(root).filter((f) => f.enforced);
    expect(findings.length).toBe(1);
    expect(findings[0].file).toBe("packages/engine/src/agent-api/app/inline.ts");
  });

  it("passes GLSL in a physics shaders/ dir but not in engine shaders/ dirs", () => {
    const root = fixture({
      "packages/physics/src/destruction/shaders/glow.glsl.ts": `export ${glsl}`,
      "packages/engine/src/agent-api/shaders/inline.ts": `export ${glsl}`
    });
    expect(checkGlslLocation(root).filter((f) => f.enforced).map((f) => f.file)).toEqual(["packages/engine/src/agent-api/shaders/inline.ts"]);
  });

  it("passes GLSL under program/chunks/ and shaders/", () => {
    const root = fixture({
      "packages/rendering/src/program/chunks/chunk.ts": `export ${glsl}`,
      "packages/rendering/src/shaders/deform/deform.ts": `export ${glsl}`,
      "packages/rendering/src/post/pass.ts": `export ${glsl}`
    });
    expect(checkGlslLocation(root).filter((f) => f.enforced)).toEqual([]);
  });
});

describe("arch-gates deps-truth unknown-dependency", () => {
  const unknown = (root: string) =>
    checkDepsTruth(root).filter((f) => f.enforced && f.detail.startsWith("unknown-dependency"));
  const workspace = { "packages/engine/package.json": JSON.stringify({ name: "@aura3d/engine-runtime" }) };

  it("fails an @aura3d dependency that names no workspace package", () => {
    const root = fixture({
      ...workspace,
      "package.json": JSON.stringify({ name: "@aura3d/engine", devDependencies: { "@aura3d/engin-typo": "workspace:*" } })
    });
    expect(unknown(root).map((f) => f.detail)).toEqual([
      "unknown-dependency: manifest declares @aura3d/engin-typo, which is not a workspace package"
    ]);
  });

  it("passes an npm: registry alias such as the marketing site's pinned showcase engine", () => {
    const root = fixture({
      ...workspace,
      "package.json": JSON.stringify({ name: "@aura3d/engine", devDependencies: { "@aura3d/showcase-engine": "npm:@aura3d/engine@5.6.0" } })
    });
    expect(unknown(root)).toEqual([]);
  });
});

describe("T3.9 live assertion", () => {
  it("agent-api/index.ts is ≤300 lines excluding the pending Q-01-5 range", () => {
    // The gate config records the exclusion by line (lines 28–162 = the
    // pending scenegraph declarations); effective length must be ≤ 300.
    const src = require("node:fs").readFileSync(
      join(REPO, "packages/engine/src/agent-api/index.ts"), "utf8").split("\n").length;
    const effective = src - (162 - 28 + 1);
    expect(effective).toBeLessThanOrEqual(300);
  });

  // The full-repo scan alone takes ~130 s on a loaded workstation (it parses every package source and import graph),
  // so the budget covers the scan rather than racing it; a real finding still fails the assertion below.
  it("the real repo has zero enforced arch-gate findings", { timeout: 600_000 }, async () => {
    const { runGates } = await import("../../../tools/arch-gates/index");
    const report = runGates(REPO);
    const enforced = Object.values(report.rules)
      .flatMap((r) => r.findings)
      .filter((f) => f.enforced);
    expect(enforced).toEqual([]);
  });
});
