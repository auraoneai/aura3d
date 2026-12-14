import { afterEach, describe, expect, it } from "vitest";
import ts from "typescript";
import { appendsOptionalParameters, declarationTextsEqualIgnoringComments, diffPackedSurfaces, neutralizeCopyIdentity } from "../../../tools/public-surface-diff/index.js";
import { classifyReleaseChange } from "../../../tools/public-surface-diff/patch-compatibility.js";
import type { PackedPackage } from "../../../tools/public-surface-diff/prepare-baseline.js";

function fixture(declaration: string): PackedPackage {
  const manifest = { name: "@aura3d/test", version: "1.0.0", exports: { ".": { types: "./index.d.ts", import: "./index.js" } } };
  return { manifest, files: new Map([["package.json", Buffer.from(JSON.stringify(manifest))], ["index.d.ts", Buffer.from(declaration)]]), paths: ["index.d.ts", "index.js", "package.json"] };
}
function diff(before: string, after: string, version: string, release: "patch" | "minor" | "major") {
  const a = fixture(before), b = fixture(after);
  return diffPackedSurfaces(new Map([[a.manifest.name, a]]), new Map([[b.manifest.name, b]]), version, release);
}
// Every test here is synchronous TypeScript-program work. On a slow runner the file totals over a minute, and without a
// macrotask yield vitest cannot send its task updates, so its worker RPC times out ("Timeout calling onTaskUpdate").
afterEach(() => new Promise<void>((resolve) => setImmediate(resolve)));

const dispositions = (report: ReturnType<typeof diff>) => Object.fromEntries(report.changes.map((change) => [change.name, change.classification.disposition]));

describe("packed declaration attribution", () => {
  const surface = (render: string, addons = `import type { RenderSource } from "@aura3d/rendering";
    export type StereoSource = RenderSource | Iterable<number>;
    export type AsciiSource = RenderSource | Iterable<number>;`) => {
    const packed = (name: string, text: string) => {
      const manifest = { ...fixture(text).manifest, name, type: "module" };
      return { ...fixture(text), manifest, files: new Map([
        ["package.json", Buffer.from(JSON.stringify(manifest))],
        ["index.d.ts", Buffer.from(text)],
        ["index.js", Buffer.from("export {};")]
      ]) };
    };
    return new Map([
      ["@aura3d/addons", packed("@aura3d/addons", addons)],
      ["@aura3d/rendering", packed("@aura3d/rendering", render)]
    ]);
  };

  it("reports a breaking exported type once rather than on its unchanged dependents", () => {
    const before = surface("export interface RenderSource { render: string }");
    const after = surface("export interface RenderSource { render: number }");
    const report = diffPackedSurfaces(before, after, "1.0.1", "patch");
    expect(report.diagnostics).toEqual([]);
    expect(report.changes.map(({ name }) => name)).toEqual(["RenderSource"]);
    expect(report.pass).toBe(false);
  });

  it("keeps an unchanged dependent when an unrelated hidden type also changed", () => {
    const addons = (hidden: string) => `import type { RenderSource } from "@aura3d/rendering";
      interface Hidden { detail: ${hidden} }
      export type StereoSource = RenderSource | Hidden;
      export {};`;
    const before = surface("export interface RenderSource { render: string }", addons("string"));
    const after = surface("export interface RenderSource { render: number }", addons("number"));
    const report = diffPackedSurfaces(before, after, "1.0.1", "patch");
    expect(report.diagnostics).toEqual([]);
    expect(report.changes.map(({ name }) => name)).toEqual(["StereoSource", "RenderSource"]);
    expect(report.pass).toBe(false);
  });
});

// A data union gains a member, a node interface an optional field; an exported
// value whose own declaration is unchanged returns the widened node, behind a
// unique-symbol brand and a class with private members (one comparison copy each).
const WIDEN_BEFORE = `
declare const brand: unique symbol;
export interface AssetRef { readonly [brand]: true; readonly url: string }
export type EffectType = "bloom" | "fog";
export interface EffectNode { readonly kind: "effect"; readonly effect: EffectType; readonly asset?: AssetRef }
export declare class NodeBuilder<T extends EffectNode> {
    private node;
    build(): T;
}
export interface Game<TCue extends string = string> { readonly cue?: TCue; readonly nodes: readonly EffectNode[] }
export declare function effect(type: EffectType): NodeBuilder<EffectNode>;
export declare const effects: { readonly bloom: () => NodeBuilder<EffectNode> };
`;
const WIDEN_AFTER = `
declare const brand: unique symbol;
export interface AssetRef { readonly [brand]: true; readonly url: string }
export type EffectType = "bloom" | "fog" | "god-rays";
export interface EffectNode { readonly kind: "effect"; readonly effect: EffectType; readonly asset?: AssetRef; readonly direction?: readonly [number, number, number] }
export declare class NodeBuilder<T extends EffectNode> {
    #private;
    private node;
    private extra;
    build(): T;
}
export interface Game<TCue extends string = string> { readonly cue?: TCue; readonly nodes: readonly EffectNode[] }
export declare function effect(type: EffectType): NodeBuilder<EffectNode>;
export interface GodRaysOptions { readonly strength?: number }
export declare const effects: { readonly bloom: () => NodeBuilder<EffectNode>; readonly godRays: (options?: GodRaysOptions) => NodeBuilder<EffectNode> };
`;

