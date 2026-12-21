// Paired GLSL/WGSL expression nodes from `tsl.code` (stageFunctions.ts). A leaf so the GLSL and
// WGSL emitters can expand them without importing stageFunctions.ts, which imports the GLSL
// translator, which imports the emitter (no-cycles).
import { tslError } from "./ir.js";

export interface PairedExpression {
  readonly stage: "vertex" | "fragment" | "both";
  readonly glsl: string;
  readonly wgsl: string;
}

/** Expand a paired expression for one stage and language; `$0`, `$1`, ... take the emitted arguments. */
export function pairedExpression(source: PairedExpression, stage: "vertex" | "fragment", language: "glsl" | "wgsl", args: string[]): string {
  if (source.stage !== "both" && source.stage !== stage) {
    return tslError("invalid-tsl-graph", `Cannot use a ${source.stage}-only function in the ${stage} stage`);
  }
  return source[language].replace(/\$(\d+)/g, (_, i: string) => `(${args[Number(i)]})`);
}
