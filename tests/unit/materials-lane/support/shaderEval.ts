/**
 * A small CPU interpreter for the shader-function subset Aura's physical lobe chunks use, with a GLSL ES 3.00 front
 * end and a WGSL front end over one evaluator. It exists so unit tests can evaluate the shipped shader text (taken
 * from the exported chunk strings at test time) against independent JavaScript references of the Khronos formulas.
 *
 * Supported: scalar/vector/matrix arithmetic with broadcasting, swizzles (read and write), structs, fixed arrays,
 * functions with GLSL `in`/`out`/`inout` parameters and WGSL `ptr<function, T>` parameters (`&x`, `*p`, `(*p).f`),
 * overloading by argument shape, local declarations, `if`/`else`, `for`, `while`, `break`, `continue`, `return`,
 * ternary and WGSL `select`, uniforms (bound by name), a minimal preprocessor (`#define NAME value`, `#ifdef`,
 * `#ifndef`, `#if defined(A) && ...`, `#else`, `#endif`) and host functions that replace a shader function (for
 * texture reads such as the DFG table). Not supported: textures, derivatives, integer division semantics (all
 * arithmetic is IEEE binary64, or binary32 with `{ f32: true }`, which rounds every arithmetic result).
 */

export type Scalar = number | boolean;
export interface Vec { readonly t: "vec"; readonly k: "f" | "i" | "b"; readonly c: number[] }
export interface Mat { readonly t: "mat"; readonly cols: number[][] }
export interface Arr { readonly t: "arr"; readonly e: Value[] }
export interface Struct { readonly t: "struct"; readonly name: string; readonly f: Record<string, Value> }
export interface Ref { readonly t: "ref"; get(): Value; set(value: Value): void }
export type Value = Scalar | Vec | Mat | Arr | Struct | Ref | null;

export const vec = (...c: number[]): Vec => ({ t: "vec", k: "f", c });
export const isVec = (v: Value): v is Vec => typeof v === "object" && v !== null && v.t === "vec";
export const isMat = (v: Value): v is Mat => typeof v === "object" && v !== null && v.t === "mat";
export const isStruct = (v: Value): v is Struct => typeof v === "object" && v !== null && v.t === "struct";
export function components(v: Value): number[] {
  if (typeof v === "number") return [v];
  if (typeof v === "boolean") return [v ? 1 : 0];
  if (isVec(v)) return [...v.c];
  throw new Error(`not a scalar or vector: ${JSON.stringify(v)}`);
}

// ─── tokens ─────────────────────────────────────────────────────────────────

interface Token { readonly k: "id" | "num" | "op" | "eof"; readonly v: string; readonly int?: boolean }
const OPS = ["<<=", ">>=", "->", "++", "--", "+=", "-=", "*=", "/=", "%=", "==", "!=", "<=", ">=", "&&", "||", "<<", ">>",
  "+", "-", "*", "/", "%", "<", ">", "=", "!", "?", ":", ";", ",", ".", "(", ")", "{", "}", "[", "]", "&", "|", "^", "~", "@"];

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, "");
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (/\s/.test(ch)) { i++; continue; }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < source.length && /\w/.test(source[j]!)) j++;
      tokens.push({ k: "id", v: source.slice(i, j) }); i = j; continue;
    }
    if (/\d/.test(ch) || (ch === "." && /\d/.test(source[i + 1] ?? ""))) {
      const match = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?([uif]|h)?/.exec(source.slice(i))!;
      const text = match[1]! + (match[2] ?? "");
      const int = !/[.eE]/.test(text) && match[3] !== "f" && match[3] !== "h";
      tokens.push({ k: "num", v: text, int }); i += match[0].length; continue;
    }
    const op = OPS.find((candidate) => source.startsWith(candidate, i));
    if (!op) throw new Error(`unexpected character ${JSON.stringify(ch)} at ${source.slice(i, i + 40)}`);
    tokens.push({ k: "op", v: op }); i += op.length;
  }
  tokens.push({ k: "eof", v: "" });
  return tokens;
}

// ─── preprocessor (GLSL) ────────────────────────────────────────────────────

function preprocess(source: string, defines: Map<string, string>): string {
  const out: string[] = [];
  const stack: { active: boolean; taken: boolean; parent: boolean }[] = [];
  const active = () => stack.every((entry) => entry.active);
  const evalCondition = (expression: string): boolean => {
    const js = expression.replace(/defined\s*\(\s*(\w+)\s*\)/g, (_, name: string) => (defines.has(name) ? "true" : "false"))
      .replace(/\b[A-Za-z_]\w*\b/g, (name) => (name === "true" || name === "false" ? name : defines.get(name) ?? "0"));
    if (!/^[\s\w()!&|<>=+\-.]*$/.test(js)) throw new Error(`unsupported #if ${expression}`);
    return Boolean(new Function(`return (${js});`)());
  };
  for (const raw of source.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("#")) {
      const [, directive = "", rest = ""] = /^#\s*(\w+)\s*(.*)$/.exec(line) ?? [];
      if (directive === "ifdef" || directive === "ifndef") {
        const parent = active();
        const value = defines.has(rest.trim()) === (directive === "ifdef");
        stack.push({ active: parent && value, taken: value, parent });
      } else if (directive === "if") {
        const parent = active();
        const value = parent && evalCondition(rest);
        stack.push({ active: value, taken: value, parent });
      } else if (directive === "elif") {
        const top = stack[stack.length - 1]!;
        const value = !top.taken && top.parent && evalCondition(rest);
        top.active = value; top.taken ||= value;
      } else if (directive === "else") {
        const top = stack[stack.length - 1]!;
        top.active = top.parent && !top.taken; top.taken = true;
      } else if (directive === "endif") {
        stack.pop();
      } else if (directive === "define" && active()) {
        const match = /^(\w+)(\([^)]*\))?\s*(.*)$/.exec(rest)!;
        if (match[2]) throw new Error(`function-like macro ${match[1]} is unsupported`);
        defines.set(match[1]!, match[3]!.trim() || "1");
      }
      out.push("");
      continue;
    }
    out.push(active() ? raw : "");
  }
  // Object-like macro substitution (single pass, macros used as constants only).
  return out.join("\n").replace(/\b[A-Za-z_]\w*\b/g, (name) => {
    const value = defines.get(name);
    return value !== undefined && value !== "1" ? value : name;
  });
}

// ─── AST ────────────────────────────────────────────────────────────────────

type Expr =
  | { e: "num"; v: number; int: boolean }
  | { e: "bool"; v: boolean }
  | { e: "id"; name: string }
  | { e: "call"; callee: string; args: Expr[]; template?: string[] }
  | { e: "member"; obj: Expr; name: string }
  | { e: "index"; obj: Expr; index: Expr }
  | { e: "unary"; op: string; arg: Expr }
  | { e: "binary"; op: string; a: Expr; b: Expr }
  | { e: "ternary"; c: Expr; a: Expr; b: Expr }
  | { e: "assign"; op: string; target: Expr; value: Expr }
  | { e: "update"; op: "++" | "--"; target: Expr };