describe("minor release widening", () => {
  it("accepts widened unions, optional fields and the values that mention them in a minor", () => {
    const report = diff(WIDEN_BEFORE, WIDEN_AFTER, "1.1.0", "minor");
    expect(report.diagnostics).toEqual([]);
    expect(report.changes.length).toBeGreaterThan(0);
    for (const change of report.changes) {
      expect(change.kind).toBe("declaration-change");
      expect({ name: change.name, ...change.classification }).toEqual({ name: change.name, compatible: true, breaking: false, disposition: "compatible-widening" });
      expect(change.classification).toEqual({ compatible: true, breaking: false, disposition: "compatible-widening" });
    }
    // The exported values whose own declaration is unchanged are attributed to the widened types.
    expect(dispositions(report)).toMatchObject({ EffectType: "compatible-widening", EffectNode: "compatible-widening", effects: "compatible-widening" });
  }, 60000);

  it("still fails the same widening in a patch", () => {
    const report = diff(WIDEN_BEFORE, WIDEN_AFTER, "1.0.1", "patch");
    expect(dispositions(report)).toMatchObject({ EffectType: "breaking", EffectNode: "breaking" });
    expect(report.changes.every((change) => !change.classification.compatible)).toBe(true);
  }, 60000);

  it("leaves a major unchanged", () => {
    const report = diff(WIDEN_BEFORE, WIDEN_AFTER, "2.0.0", "major");
    expect(report.changes.length).toBeGreaterThan(0);
    expect(report.changes.every((change) => change.classification.disposition === "major-break")).toBe(true);
  }, 60000);

  it.each([
    ["a narrowed union", 'export type Mode = "a" | "b";', 'export type Mode = "a";', "Mode"],
    ["a narrowed parameter", "export declare function draw(value: string | number): void;", "export declare function draw(value: string): void;", "draw"],
    ["a new required field", "export interface Options { enabled: boolean }", "export interface Options { enabled: boolean; label: string }", "Options"],
    ["an optional field made required", "export interface Options { label?: string }", "export interface Options { label: string }", "Options"],
    ["a widened class instance", "export declare class Box { value: string; }", "export declare class Box { value: string | number; }", "Box"],
    ["a narrowed hidden type behind an unchanged signature", "interface Hidden { mode: \"a\" | \"b\" } export declare function draw(value: Hidden): void; export {};", "interface Hidden { mode: \"a\" } export declare function draw(value: Hidden): void; export {};", "draw"],
    ["a narrowed parameter of a value whose result widened", 'export type Kind = "a"; export declare function make(input: string | number): Kind;', 'export type Kind = "a" | "b"; export declare function make(input: string): Kind;', "make"]
  ])("fails %s in a minor", (_label, before, after, name) => {
    const report = diff(before, after, "1.1.0", "minor");
    const change = report.changes.find((entry) => entry.name === name);
    expect(change?.kind).toBe("declaration-change");
    expect(change?.classification).toEqual({ compatible: false, breaking: true, disposition: "breaking" });
  }, 60000);

  it("accepts a generic class gaining a method, interfaces gaining optional members that mention it, and an appended readonly tuple", () => {
    const before = `
export interface SceneNode { readonly kind: string }
export declare class Builder<T extends SceneNode> { constructor(value: T); position(x: number): Builder<T & { readonly position: number }>; build(): T; }
export interface App { readonly scene: Builder<SceneNode>; setScene(next: Builder<SceneNode>): void }
export interface AppOptions { readonly scene: Builder<SceneNode> }
export declare function box(): Builder<SceneNode>;
export declare const TEMPLATES: readonly ["viewer", "game"];
`;
    const after = `
export interface SceneNode { readonly kind: string }
export declare class Builder<T extends SceneNode> { constructor(value: T); position(x: number): Builder<T & { readonly position: number }>; /** alias */ rotation(x: number): Builder<T & { readonly rotation: number }>; build(): T; }
export interface App { readonly scene: Builder<SceneNode>; setScene(next: Builder<SceneNode>): void; evidence?(): string }
export interface AppOptions { readonly scene: Builder<SceneNode>; readonly routeState?: boolean }
export declare function box(): Builder<SceneNode>;
export declare const TEMPLATES: readonly ["viewer", "game", "procedural"];
`;
    const report = diff(before, after, "1.1.0", "minor");
    expect(report.diagnostics).toEqual([]);
    expect(report.changes.length).toBeGreaterThan(0);
    expect(report.changes.filter((change) => change.classification.breaking)).toEqual([]);
    expect(dispositions(report)).toMatchObject({ Builder: "compatible-widening", App: "compatible-widening", AppOptions: "compatible-widening", TEMPLATES: "compatible-widening" });
  }, 60000);

  it.each([
    ["a generic class whose existing method changed", "export declare class Builder<T> { constructor(value: T); size(x: number): Builder<T>; }", "export declare class Builder<T> { constructor(value: T); size(x: string): Builder<T>; extra(): void; }", "Builder"],
    ["a generic interface gaining a required member", "export interface Box<T> { readonly value: T }", "export interface Box<T> { readonly value: T; readonly label: string }", "Box"],
    ["a readonly tuple whose existing element changed", 'export declare const TEMPLATES: readonly ["viewer", "game"];', 'export declare const TEMPLATES: readonly ["viewer", "arcade", "procedural"];', "TEMPLATES"]
  ])("fails %s in a minor", (_label, before, after, name) => {
    const change = diff(before, after, "1.1.0", "minor").changes.find((entry) => entry.name === name);
    expect(change?.classification).toEqual({ compatible: false, breaking: true, disposition: "breaking" });
  }, 60000);

  const OMIT_BEFORE = `
export interface AppOptions { readonly scene: string; readonly worker?: never; readonly label?: string }
export interface GameOptions<TCue extends string> { readonly id: string; readonly cue?: TCue }
export type CreateOptions<TCue extends string> = Omit<GameOptions<TCue>, "id"> & Omit<AppOptions, "scene"> & { readonly target: string };
export declare const createGame: <TCue extends string>(options: CreateOptions<TCue>) => void;
`;
  it("accepts a generic alias whose Omit drops a never-typed optional member that another constituent now declares", () => {
    const after = OMIT_BEFORE
      .replace("readonly cue?: TCue }", "readonly cue?: TCue; readonly worker?: { readonly fallback: \"main-thread\" } }")
      .replace('Omit<AppOptions, "scene">', 'Omit<AppOptions, "scene" | "worker">');
    const report = diff(OMIT_BEFORE, after, "1.1.0", "minor");
    expect(report.diagnostics).toEqual([]);
    expect(report.changes.filter((change) => change.classification.breaking)).toEqual([]);
    expect(dispositions(report)).toMatchObject({ CreateOptions: "compatible-widening", GameOptions: "compatible-widening" });
  }, 60000);

  it("fails a generic alias whose Omit drops a member that admitted values", () => {
    const after = OMIT_BEFORE.replace('Omit<AppOptions, "scene">', 'Omit<AppOptions, "scene" | "label">');
    const change = diff(OMIT_BEFORE, after, "1.1.0", "minor").changes.find((entry) => entry.name === "CreateOptions");
    expect(change?.classification).toEqual({ compatible: false, breaking: true, disposition: "breaking" });
  }, 60000);

  // An options interface whose inline `physics?: { ... }` literal gains a nested optional member. The class with a
  // private member keeps the two comparison copies from being related by the checker, so only the text rule decides.
  const NESTED_BEFORE = `
export declare class Renderer { private readonly id; }
export interface CreateOptions {
  readonly renderer?: Renderer;
  readonly physics?: {
    readonly layers?: readonly string[] | undefined;
    readonly bindNodes?: boolean | undefined;
  };
}
export declare function createApp(options?: CreateOptions): void;
`;
  it("accepts an interface whose inline object member only gains an optional member", () => {
    const after = NESTED_BEFORE.replace("readonly bindNodes?: boolean | undefined;", "readonly bindNodes?: boolean | undefined;\n    /** Load mode. */\n    readonly load?: \"eager\" | \"on-demand\" | undefined;");
    const report = diff(NESTED_BEFORE, after, "1.1.0", "minor");
    expect(report.diagnostics).toEqual([]);
    expect(report.changes.filter((change) => change.classification.breaking)).toEqual([]);
    expect(dispositions(report)).toMatchObject({ CreateOptions: "compatible-widening" });
  }, 60000);

  it("fails an inline object member that gains a required member or loses one", () => {
    const required = NESTED_BEFORE.replace("readonly bindNodes?: boolean | undefined;", "readonly bindNodes?: boolean | undefined;\n    readonly load: \"eager\";");
    const removed = NESTED_BEFORE.replace("readonly bindNodes?: boolean | undefined;", "readonly load?: \"eager\";");
    const optionality = NESTED_BEFORE.replace("readonly physics?: {", "readonly physics: {").replace("readonly bindNodes?: boolean | undefined;", "readonly bindNodes?: boolean | undefined;\n    readonly load?: \"eager\";");
    for (const after of [required, removed, optionality]) {
      const change = diff(NESTED_BEFORE, after, "1.1.0", "minor").changes.find((entry) => entry.name === "CreateOptions");
      expect(change?.classification.breaking).toBe(true);
    }
  }, 60000);

  // 5.3.0: a generic options interface whose only change is a member's doc comment (CreateGameOptions.worker). The
  // private-member class keeps the checker from relating the two comparison copies, so the closure attribution decides.
  const DOC_BEFORE = `
export declare class Renderer { private readonly id; }
export interface GameOptions<TCue extends string> {
    readonly id: string;
    readonly renderer?: Renderer;
    /** Games always render on the main thread. */
    readonly worker?: { readonly fallback: "main-thread" };
    readonly cue?: TCue;
}
export declare function createGame<TCue extends string>(options: GameOptions<TCue>): void;
`;
  it("accepts a declaration whose closure only changed in comments", () => {
    const after = DOC_BEFORE.replace("/** Games always render on the main thread. */", "/**\n     * With createWorker the game renders in a worker.\n     */");
    const report = diff(DOC_BEFORE, after, "1.1.0", "minor");
    expect(report.diagnostics).toEqual([]);
    expect(report.changes.filter((change) => change.classification.breaking)).toEqual([]);
  }, 60000);

  it("still fails a comment change that travels with a narrowing, or a new required member", () => {
    const narrowed = DOC_BEFORE.replace("/** Games always render on the main thread. */", "/** Narrowed. */").replace("readonly id: string;", "readonly id: \"fixed\";");
    const required = DOC_BEFORE.replace("readonly cue?: TCue;", "readonly cue?: TCue;\n    /** New. */\n    setColor(color: string): void;");
    for (const after of [narrowed, required]) {
      const change = diff(DOC_BEFORE, after, "1.1.0", "minor").changes.find((entry) => entry.name === "GameOptions");
      expect(change?.classification.breaking).toBe(true);
    }
  }, 60000);

  it("compares declaration texts without comments but with every token, literal contents included", () => {
    expect(declarationTextsEqualIgnoringComments(["interface A { /** a */ b?: string; }"], ["interface A {\n  /** other\n   * text */\n  b?: string;\n}"])).toBe(true);
    // Collapsed onto one line, a line comment would hide the tokens after it: fail closed.
    expect(declarationTextsEqualIgnoringComments(["interface A { // a b: string; }"], ["interface A { // a b: number; }"])).toBe(false);
    expect(declarationTextsEqualIgnoringComments(["interface A { b: `${string}//x` }"], ["interface A { b: `${string}//y` }"])).toBe(false);
    expect(declarationTextsEqualIgnoringComments(['X = "/* a */"'], ['X = "/* b */"'])).toBe(false);
    expect(declarationTextsEqualIgnoringComments(["interface A { b?: string }"], ["interface A { b: string }"])).toBe(false);
    expect(declarationTextsEqualIgnoringComments(["interface A {}"], ["interface A {}", "interface A {}"])).toBe(false);
  });

  it("fails closed on texts that only reprint equal through parser error recovery", () => {
    // An unterminated block comment swallows the members after it; a stray token is dropped by recovery.
    expect(declarationTextsEqualIgnoringComments(["interface A { a: string; }"], ["interface A { a: string; /* }"])).toBe(false);
    expect(declarationTextsEqualIgnoringComments(["interface A { a: string; b: number; }"], ["interface A { a: string; /* b: number; }"])).toBe(false);
    expect(declarationTextsEqualIgnoringComments(["declare const x: { a: string }"], ["declare const x: { a: string } }"])).toBe(false);
    expect(declarationTextsEqualIgnoringComments(["interface A { a: string }"], ["interface A { a: string } @@@"])).toBe(false);
    // A variable's closure text is its bare declarator: compared inside a `declare const`, every type token counts.
    expect(declarationTextsEqualIgnoringComments(["make: <T>(options: Options<T>) => Game<T>"], ["make: /** doc */ <T>(options: Options<T>) => Game<T>"])).toBe(true);
    expect(declarationTextsEqualIgnoringComments(["make: <T>(options: Options<T>) => Game<T>"], ["make: /** doc */ <T>(options: Options<T>) => Game<string>"])).toBe(false);
    expect(declarationTextsEqualIgnoringComments(["make: (options?: Options) => void"], ["make: /** doc */ (options: Options) => void"])).toBe(false);
  });

  it("still fails a comment-only closure change next to a member removed from a nested type", () => {
    const removed = DOC_BEFORE.replace("/** Games always render on the main thread. */", "/** Changed. */").replace("readonly worker?: { readonly fallback: \"main-thread\" };", "readonly worker?: {};");
    const change = diff(DOC_BEFORE, removed, "1.1.0", "minor").changes.find((entry) => entry.name === "GameOptions");
    expect(change?.classification.breaking).toBe(true);
    // A comment edit on a non-generic exported variable whose function type narrowed its parameter.
    const VAR_BEFORE = `export interface Options { readonly id?: string }\n/** Make. */\nexport declare const make: (options?: Options) => void;\n`;
    const narrowedVar = VAR_BEFORE.replace("/** Make. */", "/** Make it. */").replace("(options?: Options)", "(options: Options)");
    const varChange = diff(VAR_BEFORE, narrowedVar, "1.1.0", "minor").changes.find((entry) => entry.name === "make");
    expect(varChange?.classification.breaking).toBe(true);
  }, 60000);

  it("fails removals in a minor", () => {
    const report = diff(
      "export declare const kept: number; export declare const lost: number; export interface Options { a: string; b: string; nested: { c: string; d: string } } export interface Deep { nested: { c: string; d: string } }",
      "export declare const kept: number; export interface Options { a: string; nested: { c: string; d: string } } export interface Deep { nested: { c: string } }",
      "1.1.0", "minor");
    expect(report.changes.find((change) => change.name === "lost")).toMatchObject({ kind: "value-removal", classification: { disposition: "breaking" } });
    expect(report.changes.find((change) => change.name === "Options")).toMatchObject({ kind: "declaration-change", classification: { disposition: "breaking" } });
    expect(report.changes.find((change) => change.name === "Deep")).toMatchObject({ kind: "declaration-change", classification: { disposition: "breaking" } });
  }, 60000);

  it("classifies a proven widening by release level, ahead of a deprecation notice", () => {
    const change = { kind: "declaration-change" as const, widening: true, removalVersion: "6.0.0" };
    expect(classifyReleaseChange(change, "minor", "5.1.0")).toEqual({ compatible: true, breaking: false, disposition: "compatible-widening" });
    expect(classifyReleaseChange({ ...change, removalVersion: undefined }, "patch", "5.0.4").disposition).toBe("breaking");
    expect(classifyReleaseChange({ ...change, removalVersion: undefined }, "major", "6.0.0").disposition).toBe("major-break");
    expect(classifyReleaseChange({ kind: "declaration-change" }, "minor", "5.1.0").disposition).toBe("breaking");
    expect(classifyReleaseChange({ kind: "value-removal", widening: true }, "minor", "5.1.0").disposition).toBe("breaking");
  });
});

