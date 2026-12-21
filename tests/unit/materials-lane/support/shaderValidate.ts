/**
 * Offline shader validation for the materials lane: GLSL ES 3.00 through glslangValidator and WGSL through naga,
 * when the tool is installed (both are on the lane machines; a missing tool reports `skipped` instead of passing).
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const glslangAvailable = spawnSync("glslangValidator", ["--version"]).status === 0;
export const nagaAvailable = spawnSync("naga", ["--version"]).status === 0;

export type ValidationResult = { readonly ok: true; readonly skipped?: true } | { readonly ok: false; readonly log: string };

/** Compile one linked GLSL program (vertex and fragment sources) with glslangValidator. */
export function validateGlsl(vertex: string, fragment: string): ValidationResult {
  if (!glslangAvailable) return { ok: true, skipped: true };
  const dir = mkdtempSync(join(tmpdir(), "a3d-mat-glsl-"));
  try {
    writeFileSync(join(dir, "s.vert"), vertex);
    writeFileSync(join(dir, "s.frag"), fragment);
    const res = spawnSync("glslangValidator", [join(dir, "s.vert"), join(dir, "s.frag")], { encoding: "utf8" });
    return res.status === 0 ? { ok: true } : { ok: false, log: `${res.stdout}${res.stderr}` };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** Validate one WGSL module with naga. */
export function validateWgsl(code: string): ValidationResult {
  if (!nagaAvailable) return { ok: true, skipped: true };
  const dir = mkdtempSync(join(tmpdir(), "a3d-mat-wgsl-"));
  try {
    writeFileSync(join(dir, "s.wgsl"), code);
    const res = spawnSync("naga", [join(dir, "s.wgsl")], { encoding: "utf8" });
    return res.status === 0 ? { ok: true } : { ok: false, log: `${res.stdout}${res.stderr}` };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** Split a fake-GL linked program source (vertex then fragment, joined by a newline) into its two stages. */
export function splitLinkedProgram(source: string): { readonly vertex: string; readonly fragment: string } {
  const second = source.indexOf("#version", 1);
  if (second < 0) throw new Error("linked program has a single stage");
  return { vertex: source.slice(0, second).trimEnd() + "\n", fragment: source.slice(second) };
}
