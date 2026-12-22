// 4.7.4 shipped `import("@aura3d/rendering/extension-scalar-atlas")` unrewritten inside @aura3d/engine: the specifier
// regex matched the string `"scalar-atlas import")` first and skipped the real import, so `vite build` of the
// hello-world template failed to resolve it. These pin the narrower pattern and the build guard.

import { describe, expect, it } from "vitest";
import { declarationCommentRanges, directoryIndexSpecifier, findBareWorkspaceImports, isDirectorySpecifier, offsetInRanges, specifierPattern, tolerateOptionalPeerTypes, workspaceSourceSpecifier } from "../../../tools/finalize-dist/specifiers";

const source = [
  'markTextureStage(resource, "scalar-atlas import");',
  'const { createExtensionScalarAtlas } = await import("@aura3d/rendering/extension-scalar-atlas");',
  'import { x } from "@aura3d/math";',
  'import "./side-effect.js";'
].join("\n");

describe("finalize-dist specifiers", () => {
  // 6.4.2 shipped `import("/packages/rendering/src/world/index.js")` in the world shim's declarations.
  it("recognises a repository-root path to another package's source", () => {
    expect(workspaceSourceSpecifier("/packages/rendering/src/world/index.js")).toEqual({ packageName: "rendering", file: "world/index.js" });
    expect(workspaceSourceSpecifier("../../rendering/src/world/index.js")).toBeNull();
  });

  it("lets optional peer types stay unresolved, and only those lines", () => {
    const declaration = [
      'import type * as Rapier from "@dimforge/rapier3d-compat";',
      'import { a } from "./a.js";',
      'export type G = typeof import("recast-navigation/generators");',
      ' * needs `import("recast-navigation")`',
      'export declare const COMMAND = "npm install @dimforge/rapier3d-compat@0.20.0";'
    ].join("\n");
    expect(tolerateOptionalPeerTypes(declaration).split("\n")).toEqual([
      "// @ts-ignore optional peer dependency",
      'import type * as Rapier from "@dimforge/rapier3d-compat";',
      'import { a } from "./a.js";',
      "// @ts-ignore optional peer dependency",
      'export type G = typeof import("recast-navigation/generators");',
      ' * needs `import("recast-navigation")`',
      'export declare const COMMAND = "npm install @dimforge/rapier3d-compat@0.20.0";'
    ]);
  });

  it("finds the real dynamic import after a string that ends in the word import", () => {
    const specifiers = [...source.matchAll(specifierPattern())].map((m) => m[2]);
    expect(specifiers).toEqual(["@aura3d/rendering/extension-scalar-atlas", "@aura3d/math", "./side-effect.js"]);
  });

  it("the build guard reports bare workspace imports and allows the @aura3d/engine self-reference", () => {
    const names = new Set(["rendering", "math", "engine"]);
    expect(findBareWorkspaceImports(source, names)).toEqual([
      'import("@aura3d/rendering/extension-scalar-atlas"',
      'from "@aura3d/math"'
    ]);
    expect(findBareWorkspaceImports('export * from "@aura3d/engine/rendering";', names)).toEqual([]);
  });

  it("names the index of bare directory specifiers that declaration emit produces, which NodeNext cannot resolve", () => {
    const declaration = 'export declare const slot: import("..").ContractSlot<X>;\nblend?: import(".").BlendMode;';
    const specifiers = [...declaration.matchAll(specifierPattern())].map((m) => m[2]);
    expect(specifiers).toEqual(["..", "."]);
    expect(specifiers.every(isDirectorySpecifier)).toBe(true);
    expect(specifiers.map(directoryIndexSpecifier)).toEqual(["../index.js", "./index.js"]);
    expect(isDirectorySpecifier("../index.js")).toBe(false);
    expect(isDirectorySpecifier("./sibling.js")).toBe(false);
  });

  // A declaration file's `@example` is read by the developer in an editor. It must keep the public specifier:
  // rewriting it shipped examples that import from "../../index.js", which no consumer can resolve.
  it("finds the comments of a declaration file, so specifiers inside an @example are left alone", () => {
    const declaration = [
      "/**",
      " * @example",
      ' * import { instances } from "@aura3d/engine";',
      ' * const lazy = await import("@aura3d/engine/game");',
      " */",
      'export declare function cone(): import("../index.js").Node;',
      'export type Glob = "assets/**"; // from "@aura3d/math" in a line comment',
      "export declare const quoted: 'it\\'s /* not a comment */';",
      'export { x } from "@aura3d/math";'
    ].join("\n");
    const comments = declarationCommentRanges(declaration);
    const rewritable = [...declaration.matchAll(specifierPattern())]
      .filter((match) => !offsetInRanges(match.index!, comments))
      .map((match) => match[2]);
    // The code specifiers are still found; the three inside comments are not.
    expect(rewritable).toEqual(["../index.js", "@aura3d/math"]);
    expect(comments.map(([start, end]) => declaration.slice(start, end).split("\n")[0])).toEqual([
      "/**",
      '// from "@aura3d/math" in a line comment'
    ]);
  });

  it("does not treat comment-like text inside a string or template literal as a comment", () => {
    expect(declarationCommentRanges('export type A = "a // b"; export type B = `c /* d */`;')).toEqual([]);
    expect(declarationCommentRanges("const unterminated = 'x\n// real comment")).toHaveLength(1);
  });
});