describe("minor release widening: appended optional parameters, alias members and a gained base class", () => {
  it("accepts methods and constructors that only append optional parameters, a generic alias gaining optional members and a class gaining a base class", () => {
    const before = `
export interface Device { createBuffer(size: number, data?: ArrayBufferView): number }
export declare class Track<T> { sample(time: number): T; constructor(name: string); }
export type Keyframe<T> = { readonly time: number; readonly value: T };
export declare class Controls<T> { connect(element: object): void }
export declare class Drag<T> { constructor(target: T); move(x: number): void }
export interface Host { readonly device: Device; readonly track: Track<number>; readonly key: Keyframe<number> }
export declare function open(): Host;
`;
    const after = `
export interface Device { createBuffer(size: number, data?: ArrayBufferView, hint?: "static" | "dynamic"): number; stats?(): number }
export declare class Track<T> { sample(time: number, endings?: string): T; constructor(name: string, extra?: number); shift(offset: number): Track<T>; }
export type Keyframe<T> = { readonly time: number; readonly value: T; readonly tangent?: number };
export declare class Controls<T> { connect(element: object): void }
export declare class Drag<T> extends Controls<T | undefined> { constructor(target: T); move(x: number): void; onConnect(target: object): void }
export interface Host { readonly device: Device; readonly track: Track<number>; readonly key: Keyframe<number> }
export declare function open(): Host;
`;
    const report = diff(before, after, "1.1.0", "minor");
    expect(report.diagnostics).toEqual([]);
    expect(report.changes.length).toBeGreaterThan(0);
    expect(report.changes.filter((change) => change.classification.breaking)).toEqual([]);
    // `Device` is judged compatible by assignability alone, so it is not reported; the others need the recognizers.
    expect(dispositions(report)).toMatchObject({ Track: "compatible-widening", Keyframe: "compatible-widening", Drag: "compatible-widening" });
  }, 60000);

  it.each([
    ["an interface method whose existing parameter changed", "export interface Device { make(size: number): number }", "export interface Device { make(size: string, hint?: string): number }", "Device"],
    ["an interface method whose return type changed while it appends a parameter", "export interface Device { make(size: number): number }", "export interface Device { make(size: number, hint?: string): string }", "Device"],
    ["a class method that appends a rest-free required parameter", "export declare class Track { sample(time: number): number }", "export declare class Track { sample(time: number, endings: string): number }", "Track"],
    ["a class constructor whose existing parameter changed", "export declare class Track { constructor(name: string) }", "export declare class Track { constructor(name: number, extra?: number) }", "Track"],
    ["a generic alias gaining a required member", "export type Keyframe<T> = { readonly time: number; readonly value: T }", "export type Keyframe<T> = { readonly time: number; readonly value: T; readonly tangent: number }", "Keyframe"],
    ["a generic alias losing a member", "export type Keyframe<T> = { readonly time: number; readonly value: T }", "export type Keyframe<T> = { readonly time: number }", "Keyframe"],
    ["a generic alias whose existing member changed", "export type Keyframe<T> = { readonly time: number; readonly value: T }", "export type Keyframe<T> = { readonly time: string; readonly value: T; readonly tangent?: number }", "Keyframe"],
    ["a class that gains a base class and loses a method", "export declare class Base { connect(): void }\nexport declare class Drag { move(x: number): void; stop(): void }", "export declare class Base { connect(): void }\nexport declare class Drag extends Base { move(x: number): void }", "Drag"],
    ["a class that changes its base class", "export declare class A { a(): void }\nexport declare class B { b(): void }\nexport declare class Drag extends A { move(): void }", "export declare class A { a(): void }\nexport declare class B { b(): void }\nexport declare class Drag extends B { move(): void }", "Drag"]
  ])("still fails %s in a minor", (_label, before, after, name) => {
    const change = diff(before, after, "1.1.0", "minor").changes.find((entry) => entry.name === name);
    expect(change?.classification).toEqual({ compatible: false, breaking: true, disposition: "breaking" });
  }, 60000);
});