type Stmt =
  | { s: "decl"; names: { name: string; type?: TypeRef; init?: Expr }[] }
  | { s: "expr"; expr: Expr }
  | { s: "if"; c: Expr; then: Stmt; otherwise?: Stmt }
  | { s: "for"; init?: Stmt; c?: Expr; step?: Expr; body: Stmt }
  | { s: "while"; c: Expr; body: Stmt }
  | { s: "block"; body: Stmt[] }
  | { s: "return"; value?: Expr }
  | { s: "break" }
  | { s: "continue" };

interface TypeRef { readonly name: string; readonly array?: number; readonly elem?: TypeRef }
interface Param { readonly name: string; readonly type: TypeRef; readonly mode: "in" | "out" | "inout" | "ptr" }
interface Fn { readonly name: string; readonly params: Param[]; readonly ret: TypeRef; readonly body: Stmt[] }
interface StructDef { readonly name: string; readonly fields: { name: string; type: TypeRef }[] }

const GLSL_TYPES = new Set(["void", "float", "int", "uint", "bool", "vec2", "vec3", "vec4", "ivec2", "ivec3", "ivec4",
  "uvec2", "uvec3", "uvec4", "bvec2", "bvec3", "bvec4", "mat2", "mat3", "mat4", "sampler2D"]);
const WGSL_TEMPLATED = new Set(["vec2", "vec3", "vec4", "mat2x2", "mat3x3", "mat4x4", "array", "ptr"]);

/** Normalizes a GLSL or WGSL type name to the evaluator's names. */
function normalizeType(name: string, template: string[] = []): TypeRef {
  const map: Record<string, string> = {
    f32: "float", i32: "int", u32: "uint", vec2f: "vec2", vec3f: "vec3", vec4f: "vec4", vec2i: "ivec2", vec3i: "ivec3",
    vec4i: "ivec4", vec2u: "uvec2", vec3u: "uvec3", vec4u: "uvec4", mat3x3f: "mat3", mat4x4f: "mat4", mat2x2f: "mat2",
    mat3x3: "mat3", mat4x4: "mat4", mat2x2: "mat2"
  };
  if (name === "array") {
    return { name: "array", elem: normalizeType(template[0] ?? "float"), array: Number(template[1]) };
  }
  if ((name === "vec2" || name === "vec3" || name === "vec4") && template[0]) {
    const scalar = template[0] === "i32" ? "i" : template[0] === "u32" ? "u" : template[0] === "bool" ? "b" : "";
    return { name: `${scalar}${name}` };
  }
  return { name: map[name] ?? name };
}

class Parser {
  private p = 0;
  constructor(private readonly tokens: Token[], private readonly lang: "glsl" | "wgsl", private readonly structs: Map<string, StructDef>) {}
  private peek(offset = 0): Token { return this.tokens[this.p + offset]!; }
  private next(): Token { return this.tokens[this.p++]!; }
  private is(v: string, offset = 0): boolean { const t = this.peek(offset); return (t.k === "op" || t.k === "id") && t.v === v; }
  private eat(v: string): boolean { if (this.is(v)) { this.p++; return true; } return false; }
  private expect(v: string): void { if (!this.eat(v)) throw new Error(`expected ${v}, got ${this.peek().v} near ${this.context()}`); }
  private ident(): string { const t = this.next(); if (t.k !== "id") throw new Error(`expected identifier, got ${t.v} near ${this.context()}`); return t.v; }
  private context(): string { return this.tokens.slice(Math.max(0, this.p - 6), this.p + 6).map((t) => t.v).join(" "); }
  atEnd(): boolean { return this.peek().k === "eof"; }

  private skipAttributes(): void {
    while (this.is("@")) { this.next(); this.ident(); if (this.is("(")) this.skipBalanced("(", ")"); }
  }
  private skipBalanced(open: string, close: string): void {
    let depth = 0;
    do {
      const t = this.next();
      if (t.v === open) depth++; else if (t.v === close) depth--;
      if (t.k === "eof") throw new Error("unbalanced");
    } while (depth > 0);
  }
  private template(): string[] {
    const parts: string[] = [];
    if (!this.eat("<")) return parts;
    let depth = 1; let current = "";
    while (depth > 0) {
      const t = this.next();
      if (t.v === "<") { depth++; current += "<"; continue; }
      if (t.v === ">") { depth--; if (depth === 0) break; current += ">"; continue; }
      if (t.v === ">>") { depth -= 2; if (depth <= 0) { if (depth < 0) throw new Error("nested >> template"); break; } continue; }
      if (t.v === "," && depth === 1) { parts.push(current); current = ""; continue; }
      current += t.v;
    }
    parts.push(current);
    return parts.map((part) => part.trim());
  }
  private wgslType(): TypeRef {
    const name = this.ident();
    const template = this.is("<") ? this.template() : [];
    if (name === "ptr") return { name: "ptr", elem: normalizeType(template[1]!.replace(/<.*$/, ""), []) };
    return normalizeType(name, template);
  }
  private isGlslType(name: string): boolean { return GLSL_TYPES.has(name) || this.structs.has(name); }

  // ── top level ──
  program(): { fns: Fn[]; globals: Stmt[]; uniforms: { name: string; type: TypeRef }[] } {
    const fns: Fn[] = []; const globals: Stmt[] = []; const uniforms: { name: string; type: TypeRef }[] = [];
    while (!this.atEnd()) {
      if (this.eat(";")) continue;
      this.skipAttributes();
      if (this.is("struct")) { this.struct(); continue; }
      if (this.lang === "wgsl") {
        if (this.is("fn")) { fns.push(this.wgslFn()); continue; }
        if (this.is("override") || (this.is("var") && this.is("<", 1))) { while (!this.eat(";")) this.next(); continue; }
        if (this.is("var") || this.is("const") || this.is("let")) {
          const decl = this.wgslDecl();
          // Module-scope resource bindings (textures, samplers, uniform buffers) have no initializer.
          if (decl.s === "decl" && decl.names.every((entry) => entry.init === undefined)) uniforms.push(...decl.names.map((entry) => ({ name: entry.name, type: entry.type! })));
          else globals.push(decl);
          continue;
        }
        if (this.is("alias") || this.is("enable") || this.is("requires") || this.is("diagnostic")) { while (!this.eat(";")) this.next(); continue; }
        throw new Error(`unexpected WGSL top-level ${this.peek().v} near ${this.context()}`);
      }
      if (this.is("precision")) { while (!this.eat(";")) this.next(); continue; }
      if (this.is("layout")) { this.next(); this.skipBalanced("(", ")"); }
      if (this.is("in") || this.is("out") || this.is("flat")) { while (!this.eat(";")) this.next(); continue; }
      if (this.eat("uniform")) {
        if (this.is("{", 1)) { this.next(); this.skipBalanced("{", "}"); while (!this.eat(";")) this.next(); continue; }
        const type = normalizeType(this.ident());
        do { uniforms.push({ name: this.ident(), type }); } while (this.eat(","));
        this.expect(";");
        continue;
      }
      const isConst = this.eat("const");
      this.eat("highp"); this.eat("mediump"); this.eat("lowp");
      const typeName = this.ident();
      if (this.is("(", 1) && !isConst) { fns.push(this.glslFnRest(normalizeType(typeName))); continue; }
      if (!this.isGlslType(typeName)) throw new Error(`unexpected GLSL top-level ${typeName}`);
      globals.push(this.glslDeclRest(normalizeType(typeName)));
    }
    return { fns, globals, uniforms };
  }

