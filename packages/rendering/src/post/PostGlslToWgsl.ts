/**
 * GLSL ES 3.00 fragment to WGSL for custom post passes.
 *
 * A custom pass is authored once as the GLSL body the WebGL2 post graph already accepts (its own uniforms plus
 * `void main()`, with the engine built-ins `u_color`, `u_depthLinear`, `u_velocity`, `u_normal`, `u_reactive`,
 * `u_texelSize`, `u_time`, `v_uv` and `outColor`). This module turns that body into the WGSL fragment the WebGPU
 * post chain draws, so the same source runs on both back ends.
 *
 * The output keeps the GLSL conventions: `v_uv` and `gl_FragCoord` have their origin at the bottom left, and a
 * texture that is a render target is sampled with its rows flipped so it reads the same way up as on WebGL2.
 *
 * Bind convention of the generated module (the one `runWebGPUFullscreenPass` uses): binding 0 is a uniform buffer
 * holding `array<vec4<f32>, N>` (`values[0]` is `[1/inputWidth, 1/inputHeight, timeSeconds, flipMask]`, `values[1]`
 * is `[outputWidth, outputHeight, 0, 0]`, each vector, scalar or matrix column takes one slot after them, in declaration order),
 * binding 1 is a linear clamp sampler, and the textures the source reads follow from binding 2 in the order reported
 * by {@link PostWgslTranslation.textures}.
 *
 * Supported: scalar, vector and matrix types, arrays, `const`, user functions (including overloads and
 * `out`/`inout` parameters), `if`/`for`/`while`/`do`, the ternary operator, swizzle assignment, object-like and
 * function-like `#define`, `sampler2D` and `sampler3D` uniforms, and extra `layout(location = N) out` colours.
 * Structs, `switch` and conditional compilation are rejected with
 * {@link PostGlslTranslationError}, so a caller can supply hand-written WGSL for such a pass.
 */

type PostUniformType = "float" | "int" | "uint" | "bool" | "vec2" | "vec3" | "vec4" | "ivec2" | "ivec3" | "ivec4" | "mat2" | "mat3" | "mat4";

/** One declared uniform of a translated pass and the `vec4` slot of the uniform buffer that holds it. */
export interface PostWgslUniform {
  readonly name: string;
  readonly type: PostUniformType | `${PostUniformType}[${number}]`;
  readonly slot: number;
}

/** One texture a translated pass reads. `index` is the bit of the flip mask (`values[0].w`) that flips its rows. */
export interface PostWgslTexture {
  readonly name: string;
  readonly dimension: "2d" | "3d" | "cube";
  readonly binding: number;
  /** True for the engine inputs (`u_color`, `u_depthLinear`, `u_velocity`, `u_normal`, `u_reactive`). */
  readonly builtin: boolean;
  readonly index: number;
}

/** Result of {@link translatePostFragmentToWgsl}. */
export interface PostWgslTranslation {
  readonly wgsl: string;
  readonly entryPoint: "fs_main";
  readonly uniforms: readonly PostWgslUniform[];
  readonly textures: readonly PostWgslTexture[];
  /** Number of `vec4` slots in the uniform buffer, including the two header slots. */
  readonly slots: number;
  /** Names of the extra colour outputs (`layout(location = N) out vec4 name;`), in location order from 1. */
  readonly outputs: readonly string[];
}

/** Thrown when a custom pass uses a GLSL construct the translator does not cover. */
export class PostGlslTranslationError extends Error {
  /** 1-based source line where translation failed, when known. */
  readonly line?: number;
  constructor(message: string, line?: number) {
    super(`GLSL to WGSL: ${message}`);
    this.name = "PostGlslTranslationError";
    if (line !== undefined) this.line = line;
  }
}

const fail = (message: string): never => { throw new PostGlslTranslationError(message); };

/* ------------------------------------------------------------------------ */
/* Lexer and preprocessor                                                    */
/* ------------------------------------------------------------------------ */

interface Tok { readonly line?: number; readonly t: "id" | "num" | "op" | "eof"; readonly v: string }
interface Macro { readonly params: readonly string[] | null; readonly body: readonly Tok[] }

const OPERATORS = ["<<=", ">>=", "++", "--", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "==", "!=", "<=", ">=", "&&", "||", "^^", "<<", ">>",
  "+", "-", "*", "/", "%", "<", ">", "=", "!", "~", "&", "|", "^", "?", ":", ";", ",", ".", "(", ")", "[", "]", "{", "}"];

function tokenize(text: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (/\s/.test(c)) { i += 1; continue; }
    const rest = text.slice(i);
    const number = /^(0[xX][0-9a-fA-F]+[uU]?|(\d+\.\d*|\.\d+|\d+)([eE][+-]?\d+)?[fFuU]?)/.exec(rest);
    if (number && (/\d/.test(c) || (c === "." && /\d/.test(text[i + 1] ?? "")))) { out.push({ t: "num", v: number[0] }); i += number[0].length; continue; }
    const id = /^[A-Za-z_]\w*/.exec(rest);
    if (id) { out.push({ t: "id", v: id[0] }); i += id[0].length; continue; }
    const op = OPERATORS.find((candidate) => rest.startsWith(candidate));
    if (!op) return fail(`unexpected character "${c}"`);
    out.push({ t: "op", v: op });
    i += op.length;
  }
  return out;
}

function expandMacros(tokens: readonly Tok[], macros: ReadonlyMap<string, Macro>, hidden: ReadonlySet<string>, depth = 0): Tok[] {
  if (depth > 32) return fail("macro expansion is too deep");
  const out: Tok[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    const macro = tok.t === "id" && !hidden.has(tok.v) ? macros.get(tok.v) : undefined;
    if (!macro) { out.push(tok); continue; }
    const nextHidden = new Set(hidden).add(tok.v);
    if (macro.params === null) { out.push(...expandMacros(macro.body, macros, nextHidden, depth + 1)); continue; }
    if (tokens[i + 1]?.v !== "(") { out.push(tok); continue; }
    const args: Tok[][] = [[]];
    let level = 0;
    let j = i + 1;
    for (; j < tokens.length; j += 1) {
      const current = tokens[j]!;
      if (current.v === "(" || current.v === "[") { level += 1; if (level === 1 && current.v === "(") continue; }
      if (current.v === ")" || current.v === "]") { level -= 1; if (level === 0) break; }
      if (current.v === "," && level === 1) { args.push([]); continue; }
      args[args.length - 1]!.push(current);
    }
    if (j >= tokens.length) return fail(`unterminated call of macro ${tok.v}`);
    if (args.length !== macro.params.length && !(macro.params.length === 0 && args.length === 1 && args[0]!.length === 0)) {
      return fail(`macro ${tok.v} expects ${macro.params.length} arguments`);
    }
    const expandedArgs = args.map((arg) => expandMacros(arg, macros, hidden, depth + 1));
    const body: Tok[] = [];
    for (const part of macro.body) {
      const index = part.t === "id" ? macro.params.indexOf(part.v) : -1;
      if (index >= 0) body.push({ t: "op", v: "(" }, ...expandedArgs[index]!, { t: "op", v: ")" });
      else body.push(part);
    }
    out.push(...expandMacros(body, macros, nextHidden, depth + 1));
    i = j;
  }
  return out;
}