describe("minor release widening: appended union constituents and options parameters", () => {
  it("accepts a class merged with an interface that only gains members", () => {
    const before = `
export declare class Node { build(): number }
export interface Node { readonly x: Node; add(other: Node): Node }
export interface Holder { readonly node: Node }
`;
    const after = `
export declare class Node { build(): number }
export interface Node { readonly x: Node; add(other: Node): Node; asin(): Node; clamp(min?: number, max?: number): Node }
export interface Holder { readonly node: Node }
`;
    const report = diff(before, after, "1.1.0", "minor");
    expect(report.diagnostics).toEqual([]);
    expect(report.changes.filter((change) => change.classification.breaking)).toEqual([]);
  }, 60000);

  it.each([
    ["a merged interface member removed", "export declare class Node { build(): number }\nexport interface Node { add(other: Node): Node; sub(other: Node): Node }", "export declare class Node { build(): number }\nexport interface Node { add(other: Node): Node }"],
    ["a merged interface member retyped", "export declare class Node { build(): number }\nexport interface Node { add(other: Node): Node }", "export declare class Node { build(): number }\nexport interface Node { add(other: number): Node; asin(): Node }"],
    ["a merged class method retyped", "export declare class Node { build(): number }\nexport interface Node { add(other: Node): Node }", "export declare class Node { build(): string }\nexport interface Node { add(other: Node): Node; asin(): Node }"]
  ])("still fails %s in a minor", (_label, before, after) => {
    const change = diff(before, after, "1.1.0", "minor").changes.find((entry) => entry.name === "Node");
    expect(change?.classification).toEqual({ compatible: false, breaking: true, disposition: "breaking" });
  }, 60000);

  it("accepts a union alias that only appends constituents", () => {
    const before = `
export type Format = "rgba8" | "rgba16f";
export type Input<T> = T | { readonly kind: "a" };
export interface Host { readonly format: Format }
export declare function open<T>(input: Input<T>): Host;
`;
    const after = `
export type Format = "rgba8" | "rgba16f" | "r32f" | { readonly packed: true };
export type Input<T> = T | { readonly kind: "a" } | { readonly kind: "b"; readonly params?: object };
export interface Host { readonly format: Format }
export declare function open<T>(input: Input<T>): Host;
`;
    const report = diff(before, after, "1.1.0", "minor");
    expect(report.diagnostics).toEqual([]);
    expect(report.changes.length).toBeGreaterThan(0);
    expect(report.changes.filter((change) => change.classification.breaking)).toEqual([]);
  }, 60000);

  it.each([
    ["a union alias that drops a constituent and appends another", 'export type Format = "rgba8" | "rgba16f" | "r32f";', 'export type Format = "rgba8" | "r32f" | "depth24";', "Format"],
    ["a union alias whose constituent changed", 'export type Format = "rgba8" | "rgba16f";', 'export type Format = "rgba8" | "rgba32f" | "r32f";', "Format"]
  ])("still fails %s in a minor", (_label, before, after, name) => {
    const change = diff(before, after, "1.1.0", "minor").changes.find((entry) => entry.name === name);
    expect(change?.classification).toEqual({ compatible: false, breaking: true, disposition: "breaking" });
  }, 60000);

  // The parameter rules are checked on the parsed signatures: TypeScript compares method parameters bivariantly, so a
  // plain class method change is not reported as a change at all and cannot reach the recognizer through a diff.
  const member = (source: string) => {
    const file = ts.createSourceFile("probe.d.ts", source, ts.ScriptTarget.Latest, true);
    return (file.statements[0] as ts.ClassDeclaration).members[0]!;
  };
  const probe = (parameters: string) => member(`declare class Probe { fromScene(${parameters}): number }`);
  it.each([
    ["an optional parameter appended", "options?: { readonly size: number }", "options?: { readonly size: number }, hint?: string"],
    ["a default parameter appended", "size: number", "size: number, hint = 1"],
    ["a rest parameter appended", "size: number", "size: number, ...rest: string[]"],
    ["an options object that gains an optional member", "options?: { readonly size: number }", "options?: { readonly size: number; readonly near?: number }"],
    ["an intersected options object that gains optional members", "options?: Base & { readonly position?: number }", "options?: Base & { readonly position?: number; readonly near?: number; readonly far?: number }"]
  ])("accepts %s", (_label, before, after) => {
    expect(appendsOptionalParameters(probe(before), probe(after))).toBe(true);
  });
  it.each([
    ["a required parameter appended", "size: number", "size: number, hint: string"],
    ["an existing parameter retyped", "size: number", "size: string, hint?: string"],
    ["an options object that gains a required member", "options?: { readonly size: number }", "options?: { readonly size: number; readonly near: number }, hint?: string"],
    ["an options object that loses a member", "options?: { readonly size: number; readonly far?: number }", "options?: { readonly size: number }, hint?: string"],
    ["an options object whose member type changed", "options?: { readonly size: number }", "options?: { readonly size: string; readonly near?: number }, hint?: string"],
    ["an options parameter that became required", "options?: { readonly size: number }", "options: { readonly size: number; readonly near?: number }, hint?: string"],
    ["an options object that gains a required member in place", "options?: { readonly size: number }", "options?: { readonly size: number; readonly near: number }"],
    ["an options object that loses a member in place", "options?: { readonly size: number; readonly far?: number }", "options?: { readonly size: number }"],
    ["an identical signature", "size: number", "size: number"],
    ["a changed return type", "size: number", "size: number, hint?: string"]
  ])("rejects %s", (label, before, after) => {
    const changedReturn = label === "a changed return type";
    const oldMember = probe(before), newMember = changedReturn ? member(`declare class Probe { fromScene(${after}): string }`) : probe(after);
    expect(appendsOptionalParameters(oldMember, newMember)).toBe(false);
  });
});

