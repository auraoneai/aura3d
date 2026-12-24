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
    ["a narrowed hidden type behind an unchanged signature", "interface Hidden { mode: \"a\" | \"b\" } export declare function draw(value: Hidden): void;", "interface Hidden { mode: \"a\" } export declare function draw(value: Hidden): void;", "draw"],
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
      const change = diff(DOC_BEFORE, after, "1.1.0", "minor").changes.find((entry) => entry.name === "createGame");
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
    const change = diff(DOC_BEFORE, removed, "1.1.0", "minor").changes.find((entry) => entry.name === "createGame");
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

function multiFileFixture(files: Record<string, string>, name = "@aura3d/test"): PackedPackage {
  const manifest = { name, version: "1.0.0", exports: { ".": { types: "./dist/index.d.ts", import: "./dist/index.js" } } };
  const map = new Map<string, Buffer>([["package.json", Buffer.from(JSON.stringify(manifest))]]);
  for (const [path, contents] of Object.entries(files)) map.set(path, Buffer.from(contents));
  const paths = [...new Set([...map.keys(), "dist/index.js"])];
  return { manifest, files: map, paths };
}

describe("minor release widening: cross-side isolation, symbol keys and 6.1 widening rules", () => {
  it("isolates cross-side global augmentations without leaking after-only types into before", () => {
    const before = `
export interface Hook { readonly id: string }
declare global { interface Window { readonly __AURA_HOOK__?: Hook } }
export declare function inspect(win: Window): Hook | undefined;
`;
    const after = `
export interface Hook { readonly id: string; readonly version?: number }
export interface AfterOnlyPayload { readonly extra: boolean }
declare global { interface Window { readonly __AURA_HOOK__?: Hook; readonly __AURA_EXTRA__?: AfterOnlyPayload } }
export declare function inspect(win: Window): Hook | undefined;
`;
    const report = diff(before, after, "1.1.0", "minor");
    expect(report.diagnostics).toEqual([]);
    expect(report.changes.filter((change) => change.classification.breaking)).toEqual([]);
  }, 60000);

  it("still fails when a global augmentation removes or narrows an existing member", () => {
    const before = `
export type HookKind = "a";
export interface Hook { readonly id: string }
declare global { interface Window { readonly __AURA_HOOK__?: Hook } }
export declare function inspect(win: Window): HookKind;
`;
    const after = `
export type HookKind = "a" | "b";
export interface Hook { readonly id: string }
declare global { interface Window { readonly __AURA_HOOK__: Hook } }
export declare function inspect(win: Window): HookKind;
`;
    const change = diff(before, after, "1.1.0", "minor").changes.find((entry) => entry.name === "inspect");
    expect(change?.classification).toEqual({ compatible: false, breaking: true, disposition: "breaking" });
  }, 60000);

  it("preserves symbol-keyed properties in typeWidens and value-object loops, while failing when one is removed", () => {
    const before = `
export interface Stream { readonly count: number; [Symbol.iterator](): Iterator<number> }
export declare const bag: { readonly items: Stream; readonly [Symbol.iterator]: () => Iterator<number> };
`;
    const widened = `
export interface Stream { readonly count: number; readonly label?: string; [Symbol.iterator](): Iterator<number> }
export declare const bag: { readonly items: Stream; readonly [Symbol.iterator]: () => Iterator<number>; readonly extra: number };
`;
    const ok = diff(before, widened, "1.1.0", "minor");
    expect(ok.diagnostics).toEqual([]);
    expect(ok.changes.filter((change) => change.classification.breaking)).toEqual([]);

    const removedFromInterface = `
export interface Stream { readonly count: number; readonly label?: string }
export declare const bag: { readonly items: Stream; readonly [Symbol.iterator]: () => Iterator<number> };
`;
    expect(diff(before, removedFromInterface, "1.1.0", "minor").changes.find((entry) => entry.name === "Stream")?.classification.breaking).toBe(true);

    const removedFromValue = `
export interface Stream { readonly count: number; [Symbol.iterator](): Iterator<number> }
export declare const bag: { readonly items: Stream };
`;
    expect(diff(before, removedFromValue, "1.1.0", "minor").changes.find((entry) => entry.name === "bag")?.classification.breaking).toBe(true);
  }, 60000);

  it("accepts FunctionDeclaration, FunctionTypeNode and nested value objects appending optional parameters", () => {
    const before = `
export declare class Node { private p; build(): number }
export interface Pass { readonly name: string }
export declare function createNode(name: string): Node;
export declare const makeFn: (options?: { readonly a?: number }) => Node;
export declare const effects: {
  readonly pass: {
    readonly bloom: (options?: { readonly strength?: number }) => Pass;
  };
};
`;
    const after = `
export declare class Node { private p; build(): number; clone(): Node }
export interface Pass { readonly name: string; readonly role?: string }
export declare function createNode(name: string, extra?: number): Node;
export declare const makeFn: (options?: { readonly a?: number; readonly b?: string }, hint?: boolean) => Node;
export declare const effects: {
  readonly pass: {
    readonly bloom: (options?: { readonly strength?: number; readonly radius?: number }, extra?: boolean) => Pass;
    readonly sharpen: () => Pass;
  };
};
`;
    const report = diff(before, after, "1.1.0", "minor");
    expect(report.diagnostics).toEqual([]);
    expect(report.changes.filter((change) => change.classification.breaking)).toEqual([]);
  }, 60000);

  it.each([
    ["a top-level function appending a required parameter", "export declare function createNode(name: string): void;", "export declare function createNode(name: string, extra: number): void;", "createNode"],
    ["a nested value-object function adding a required option", "export declare const effects: { readonly pass: { readonly bloom: (o?: { readonly a?: number }) => void } };", "export declare const effects: { readonly pass: { readonly bloom: (o?: { readonly a?: number; readonly b: number }) => void } };", "effects"],
    ["a nested value-object dropping a property", "export declare const effects: { readonly pass: { readonly bloom: () => void; readonly fog: () => void } };", "export declare const effects: { readonly pass: { readonly bloom: () => void } };", "effects"],
    ["a nested value-object function narrowing a parameter", "export declare const effects: { readonly pass: { readonly bloom: (x: number | string) => void } };", "export declare const effects: { readonly pass: { readonly bloom: (x: number) => void } };", "effects"]
  ])("still fails %s in a minor", (_label, before, after, name) => {
    const change = diff(before, after, "1.1.0", "minor").changes.find((entry) => entry.name === name);
    expect(change?.classification).toEqual({ compatible: false, breaking: true, disposition: "breaking" });
  }, 60000);

  it("accepts nullable inline objects, array inline objects, optional union/array widening, union-alias inline additions and defaulted type params", () => {
    const before = `
export declare class Device { private id; }
export type Rotation = number;
export interface Spec {
  readonly device?: Device;
  readonly hemisphere?: { readonly sky?: string } | null;
  readonly shadows: readonly { readonly light: string }[];
  readonly normalScale?: number;
  readonly tags?: readonly string[];
  readonly rotation?: Rotation;
  readonly envMap?: { readonly cubeCamera: string };
}
export type IndirectSource =
  | { readonly kind: "probe"; readonly device: Device }
  | { readonly kind: "voxel"; readonly device: Device };
export interface Handle { readonly id: string }
export interface Registry {
  get(id: string): Handle | undefined;
  all(): readonly Handle[];
}
export declare function mount(spec: Spec, src: IndirectSource): Registry;
`;
    const after = `
export declare class Device { private id; reset(): void }
export type Rotation = number | readonly [number, number, number];
export interface Spec {
  readonly device?: Device;
  readonly hemisphere?: { readonly sky?: string; readonly probeSH?: readonly number[] } | null;
  readonly shadows: readonly { readonly light: string; readonly taps?: number }[];
  readonly normalScale?: number | readonly [number, number];
  readonly tags?: readonly (string | number)[];
  readonly rotation?: Rotation;
  readonly envMap?: { readonly cubeCamera: string; readonly texture?: never } | { readonly texture: string; readonly cubeCamera?: never };
}
export type IndirectSource =
  | { readonly kind: "probe"; readonly device: Device }
  | { readonly kind: "voxel"; readonly device: Device; readonly scene?: string };
export interface Handle { readonly id: string; readonly label?: string }
export interface Registry<T extends Handle = Handle> {
  get(id: string): T | undefined;
  all(): readonly T[];
}
export declare function mount(spec: Spec, src: IndirectSource): Registry;
`;
    const report = diff(before, after, "1.1.0", "minor");
    expect(report.diagnostics).toEqual([]);
    expect(report.changes.filter((change) => change.classification.breaking)).toEqual([]);
    expect(dispositions(report)).toMatchObject({ Spec: "compatible-widening", IndirectSource: "compatible-widening", Registry: "compatible-widening" });
  }, 60000);

  it.each([
    ["dropping | null from a nullable inline object", "export declare class D { private p; }\nexport interface Spec { readonly d?: D; readonly hemi?: { readonly sky?: string } | null }", "export declare class D { private p; extra(): void }\nexport interface Spec { readonly d?: D; readonly hemi?: { readonly sky?: string; readonly sh?: number } }", "Spec"],
    ["adding a required field to a nullable inline object", "export declare class D { private p; }\nexport interface Spec { readonly d?: D; readonly hemi?: { readonly sky?: string } | null }", "export declare class D { private p; extra(): void }\nexport interface Spec { readonly d?: D; readonly hemi?: { readonly sky?: string; readonly sh: number } | null }", "Spec"],
    ["adding a required field to an inline object array element", "export declare class D { private p; }\nexport interface Spec { readonly d?: D; readonly rows: readonly { readonly id: string }[] }", "export declare class D { private p; extra(): void }\nexport interface Spec { readonly d?: D; readonly rows: readonly { readonly id: string; readonly count: number }[] }", "Spec"],
    ["narrowing an optional property union", "export declare class D { private p; }\nexport interface Spec { readonly d?: D; readonly scale?: number | string }", "export declare class D { private p; extra(): void }\nexport interface Spec { readonly d?: D; readonly scale?: number }", "Spec"],
    ["narrowing an optional array element union", "export declare class D { private p; }\nexport interface Spec { readonly d?: D; readonly tags?: readonly (string | number)[] }", "export declare class D { private p; extra(): void }\nexport interface Spec { readonly d?: D; readonly tags?: readonly string[] }", "Spec"],
    ["dropping readonly from an optional array property", "export declare class D { private p; }\nexport interface Spec { readonly d?: D; readonly tags?: readonly string[] }", "export declare class D { private p; extra(): void }\nexport interface Spec { readonly d?: D; readonly tags?: (string | number)[] }", "Spec"],
    ["adding a required member to a union alias constituent", 'export declare class D { private p; }\nexport type Src = { readonly kind: "a"; readonly d: D } | { readonly kind: "b" };', 'export declare class D { private p; extra(): void }\nexport type Src = { readonly kind: "a"; readonly d: D; readonly req: number } | { readonly kind: "b" };', "Src"],
    ["removing a member from a union alias constituent", 'export declare class D { private p; }\nexport type Src = { readonly kind: "a"; readonly d: D; readonly opt?: number } | { readonly kind: "b" };', 'export declare class D { private p; extra(): void }\nexport type Src = { readonly kind: "a"; readonly d: D } | { readonly kind: "b" };', "Src"],
    ["adding a non-defaulted type parameter to an interface", "export interface Registry { get(id: string): string | undefined }", "export interface Registry<T> { get(id: string): T | undefined }", "Registry"],
    ["adding a defaulted type parameter whose default mismatches an existing member", "export interface Registry { get(id: string): number }", "export interface Registry<T = string> { get(id: string): T }", "Registry"]
  ])("still fails %s in a minor", (_label, before, after, name) => {
    const change = diff(before, after, "1.1.0", "minor").changes.find((entry) => entry.name === name);
    expect(change?.classification).toEqual({ compatible: false, breaking: true, disposition: "breaking" });
  }, 60000);

  it("accepts class method/getter return narrowing, intersection return narrowing, and class method parameter widening", () => {
    const before = `
export interface Diag { readonly tiles: number }
export interface Resources { readonly diagnostics: Diag }
export interface PreparedFrame { readonly count: number }
export declare class Runtime {
  private state;
  get info(): { readonly memory: { readonly textures: number } };
  setRotation(radians: number): void;
  startLoop(cb: (t: number, r: Runtime) => void): void;
  prepare(input: number): PreparedFrame;
  diagnostics(): { readonly tiles: number };
}
export declare function createClustered(runtime: Runtime): Resources;
`;
    const after = `
export interface Diag { readonly tiles: number; readonly dirty?: number }
export interface Resources { readonly diagnostics: Diag }
export interface PreparedFrame { readonly count: number }
export interface ProjectedFrame extends PreparedFrame { readonly backend: "gpu" | "cpu" }
export declare class Runtime {
  private state;
  get info(): { readonly memory: { readonly textures: number; readonly buffers: number } };
  setRotation(radians: number | readonly [number, number, number]): void;
  startLoop(cb: (t: number, r: Runtime, frame?: unknown) => void, options?: { readonly maxSteps?: number }): void;
  prepare(input: number): ProjectedFrame;
  diagnostics(): { readonly tiles: number; readonly tileDraws: readonly number[] };
}
export declare function createClustered(runtime: Runtime): Resources & { readonly diagnostics: Required<Diag> };
`;
    const report = diff(before, after, "1.1.0", "minor");
    expect(report.diagnostics).toEqual([]);
    expect(report.changes.filter((change) => change.classification.breaking)).toEqual([]);
  }, 60000);

  it.each([
    ["a class getter widening its return type", "export declare class R { get value(): string }", "export declare class R { get value(): string | number }", "R"],
    ["a class getter dropping a returned property", "export declare class R { get info(): { readonly a: number; readonly b: number } }", "export declare class R { get info(): { readonly a: number } }", "R"],
    ["a class method widening its return type", "export interface Base { a: number }\nexport interface Sub extends Base { b: number }\nexport declare class R { run(): Sub }", "export interface Base { a: number }\nexport interface Sub extends Base { b: number }\nexport declare class R { run(): Base }", "R"],
    ["a generic class method narrowing its parameter", "export declare class R<T> { set(x: number | string): T }", "export declare class R<T> { set(x: number): T }", "R"],
    ["a class method callback parameter widening its argument type", "export declare class R { start(cb: (t: number) => void): void }", "export declare class R { start(cb: (t: number | string) => void): void }", "R"],
    ["a class method callback parameter dropping an argument", "export declare class R { start(cb: (t: number, frame: number) => void): void }", "export declare class R { start(cb: (t: number) => void): void }", "R"],
    ["a function widening its return type to a union", "export declare class Node { private p; }\nexport interface Res { readonly a: number }\nexport declare function run(n: Node): Res;", "export declare class Node { private p; extra(): void }\nexport interface Res { readonly a: number }\nexport declare function run(n: Node): Res | string;", "run"]
  ])("still fails %s in a minor", (_label, before, after, name) => {
    const change = diff(before, after, "1.1.0", "minor").changes.find((entry) => entry.name === name);
    expect(change?.classification).toEqual({ compatible: false, breaking: true, disposition: "breaking" });
  }, 60000);

  it("supports unique internal file-move fallback within the same package, while failing moved breaks and ambiguous or cross-package moves", () => {
    const beforePkg = multiFileFixture({
      "dist/box.d.ts": "export declare class Box { private p; build(): number }\n",
      "dist/planarShadow.d.ts": 'import type { Box } from "./box.js";\nexport interface PlanarOpts { readonly opacity?: number }\nexport declare function planarShadow(options: PlanarOpts): Box;\n',
      "dist/shadows.d.ts": 'import { planarShadow } from "./planarShadow.js";\nexport declare const shadows: { readonly planar: typeof planarShadow };\n',
      "dist/index.d.ts": 'export { shadows } from "./shadows.js";\nexport type { PlanarOpts } from "./planarShadow.js";\nexport { Box } from "./box.js";\n'
    });
    const movedOkPkg = multiFileFixture({
      "dist/box.d.ts": "export declare class Box { private p; build(): number; clone(): Box }\n",
      "dist/planarShadow.d.ts": "export interface PlanarOpts { readonly opacity?: number; readonly blur?: number }\n",
      "dist/shadows.d.ts": 'import type { Box } from "./box.js";\nimport type { PlanarOpts } from "./planarShadow.js";\ndeclare function planarShadow(options: PlanarOpts): Box;\nexport declare const shadows: { readonly planar: typeof planarShadow };\n',
      "dist/index.d.ts": 'export { shadows } from "./shadows.js";\nexport type { PlanarOpts } from "./planarShadow.js";\nexport { Box } from "./box.js";\n'
    });
    const ok = diffPackedSurfaces(new Map([[beforePkg.manifest.name, beforePkg]]), new Map([[movedOkPkg.manifest.name, movedOkPkg]]), "1.1.0", "minor");
    expect(ok.diagnostics).toEqual([]);
    expect(ok.changes.filter((change) => change.classification.breaking)).toEqual([]);

    // Moving AND making a breaking change (adding a required parameter) must still fail!
    const movedBrokenPkg = multiFileFixture({
      "dist/box.d.ts": "export declare class Box { private p; build(): number; clone(): Box }\n",
      "dist/planarShadow.d.ts": "export interface PlanarOpts { readonly opacity?: number }\n",
      "dist/shadows.d.ts": 'import type { Box } from "./box.js";\nimport type { PlanarOpts } from "./planarShadow.js";\ndeclare function planarShadow(options: PlanarOpts, extra: number): Box;\nexport declare const shadows: { readonly planar: typeof planarShadow };\n',
      "dist/index.d.ts": 'export { shadows } from "./shadows.js";\nexport type { PlanarOpts } from "./planarShadow.js";\nexport { Box } from "./box.js";\n'
    });
    const broken = diffPackedSurfaces(new Map([[beforePkg.manifest.name, beforePkg]]), new Map([[movedBrokenPkg.manifest.name, movedBrokenPkg]]), "1.1.0", "minor");
    expect(broken.changes.find((entry) => entry.name === "shadows")?.classification).toEqual({ compatible: false, breaking: true, disposition: "breaking" });

    // Ambiguous move (two files in after both define planarShadow) must fail closed!
    const ambiguousPkg = multiFileFixture({
      "dist/box.d.ts": "export declare class Box { private p; build(): number; clone(): Box }\n",
      "dist/planarShadow.d.ts": "export interface PlanarOpts { readonly opacity?: number; readonly blur?: number }\n",
      "dist/alt.d.ts": 'import type { Box } from "./box.js";\nimport type { PlanarOpts } from "./planarShadow.js";\nexport declare function planarShadow(options: PlanarOpts): Box;\n',
      "dist/shadows.d.ts": 'import type { Box } from "./box.js";\nimport type { PlanarOpts } from "./planarShadow.js";\nimport { planarShadow as altShadow } from "./alt.js";\ndeclare function planarShadow(options: PlanarOpts): Box;\nexport declare const shadows: { readonly planar: typeof planarShadow; readonly alt: typeof altShadow };\n',
      "dist/index.d.ts": 'export { shadows } from "./shadows.js";\nexport type { PlanarOpts } from "./planarShadow.js";\nexport { Box } from "./box.js";\n'
    });
    const ambiguous = diffPackedSurfaces(new Map([[beforePkg.manifest.name, beforePkg]]), new Map([[ambiguousPkg.manifest.name, ambiguousPkg]]), "1.1.0", "minor");
    expect(ambiguous.changes.find((entry) => entry.name === "shadows")?.classification).toEqual({ compatible: false, breaking: true, disposition: "breaking" });
  }, 60000);
});