function preprocess(source: string, locate?: (line: number) => void): Tok[] {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, comment => locate ? comment.replace(/[^\n]/g, " ") : " ").replace(/\/\/[^\n]*/g, " ");
  const macros = new Map<string, Macro>();
  const out: Tok[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const lineNumber = i + 1;
    let line = lines[i]!;
    while (line.endsWith("\\") && i + 1 < lines.length) line = line.slice(0, -1) + " " + lines[++i]!;
    locate?.(lineNumber);
    const directive = /^\s*#\s*(\w+)\s*(.*)$/.exec(line);
    if (!directive) {
      for (const token of expandMacros(tokenize(line), macros, new Set())) {
        out.push(locate ? { ...token, line: lineNumber } : token);
      }
      continue;
    }
    const [, name, rest] = directive as unknown as [string, string, string];
    if (name === "define") {
      const head = /^([A-Za-z_]\w*)(\(([^)]*)\))?\s*(.*)$/.exec(rest);
      if (!head) return fail(`malformed #define: ${rest}`);
      const params = head[2] !== undefined ? head[3]!.split(",").map((param) => param.trim()).filter(Boolean) : null;
      macros.set(head[1]!, { params, body: tokenize(head[4] ?? "") });
    } else if (name === "undef") macros.delete(rest.trim());
    else if (name !== "version" && name !== "extension" && name !== "pragma" && name !== "line") {
      return fail(`preprocessor directive #${name} is not supported`);
    }
  }
  out.push({ t: "eof", v: "", line: lines.length });
  return out;
}

/* ------------------------------------------------------------------------ */
/* Syntax tree                                                               */
/* ------------------------------------------------------------------------ */

type Expr =
  | { readonly k: "num"; readonly v: string }
  | { readonly k: "bool"; readonly v: boolean }
  | { readonly k: "id"; readonly name: string }
  | { readonly k: "un"; readonly op: string; readonly a: Expr }
  | { readonly k: "bin"; readonly op: string; readonly a: Expr; readonly b: Expr }
  | { readonly k: "tern"; readonly c: Expr; readonly a: Expr; readonly b: Expr }
  | { readonly k: "call"; readonly name: string; readonly args: readonly Expr[] }
  | { readonly k: "member"; readonly a: Expr; readonly name: string }
  | { readonly k: "index"; readonly a: Expr; readonly i: Expr }
  | { readonly k: "step"; readonly op: "++" | "--"; readonly a: Expr }
  | { readonly k: "assign"; readonly op: string; readonly a: Expr; readonly b: Expr };

interface Declarator { readonly name: string; readonly type: string; readonly init?: Expr }
type Stmt =
  | { readonly k: "block"; readonly body: readonly Stmt[] }
  | { readonly k: "decl"; readonly isConst: boolean; readonly items: readonly Declarator[] }
  | { readonly k: "expr"; readonly e: Expr }
  | { readonly k: "if"; readonly c: Expr; readonly a: Stmt; readonly b?: Stmt }
  | { readonly k: "for"; readonly init?: Stmt; readonly c?: Expr; readonly step?: Expr; readonly body: Stmt }
  | { readonly k: "while"; readonly c: Expr; readonly body: Stmt }
  | { readonly k: "do"; readonly c: Expr; readonly body: Stmt }
  | { readonly k: "return"; readonly e?: Expr }
  | { readonly k: "jump"; readonly word: "break" | "continue" | "discard" };

interface Param { readonly name: string; readonly type: string; readonly qualifier: "in" | "out" | "inout" }
interface FunctionDecl { readonly name: string; readonly ret: string; readonly params: readonly Param[]; readonly body: readonly Stmt[] | null }
interface GlobalDecl { readonly storage: "uniform" | "const" | "private" | "out"; readonly item: Declarator; readonly location?: number }

const BASE_TYPES = new Set(["void", "float", "int", "uint", "bool", "vec2", "vec3", "vec4", "ivec2", "ivec3", "ivec4", "uvec2", "uvec3", "uvec4",
  "bvec2", "bvec3", "bvec4", "mat2", "mat3", "mat4", "sampler2D", "sampler3D", "samplerCube"]);
const PRECISIONS = new Set(["highp", "mediump", "lowp"]);
const ASSIGN_OPS = new Set(["=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>="]);
const BINARY_LEVELS: readonly (readonly string[])[] = [["||"], ["^^"], ["&&"], ["|"], ["^"], ["&"], ["==", "!="], ["<", ">", "<=", ">="], ["<<", ">>"], ["+", "-"], ["*", "/", "%"]];

class Parser {
  private index = 0;
  readonly functions: FunctionDecl[] = [];
  readonly globals: GlobalDecl[] = [];

  constructor(private readonly tokens: readonly Tok[], private readonly locations?: WeakMap<object, number>) {}

  get line(): number { return this.peek().line ?? 1; }

  private mark<T extends object>(node: T, line: number): T {
    this.locations?.set(node, line);
    return node;
  }

  private peek(offset = 0): Tok { return this.tokens[Math.min(this.index + offset, this.tokens.length - 1)]!; }
  private next(): Tok { const tok = this.peek(); if (tok.t === "eof") fail("unexpected end of source"); this.index += 1; return tok; }
  private accept(value: string): boolean { if (this.peek().v === value && this.peek().t !== "num") { this.index += 1; return true; } return false; }
  private expect(value: string): void { if (!this.accept(value)) fail(`expected "${value}" but found "${this.peek().v || "end of source"}"`); }
  private identifier(): string {
    const tok = this.next();
    return tok.t === "id" ? tok.v : fail(`expected a name but found "${tok.v}"`);
  }

  private isTypeStart(offset = 0): boolean {
    const tok = this.peek(offset);
    return tok.t === "id" && (BASE_TYPES.has(tok.v) || PRECISIONS.has(tok.v));
  }

  /** `float`, `highp vec3`, `float[3]`, `float[]` (the size is then filled from the initializer). */
  private type(): string {
    while (PRECISIONS.has(this.peek().v)) this.next();
    const base = this.identifier();
    if (base === "struct") return fail("structs are not supported");
    if (!BASE_TYPES.has(base)) return fail(`unknown type ${base}`);
    return base + this.arraySuffix();
  }

  private arraySuffix(): string {
    if (!this.accept("[")) return "";
    if (this.accept("]")) return "[]";
    const size = this.next();
    if (size.t !== "num" || !/^\d+$/.test(size.v)) return fail("array sizes must be integer literals");
    this.expect("]");
    return `[${size.v}]`;
  }

  parseProgram(): void {
    while (this.peek().t !== "eof") {
      if (this.accept(";")) continue;
      if (this.accept("precision")) { this.next(); this.next(); this.expect(";"); continue; }
      const line = this.line;
      let location: number | undefined;
      if (this.accept("layout")) {
        this.expect("(");
        while (!this.accept(")")) {
          const key = this.next().v;
          if (key === "location") { this.expect("="); location = Number(this.next().v); }
          this.accept(",");
        }
      }
      let storage: GlobalDecl["storage"] = "private";
      let varying = false;
      for (;;) {
        const word = this.peek().v;
        if (word === "uniform") storage = "uniform";
        else if (word === "const") storage = "const";
        else if (word === "out") storage = "out";
        else if (word === "in") varying = true;
        else if (word !== "flat" && word !== "smooth") break;
        this.next();
      }
      if (varying) { // An `in` declaration can only repeat the engine varying `v_uv`.
        const type = this.type();
        const name = this.identifier();
        if (this.locations && (type !== "vec2" || name !== "v_uv")) fail("expected in vec2 v_uv");
        this.expect(";");
        continue;
      }
      if (this.peek().v === "struct") fail("structs are not supported");
      const type = this.type();
      const name = this.identifier();
      if (this.accept("(")) { this.function(type, name, line); continue; }
      let itemName = name;
      for (;;) {
        const fullType = type + this.arraySuffix();
        const init = this.accept("=") ? this.assignment() : undefined;
        this.globals.push(this.mark({ storage, item: { name: itemName, type: this.sized(fullType, init), ...(init ? { init } : {}) }, ...(location !== undefined ? { location } : {}) }, line));
        if (!this.accept(",")) break;
        itemName = this.identifier();
      }
      this.expect(";");
    }
  }

  /** Fill an unsized array type (`float[]`) from its constructor initializer. */
  private sized(type: string, init: Expr | undefined): string {
    if (!type.endsWith("[]")) return type;
    if (init?.k === "call" && /\[\d+\]$/.test(init.name)) return init.name;
    if (init?.k === "call" && init.name.endsWith("[]")) return `${type.slice(0, -2)}[${init.args.length}]`;
    return fail("an unsized array needs a constructor initializer");
  }