describe("minor release widening: a tuple member of a value object that only appends", () => {
  it("accepts a readonly tuple property that gains trailing elements", () => {
    const before = `
export declare const core: { readonly supportedNames: readonly ["uv", "time"]; readonly uv: () => number };
export declare const tsl: typeof core;
`;
    const after = `
export declare const core: { readonly supportedNames: readonly ["uv", "time", "atan2"]; readonly uv: () => number };
export declare const tsl: typeof core;
`;
    const report = diff(before, after, "1.1.0", "minor");
    expect(report.diagnostics).toEqual([]);
    expect(report.changes.length).toBeGreaterThan(0);
    expect(report.changes.filter((change) => change.classification.breaking)).toEqual([]);
  }, 60000);

  it.each([
    ["an element changed", 'readonly supportedNames: readonly ["uv", "time"]', 'readonly supportedNames: readonly ["uv", "clock", "atan2"]'],
    ["an element dropped", 'readonly supportedNames: readonly ["uv", "time", "fog"]', 'readonly supportedNames: readonly ["uv", "time", "atan2"]'],
    ["the elements reordered", 'readonly supportedNames: readonly ["uv", "time"]', 'readonly supportedNames: readonly ["time", "uv", "atan2"]'],
    ["the member made optional", 'readonly supportedNames: readonly ["uv", "time"]', 'readonly supportedNames?: readonly ["uv", "time", "atan2"]'],
    ["the tuple no longer readonly", 'readonly supportedNames: readonly ["uv", "time"]', 'readonly supportedNames: ["uv", "time", "atan2"]']
  ])("still fails %s in a minor", (_label, before, after) => {
    const change = diff(`export declare const core: { ${before} };`, `export declare const core: { ${after} };`, "1.1.0", "minor").changes.find((entry) => entry.name === "core");
    expect(change?.classification).toEqual({ compatible: false, breaking: true, disposition: "breaking" });
  }, 60000);
});