describe("minor release widening: source text, moved internals and unconstructible classes", () => {
  const multi = (before: Record<string, string>, after: Record<string, string>) => {
    const a = multiFileFixture(before), b = multiFileFixture(after);
    return diffPackedSurfaces(new Map([[a.manifest.name, a]]), new Map([[b.manifest.name, b]]), "1.1.0", "minor");
  };

  it("treats a constant's multi-line source text as data, and a one-line literal as its type", () => {
    const report = diff(
      `export declare const CHUNK_GLSL: "\\nfloat a;\\n"; export declare class Solver { readonly wgsl: "\\nfn a() {}\\n"; }; export declare const MODE: "fast";`,
      `export declare const CHUNK_GLSL: string; export declare class Solver { readonly wgsl: "\\nfn b() {}\\n"; }; export declare const MODE: string;`, "1.1.0", "minor");
    expect(report.diagnostics).toEqual([]);
    expect(dispositions(report)).toEqual({ MODE: "breaking" });
  });

  const PACK = (dir: string, extra = "") => `export declare const kit: { readonly wet: typeof import("./${dir}/wet.js").wet${extra} };`;
  it("accepts a namespace member whose implementation moved to another internal file, and fails one that changed", () => {
    const wet = "export interface Wet { readonly level: number }\nexport declare function wet(): Wet;";
    const same = multi({ "dist/index.d.ts": PACK("nodes"), "dist/nodes/wet.d.ts": wet }, { "dist/index.d.ts": PACK("packs", "; readonly dry: () => void"), "dist/packs/wet.d.ts": wet });
    expect(same.diagnostics).toEqual([]);
    expect(same.changes.filter((change) => !change.classification.compatible)).toEqual([]);
    const changed = multi({ "dist/index.d.ts": PACK("nodes"), "dist/nodes/wet.d.ts": wet }, { "dist/index.d.ts": PACK("packs"), "dist/packs/wet.d.ts": wet.replace("level: number", "level: string") });
    expect(dispositions(changed)).toEqual({ kit: "breaking" });
    const swapped = multi({ "dist/index.d.ts": PACK("nodes"), "dist/nodes/wet.d.ts": wet }, { "dist/index.d.ts": PACK("packs"), "dist/nodes/wet.d.ts": wet, "dist/packs/wet.d.ts": wet.replace("level: number", "level: string") });
    expect(dispositions(swapped)).toEqual({ kit: "breaking" });
  });

  it("sees through an alias replaced by an identical one and an interface that became an alias of its shape", () => {
    const report = diff(
      `export {}; type VoxelVec3 = readonly [number, number, number]; interface Frame { readonly dt: number } export interface Hit { readonly at: VoxelVec3; readonly frame: Frame } export declare function hit(): Hit;`,
      `export {}; type Vec3Tuple = readonly [number, number, number]; type Frame = Parameters<(frame: { readonly dt: number; readonly time?: number }) => void>[0]; export interface Hit { readonly at: Vec3Tuple; readonly frame: Frame; readonly id?: number } export declare function hit(): Hit;`, "1.1.0", "minor");
    // `Hit` itself spells its member with the new alias name, which only the assignability check can accept.
    expect(report.changes.filter((change) => !change.classification.compatible)).toEqual([]);
    const renamed = diff(
      `export {}; type Src = "a" | Node1; interface Node1 { readonly bins: number } interface Opts { readonly source?: Src; readonly bands?: number } export declare class Analyzer { constructor(options?: Opts); readonly on: boolean }`,
      `export {}; type AnalyzerSrc = "a" | Node1; interface Node1 { readonly bins: number } interface AnalyzerOpts { readonly source?: AnalyzerSrc; readonly bands?: number } export declare class Analyzer { constructor(options?: AnalyzerOpts); readonly on: boolean; readonly at: number }`, "1.1.0", "minor");
    expect(renamed.changes.filter((change) => !change.classification.compatible)).toEqual([]);
    const lost = diff(
      `export {}; interface Opts { readonly source?: string; readonly bands?: number } export declare const run: (options?: Opts) => void;`,
      `export {}; interface NewOpts { readonly source?: string; readonly bands?: string } export declare const run: (options?: NewOpts) => void;`, "1.1.0", "minor");
    expect(dispositions(lost)).toEqual({ run: "breaking" });
    const narrowed = diff(
      `export {}; type Point = readonly [number, number, number]; export interface Hit { readonly at: Point } export declare function hit(): Hit;`,
      `export {}; type Pair = readonly [number, number]; export interface Hit { readonly at: Pair } export declare function hit(): Hit;`, "1.1.0", "minor");
    expect(dispositions(narrowed)).toEqual({ Hit: "breaking", hit: "breaking" });
  });

  it("ignores the constructor of a class consumers can only receive, not of one they can construct", () => {
    const before = `export {}; declare class Handle { readonly id: string; readonly state: State; constructor(id: string) } export interface State { readonly on: boolean } export declare const make: { readonly handle: () => Handle };`;
    const after = `export {}; declare class Handle { readonly id: string; readonly state: State; constructor(id: string, driver: object) } export interface State { readonly on: boolean; readonly at?: number } export declare const make: { readonly handle: () => Handle };`;
    expect(diff(before, after, "1.1.0", "minor").changes.filter((change) => !change.classification.compatible)).toEqual([]);
    expect(dispositions(diff(before.replace("declare class", "export declare class"), after.replace("declare class", "export declare class"), "1.1.0", "minor"))).toMatchObject({ Handle: "breaking" });
    expect(dispositions(diff(before, after.replace("readonly id: string;", ""), "1.1.0", "minor"))).toMatchObject({ make: "breaking" });
  });
});