  private function(ret: string, name: string, line: number): void {
    const params: Param[] = [];
    if (!this.accept(")")) {
      for (;;) {
        if (this.peek().v === "void" && this.peek(1).v === ")") { this.next(); this.next(); break; }
        let qualifier: Param["qualifier"] = "in";
        for (;;) {
          const word = this.peek().v;
          if (word === "in" || word === "out" || word === "inout") { qualifier = word; this.next(); }
          else if (word === "const") this.next();
          else break;
        }
        const type = this.type();
        const paramName = this.peek().t === "id" ? this.identifier() : `a3d_unnamed${params.length}`;
        params.push({ name: paramName, type: type + this.arraySuffix(), qualifier });
        if (this.accept(")")) break;
        this.expect(",");
      }
    }
    if (this.accept(";")) return; // A prototype: the definition supplies the body.
    this.expect("{");
    this.functions.push(this.mark({ name, ret, params, body: this.blockBody() }, line));
  }

  private blockBody(): Stmt[] {
    const body: Stmt[] = [];
    while (!this.accept("}")) {
      if (this.peek().t === "eof") return fail("unterminated block");
      body.push(this.statement());
    }
    return body;
  }

  private statement(): Stmt {
    const line = this.line;
    return this.mark(this.statementNode(), line);
  }

  private statementNode(): Stmt {
    const tok = this.peek();
    if (tok.t !== "num") {
      if (this.accept("{")) return { k: "block", body: this.blockBody() };
      if (this.accept(";")) return { k: "block", body: [] };
      if (this.accept("if")) {
        this.expect("(");
        const c = this.expression();
        this.expect(")");
        const a = this.statement();
        const b = this.accept("else") ? this.statement() : undefined;
        return { k: "if", c, a, ...(b ? { b } : {}) };
      }
      if (this.accept("for")) {
        this.expect("(");
        const init = this.accept(";") ? undefined : this.simpleStatement();
        const c = this.peek().v === ";" ? undefined : this.expression();
        this.expect(";");
        const step = this.peek().v === ")" ? undefined : this.expression();
        this.expect(")");
        return { k: "for", ...(init ? { init } : {}), ...(c ? { c } : {}), ...(step ? { step } : {}), body: this.statement() };
      }
      if (this.accept("while")) {
        this.expect("(");
        const c = this.expression();
        this.expect(")");
        return { k: "while", c, body: this.statement() };
      }
      if (this.accept("do")) {
        const body = this.statement();
        this.expect("while");
        this.expect("(");
        const c = this.expression();
        this.expect(")");
        this.expect(";");
        return { k: "do", c, body };
      }
      if (this.accept("return")) {
        if (this.accept(";")) return { k: "return" };
        const e = this.expression();
        this.expect(";");
        return { k: "return", e };
      }
      if (tok.v === "break" || tok.v === "continue" || tok.v === "discard") {
        this.next();
        this.expect(";");
        return { k: "jump", word: tok.v };
      }
      if (tok.v === "switch" || tok.v === "struct") return fail(`${tok.v} is not supported`);
    }
    return this.simpleStatement();
  }

  /** A declaration or an expression statement, including its `;`. */
  private simpleStatement(): Stmt {
    const isConst = this.peek().v === "const";
    if (isConst || (this.isTypeStart() && this.peek(1).v !== "(" && !(this.peek(1).v === "[" && this.constructorAhead()))) {
      if (isConst) this.next();
      const type = this.type();
      const items: Declarator[] = [];
      for (;;) {
        const name = this.identifier();
        const fullType = type + this.arraySuffix();
        const init = this.accept("=") ? this.assignment() : undefined;
        items.push({ name, type: this.sized(fullType, init), ...(init ? { init } : {}) });
        if (!this.accept(",")) break;
      }
      this.expect(";");
      return { k: "decl", isConst, items };
    }
    const e = this.expression();
    this.expect(";");
    return { k: "expr", e };
  }

  /** True when `type [ n ] (` follows: an array constructor used as an expression. */
  private constructorAhead(): boolean {
    let offset = 2;
    if (this.peek(offset).t === "num") offset += 1;
    return this.peek(offset).v === "]" && this.peek(offset + 1).v === "(";
  }

  private expression(): Expr {
    const first = this.assignment();
    if (this.peek().v === ",") return fail("the comma operator is not supported");
    return first;
  }

  private assignment(): Expr {
    const left = this.ternary();
    const op = this.peek();
    if (op.t === "op" && ASSIGN_OPS.has(op.v)) {
      this.next();
      return { k: "assign", op: op.v, a: left, b: this.assignment() };
    }
    return left;
  }

  private ternary(): Expr {
    const c = this.binary(0);
    if (!this.accept("?")) return c;
    const a = this.assignment();
    this.expect(":");
    return { k: "tern", c, a, b: this.assignment() };
  }

  private binary(level: number): Expr {
    if (level >= BINARY_LEVELS.length) return this.unary();
    let left = this.binary(level + 1);
    for (;;) {
      const op = this.peek();
      if (op.t !== "op" || !BINARY_LEVELS[level]!.includes(op.v)) return left;
      this.next();
      left = this.mark<Expr>({ k: "bin", op: op.v, a: left, b: this.binary(level + 1) }, op.line ?? 1);
    }
  }

  private unary(): Expr {
    const line = this.line;
    return this.mark(this.unaryNode(), line);
  }

  private unaryNode(): Expr {
    const op = this.peek();
    if (op.t === "op" && (op.v === "-" || op.v === "+" || op.v === "!" || op.v === "~")) {
      this.next();
      const a = this.unary();
      return op.v === "+" ? a : { k: "un", op: op.v, a };
    }
    if (op.t === "op" && (op.v === "++" || op.v === "--")) {
      this.next();
      return { k: "step", op: op.v, a: this.unary() };
    }
    return this.postfix();
  }

  private postfix(): Expr {
    const line = this.line;
    return this.mark(this.postfixNode(), line);
  }

  private postfixNode(): Expr {
    let e = this.primary();
    for (;;) {
      if (this.accept(".")) {
        const name = this.identifier();
        if (this.peek().v === "(") return fail(`method call .${name}() is not supported`);
        e = { k: "member", a: e, name };
      } else if (this.accept("[")) {
        const i = this.expression();
        this.expect("]");
        e = { k: "index", a: e, i };
      } else if (this.peek().t === "op" && (this.peek().v === "++" || this.peek().v === "--")) {
        e = { k: "step", op: this.next().v as "++" | "--", a: e };
      } else return e;
    }
  }

  private primary(): Expr {
    const tok = this.next();
    if (tok.t === "num") return { k: "num", v: tok.v };
    if (tok.t === "op" && tok.v === "(") {
      const e = this.expression();
      this.expect(")");
      return e;
    }
    if (tok.t !== "id") return fail(`unexpected "${tok.v || "end of source"}"`);
    if (tok.v === "true" || tok.v === "false") return { k: "bool", v: tok.v === "true" };
    let name = tok.v;
    if (BASE_TYPES.has(name) && this.peek().v === "[") name += this.arraySuffix();
    if (this.accept("(")) {
      const args: Expr[] = [];
      if (!this.accept(")")) {
        for (;;) {
          args.push(this.assignment());
          if (this.accept(")")) break;
          this.expect(",");
        }
      }
      return { k: "call", name, args };
    }
    return { k: "id", name };
  }
}

/* ------------------------------------------------------------------------ */
/* Types                                                                     */
/* ------------------------------------------------------------------------ */

const SCALAR_WGSL: Readonly<Record<string, string>> = { float: "f32", int: "i32", uint: "u32", bool: "bool" };