  private struct(): void {
    this.expect("struct");
    const name = this.ident();
    this.expect("{");
    const fields: { name: string; type: TypeRef }[] = [];
    while (!this.eat("}")) {
      this.skipAttributes();
      if (this.lang === "wgsl") {
        const field = this.ident(); this.expect(":"); fields.push({ name: field, type: this.wgslType() });
        if (!this.eat(",")) this.eat(";");
      } else {
        const type = normalizeType(this.ident());
        do { fields.push({ name: this.ident(), type }); } while (this.eat(","));
        this.expect(";");
      }
    }
    this.eat(";");
    this.structs.set(name, { name, fields });
  }

  private glslFnRest(ret: TypeRef): Fn {
    const name = this.ident();
    this.expect("(");
    const params: Param[] = [];
    if (!this.is(")")) {
      do {
        if (this.is("void") && this.is(")", 1)) { this.next(); break; }
        let mode: Param["mode"] = "in";
        for (;;) {
          if (this.eat("in")) mode = "in"; else if (this.eat("out")) mode = "out"; else if (this.eat("inout")) mode = "inout";
          else if (this.eat("const") || this.eat("highp") || this.eat("mediump") || this.eat("lowp")) continue; else break;
        }
        const type = normalizeType(this.ident());
        params.push({ name: this.ident(), type, mode });
      } while (this.eat(","));
    }
    this.expect(")");
    if (this.eat(";")) return { name, params, ret, body: [] }; // prototype
    return { name, params, ret, body: this.block() };
  }

  private wgslFn(): Fn {
    this.expect("fn");
    const name = this.ident();
    this.expect("(");
    const params: Param[] = [];
    while (!this.eat(")")) {
      this.skipAttributes();
      const param = this.ident(); this.expect(":");
      const type = this.wgslType();
      params.push({ name: param, type: type.name === "ptr" ? type.elem! : type, mode: type.name === "ptr" ? "ptr" : "in" });
      this.eat(",");
    }
    let ret: TypeRef = { name: "void" };
    if (this.eat("->")) { this.skipAttributes(); ret = this.wgslType(); }
    return { name, params, ret, body: this.block() };
  }

  private block(): Stmt[] {
    this.expect("{");
    const body: Stmt[] = [];
    while (!this.eat("}")) body.push(this.statement());
    return body;
  }

  private glslDeclRest(type: TypeRef): Stmt {
    const names: { name: string; type?: TypeRef; init?: Expr }[] = [];
    do {
      const name = this.ident();
      let declared = type;
      if (this.eat("[")) { const size = this.peek().v; this.next(); this.expect("]"); declared = { name: "array", elem: type, array: Number(size) }; }
      const init = this.eat("=") ? this.assignment() : undefined;
      names.push({ name, type: declared, init });
    } while (this.eat(","));
    this.expect(";");
    return { s: "decl", names };
  }

  private wgslDecl(): Stmt {
    this.next(); // let | var | const
    if (this.is("<")) this.template();
    const name = this.ident();
    const type = this.eat(":") ? this.wgslType() : undefined;
    const init = this.eat("=") ? this.assignment() : undefined;
    this.eat(";");
    return { s: "decl", names: [{ name, type, init }] };
  }

  private statement(): Stmt {
    if (this.is("{")) return { s: "block", body: this.block() };
    if (this.eat(";")) return { s: "block", body: [] };
    if (this.eat("if")) {
      this.expect("("); const c = this.expression(); this.expect(")");
      const then = this.statement();
      const otherwise = this.eat("else") ? this.statement() : undefined;
      return { s: "if", c, then, otherwise };
    }
    if (this.eat("for")) {
      this.expect("(");
      const init = this.is(";") ? (this.next(), undefined) : this.simpleStatement();
      const c = this.is(";") ? undefined : this.expression(); this.expect(";");
      const step = this.is(")") ? undefined : this.expression(); this.expect(")");
      return { s: "for", init, c, step, body: this.statement() };
    }
    if (this.eat("while")) { this.expect("("); const c = this.expression(); this.expect(")"); return { s: "while", c, body: this.statement() }; }
    if (this.eat("return")) { const value = this.is(";") ? undefined : this.expression(); this.expect(";"); return { s: "return", value }; }
    if (this.eat("break")) { this.expect(";"); return { s: "break" }; }
    if (this.eat("continue")) { this.expect(";"); return { s: "continue" }; }
    return this.simpleStatement();
  }

  /** A declaration or an expression statement, consuming its `;`. */
  private simpleStatement(): Stmt {
    if (this.lang === "wgsl") {
      if (this.is("let") || this.is("var") || this.is("const")) { const decl = this.wgslDecl(); return decl; }
    } else {
      this.eat("const"); this.eat("highp"); this.eat("mediump"); this.eat("lowp");
      const t = this.peek();
      if (t.k === "id" && this.isGlslType(t.v) && this.peek(1).k === "id") { this.next(); return this.glslDeclRest(normalizeType(t.v)); }
    }
    const expr = this.expression();
    this.expect(";");
    return { s: "expr", expr };
  }

  expression(): Expr {
    let expr = this.assignment();
    while (this.is(",") && false) expr = this.assignment();
    return expr;
  }

  private assignment(): Expr {
    const target = this.ternary();
    for (const op of ["=", "+=", "-=", "*=", "/="]) {
      if (this.eat(op)) return { e: "assign", op, target, value: this.assignment() };
    }
    return target;
  }

  private ternary(): Expr {
    const c = this.binary(0);
    if (this.eat("?")) { const a = this.assignment(); this.expect(":"); const b = this.assignment(); return { e: "ternary", c, a, b }; }
    return c;
  }

  private static readonly LEVELS = [["||"], ["&&"], ["|"], ["^"], ["&"], ["==", "!="], ["<", ">", "<=", ">="], ["<<", ">>"], ["+", "-"], ["*", "/", "%"]];
  private binary(level: number): Expr {
    if (level >= Parser.LEVELS.length) return this.unary();
    let left = this.binary(level + 1);
    for (;;) {
      const op = Parser.LEVELS[level]!.find((candidate) => this.peek().k === "op" && this.peek().v === candidate);
      if (!op) return left;
      this.next();
      left = { e: "binary", op, a: left, b: this.binary(level + 1) };
    }
  }