describe("minor release widening: a function that only narrows its return type", () => {
  // `Node` is a class that gains a method, so the old `Node` is not assignable to the new one and a plain comparison of
  // the two function values fails on the parameter even though the parameter's text did not change.
  const NODE_BEFORE = "export declare class Node { private p; build(): number }\nexport interface Result { readonly a: number }\n";
  const NODE_AFTER = "export declare class Node { private p; build(): number; asin(): Node }\nexport interface Result { readonly a: number }\nexport interface WideResult extends Result { readonly b: string }\n";
  it("accepts a return type that became a subtype", () => {
    const report = diff(`${NODE_BEFORE}export declare function compile(input: Node): Result;`, `${NODE_AFTER}export declare function compile(input: Node): WideResult;`, "1.1.0", "minor");
    expect(report.diagnostics).toEqual([]);
    expect(report.changes.filter((change) => change.classification.breaking)).toEqual([]);
  }, 60000);

  it.each([
    ["a return type that is no subtype", "export declare function compile(input: Node): Result;", "export declare function compile(input: Node): string;"],
    ["a return type that widened to a supertype", "export declare function compile(input: Node): WideResult;", "export declare function compile(input: Node): Result;"],
    ["a parameter that changed", "export declare function compile(input: Node): Result;", "export declare function compile(input: Node, extra: number): WideResult;"],
    ["a generic function", "export declare function compile<T>(input: Node): Result;", "export declare function compile<T>(input: Node): WideResult;"]
  ])("still fails %s in a minor", (_label, beforeFn, afterFn) => {
    const wide = "export interface WideResult extends Result { readonly b: string }\n";
    const change = diff(`${NODE_BEFORE}${wide}${beforeFn}`, `${NODE_AFTER}${afterFn}`.replace(NODE_AFTER, `${NODE_AFTER}`) + "", "1.1.0", "minor").changes.find((entry) => entry.name === "compile");
    expect(change?.classification).toEqual({ compatible: false, breaking: true, disposition: "breaking" });
  }, 60000);
});

