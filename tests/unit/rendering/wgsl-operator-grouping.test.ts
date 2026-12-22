import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * WGSL's grammar forbids mixing a bitwise operator (`^ & |`) or a shift with any other binary operator, and `&&` with
 * `||`, unless parentheses group them. Chrome (Tint) rejects such a module; naga accepts it, so shader tests that only
 * run naga pass while the feature draws nothing on a real WebGPU device.
 */
const ROOT = join(__dirname, "../../../packages");

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sources(path, out);
    else if (/\.ts$/.test(name) && !/\.(test|d)\.ts$/.test(name)) out.push(path);
  }
  return out;
}

/** Bodies of the template literals in a TypeScript source (nested `${...}` replaced by a plain operand). */
function templateLiterals(code: string): { readonly text: string; readonly line: number }[] {
  const found: { text: string; line: number }[] = [];
  const stack: { start: number; parts: string }[] = [];
  const braces: number[] = [];
  let mode: "code" | "template" = "code";
  for (let i = 0; i < code.length; i += 1) {
    const c = code[i]!;
    if (mode === "code") {
      if (c === "/" && code[i + 1] === "/") { while (i < code.length && code[i] !== "\n") i += 1; continue; }
      if (c === "/" && code[i + 1] === "*") { i = code.indexOf("*/", i) + 1; if (i <= 0) break; continue; }
      if (c === '"' || c === "'") { for (i += 1; i < code.length && code[i] !== c && code[i] !== "\n"; i += 1) if (code[i] === "\\") i += 1; continue; }
      if (c === "`") { stack.push({ start: i, parts: "" }); mode = "template"; continue; }
      if (c === "{" && braces.length) braces[braces.length - 1]! += 1;
      if (c === "}" && braces.length) {
        braces[braces.length - 1]! -= 1;
        if (braces[braces.length - 1] === 0) { braces.pop(); mode = "template"; }
      }
      continue;
    }
    const top = stack[stack.length - 1]!;
    if (c === "\\") { i += 1; continue; }
    if (c === "`") { stack.pop(); mode = "code"; found.push({ text: top.parts, line: code.slice(0, top.start).split("\n").length }); if (stack.length && !braces.length) mode = "template"; continue; }
    if (c === "$" && code[i + 1] === "{") { top.parts += " SUB "; braces.push(1); mode = "code"; i += 1; continue; }
    top.parts += c;
  }
  return found;
}

const isWgsl = (text: string): boolean => /\bfn\s+\w+\s*\(/.test(text) && /(->|:\s*(u32|i32|f32|vec|ptr|bool)|@(compute|vertex|fragment|group))/.test(text);

/** Expressions in a WGSL source that mix operators the grammar requires to be parenthesised. */
export function ungroupedWgslExpressions(wgsl: string): { readonly line: number; readonly text: string }[] {
  const text = wgsl.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length));
  const issues: { line: number; text: string }[] = [];
  type Level = { ops: Set<string>; start: number; operand: boolean };
  const fresh = (start: number): Level => ({ ops: new Set(), start, operand: false });
  let stack: Level[] = [fresh(0)];
  const check = (level: Level, end: number): void => {
    const ops = [...level.ops];
    const strict = ops.some((op) => ["^", "&", "|", "<<", ">>"].includes(op));
    if ((strict && ops.some((op) => !["&&", "||"].includes(op)) && ops.filter((op) => !["&&", "||"].includes(op)).length > 1) || (level.ops.has("&&") && level.ops.has("||"))) {
      issues.push({ line: text.slice(0, level.start).split("\n").length, text: text.slice(level.start, end).trim().replace(/\s+/g, " ").slice(0, 160) });
    }
  };
  // Template argument lists (`vec2<u32>`, `array<vec4<f32>, 4>`) are not comparisons: drop them before tokenising.
  let flat = text;
  for (let pass = 0; pass < 4; pass += 1) {
    flat = flat.replace(/\b(vec[234]|mat[234]x[234]|array|ptr|atomic|bitcast|var|texture_\w+)(\s*)<([^<>;(){}]*)>/g, (_m, name: string, gap: string, inner: string) => `${name}${gap}${" ".repeat(inner.length + 2)}`);
  }
  const token = /&&|\|\||<<=|>>=|[+\-*/%^&|]=|[=!<>]=|<<|>>|->|[A-Za-z_]\w*|\d[\w.]*|[()[\]{};,=+\-*/%^&|<>!~:@]/g;
  for (let m = token.exec(flat); m; m = token.exec(flat)) {
    const t = m[0]; const level = stack[stack.length - 1]!;
    if (t === "(" || t === "[") { stack.push(fresh(m.index + 1)); continue; }
    if (t === ")" || t === "]") { if (stack.length > 1) check(stack.pop()!, m.index); stack[stack.length - 1]!.operand = true; continue; }
    if (t === "{" || t === "}" || t === ";") { for (const open of stack) check(open, m.index); stack = [fresh(m.index + 1)]; continue; }
    if (t === "," || t === "=" || /^(<<|>>|[+\-*/%^&|])=$/.test(t) || ["return", "let", "var", "if", "while", "case", "const"].includes(t) || t === ":") { check(level, m.index); stack[stack.length - 1] = fresh(m.index + t.length); continue; }
    if (/^[\w]/.test(t)) { level.operand = true; continue; }
    if (t === "->" || t === "@" || t === "!" || t === "~") continue;
    if (!level.operand) continue; // unary minus, dereference or address-of
    // Relational operators and `&&`/`||` separate operands, so `(a & b) != 0u && c` style chains are judged per operand.
    if (t === "&&" || t === "||") {
      const logical = new Set([...level.ops].filter((op) => op === "&&" || op === "||")); logical.add(t);
      check({ ...level, ops: new Set([...level.ops].filter((op) => op !== "&&" && op !== "||")) }, m.index);
      level.ops = logical; level.operand = false;
      continue;
    }
    level.ops.add(t); level.operand = false;
  }
  for (const open of stack) check(open, flat.length);
  return issues;
}

describe("WGSL operator grouping", () => {
  it("flags the mixes Tint rejects and accepts grouped ones", () => {
    const body = (e: string): string => `fn f(a: u32) -> u32 { let x = ${e}; return x; }`;
    for (const bad of ["a * 3u ^ b", "a ^ b + 1u", "a & b == 0u", "a << 2u | b", "a | b ^ c", "a && b || c", "f(a * 2u ^ b)"]) expect(ungroupedWgslExpressions(body(bad)), bad).toHaveLength(1);
    for (const good of ["(a * 3u) ^ b ^ c", "a ^ (b + 1u)", "(a & b) == 0u && c < d", "(a << 2u) | b", "vec2<u32>(a, b) ^ c", "a * -b", "a && (b || c)", "(*p & 3u)"]) expect(ungroupedWgslExpressions(body(good)), good).toEqual([]);
  });

  it("every WGSL template in packages/ groups them", () => {
    const issues: string[] = [];
    for (const file of sources(ROOT)) {
      const code = readFileSync(file, "utf8");
      if (!code.includes("fn ")) continue;
      for (const { text, line } of templateLiterals(code)) {
        if (!isWgsl(text)) continue;
        for (const issue of ungroupedWgslExpressions(text)) issues.push(`${file.slice(ROOT.length + 1)}:${line + issue.line - 1}: ${issue.text}`);
      }
    }
    expect(issues).toEqual([]);
  });
});