  private unary(): Expr {
    for (const op of ["-", "!", "+", "~", "*", "&"]) {
      if (this.peek().k === "op" && this.peek().v === op) { this.next(); return { e: "unary", op, arg: this.unary() }; }
    }
    if (this.eat("++")) return { e: "update", op: "++", target: this.unary() };
    if (this.eat("--")) return { e: "update", op: "--", target: this.unary() };
    return this.postfix(this.primary());
  }

  private postfix(expr: Expr): Expr {
    for (;;) {
      if (this.eat(".")) { expr = { e: "member", obj: expr, name: this.ident() }; continue; }
      if (this.eat("[")) { const index = this.expression(); this.expect("]"); expr = { e: "index", obj: expr, index }; continue; }
      if (this.is("++") || this.is("--")) { const op = this.next().v as "++" | "--"; expr = { e: "update", op, target: expr }; continue; }
      return expr;
    }
  }

  private primary(): Expr {
    const t = this.next();
    if (t.k === "num") return { e: "num", v: Number(t.v), int: t.int === true };
    if (t.k === "op" && t.v === "(") { const expr = this.expression(); this.expect(")"); return expr; }
    if (t.k !== "id") throw new Error(`unexpected ${t.v} near ${this.context()}`);
    if (t.v === "true" || t.v === "false") return { e: "bool", v: t.v === "true" };
    let template: string[] | undefined;
    if (this.lang === "wgsl" && WGSL_TEMPLATED.has(t.v) && this.is("<")) template = this.template();
    // GLSL array constructor: float[256](...)
    if (this.lang === "glsl" && this.is("[") && this.isGlslType(t.v) && this.peek(2).v === "]" && this.peek(3).v === "(") {
      this.next(); const size = this.next().v; this.next();
      template = [t.v, size];
      this.expect("(");
      return { e: "call", callee: "array", args: this.args(), template };
    }
    if (this.eat("(")) return { e: "call", callee: t.v, args: this.args(), template };
    return { e: "id", name: t.v };
  }

  private args(): Expr[] {
    const args: Expr[] = [];
    while (!this.eat(")")) { args.push(this.assignment()); this.eat(","); }
    return args;
  }
}

// ─── evaluation ─────────────────────────────────────────────────────────────

const SWIZZLE: Record<string, number> = { x: 0, y: 1, z: 2, w: 3, r: 0, g: 1, b: 2, a: 3, s: 0, t: 1, p: 2, q: 3 };
type Flow = undefined | { k: "ret"; v: Value } | { k: "brk" } | { k: "cnt" };

/** Options for a compiled shader module. */
export interface ShaderModuleOptions {
  readonly lang: "glsl" | "wgsl";
  /** Round every arithmetic and builtin result to binary32 (Math.fround). */
  readonly f32?: boolean;
  /** GLSL preprocessor defines. */
  readonly defines?: Readonly<Record<string, string | number | boolean>>;
  /** Uniform values by name; unbound uniforms read as zero of their type. */
  readonly uniforms?: Readonly<Record<string, Value>>;
  /** Host functions replacing (or providing) shader functions of the same name. */
  readonly host?: Readonly<Record<string, (...args: Value[]) => Value>>;
}

/** One compiled module: call any of its functions with JS values. */
export class ShaderModule {
  private readonly fns = new Map<string, Fn[]>();
  private readonly structs = new Map<string, StructDef>();
  private readonly globals = new Map<string, { value: Value }>();
  private readonly round: (x: number) => number;
  private steps = 0;

  constructor(source: string, private readonly options: ShaderModuleOptions) {
    this.round = options.f32 ? Math.fround : (x) => x;
    const defines = new Map(Object.entries(options.defines ?? {}).map(([k, v]) => [k, v === true ? "1" : String(v)]));
    const text = options.lang === "glsl" ? preprocess(stripComments(source), defines) : stripComments(source);
    const parser = new Parser(tokenize(text), options.lang, this.structs);
    const program = parser.program();
    for (const fn of program.fns) {
      const list = this.fns.get(fn.name) ?? [];
      // A prototype (no body) is replaced by its definition.
      const existing = list.findIndex((candidate) => sameSignature(candidate, fn));
      if (existing >= 0) { if (fn.body.length || !list[existing]!.body.length) list[existing] = fn; }
      else list.push(fn);
      this.fns.set(fn.name, list);
    }
    for (const uniform of program.uniforms) {
      const bound = options.uniforms?.[uniform.name];
      this.globals.set(uniform.name, { value: bound !== undefined ? clone(bound) : this.zero(uniform.type) });
    }
    const scope = [this.globals as Map<string, { value: Value }>];
    for (const decl of program.globals) this.exec(decl, scope);
  }

  /** Whether the module defines (or the host provides) a function. */
  has(name: string): boolean { return this.fns.has(name) || Boolean(this.options.host?.[name]); }

  /** Calls a function. GLSL out/inout and WGSL ptr arguments must be `ref(...)` values. */
  call(name: string, ...args: Value[]): Value {
    this.steps = 0;
    return this.invoke(name, args.map((arg) => (typeof arg === "object" && arg !== null && arg.t === "ref" ? arg : clone(arg))), true);
  }

  /** Reads a module-scope constant. */
  global(name: string): Value { return this.globals.get(name)?.value ?? null; }

  /** A zero-initialized struct value of a declared struct type. */
  struct(name: string, fields: Record<string, Value> = {}): Struct {
    const value = this.zero({ name }) as Struct;
    for (const [key, field] of Object.entries(fields)) {
      if (!(key in value.f)) throw new Error(`struct ${name} has no field ${key}`);
      value.f[key] = clone(field);
    }
    return value;
  }

  zero(type: TypeRef): Value {
    const name = type.name;
    if (name === "array") return { t: "arr", e: Array.from({ length: type.array ?? 0 }, () => this.zero(type.elem!)) };
    if (name === "float" || name === "int" || name === "uint") return 0;
    if (name === "bool") return false;
    const vector = /^([ibu]?)vec([234])$/.exec(name);
    if (vector) return { t: "vec", k: vector[1] === "b" ? "b" : vector[1] ? "i" : "f", c: Array(Number(vector[2])).fill(0) };
    const matrix = /^mat([234])$/.exec(name);
    if (matrix) { const n = Number(matrix[1]); return { t: "mat", cols: Array.from({ length: n }, () => Array(n).fill(0)) }; }
    if (name === "sampler2D" || name.startsWith("texture") || name === "sampler") return null;
    const struct = this.structs.get(name);
    if (struct) {
      const f: Record<string, Value> = {};
      for (const field of struct.fields) f[field.name] = this.zero(field.type);
      return { t: "struct", name, f };
    }
    return null;
  }