describe("comparison copy identity", () => {
  it("shares unique-symbol brands by package, path and name, and drops private members", () => {
    const keys: string[] = [];
    const text = neutralizeCopyIdentity(
      "declare const brand: unique symbol;\nexport declare const other: unique symbol;\nexport declare class A {\n    #private;\n    private x;\n    private static readonly y;\n    private constructor();\n    protected z: number;\n    w: string;\n}\n",
      "@aura3d/test\0index.d.ts", "./shared.cjs", (key) => keys.push(key));
    expect(keys).toHaveLength(2);
    expect(text).toContain(`declare const brand: typeof import("./shared.cjs").${keys[0]};`);
    expect(text).toContain(`export declare const other: typeof import("./shared.cjs").${keys[1]};`);
    expect(text).not.toMatch(/#private|private x|private static/);
    expect(text).toContain("private constructor();");
    expect(text).toContain("    z: number;");
    const again: string[] = [];
    neutralizeCopyIdentity("declare const brand: unique symbol;", "@aura3d/test\0index.d.ts", "./x.cjs", (key) => again.push(key));
    neutralizeCopyIdentity("declare const brand: unique symbol;", "@aura3d/test\0moved.d.ts", "./x.cjs", (key) => again.push(key));
    expect(again[0]).toBe(keys[0]);
    expect(again[1]).not.toBe(keys[0]);
  });

  it("does not report an unchanged brand or private class as a change", () => {
    const source = "declare const brand: unique symbol;\nexport interface Ref {\n    readonly [brand]: true;\n}\nexport declare class Viewer {\n    #private;\n    private element;\n    reset(ref: Ref): void;\n}\n";
    expect(diff(source, source.replace("reset(", "readonly label?: string; reset("), "1.0.1", "patch").changes).toEqual([]);
  }, 60000);
});