function vectorInfo(type: string): { readonly size: number; readonly scalar: string } | null {
  const match = /^([iub]?)vec([234])$/.exec(type);
  if (!match) return null;
  return { size: Number(match[2]), scalar: match[1] === "i" ? "int" : match[1] === "u" ? "uint" : match[1] === "b" ? "bool" : "float" };
}

function vectorType(scalar: string, size: number): string {
  if (size === 1) return scalar;
  return `${scalar === "int" ? "i" : scalar === "uint" ? "u" : scalar === "bool" ? "b" : ""}vec${size}`;
}

const matrixSize = (type: string): number => (/^mat([234])$/.exec(type) ? Number(type[3]) : 0);
const arrayInfo = (type: string): { readonly base: string; readonly size: number } | null => {
  const match = /^(\w+)\[(\d+)\]$/.exec(type);
  return match ? { base: match[1]!, size: Number(match[2]) } : null;
};
const scalarOf = (type: string): string => vectorInfo(type)?.scalar ?? (matrixSize(type) ? "float" : type);
const sizeOf = (type: string): number => vectorInfo(type)?.size ?? 1;

function wgslType(type: string): string {
  const array = arrayInfo(type);
  if (array) return `array<${wgslType(array.base)}, ${array.size}>`;
  if (SCALAR_WGSL[type]) return SCALAR_WGSL[type]!;
  const vector = vectorInfo(type);
  if (vector) return `vec${vector.size}<${SCALAR_WGSL[vector.scalar]}>`;
  const matrix = matrixSize(type);
  if (matrix) return `mat${matrix}x${matrix}<f32>`;
  if (type === "sampler2D") return "texture_2d<f32>";
  if (type === "samplerCube") return "texture_cube<f32>";
  if (type === "sampler3D") return "texture_3d<f32>";
  return fail(`type ${type} has no WGSL form`);
}

/* ------------------------------------------------------------------------ */
/* Emitter                                                                   */
/* ------------------------------------------------------------------------ */

/** WGSL keywords and reserved words a GLSL identifier may collide with. */
const WGSL_RESERVED = new Set(("alias break case const const_assert continue continuing default diagnostic discard else enable false fn for if let loop override requires " +
  "return struct switch true var while NULL Self abstract active alignas alignof as asm asm_fragment async attribute auto await become binding_array cast catch class co_await " +
  "co_return co_yield coherent column_major common compile compile_fragment concept const_cast consteval constexpr constinit crate debugger decltype delete demote demote_to_helper " +
  "do dynamic_cast enum explicit export extends extern external fallthrough filter final finally friend from fxgroup get goto groupshared highp impl implements import inline " +
  "instanceof interface layout lowp macro macro_rules match mediump meta mod module move mut mutable namespace new nil noexcept noinline nointerpolation non_coherent noncoherent " +
  "noperspective null nullptr of operator package packoffset partition pass patch pixelfragment precise precision premerge priv protected pub public readonly ref regardless " +
  "register reinterpret_cast require resource restrict self set shared sizeof smooth snorm static static_assert static_cast std subroutine super target template this thread_local " +
  "throw trait try type typedef typeid typename typeof union unless unorm unsafe unsized use using varying virtual volatile wgsl where with writeonly yield " +
  "array atomic bool f16 f32 i32 u32 ptr sampler vec2 vec3 vec4 mat2x2 mat3x3 mat4x4 vec2f vec3f vec4f vec2i vec3i vec4i vec2u vec3u vec4u select fs_main").split(" "));

const safeName = (name: string): string => (WGSL_RESERVED.has(name) || name.startsWith("a3d_") || name.startsWith("__") ? `${name}_g` : name);

interface Sym {
  readonly type: string;
  /** WGSL expression that reads (and, for variables, writes) the symbol. */
  readonly code: string;
  /** For samplers: WGSL `f32` expression that is 1 when the texture's rows are flipped. */
  readonly flip?: string;
  readonly assignable: boolean;
}

interface Signature { readonly decl: FunctionDecl; readonly wgslName: string }
type Typed = readonly [code: string, type: string];

const BUILTIN_SAMPLERS = ["u_color", "u_depthLinear", "u_velocity", "u_normal", "u_reactive", "u_previousDepth"] as const;
/** Same-type functions: the result has the type of the first argument. */
const SAME_TYPE: Readonly<Record<string, string>> = {
  sin: "sin", cos: "cos", tan: "tan", asin: "asin", acos: "acos", sinh: "sinh", cosh: "cosh", tanh: "tanh", radians: "radians", degrees: "degrees",
  exp: "exp", log: "log", exp2: "exp2", log2: "log2", sqrt: "sqrt", inversesqrt: "inverseSqrt", abs: "abs", sign: "sign", floor: "floor", ceil: "ceil",
  round: "round", roundEven: "round", trunc: "trunc", fract: "fract", normalize: "normalize", dFdx: "dpdx", fwidth: "fwidth", transpose: "transpose",
  reflect: "reflect", faceforward: "faceForward"
};
/** Functions whose scalar arguments are widened to the widest vector argument. */
const BROADCAST: Readonly<Record<string, string>> = { min: "min", max: "max", clamp: "clamp", step: "step", smoothstep: "smoothstep", pow: "pow" };
const COMPARE: Readonly<Record<string, string>> = { lessThan: "<", lessThanEqual: "<=", greaterThan: ">", greaterThanEqual: ">=", equal: "==", notEqual: "!=" };
const ENGINE_NAMES = new Set<string>([...BUILTIN_SAMPLERS, "outColor", "u_time", "u_texelSize"]);
const UNIFORM_TYPES = new Set(["float", "int", "uint", "bool", "vec2", "vec3", "vec4", "ivec2", "ivec3", "ivec4"]);

/** Uniform slots before the first declared uniform: `[1/inW, 1/inH, time, flipMask]` and `[outW, outH, 0, 0]`. */
export const POST_WGSL_HEADER_SLOTS = 2;

class Emitter {
  private readonly scopes: Map<string, Sym>[] = [new Map()];
  private readonly signatures = new Map<string, Signature[]>();
  private readonly usedTextures = new Set<string>();
  private readonly samplers = new Map<string, "2d" | "3d" | "cube">();
  readonly uniforms: PostWgslUniform[] = [];
  private nextSlot = POST_WGSL_HEADER_SLOTS;
  private readonly outputs: string[] = [];
  private currentReturn = "void";
  private temp = 0;
  private currentLine = 1;

  constructor(private readonly parser: Parser, private readonly locations?: WeakMap<object, number>) {}

  get line(): number { return this.currentLine; }
  private mark(node: object): void {
    const line = this.locations?.get(node);
    if (line !== undefined) this.currentLine = line;
  }

  private define(name: string, symbol: Sym): void { this.scopes[this.scopes.length - 1]!.set(name, symbol); }
  private lookup(name: string): Sym | undefined {
    for (let i = this.scopes.length - 1; i >= 0; i -= 1) {
      const found = this.scopes[i]!.get(name);
      if (found) return found;
    }
    return undefined;
  }