  // ── calls ──
  private invoke(name: string, args: Value[], external = false): Value {
    const host = this.options.host?.[name];
    if (host) return host(...args.map((arg) => (isRef(arg) && !external ? arg : arg)));
    const overloads = this.fns.get(name);
    if (overloads) {
      const fn = overloads.length === 1 ? overloads[0]! : overloads.find((candidate) => this.matches(candidate, args));
      if (!fn) throw new Error(`no overload of ${name} for (${args.map(describe).join(", ")})`);
      return this.run(fn, args);
    }
    return this.builtin(name, args.map(deref));
  }

  private matches(fn: Fn, args: Value[]): boolean {
    if (fn.params.length !== args.length) return false;
    return fn.params.every((param, index) => {
      const arg = deref(args[index]!);
      return shapeOf(arg) === shapeOfType(param.type.name);
    });
  }

  private run(fn: Fn, args: Value[]): Value {
    if (!fn.body.length && fn.ret.name !== "void") throw new Error(`function ${fn.name} has no body`);
    const locals = new Map<string, { value: Value }>();
    const writebacks: { ref: Ref; name: string }[] = [];
    fn.params.forEach((param, index) => {
      const arg = args[index]!;
      if (param.mode === "ptr") { if (!isRef(arg)) throw new Error(`${fn.name}: parameter ${param.name} needs a pointer`); locals.set(param.name, { value: arg }); return; }
      if (param.mode === "out" || param.mode === "inout") {
        if (!isRef(arg)) throw new Error(`${fn.name}: ${param.mode} parameter ${param.name} needs an lvalue`);
        locals.set(param.name, { value: param.mode === "inout" ? clone(arg.get()) : this.zero(param.type) });
        writebacks.push({ ref: arg, name: param.name });
        return;
      }
      locals.set(param.name, { value: this.convert(clone(deref(arg)), param.type) });
    });
    const flow = this.execBlock(fn.body, [this.globals, locals]);
    for (const { ref, name } of writebacks) ref.set(clone(locals.get(name)!.value));
    if (flow?.k === "ret") return flow.v === undefined ? null : this.convert(flow.v, fn.ret);
    return null;
  }

  /** Implicit conversion at a typed boundary (int → float, scalar kinds of vectors). */
  private convert(value: Value, type: TypeRef | undefined): Value {
    if (!type) return value;
    if (type.name === "float" && typeof value === "number") return value;
    if (type.name === "float" && typeof value === "boolean") return value ? 1 : 0;
    if ((type.name === "int" || type.name === "uint") && typeof value === "number") return Math.trunc(value);
    return value;
  }

  // ── statements ──
  private execBlock(body: Stmt[], scope: Map<string, { value: Value }>[]): Flow {
    const inner = [...scope, new Map<string, { value: Value }>()];
    for (const stmt of body) {
      const flow = this.exec(stmt, inner);
      if (flow) return flow;
    }
    return undefined;
  }

  private exec(stmt: Stmt, scope: Map<string, { value: Value }>[]): Flow {
    if (++this.steps > 5_000_000) throw new Error("step limit exceeded");
    switch (stmt.s) {
      case "decl":
        for (const entry of stmt.names) {
          const value = entry.init ? this.convert(clone(deref(this.expr(entry.init, scope))), entry.type) : this.zero(entry.type!);
          scope[scope.length - 1]!.set(entry.name, { value });
        }
        return undefined;
      case "expr": this.expr(stmt.expr, scope); return undefined;
      case "block": return this.execBlock(stmt.body, scope);
      case "if":
        if (truthy(deref(this.expr(stmt.c, scope)))) return this.execBlock([stmt.then], scope);
        return stmt.otherwise ? this.execBlock([stmt.otherwise], scope) : undefined;
      case "for": {
        const loop = [...scope, new Map<string, { value: Value }>()];
        if (stmt.init) this.exec(stmt.init, loop);
        while (!stmt.c || truthy(deref(this.expr(stmt.c, loop)))) {
          const flow = this.execBlock([stmt.body], loop);
          if (flow?.k === "ret") return flow;
          if (flow?.k === "brk") break;
          if (stmt.step) this.expr(stmt.step, loop);
        }
        return undefined;
      }
      case "while":
        while (truthy(deref(this.expr(stmt.c, scope)))) {
          const flow = this.execBlock([stmt.body], scope);
          if (flow?.k === "ret") return flow;
          if (flow?.k === "brk") break;
        }
        return undefined;
      case "return": return { k: "ret", v: stmt.value ? clone(deref(this.expr(stmt.value, scope))) : null };
      case "break": return { k: "brk" };
      case "continue": return { k: "cnt" };
    }
  }

  // ── expressions ──
  private lookup(name: string, scope: Map<string, { value: Value }>[]): { value: Value } {
    for (let i = scope.length - 1; i >= 0; i--) { const hit = scope[i]!.get(name); if (hit) return hit; }
    throw new Error(`unknown identifier ${name}`);
  }

  private ref(expr: Expr, scope: Map<string, { value: Value }>[]): Ref {
    switch (expr.e) {
      case "id": {
        const binding = this.lookup(expr.name, scope);
        if (isRef(binding.value)) return binding.value; // a WGSL pointer parameter used directly
        return { t: "ref", get: () => binding.value, set: (value) => { binding.value = value; } };
      }
      case "unary":
        if (expr.op === "*") { const pointer = this.expr(expr.arg, scope); if (!isRef(pointer)) throw new Error("dereference of a non-pointer"); return pointer; }
        break;
      case "member": {
        const base = this.ref(expr.obj, scope);
        const name = expr.name;
        return {
          t: "ref",
          get: () => member(deref(base.get()), name),
          set: (value) => {
            const current = deref(base.get());
            if (isStruct(current)) { current.f[name] = clone(value); return; }
            if (isVec(current)) {
              const c = [...current.c]; const parts = components(value);
              [...name].forEach((letter, index) => { c[SWIZZLE[letter]!] = parts[parts.length === 1 ? 0 : index]!; });
              base.set({ t: "vec", k: current.k, c });
              return;
            }
            throw new Error(`cannot assign member ${name}`);
          }
        };
      }
      case "index": {
        const base = this.ref(expr.obj, scope);
        const index = Math.trunc(Number(deref(this.expr(expr.index, scope))));
        return {
          t: "ref",
          get: () => indexValue(deref(base.get()), index),
          set: (value) => {
            const current = deref(base.get());
            if (isVec(current)) { const c = [...current.c]; c[index] = components(value)[0]!; base.set({ t: "vec", k: current.k, c }); return; }
            if (current && typeof current === "object" && current.t === "arr") { current.e[index] = clone(value); return; }
            if (isMat(current)) { current.cols[index] = components(value); return; }
            throw new Error("cannot index-assign");
          }
        };
      }
      default: break;
    }
    throw new Error(`not an lvalue: ${expr.e}`);
  }

