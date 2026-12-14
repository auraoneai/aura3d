import ts from "typescript";
import { emitPort as emitTrack } from "./ports.tracks.js";

const engineImportFrom = "@aura3d/engine/animation";
export const ports = {
  AnimationMixer: {
    target: "AnimationMixer", engineImport: "AnimationMixer", engineImportFrom,
    note: "Bind one root through the mixer options. Use native AnimationClip instances for playback and consume update events separately."
  },
  AnimationObjectGroup: {
    target: "AnimationObjectGroup", engineImport: "AnimationObjectGroup", engineImportFrom,
    note: "Pass distinct named objects with unique UUIDs and compatible animation properties. Expand spreads and inline expressions before migration."
  },
  KeyframeTrack: {
    target: "NumberKeyframeTrack", engineImport: "NumberKeyframeTrack", engineImportFrom,
    note: "Convert scalar numeric literals with strictly increasing times and linear or discrete interpolation. Use track.sample(t) and migrate multi-component tracks explicitly."
  }
};

export function emitPort(construct: string, args: string): string | null {
  // Three's untyped base track uses the same Float32 buffers and interpolants
  // as NumberKeyframeTrack when there is exactly one component per key.
  if (construct === "KeyframeTrack") return emitTrack("NumberKeyframeTrack", args);
  if (construct !== "AnimationMixer" && construct !== "AnimationObjectGroup") return null;

  const file = ts.createSourceFile("animation.ts", `bind(${args})`, ts.ScriptTarget.Latest, true);
  const first = file.statements[0];
  if (file.statements.length !== 1 || !first || !ts.isExpressionStatement(first) || !ts.isCallExpression(first.expression)
    || !ts.isIdentifier(first.expression.expression) || first.expression.expression.text !== "bind"
    || (file as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics?.length) return null;
  const roots: string[] = [];
  for (const arg of first.expression.arguments) {
    if (!ts.isIdentifier(arg) || ["undefined", "NaN", "Infinity"].includes(arg.text)) return null;
    roots.push(arg.text);
  }
  if (construct === "AnimationMixer") {
    return roots.length === 1 ? `new AnimationMixer(undefined, { root: ${roots[0]} })` : null;
  }
  // Three preserves duplicate constructor entries whereas Aura deduplicates them.
  if (new Set(roots).size !== roots.length) return null;
  return `new AnimationObjectGroup(${roots.join(", ")})`;
}