  emit(): PostWgslTranslation {
    const global = this.scopes[0]!;
    global.set("u_texelSize", { type: "vec2", code: "a3d_u.values[0].xy", assignable: false });
    global.set("u_time", { type: "float", code: "a3d_u.values[0].z", assignable: false });
    global.set("v_uv", { type: "vec2", code: "a3d_uv", assignable: false });
    global.set("gl_FragCoord", { type: "vec4", code: "a3d_fragCoord", assignable: false });
    global.set("outColor", { type: "vec4", code: "a3d_out0", assignable: true });
    for (const name of BUILTIN_SAMPLERS) {
      this.samplers.set(name, "2d");
      global.set(name, { type: "sampler2D", code: name, flip: "1.0", assignable: false });
    }
    const declarations: string[] = [];
    let userTextures = 0;
    for (const entry of this.parser.globals) {
      this.mark(entry);
      const { name, type, init } = entry.item;
      // A repeated engine declaration (`uniform sampler2D u_color;`, `out vec4 outColor;`) keeps the engine binding.
      if ((entry.storage === "uniform" || entry.storage === "out") && ENGINE_NAMES.has(name)) continue;
      if (entry.storage === "uniform") {
        if (type === "sampler2D" || type === "sampler3D" || type === "samplerCube") {
          this.samplers.set(name, type === "sampler3D" ? "3d" : type === "samplerCube" ? "cube" : "2d");
          global.set(name, { type, code: safeName(name), flip: `a3d_flipBit(${userTextures}u)`, assignable: false });
          userTextures += 1;
          continue;
        }
        const array = arrayInfo(type);
        const base = array?.base ?? type;
        const matrix = matrixSize(base);
        const count = array?.size ?? 1;
        if (!UNIFORM_TYPES.has(base) && !matrix) return fail(`unsupported uniform ${name}: ${type}`);
        const slot = this.nextSlot;
        this.nextSlot += count * (matrix || 1);
        if (count < 1 || this.nextSlot > 1024) return fail(`uniform ${name} exceeds the post uniform buffer layout`);
        this.uniforms.push({ name, type: type as PostWgslUniform["type"], slot });
        const lanes = "xyzw".slice(0, matrix || sizeOf(base));
        const element = (i: number): string => {
          const raw = (column: number) => `a3d_u.values[${slot + i * (matrix || 1) + column}].${lanes}`;
          if (matrix) return `${wgslType(base)}(${Array.from({ length: matrix }, (_, c) => raw(c)).join(", ")})`;
          const scalar = scalarOf(base);
          return scalar === "float" ? raw(0) : scalar === "bool" ? `(${raw(0)} != 0.0)` : `${wgslType(base)}(${raw(0)})`;
        };
        const code = array ? `${wgslType(type)}(${Array.from({ length: count }, (_, i) => element(i)).join(", ")})` : element(0);
        global.set(name, { type, code, assignable: false });
      } else if (entry.storage === "out") {
        if (type !== "vec4") return fail(`colour output ${name} must be vec4`);
        const location = entry.location ?? this.outputs.length + 1;
        if (location === 0) { global.set(name, { type: "vec4", code: "a3d_out0", assignable: true }); continue; }
        if (location !== this.outputs.length + 1) return fail("extra colour outputs must use consecutive locations starting at 1");
        this.outputs.push(name);
        global.set(name, { type: "vec4", code: `a3d_out${location}`, assignable: true });
      } else {
        const wgslName = safeName(name);
        const value = init ? this.convert(this.expr(init), type) : undefined;
        if (entry.storage === "const") {
          if (!value) return fail(`const ${name} needs an initializer`);
          declarations.push(`const ${wgslName}: ${wgslType(type)} = ${value};`);
        } else declarations.push(`var<private> ${wgslName}: ${wgslType(type)}${value ? ` = ${value}` : ""};`);
        global.set(name, { type, code: wgslName, assignable: entry.storage !== "const" });
      }
    }
    for (const decl of this.parser.functions) {
      const list = this.signatures.get(decl.name) ?? [];
      const wgslName = decl.name === "main" ? "a3d_main" : `${decl.name}_${list.length === 0 ? "g" : `g${list.length}`}`;
      list.push({ decl, wgslName });
      this.signatures.set(decl.name, list);
    }
    const main = this.signatures.get("main")?.[0];
    if (!main || main.decl.params.length) return fail("the pass needs a `void main()`");
    const functions = this.parser.functions.map((decl) => this.function(decl));

    const textures: PostWgslTexture[] = [];
    let userIndex = 0;
    for (const [name, dimension] of this.samplers) {
      const builtin = BUILTIN_SAMPLERS.includes(name as typeof BUILTIN_SAMPLERS[number]);
      const index = builtin ? -1 : userIndex++;
      if (!this.usedTextures.has(name) && name !== "u_color") continue;
      textures.push({ name, dimension, binding: 2 + textures.length, builtin, index });
    }
    const slots = this.nextSlot;
    const outputCount = this.outputs.length + 1;
    const lines: string[] = [
      `struct A3dPassUniforms { values: array<vec4<f32>, ${slots}>, };`,
      "@group(0) @binding(0) var<uniform> a3d_u: A3dPassUniforms;",
      "@group(0) @binding(1) var a3d_sampler: sampler;",
      ...textures.map((texture) => `@group(0) @binding(${texture.binding}) var ${safeName(texture.name)}: ${`texture_${texture.dimension}<f32>`};`),
      "var<private> a3d_uv: vec2<f32>;",
      "var<private> a3d_fragCoord: vec4<f32>;",
      ...Array.from({ length: outputCount }, (_unused, index) => `var<private> a3d_out${index}: vec4<f32>;`),
      "fn a3d_flipBit(index: u32) -> f32 { return f32((u32(a3d_u.values[0].w) >> index) & 1u); }",
      "fn a3d_flipUv(uv: vec2<f32>, flip: f32) -> vec2<f32> { return vec2<f32>(uv.x, mix(uv.y, 1.0 - uv.y, flip)); }",
      "fn a3d_flipTexel(texel: vec2<i32>, rows: i32, flip: f32) -> vec2<i32> { return vec2<i32>(texel.x, select(texel.y, rows - 1 - texel.y, flip > 0.5)); }",
      ...declarations,
      ...functions
    ];
    if (outputCount > 1) {
      lines.push(`struct A3dPassOutput { ${Array.from({ length: outputCount }, (_unused, index) => `@location(${index}) c${index}: vec4<f32>`).join(", ")}, };`);
    }
    lines.push(
      "@fragment",
      `fn fs_main(@builtin(position) a3d_position: vec4<f32>, @location(0) a3d_vertexUv: vec2<f32>) -> ${outputCount > 1 ? "A3dPassOutput" : "@location(0) vec4<f32>"} {`,
      "  _ = a3d_sampler;",
      ...textures.map((texture) => `  _ = ${safeName(texture.name)};`),
      "  a3d_uv = vec2<f32>(a3d_vertexUv.x, 1.0 - a3d_vertexUv.y);",
      "  a3d_fragCoord = vec4<f32>(a3d_position.x, a3d_u.values[1].y - a3d_position.y, a3d_position.z, a3d_position.w);",
      "  a3d_main();",
      outputCount > 1
        ? `  return A3dPassOutput(${Array.from({ length: outputCount }, (_unused, index) => `a3d_out${index}`).join(", ")});`
        : "  return a3d_out0;",
      "}"
    );
    return { wgsl: `${lines.join("\n")}\n`, entryPoint: "fs_main", uniforms: this.uniforms, textures, slots, outputs: this.outputs };
  }

  private function(decl: FunctionDecl): string {
    this.mark(decl);
    const signature = this.signatures.get(decl.name)!.find((candidate) => candidate.decl === decl)!;
    this.scopes.push(new Map());
    this.currentReturn = decl.ret;
    const params: string[] = [];
    const prologue: string[] = [];
    for (const param of decl.params) {
      const name = safeName(param.name);
      if (param.type === "sampler2D" || param.type === "sampler3D" || param.type === "samplerCube") {
        if (param.qualifier !== "in") return fail("a sampler parameter cannot be out or inout");
        params.push(`${name}: ${wgslType(param.type)}`, `${name}_flip: f32`);
        this.define(param.name, { type: param.type, code: name, flip: `${name}_flip`, assignable: false });
      } else if (param.qualifier === "in") {
        params.push(`${name}_in: ${wgslType(param.type)}`);
        prologue.push(`  var ${name}: ${wgslType(param.type)} = ${name}_in;`);
        this.define(param.name, { type: param.type, code: name, assignable: true });
      } else {
        params.push(`${name}: ptr<function, ${wgslType(param.type)}>`);
        this.define(param.name, { type: param.type, code: `(*${name})`, assignable: true });
      }
    }
    const body = (decl.body ?? []).map((statement) => this.statement(statement, "  ")).join("");
    this.scopes.pop();
    return `fn ${signature.wgslName}(${params.join(", ")})${decl.ret === "void" ? "" : ` -> ${wgslType(decl.ret)}`} {\n${prologue.join("\n")}${prologue.length ? "\n" : ""}${body}}`;
  }