  private expr(expr: Expr, scope: Map<string, { value: Value }>[]): Value {
    switch (expr.e) {
      case "num": return expr.v;
      case "bool": return expr.v;
      case "id": {
        const binding = this.lookup(expr.name, scope);
        return binding.value;
      }
      case "member": return member(deref(this.expr(expr.obj, scope)), expr.name);
      case "index": return indexValue(deref(this.expr(expr.obj, scope)), Math.trunc(Number(deref(this.expr(expr.index, scope)))));
      case "ternary": return truthy(deref(this.expr(expr.c, scope))) ? this.expr(expr.a, scope) : this.expr(expr.b, scope);
      case "unary": {
        if (expr.op === "&") return this.ref(expr.arg, scope);
        if (expr.op === "*") { const pointer = this.expr(expr.arg, scope); if (!isRef(pointer)) throw new Error("dereference of a non-pointer"); return pointer.get(); }
        const value = deref(this.expr(expr.arg, scope));
        if (expr.op === "-") return this.map1(value, (x) => -x);
        if (expr.op === "+") return value;
        if (expr.op === "!") return typeof value === "boolean" ? !value : { t: "vec", k: "b", c: components(value).map((x) => (x ? 0 : 1)) };
        throw new Error(`unsupported unary ${expr.op}`);
      }
      case "binary": {
        if (expr.op === "&&") return truthy(deref(this.expr(expr.a, scope))) && truthy(deref(this.expr(expr.b, scope)));
        if (expr.op === "||") return truthy(deref(this.expr(expr.a, scope))) || truthy(deref(this.expr(expr.b, scope)));
        return this.binop(expr.op, deref(this.expr(expr.a, scope)), deref(this.expr(expr.b, scope)));
      }
      case "assign": {
        const target = this.ref(expr.target, scope);
        let value = deref(this.expr(expr.value, scope));
        if (expr.op !== "=") value = this.binop(expr.op[0]!, deref(target.get()), value);
        target.set(clone(value));
        return value;
      }
      case "update": {
        const target = this.ref(expr.target, scope);
        const old = deref(target.get());
        target.set(this.binop(expr.op === "++" ? "+" : "-", old, 1));
        return old;
      }
      case "call": {
        const callee = expr.callee;
        if (expr.template && callee === "array") {
          const values = expr.args.map((arg) => clone(deref(this.expr(arg, scope))));
          return { t: "arr", e: values };
        }
        const user = this.fns.get(callee);
        const args = expr.args.map((arg, index) => {
          // GLSL out/inout arguments are passed by reference.
          if (user && this.options.lang === "glsl") {
            const candidates = user.filter((fn) => fn.params.length === expr.args.length);
            if (candidates.some((fn) => fn.params[index]!.mode !== "in")) return this.ref(arg, scope);
          }
          const value = this.expr(arg, scope);
          return isRef(value) ? value : clone(value);
        });
        if (expr.template && (callee === "vec2" || callee === "vec3" || callee === "vec4" || callee.startsWith("mat"))) {
          return this.construct(normalizeType(callee, expr.template).name, args.map(deref));
        }
        if (this.structs.has(callee)) {
          const def = this.structs.get(callee)!;
          const f: Record<string, Value> = {};
          def.fields.forEach((field, index) => { f[field.name] = clone(deref(args[index]!)); });
          return { t: "struct", name: callee, f };
        }
        return this.invoke(callee, args);
      }
    }
  }

  private map1(value: Value, fn: (x: number) => number): Value {
    if (typeof value === "number") return this.round(fn(value));
    if (isVec(value)) return { t: "vec", k: value.k, c: value.c.map((x) => this.round(fn(x))) };
    if (isMat(value)) return { t: "mat", cols: value.cols.map((col) => col.map((x) => this.round(fn(x)))) };
    throw new Error(`numeric operation on ${describe(value)}`);
  }

  private zip(a: Value, b: Value, fn: (x: number, y: number) => number, kind?: "b"): Value {
    if (typeof a === "boolean") a = a ? 1 : 0;
    if (typeof b === "boolean") b = b ? 1 : 0;
    if (typeof a === "number" && typeof b === "number") return kind ? fn(a, b) !== 0 : this.round(fn(a, b));
    const ac = components(a), bc = components(b);
    const n = Math.max(ac.length, bc.length);
    if (ac.length !== bc.length && ac.length !== 1 && bc.length !== 1) throw new Error(`size mismatch ${ac.length} vs ${bc.length}`);
    const c = Array.from({ length: n }, (_, i) => fn(ac[ac.length === 1 ? 0 : i]!, bc[bc.length === 1 ? 0 : i]!));
    return { t: "vec", k: kind ?? ((isVec(a) ? a.k : (b as Vec).k) === "i" ? "i" : "f"), c: kind ? c.map((x) => (x ? 1 : 0)) : c.map(this.round) };
  }

  private binop(op: string, a: Value, b: Value): Value {
    if (op === "*" && (isMat(a) || isMat(b))) return this.matmul(a, b);
    if (op === "+" && isMat(a) && isMat(b)) return { t: "mat", cols: a.cols.map((col, i) => col.map((x, j) => this.round(x + b.cols[i]![j]!))) };
    switch (op) {
      case "+": return this.zip(a, b, (x, y) => x + y);
      case "-": return this.zip(a, b, (x, y) => x - y);
      case "*": return this.zip(a, b, (x, y) => x * y);
      case "/": return this.zip(a, b, (x, y) => x / y);
      case "%": return this.zip(a, b, (x, y) => x % y);
      case "<": return this.zip(a, b, (x, y) => Number(x < y), "b");
      case ">": return this.zip(a, b, (x, y) => Number(x > y), "b");
      case "<=": return this.zip(a, b, (x, y) => Number(x <= y), "b");
      case ">=": return this.zip(a, b, (x, y) => Number(x >= y), "b");
      case "==": {
        if (this.options.lang === "glsl" && (isVec(a) || isVec(b))) return components(a).every((x, i) => x === components(b)[i]);
        return this.zip(a, b, (x, y) => Number(x === y), "b");
      }
      case "!=": {
        if (this.options.lang === "glsl" && (isVec(a) || isVec(b))) return !components(a).every((x, i) => x === components(b)[i]);
        return this.zip(a, b, (x, y) => Number(x !== y), "b");
      }
      case "&": return this.zip(a, b, (x, y) => x & y);
      case "|": return this.zip(a, b, (x, y) => x | y);
      case "^": return this.zip(a, b, (x, y) => x ^ y);
      case "<<": return this.zip(a, b, (x, y) => x << y);
      case ">>": return this.zip(a, b, (x, y) => x >>> y);
    }
    throw new Error(`unsupported operator ${op}`);
  }