describe("minor release widening: signatures by parts, received-only types and rewritten text", () => {
  const breaking = (before: string, after: string) => {
    const report = diff(`export {}; ${before}`, `export {}; ${after}`, "1.1.0", "minor");
    expect(report.diagnostics).toEqual([]);
    return Object.fromEntries(report.changes.filter((change) => !change.classification.compatible).map((change) => [change.name, change.classification.disposition]));
  };
  // A protected member makes the two copies of the base class nominally different, as with every scene-node builder.
  const NODE = `declare class NodeBuilder { protected node: object; name(value: string): this }`;

  it("judges a signature parameter by parameter when its return type is nominal", () => {
    const before = `${NODE} export declare const lights: { readonly rect: (options?: { readonly width?: number }) => NodeBuilder };`;
    const widened = `${NODE} interface RectOptions { readonly width?: number; readonly shadow?: boolean } export declare const lights: { readonly rect: (options?: RectOptions, id?: string) => NodeBuilder };`;
    expect(breaking(before, widened)).toEqual({});
    expect(breaking(before, widened.replace("width?: number;", "width?: string;"))).toEqual({ lights: "breaking" });
    expect(breaking(before, widened.replace("(options?:", "(options:"))).toEqual({ lights: "breaking" });
    expect(breaking(before, widened.replace("options?: RectOptions, id?: string", "options: RectOptions | undefined, id: string"))).toEqual({ lights: "breaking" });
    expect(breaking(before, widened.replace("=> NodeBuilder", "=> object"))).toEqual({ lights: "breaking" });
  });

  it("lets a parameter's union, or readonly array of one, gain a part, not lose one", () => {
    const api = (union: string) => `${NODE} export declare class Scene { protected at: number; add(node: ${union}): this; addMany(nodes: readonly (${union})[]): this } export interface Registry { add?(node: ${union}): NodeBuilder } export declare function group(name: string, children?: readonly (${union})[]): NodeBuilder;`;
    const both = `NodeBuilder | { readonly kind: "a" }`;
    expect(breaking(api(both), api(`${both} | { readonly kind: "tree" }`))).toEqual({});
    expect(breaking(api(both), api("NodeBuilder"))).toEqual({ Scene: "breaking", Registry: "breaking", group: "breaking" });
  });

  it("lets a class consumers only receive change its constructor and gain members, not lose or change one", () => {
    const before = `${NODE} declare class Cloth extends NodeBuilder { readonly rows: number; constructor(node: object, rows: number); step(dt: number): void } export declare const make: { readonly cloth: () => Cloth };`;
    const after = `${NODE} declare class Cloth extends NodeBuilder { readonly rows: number; readonly driver: object; constructor(node: object, driver: object); step(dt: number, substeps?: number): void } export declare const make: { readonly cloth: () => Cloth };`;
    expect(breaking(before, after)).toEqual({});
    expect(breaking(before, after.replace("readonly rows: number;", ""))).toEqual({ make: "breaking" });
    expect(breaking(before, after.replace("readonly rows: number;", "readonly rows: string;"))).toEqual({ make: "breaking" });
    expect(breaking(before, after.replace("step(dt: number, substeps?: number)", "step(dt: string)"))).toEqual({ make: "breaking" });
    expect(breaking(before, after.replace(" extends NodeBuilder", ""))).toEqual({ make: "breaking" });
  });

  it("lets an interface the API only returns gain members, and fails one a consumer can supply", () => {
    const forest = (extra: string, use: string) => `export interface Forest { readonly count: number${extra} } interface Builder { readonly handle: Forest; onReady(callback: (forest: Forest) => void): void } export declare function plant(): Promise<Builder>; ${use}`;
    const grown = "; readonly cellSize: number; stats(): object";
    expect(breaking(forest("", ""), forest(grown, ""))).toEqual({});
    expect(breaking(forest("", ""), forest("; readonly cellSize: number", "").replace("count: number", "count: string"))).toMatchObject({ Forest: "breaking" });
    for (const use of [
      "export declare function draw(forest: Forest): void;",
      "export interface DrawOptions { readonly forest?: Forest } export declare function draw(options: DrawOptions): void;",
      "export declare const slot: { current: Forest };",
      "export declare function use(source: () => Forest): void;",
      "export declare class Scene { constructor(forest: Forest); }",
      "export declare function wrap<T extends Forest>(value: T): T;",
      "export declare const list: { readonly forests: Map<string, Forest> };"
    ]) expect(breaking(forest("", use), forest(grown, use)), use).toMatchObject({ Forest: "breaking" });
    // A function no entry exports is engine code, so taking the interface there adds no input.
    expect(breaking(forest("", "declare function internal(forest: Forest): void;"), forest(grown, "declare function internal(forest: Forest): void;"))).toEqual({});
  });

  it("lets options extend an all-optional base, not one with a required member", () => {
    const after = (required: string) => `interface Drive { readonly autoStep?: boolean${required} } export interface RopeOptions extends Drive { readonly from: number }`;
    expect(breaking(`export interface RopeOptions { readonly from: number }`, after(""))).toEqual({});
    expect(breaking(`export interface RopeOptions { readonly from: number }`, after("; readonly world: object"))).toEqual({ RopeOptions: "breaking" });
  });

  it("lets the object literal of an intersection alias widen its optional members only", () => {
    const alias = (body: string) => `${NODE} interface Base { readonly id?: string } export type Options = Base & { readonly rows: number; ${body} }; export declare const make: { readonly grid: (options: Options) => NodeBuilder };`;
    expect(breaking(alias(`readonly lod?: "none";`), alias(`readonly lod?: "none" | "auto"; readonly far?: number;`))).toEqual({});
    expect(breaking(alias(`readonly lod?: "none";`), alias(`readonly lod?: "auto";`))).toMatchObject({ Options: "breaking" });
    expect(breaking(alias(""), alias(`readonly far: number;`))).toMatchObject({ Options: "breaking" });
  });

  it("lets the object literal of a generic intersection alias gain optional members only", () => {
    const alias = (body: string, parameters = "T extends string") => `${NODE} export interface Game<T> { readonly event: T; readonly node: NodeBuilder } interface Base { readonly id?: string } export type Options<${parameters}> = Omit<Base, "x"> & { readonly rows: number; readonly onReset?: (game: Game<T>) => void; ${body} }; export declare function make<${parameters}>(options: Options<T>): Game<T>;`;
    expect(breaking(alias(""), alias(`readonly warmUp?: (game: Game<T>) => unknown;`))).toEqual({});
    expect(breaking(alias(""), alias(`readonly warmUp: (game: Game<T>) => unknown;`))).toMatchObject({ Options: "breaking" });
    expect(breaking(alias(`readonly lod?: T;`), alias(""))).toMatchObject({ Options: "breaking" });
    expect(breaking(alias(`readonly lod?: T;`), alias(`readonly lod?: number; readonly far?: number;`))).toMatchObject({ Options: "breaking" });
    expect(breaking(alias(""), alias(`readonly far?: number;`, `T extends "a"`))).toMatchObject({ Options: "breaking" });
  });

  it("follows an inventory list built with a spread, and fails a dropped or moved name", () => {
    const list = (elements: string, extra = "") => `${NODE} export declare const kit: { readonly names: readonly [${elements}]; readonly node: () => NodeBuilder${extra} };`;
    const before = list(`"a", "b", ...("c" | "d")[], "e"`);
    expect(breaking(before, list(`"a", "b", ...("d" | "c" | "e")[], "f"`))).toEqual({});
    expect(breaking(before, list(`"a", "b", ...("c" | "e")[], "f"`))).toEqual({ kit: "breaking" });
    expect(breaking(before, list(`"b", "a", ...("c" | "d" | "e")[], "f"`))).toEqual({ kit: "breaking" });
  });

  it("accepts an added overload the old signature covers, and a reordered literal union", () => {
    const api = (add: string) => `export interface Spec { readonly bone: string } export interface Api { readonly ik: { ${add} clear(): void } }`;
    expect(breaking(api("add(spec: unknown): () => void;"), api("add(spec: Spec): () => void; add(spec: unknown): () => void;"))).toEqual({});
    expect(breaking(api("add(spec: unknown): () => void;"), api("add(spec: Spec): number; add(spec: unknown): () => void;"))).toEqual({ Api: "breaking" });
    expect(breaking(api("add(spec: string): () => void;"), api("add(spec: Spec): () => void; add(spec: string): () => void;"))).toEqual({ Api: "breaking" });
    const order = (union: string) => `${NODE} export declare const kit: { readonly pick: <T extends ${union}>(name: T) => NodeBuilder };`;
    expect(breaking(order(`"a" | "b" | "c"`), `${order(`"c" | "a" | "b"`)} export declare const more: 1;`)).toEqual({});
    expect(breaking(order(`"a" | "b" | "c"`), order(`"c" | "a"`))).toEqual({ kit: "breaking" });
  });

  it("lets a function return a class that implements the interface it returned before", () => {
    const before = `${NODE} export interface Trace { readonly id: string; readonly node: NodeBuilder } export declare function trace(): Trace;`;
    const after = (heritage: string) => `${NODE} export interface Trace { readonly id: string; readonly node: NodeBuilder } declare class TraceBuilder extends NodeBuilder ${heritage} { readonly id: string; readonly node: any } export declare function trace(): TraceBuilder;`;
    expect(breaking(before, after("implements Trace"))).toEqual({});
    expect(breaking(before, `${NODE} export interface Trace { readonly id: string; readonly node: NodeBuilder } declare class Other extends NodeBuilder { readonly id: number } export declare function trace(): Other;`)).toEqual({ trace: "breaking" });
  });

  it("lets a package drop its own copy of a type for the identical one it also reaches, not for a different one", () => {
    const files = (own: string, use: string, lib = "readonly dt: number") => ({
      "dist/index.d.ts": `export {}; import type { App } from "./lib.js"; ${own} export interface Props { readonly app: App; readonly onFrame?: ${use} }`,
      "dist/lib.d.ts": `export {}; export interface Info { ${lib} } export interface App { onFrame(callback: (info: Info) => void): void; readonly node: Node } declare class Node { protected at: number; readonly extra?: string }`
    });
    const run = (lib?: string) => {
      const a = multiFileFixture(files("interface Info { readonly dt: number } type Callback = (info: Info) => void;", "Callback"));
      const b = multiFileFixture(files(`type Callback = Parameters<App["onFrame"]>[0];`, "Callback", lib));
      return diffPackedSurfaces(new Map([[a.manifest.name, a]]), new Map([[b.manifest.name, b]]), "1.1.0", "minor").changes.filter((change) => !change.classification.compatible).map((change) => change.name);
    };
    expect(run()).toEqual([]);
    expect(run("readonly dt: string")).toEqual(["Props"]);
  });
});