  private block(statement: Stmt, indent: string): string {
    this.scopes.push(new Map());
    const inner = statement.k === "block"
      ? statement.body.map((child) => this.statement(child, `${indent}  `)).join("")
      : this.statement(statement, `${indent}  `);
    this.scopes.pop();
    return `{\n${inner}${indent}}`;
  }

  private statement(statement: Stmt, indent: string): string {
    this.mark(statement);
    switch (statement.k) {
      case "block": return `${indent}${this.block(statement, indent)}\n`;
      case "decl": return statement.items.map((item) => {
        const value = item.init ? this.convert(this.expr(item.init), item.type) : undefined;
        const name = safeName(item.name);
        this.define(item.name, { type: item.type, code: name, assignable: !statement.isConst });
        if (statement.isConst && !value) return fail(`const ${item.name} needs an initializer`);
        return `${indent}${statement.isConst ? "let" : "var"} ${name}: ${wgslType(item.type)}${value ? ` = ${value}` : ""};\n`;
      }).join("");
      case "expr": return this.expressionStatement(statement.e, indent);
      case "if": {
        const condition = this.expr(statement.c)[0];
        const otherwise = statement.b
          ? (statement.b.k === "if" ? ` else ${this.statement(statement.b, indent).trimStart()}` : ` else ${this.block(statement.b, indent)}\n`)
          : "\n";
        return `${indent}if (${condition}) ${this.block(statement.a, indent)}${otherwise}`;
      }
      case "for": {
        // `loop` with a `continuing` block keeps `continue` correct for every init and step form.
        this.scopes.push(new Map());
        const init = statement.init ? this.statement(statement.init, `${indent}  `) : "";
        const condition = statement.c ? `${indent}    if (!(${this.expr(statement.c)[0]})) { break; }\n` : "";
        const body = `${indent}    ${this.block(statement.body, `${indent}    `)}\n`;
        const step = statement.step ? `${indent}    continuing {\n${this.expressionStatement(statement.step, `${indent}      `)}${indent}    }\n` : "";
        this.scopes.pop();
        return `${indent}{\n${init}${indent}  loop {\n${condition}${body}${step}${indent}  }\n${indent}}\n`;
      }
      case "while": return `${indent}while (${this.expr(statement.c)[0]}) ${this.block(statement.body, indent)}\n`;
      case "do": return `${indent}loop {\n${indent}  ${this.block(statement.body, `${indent}  `)}\n${indent}  continuing {\n${indent}    break if (!(${this.expr(statement.c)[0]}));\n${indent}  }\n${indent}}\n`;
      case "return":
        if (!statement.e) return `${indent}return;\n`;
        return `${indent}return ${this.convert(this.expr(statement.e), this.currentReturn)};\n`;
      case "jump": return `${indent}${statement.word};\n`;
    }
  }

  private expressionStatement(e: Expr, indent: string): string {
    this.mark(e);
    if (e.k === "step") {
      const [target, type] = this.lvalue(e.a);
      return scalarOf(type) === "float"
        ? `${indent}${target} ${e.op === "++" ? "+=" : "-="} 1.0;\n`
        : `${indent}${target}${e.op};\n`;
    }
    if (e.k === "assign") {
      const swizzle = e.a.k === "member" && e.a.name.length > 1 ? e.a : null;
      if (swizzle) {
        // WGSL cannot assign to a multi-component swizzle: compute the value once, then write each component.
        const [base, baseType] = this.lvalue(swizzle.a);
        if (!vectorInfo(baseType)) return fail(`cannot assign to .${swizzle.name} of ${baseType}`);
        const lanes = this.swizzle(swizzle.name, baseType);
        const leftType = vectorType(scalarOf(baseType), lanes.length);
        const right = this.expr(e.b);
        const value = e.op === "=" ? this.convert(right, leftType) : `(${base}.${lanes} ${e.op.slice(0, -1)} ${right[0]})`;
        const temp = `a3d_t${this.temp++}`;
        const writes = [...lanes].map((lane, index) => `${indent}  ${base}.${lane} = ${temp}.${"xyzw"[index]};\n`).join("");
        return `${indent}{\n${indent}  let ${temp}: ${wgslType(leftType)} = ${value};\n${writes}${indent}}\n`;
      }
      const [target, type] = this.lvalue(e.a);
      const right = this.expr(e.b);
      if (e.op === "=") return `${indent}${target} = ${this.convert(right, type)};\n`;
      return `${indent}${target} ${e.op} ${right[0]};\n`;
    }
    if (e.k === "call") {
      const [code, type] = this.expr(e);
      return type === "void" ? `${indent}${code};\n` : `${indent}_ = ${code};\n`;
    }
    return fail("only assignments, increments and calls can be statements");
  }

  private lvalue(e: Expr): Typed {
    this.mark(e);
    if (e.k === "id") {
      const symbol = this.lookup(e.name);
      if (!symbol) return fail(`unknown identifier ${e.name}`);
      if (!symbol.assignable) return fail(`${e.name} cannot be assigned`);
      return [symbol.code, symbol.type];
    }
    if (e.k === "member" || e.k === "index") {
      const [base] = this.lvalue(e.a);
      const [, type] = this.expr(e);
      return e.k === "member" ? [`${base}.${this.swizzle(e.name, this.expr(e.a)[1])}`, type] : [`${base}[${this.expr(e.i)[0]}]`, type];
    }
    return fail("the left side of an assignment must be a variable, component or element");
  }

  private swizzle(name: string, baseType: string): string {
    const vector = vectorInfo(baseType);
    if (!vector) return fail(`.${name} is not a member of ${baseType}`);
    const sets = ["xyzw", "rgba", "stpq"];
    const set = sets.find((candidate) => [...name].every((lane) => candidate.includes(lane)));
    if (!set || name.length > 4) return fail(`.${name} is not a valid swizzle`);
    const lanes = [...name].map((lane) => "xyzw"[set.indexOf(lane)]!).join("");
    if ([...lanes].some((lane) => "xyzw".indexOf(lane) >= vector.size)) return fail(`.${name} reads past the end of ${baseType}`);
    return lanes;
  }

  /** Convert a value to `type` where GLSL converts implicitly or a constructor argument needs it. */
  private convert(value: Typed, type: string): string {
    const [code, from] = value;
    if (from === type || arrayInfo(type) || matrixSize(type)) return code;
    if (sizeOf(from) === sizeOf(type) && scalarOf(from) !== scalarOf(type)) return `${wgslType(type)}(${code})`;
    return code;
  }