  private matmul(a: Value, b: Value): Value {
    if (isMat(a) && typeof b === "number") return this.map1(a, (x) => x * b);
    if (typeof a === "number" && isMat(b)) return this.map1(b, (x) => x * a);
    if (isMat(a) && isVec(b)) {
      const rows = a.cols[0]!.length;
      return vec(...Array.from({ length: rows }, (_, r) => this.round(a.cols.reduce((sum, col, c) => sum + col[r]! * b.c[c]!, 0))));
    }
    if (isVec(a) && isMat(b)) return vec(...b.cols.map((col) => this.round(col.reduce((sum, x, r) => sum + x * a.c[r]!, 0))));
    if (isMat(a) && isMat(b)) return { t: "mat", cols: b.cols.map((col) => components(this.matmul(a, vec(...col)))) };
    throw new Error("bad matrix product");
  }

  private construct(name: string, args: Value[]): Value {
    const vector = /^([ibu]?)vec([234])$/.exec(name);
    if (vector) {
      const n = Number(vector[2]);
      const flat = args.flatMap((arg) => (isMat(arg) ? arg.cols.flat() : components(arg)));
      const c = flat.length === 1 ? Array(n).fill(flat[0]) : flat.slice(0, n);
      if (c.length !== n) throw new Error(`${name} needs ${n} components, got ${flat.length}`);
      const k = vector[1] === "b" ? "b" : vector[1] ? "i" : "f";
      return { t: "vec", k, c: k === "i" ? c.map(Math.trunc) : k === "b" ? c.map((x) => (x ? 1 : 0)) : c.map(this.round) };
    }
    const matrix = /^mat([234])$/.exec(name);
    if (matrix) {
      const n = Number(matrix[1]);
      const first = args[0];
      if (args.length === 1 && first !== undefined && isMat(first)) return { t: "mat", cols: Array.from({ length: n }, (_, i) => first.cols[i]!.slice(0, n)) };
      if (args.length === 1 && typeof args[0] === "number") return { t: "mat", cols: Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? args[0] as number : 0))) };
      const flat = args.flatMap(components);
      return { t: "mat", cols: Array.from({ length: n }, (_, i) => flat.slice(i * n, i * n + n)) };
    }
    throw new Error(`unknown constructor ${name}`);
  }

  private builtin(name: string, args: Value[]): Value {
    const r = this.round;
    const m1 = (fn: (x: number) => number) => this.map1(args[0]!, fn);
    switch (name) {
      case "float": case "f32": return typeof args[0] === "boolean" ? (args[0] ? 1 : 0) : r(Number(args[0]));
      case "int": case "i32": return Math.trunc(Number(args[0]));
      case "uint": case "u32": return Math.trunc(Number(args[0])) >>> 0;
      case "bool": return truthy(args[0]!);
      case "vec2": case "vec3": case "vec4": case "ivec2": case "ivec3": case "ivec4": case "uvec2": case "uvec3": case "uvec4":
      case "bvec2": case "bvec3": case "bvec4": case "mat2": case "mat3": case "mat4":
        return this.construct(name, args);
      case "vec2f": case "vec3f": case "vec4f": case "vec2i": case "vec3i": case "vec4i": case "vec2u": case "vec3u": case "vec4u":
      case "mat3x3f": case "mat4x4f": case "mat2x2f":
        return this.construct(normalizeType(name).name, args);
      case "abs": return m1(Math.abs);
      case "sign": return m1(Math.sign);
      case "floor": return m1(Math.floor);
      case "ceil": return m1(Math.ceil);
      case "fract": return m1((x) => x - Math.floor(x));
      case "sqrt": return m1(Math.sqrt);
      case "inversesqrt": case "inverseSqrt": return m1((x) => 1 / Math.sqrt(x));
      case "exp": return m1(Math.exp);
      case "exp2": return m1((x) => 2 ** x);
      case "log": return m1(Math.log);
      case "log2": return m1(Math.log2);
      case "sin": return m1(Math.sin);
      case "cos": return m1(Math.cos);
      case "tan": return m1(Math.tan);
      case "atan": return args.length === 2 ? this.zip(args[0]!, args[1]!, Math.atan2) : m1(Math.atan);
      case "atan2": return this.zip(args[0]!, args[1]!, Math.atan2);
      case "acos": return m1(Math.acos);
      case "asin": return m1(Math.asin);
      case "saturate": return m1((x) => Math.min(Math.max(x, 0), 1));
      case "pow": return this.zip(args[0]!, args[1]!, (x, y) => x ** y);
      case "min": return this.zip(args[0]!, args[1]!, Math.min);
      case "max": return this.zip(args[0]!, args[1]!, Math.max);
      case "mod": return this.zip(args[0]!, args[1]!, (x, y) => x - y * Math.floor(x / y));
      case "step": return this.zip(args[0]!, args[1]!, (edge, x) => (x < edge ? 0 : 1));
      case "clamp": return this.zip(this.zip(args[0]!, args[1]!, Math.max), args[2]!, Math.min);
      case "mix": {
        const t = args[2]!;
        if (typeof t === "boolean" || (isVec(t) && t.k === "b")) {
          const tc = components(t);
          return this.zip(args[0]!, args[1]!, (() => { let i = 0; return (x: number, y: number) => (tc[tc.length === 1 ? 0 : i++] ? y : x); })());
        }
        const tc = components(t); let i = 0;
        return this.zip(args[0]!, args[1]!, (x, y) => { const w = tc[tc.length === 1 ? 0 : i++]!; return x * (1 - w) + y * w; });
      }
      case "select": { // WGSL select(f, t, cond)
        const cond = args[2]!;
        if (typeof cond === "boolean") return clone(cond ? args[1]! : args[0]!);
        const cc = components(cond); let i = 0;
        return this.zip(args[0]!, args[1]!, (f, t) => (cc[i++] ? t : f));
      }
      case "smoothstep": {
        const e0 = components(args[0]!), e1 = components(args[1]!), x = args[2]!;
        let i = 0;
        return this.map1(x, (value) => { const a = e0[e0.length === 1 ? 0 : i]!, b = e1[e1.length === 1 ? 0 : i++]!; const t = Math.min(Math.max((value - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); });
      }
      case "dot": { const a = components(args[0]!), b = components(args[1]!); return r(a.reduce((sum, x, i) => r(sum + r(x * b[i]!)), 0)); }
      case "length": { const a = components(args[0]!); return r(Math.sqrt(a.reduce((sum, x) => sum + x * x, 0))); }
      case "distance": { const a = components(args[0]!), b = components(args[1]!); return r(Math.hypot(...a.map((x, i) => x - b[i]!))); }
      case "normalize": { const a = components(args[0]!); const l = Math.hypot(...a); return vec(...a.map((x) => r(x / l))); }
      case "cross": { const [ax, ay, az] = components(args[0]!) as [number, number, number]; const [bx, by, bz] = components(args[1]!) as [number, number, number]; return vec(r(ay * bz - az * by), r(az * bx - ax * bz), r(ax * by - ay * bx)); }
      case "reflect": { const i = components(args[0]!), n = components(args[1]!); const d = i.reduce((s, x, k) => s + x * n[k]!, 0); return vec(...i.map((x, k) => r(x - 2 * d * n[k]!))); }
      case "refract": {
        const i = components(args[0]!), n = components(args[1]!), eta = Number(args[2]);
        const d = i.reduce((s, x, k) => s + x * n[k]!, 0);
        const k = 1 - eta * eta * (1 - d * d);
        if (k < 0) return vec(...i.map(() => 0));
        return vec(...i.map((x, j) => r(eta * x - (eta * d + Math.sqrt(k)) * n[j]!)));
      }
      case "isinf": case "isnan": {
        const test = name === "isinf" ? (x: number) => !Number.isFinite(x) && !Number.isNaN(x) : Number.isNaN;
        const a = args[0]!;
        return typeof a === "number" ? test(a) : { t: "vec", k: "b", c: components(a).map((x) => Number(test(x))) };
      }
      case "lessThan": return this.zip(args[0]!, args[1]!, (x, y) => Number(x < y), "b");
      case "lessThanEqual": return this.zip(args[0]!, args[1]!, (x, y) => Number(x <= y), "b");
      case "greaterThan": return this.zip(args[0]!, args[1]!, (x, y) => Number(x > y), "b");
      case "greaterThanEqual": return this.zip(args[0]!, args[1]!, (x, y) => Number(x >= y), "b");
      case "any": return components(args[0]!).some(Boolean);
      case "all": return components(args[0]!).every(Boolean);
      case "determinant": { const m = args[0] as Mat; return r(det3(m.cols)); }
      case "inverse": { const m = args[0] as Mat; return { t: "mat", cols: inverse3(m.cols).map((col) => col.map(r)) }; }
      case "transpose": { const m = args[0] as Mat; return { t: "mat", cols: m.cols.map((_, i) => m.cols.map((col) => col[i]!)) }; }
    }
    throw new Error(`unknown function ${name}`);
  }
}

function isRef(value: Value): value is Ref { return typeof value === "object" && value !== null && value.t === "ref"; }
function deref(value: Value): Value { return isRef(value) ? value.get() : value; }
function truthy(value: Value): boolean { return typeof value === "boolean" ? value : Boolean(value); }
export function clone(value: Value): Value {
  if (value === null || typeof value !== "object") return value;
  switch (value.t) {
    case "vec": return { t: "vec", k: value.k, c: [...value.c] };
    case "mat": return { t: "mat", cols: value.cols.map((col) => [...col]) };
    case "arr": return { t: "arr", e: value.e.map(clone) };
    case "struct": return { t: "struct", name: value.name, f: Object.fromEntries(Object.entries(value.f).map(([k, v]) => [k, clone(v)])) };
    case "ref": return value;
  }
}
function member(value: Value, name: string): Value {
  if (isStruct(value)) { if (!(name in value.f)) throw new Error(`no field ${name}`); return value.f[name]!; }
  if (isVec(value)) {
    const c = [...name].map((letter) => { const index = SWIZZLE[letter]; if (index === undefined || index >= value.c.length) throw new Error(`bad swizzle ${name}`); return value.c[index]!; });
    if (c.length === 1) return value.k === "b" ? Boolean(c[0]) : c[0]!;
    return { t: "vec", k: value.k, c };
  }
  throw new Error(`member ${name} of ${describe(value)}`);
}
function indexValue(value: Value, index: number): Value {
  if (isVec(value)) { const x = value.c[index]; if (x === undefined) throw new Error(`index ${index} out of range`); return value.k === "b" ? Boolean(x) : x; }
  if (isMat(value)) return vec(...value.cols[index]!);
  if (value && typeof value === "object" && value.t === "arr") { const e = value.e[index]; if (e === undefined) throw new Error(`index ${index} out of range`); return e; }
  throw new Error(`cannot index ${describe(value)}`);
}
function shapeOf(value: Value): string {
  if (typeof value === "number") return "s";
  if (typeof value === "boolean") return "b";
  if (isVec(value)) return `${value.k === "b" ? "b" : "v"}${value.c.length}`;
  if (isMat(value)) return `m${value.cols.length}`;
  if (isStruct(value)) return `struct:${value.name}`;
  return "other";
}
function shapeOfType(name: string): string {
  if (name === "float" || name === "int" || name === "uint") return "s";
  if (name === "bool") return "b";
  const v = /^([ibu]?)vec([234])$/.exec(name);
  if (v) return `${v[1] === "b" ? "b" : "v"}${v[2]}`;
  const m = /^mat([234])$/.exec(name);
  if (m) return `m${m[1]}`;
  return `struct:${name}`;
}
function sameSignature(a: Fn, b: Fn): boolean {
  return a.params.length === b.params.length && a.params.every((p, i) => shapeOfType(p.type.name) === shapeOfType(b.params[i]!.type.name));
}
function describe(value: Value): string { return shapeOf(deref(value)); }
function det3(m: number[][]): number {
  const [a, b, c] = m as [number[], number[], number[]];
  return a[0]! * (b[1]! * c[2]! - c[1]! * b[2]!) - b[0]! * (a[1]! * c[2]! - c[1]! * a[2]!) + c[0]! * (a[1]! * b[2]! - b[1]! * a[2]!);
}
function inverse3(m: number[][]): number[][] {
  const d = det3(m);
  const at = (col: number, row: number) => m[col]![row]!;
  const cof = (r: number, c: number) => {
    const rows = [0, 1, 2].filter((x) => x !== r), cols = [0, 1, 2].filter((x) => x !== c);
    return ((r + c) % 2 ? -1 : 1) * (at(cols[0]!, rows[0]!) * at(cols[1]!, rows[1]!) - at(cols[1]!, rows[0]!) * at(cols[0]!, rows[1]!));
  };
  // inverse[col][row] = cofactor(col, row) / det  (adjugate is the cofactor transpose)
  return [0, 1, 2].map((col) => [0, 1, 2].map((row) => cof(col, row) / d));
}

/** A by-reference argument for GLSL out/inout and WGSL ptr parameters. */
export function ref(initial: Value): Ref & { value: Value } {
  const holder = { t: "ref" as const, value: clone(initial), get(): Value { return holder.value; }, set(next: Value) { holder.value = next; } };
  return holder;
}

/** Compiles GLSL or WGSL source text into a callable module. */
export function shaderModule(source: string, options: ShaderModuleOptions): ShaderModule {
  return new ShaderModule(source, options);
}

/** Extracts the source text of `fn <name>(...) {...}` (WGSL) from a larger string, by brace matching. */
export function extractWgslFunction(source: string, name: string): string {
  const start = source.indexOf(`fn ${name}(`);
  if (start < 0) throw new Error(`fn ${name} not found`);
  let depth = 0;
  for (let i = source.indexOf("{", start); i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") { depth--; if (depth === 0) return source.slice(start, i + 1); }
  }
  throw new Error(`fn ${name} is unbalanced`);
}