  private expr(e: Expr): Typed {
    this.mark(e);
    switch (e.k) {
      case "num": {
        if (/^0[xX]/.test(e.v)) return [e.v.replace(/[uU]$/, "u"), /[uU]$/.test(e.v) ? "uint" : "int"];
        if (/[uU]$/.test(e.v)) return [`${e.v.slice(0, -1)}u`, "uint"];
        if (/[.eEfF]/.test(e.v)) {
          const text = e.v.replace(/[fF]$/, "");
          return [/[.eE]/.test(text) ? text : `${text}.0`, "float"];
        }
        return [e.v, "int"];
      }
      case "bool": return [String(e.v), "bool"];
      case "id": {
        const symbol = this.lookup(e.name);
        if (!symbol) return fail(`unknown identifier ${e.name}`);
        if (symbol.type === "sampler2D" || symbol.type === "sampler3D" || symbol.type === "samplerCube") this.useTexture(e.name);
        return [symbol.code, symbol.type];
      }
      case "un": {
        const [code, type] = this.expr(e.a);
        return [`(${e.op}${code})`, type];
      }
      case "bin": return this.binary(e.op, this.expr(e.a), this.expr(e.b));
      case "tern": {
        const condition = this.expr(e.c)[0];
        const a = this.expr(e.a);
        const b = this.expr(e.b);
        return [`select(${this.convert(b, a[1])}, ${a[0]}, ${condition})`, a[1]];
      }
      case "member": {
        const [code, type] = this.expr(e.a);
        const lanes = this.swizzle(e.name, type);
        return [`${code}.${lanes}`, vectorType(scalarOf(type), lanes.length)];
      }
      case "index": {
        const [code, type] = this.expr(e.a);
        const index = this.expr(e.i)[0];
        const array = arrayInfo(type);
        if (array) return [`${code}[${index}]`, array.base];
        if (matrixSize(type)) return [`${code}[${index}]`, `vec${matrixSize(type)}`];
        if (vectorInfo(type)) return [`${code}[${index}]`, scalarOf(type)];
        return fail(`${type} cannot be indexed`);
      }
      case "call": return this.call(e.name, e.args);
      case "step": return fail("++ and -- can only be used as statements");
      case "assign": return fail("an assignment cannot be used as a value");
    }
  }

  private binary(op: string, a: Typed, b: Typed): Typed {
    if (op === "&&" || op === "||") return [`(${a[0]} ${op} ${b[0]})`, "bool"];
    if (op === "^^") return [`(${a[0]} != ${b[0]})`, "bool"];
    if (op === "==" || op === "!=") {
      const compared = `(${a[0]} ${op} ${b[0]})`;
      if (vectorInfo(a[1])) return [op === "==" ? `all${compared}` : `any${compared}`, "bool"];
      return [compared, "bool"];
    }
    if (op === "<" || op === ">" || op === "<=" || op === ">=") return [`(${a[0]} ${op} ${b[0]})`, "bool"];
    const code = `(${a[0]} ${op} ${b[0]})`;
    if (op === "<<" || op === ">>") return [code, a[1]];
    const ma = matrixSize(a[1]), mb = matrixSize(b[1]);
    if (ma && mb) return [code, a[1]];
    if (ma) return [code, vectorInfo(b[1]) ? b[1] : a[1]];
    if (mb) return [code, vectorInfo(a[1]) ? a[1] : b[1]];
    return [code, sizeOf(a[1]) >= sizeOf(b[1]) ? a[1] : b[1]];
  }

  private useTexture(name: string): void {
    if (this.samplers.has(name)) this.usedTextures.add(name);
  }

  /** The WGSL texture and flip expressions of a sampler argument. */
  private sampler(arg: Expr): { readonly code: string; readonly flip: string; readonly type: string } {
    if (arg.k !== "id") return fail("a sampler argument must be a sampler name");
    const symbol = this.lookup(arg.name);
    if (!symbol || symbol.flip === undefined) return fail(`${arg.name} is not a sampler`);
    this.useTexture(arg.name);
    return { code: symbol.code, flip: symbol.flip, type: symbol.type };
  }

  private call(name: string, args: readonly Expr[]): Typed {
    const array = arrayInfo(name) ?? (name.endsWith("[]") ? { base: name.slice(0, -2), size: args.length } : null);
    if (array) {
      if (args.length !== array.size) return fail(`${name} constructor needs ${array.size} elements`);
      const type = `${array.base}[${array.size}]`;
      return [`${wgslType(type)}(${args.map((arg) => this.convert(this.expr(arg), array.base)).join(", ")})`, type];
    }
    if (BASE_TYPES.has(name)) return this.construct(name, args.map((arg) => this.expr(arg)));

    if (name === "texture" || name === "textureLod" || name === "texelFetch" || name === "textureSize") {
      if (args.length < 1) return fail(`${name} needs a sampler`);
      const sampler = this.sampler(args[0]!);
      const is3d = sampler.type === "sampler3D";
      if (name === "textureSize") {
        const lod = args[1] ? this.expr(args[1])[0] : "0";
        return [`${is3d ? "vec3<i32>" : "vec2<i32>"}(textureDimensions(${sampler.code}, ${lod}))`, is3d ? "ivec3" : "ivec2"];
      }
      if (args.length < 2) return fail(`${name} needs a coordinate`);
      const coordinate = this.expr(args[1]!)[0];
      if (name === "texelFetch" && sampler.type === "samplerCube") return fail("cube maps do not support texelFetch");
      if (name === "texelFetch") {
        const lod = args[2] ? this.expr(args[2])[0] : "0";
        if (is3d) return [`textureLoad(${sampler.code}, ${coordinate}, ${lod})`, "vec4"];
        return [`textureLoad(${sampler.code}, a3d_flipTexel(${coordinate}, i32(textureDimensions(${sampler.code}, ${lod}).y), ${sampler.flip}), ${lod})`, "vec4"];
      }
      // Explicit level 0: a post target has one mip, and an explicit level may be sampled inside control flow.
      const lod = name === "textureLod" && args[2] ? this.convert(this.expr(args[2]), "float") : "0.0";
      const uv = is3d || sampler.type === "samplerCube" ? coordinate : `a3d_flipUv(${coordinate}, ${sampler.flip})`;
      return [`textureSampleLevel(${sampler.code}, a3d_sampler, ${uv}, ${lod})`, "vec4"];
    }

    const user = this.signatures.get(name);
    if (user) {
      const values = args.map((arg) => (arg.k === "id" && this.lookup(arg.name)?.flip !== undefined ? null : this.expr(arg)));
      const types = args.map((arg, index) => values[index]?.[1] ?? this.lookup((arg as { name: string }).name)!.type);
      const match = user.find((candidate) => candidate.decl.params.length === args.length && candidate.decl.params.every((param, index) => param.type === types[index]))
        ?? user.find((candidate) => candidate.decl.params.length === args.length);
      if (!match) return fail(`no overload of ${name} takes ${args.length} arguments`);
      const emitted = match.decl.params.map((param, index) => {
        const arg = args[index]!;
        if (param.type === "sampler2D" || param.type === "sampler3D" || param.type === "samplerCube") {
          const sampler = this.sampler(arg);
          return `${sampler.code}, ${sampler.flip}`;
        }
        if (param.qualifier !== "in") {
          if (arg.k !== "id") return fail(`the ${param.qualifier} argument of ${name} must be a variable`);
          const target = this.lvalue(arg)[0];
          return target.startsWith("(*") ? target.slice(2, -1) : `&${target}`;
        }
        return this.convert(values[index]!, param.type);
      });
      return [`${match.wgslName}(${emitted.join(", ")})`, match.decl.ret];
    }

    const values = args.map((arg) => this.expr(arg));
    const widest = values.reduce((type, value) => (sizeOf(value[1]) > sizeOf(type) ? value[1] : type), values[0]?.[1] ?? "float");
    const widen = (value: Typed): string => (sizeOf(value[1]) < sizeOf(widest) ? `${wgslType(widest)}(${value[0]})` : value[0]);
    if (SAME_TYPE[name]) return [`${SAME_TYPE[name]}(${values.map((value) => value[0]).join(", ")})`, values[0]![1]];
    if (BROADCAST[name]) return [`${BROADCAST[name]}(${values.map(widen).join(", ")})`, widest];
    if (COMPARE[name]) return [`(${values[0]![0]} ${COMPARE[name]} ${values[1]![0]})`, vectorType("bool", sizeOf(values[0]![1]))];
    switch (name) {
      case "dFdy": return [`(-dpdy(${values[0]![0]}))`, values[0]![1]];
      case "atan": return [values.length === 2 ? `atan2(${values.map(widen).join(", ")})` : `atan(${values[0]![0]})`, widest];
      // GLSL mod is floor based (WGSL % truncates), so it is written out.
      case "mod": return [`(${values[0]![0]} - ${values[1]![0]} * floor(${values[0]![0]} / ${values[1]![0]}))`, widest];
      case "mix": {
        if (scalarOf(values[2]![1]) === "bool") return [`select(${values[0]![0]}, ${values[1]![0]}, ${values[2]![0]})`, values[0]![1]];
        return [`mix(${values[0]![0]}, ${values[1]![0]}, ${values[2]![0]})`, values[0]![1]];
      }
      case "length": case "distance": case "dot": case "determinant": return [`${name}(${values.map((value) => value[0]).join(", ")})`, "float"];
      case "cross": return [`cross(${values[0]![0]}, ${values[1]![0]})`, "vec3"];
      case "refract": return [`refract(${values.map((value) => value[0]).join(", ")})`, values[0]![1]];
      case "any": case "all": return [`${name}(${values[0]![0]})`, "bool"];
      case "not": return [`(!${values[0]![0]})`, values[0]![1]];
      case "floatBitsToInt": return [`bitcast<${wgslType(vectorType("int", sizeOf(values[0]![1])))}>(${values[0]![0]})`, vectorType("int", sizeOf(values[0]![1]))];
      case "floatBitsToUint": return [`bitcast<${wgslType(vectorType("uint", sizeOf(values[0]![1])))}>(${values[0]![0]})`, vectorType("uint", sizeOf(values[0]![1]))];
      case "intBitsToFloat": case "uintBitsToFloat": return [`bitcast<${wgslType(vectorType("float", sizeOf(values[0]![1])))}>(${values[0]![0]})`, vectorType("float", sizeOf(values[0]![1]))];
      default: return fail(`function ${name} is not supported`);
    }
  }

  private construct(type: string, values: readonly Typed[]): Typed {
    if (SCALAR_WGSL[type]) {
      if (values.length !== 1) return fail(`${type}() takes one argument`);
      const [code, from] = values[0]!;
      return [`${SCALAR_WGSL[type]}(${sizeOf(from) > 1 || matrixSize(from) ? `${code}${matrixSize(from) ? "[0]" : ""}.x` : code})`, type];
    }
    const vector = vectorInfo(type);
    if (vector) {
      if (values.length === 1) {
        const [code, from] = values[0]!;
        const source = vectorInfo(from);
        if (source && source.size > vector.size) return [`${wgslType(type)}(${code}.${"xyzw".slice(0, vector.size)})`, type];
        if (!source && from !== vector.scalar) return [`${wgslType(type)}(${SCALAR_WGSL[vector.scalar]}(${code}))`, type];
        return [`${wgslType(type)}(${code})`, type];
      }
      const parts = values.map((value) => this.convert(value, vectorType(vector.scalar, sizeOf(value[1]))));
      return [`${wgslType(type)}(${parts.join(", ")})`, type];
    }
    const size = matrixSize(type);
    if (size) {
      if (values.length === 1 && values[0]![1] === "float") {
        const columns = Array.from({ length: size }, (_unused, column) =>
          `vec${size}<f32>(${Array.from({ length: size }, (_inner, row) => (row === column ? values[0]![0] : "0.0")).join(", ")})`);
        return [`${wgslType(type)}(${columns.join(", ")})`, type];
      }
      if (values.length === 1 && matrixSize(values[0]![1]) >= size) {
        const lanes = "xyzw".slice(0, size);
        return [`${wgslType(type)}(${Array.from({ length: size }, (_unused, column) => `${values[0]![0]}[${column}].${lanes}`).join(", ")})`, type];
      }
      return [`${wgslType(type)}(${values.map((value) => this.convert(value, vectorType("float", sizeOf(value[1])))).join(", ")})`, type];
    }
    return fail(`${type} cannot be constructed`);
  }
}

const translations = new Map<string, PostWgslTranslation | PostGlslTranslationError>();

/**
 * Translate the GLSL body of a custom post pass into a WGSL fragment module.
 *
 * The result is cached per source. Throws {@link PostGlslTranslationError} when the source uses a construct the
 * translator does not cover.
 */
export function translatePostFragmentToWgsl(glsl: string): PostWgslTranslation {
  const cached = translations.get(glsl);
  if (cached) {
    if (cached instanceof Error) throw cached;
    return cached;
  }
  if (translations.size > 256) translations.delete(translations.keys().next().value as string);
  let line = 1;
  let parser: Parser | undefined;
  let emitter: Emitter | undefined;
  const locations = new WeakMap<object, number>();
  try {
    parser = new Parser(preprocess(glsl, (n) => { line = n; }), locations);
    parser.parseProgram();
    emitter = new Emitter(parser, locations);
    const result = emitter.emit();
    translations.set(glsl, result);
    return result;
  } catch (error) {
    const errorLine = emitter?.line ?? parser?.line ?? line;
    const raw = error instanceof PostGlslTranslationError
      ? error.message.replace(/^GLSL to WGSL:\s*/, "")
      : (error instanceof Error ? error.message : String(error));
    const failure = new PostGlslTranslationError(raw, errorLine);
    translations.set(glsl, failure);
    throw failure;
  }
}

/**
 * Pack a translated pass's uniform values into the `vec4` slots its WGSL reads.
 *
 * `flipMask` has bit `i` set when the texture with {@link PostWgslTexture.index} `i` is a render target, whose rows
 * WebGPU stores top first.
 */
export function packPostWgslUniforms(
  translation: PostWgslTranslation,
  values: Readonly<Record<string, number | readonly number[] | boolean>>,
  frame: { readonly texelSize: readonly [number, number]; readonly timeSeconds: number; readonly flipMask: number; readonly outputSize?: readonly [number, number] }
): Float32Array {
  const data = new Float32Array(translation.slots * 4);
  data[0] = frame.texelSize[0];
  data[1] = frame.texelSize[1];
  data[2] = frame.timeSeconds;
  data[3] = frame.flipMask;
  // Output size (for gl_FragCoord): the input size unless the pass renders at its own scale.
  data[4] = frame.outputSize?.[0] ?? Math.round(1 / frame.texelSize[0]);
  data[5] = frame.outputSize?.[1] ?? Math.round(1 / frame.texelSize[1]);
  for (const uniform of translation.uniforms) {
    const value = values[uniform.name];
    if (value === undefined) continue;
    const lanes = typeof value === "number" ? [value] : typeof value === "boolean" ? [value ? 1 : 0] : value;
    const array = arrayInfo(uniform.type);
    const base = array?.base ?? uniform.type;
    const matrix = matrixSize(base);
    const width = matrix || sizeOf(base);
    const length = (array?.size ?? 1) * (matrix || 1) * width;
    if ((array || matrix) && lanes.length !== length) throw new Error(`POSTPROCESS_UNIFORM_LENGTH:${uniform.name}:${length}`);
    for (let lane = 0; lane < Math.min(length, lanes.length); lane += 1) {
      const scalar = lanes[lane]!;
      data[(uniform.slot + Math.floor(lane / width)) * 4 + lane % width] = Number.isFinite(scalar) ? scalar : 0;
    }
  }
  return data;
}

/** Parsed fragment module. Locations are 1-based lines in the original source. */
export interface GlslAst {
  readonly file: string;
  readonly globals: readonly GlobalDecl[];
  readonly functions: readonly FunctionDecl[];
  readonly lineOf: (node: object) => number | undefined;
}

/** Read a single source without resolving calls. Link modules before emitting a fragment. */
export function readGlslAst(source: string, file = "fragment.glsl"): GlslAst {
  if (typeof source !== "string" || typeof file !== "string" || !file) throw new TypeError("Expected GLSL source and filename");
  const locations = new WeakMap<object, number>();
  let line = 1;
  let parser: Parser | undefined;
  try {
    parser = new Parser(preprocess(source, n => { line = n; }), locations);
    parser.parseProgram();
    return { file, globals: parser.globals, functions: parser.functions, lineOf: node => locations.get(node) };
  } catch (error) {
    throw new SyntaxError(`${file}:${parser?.line ?? line}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
