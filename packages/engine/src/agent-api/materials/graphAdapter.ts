import {
  ShaderGraphError, compileShaderGraph, readGlslAst, shaderGraphMathHelpers,
  type ShaderGraphDiagnostic, type ShaderGraphDocument
} from "@aura3d/rendering/shader-graph";

export function graphFailure(diagnostic: ShaderGraphDiagnostic): never {
  throw new ShaderGraphError([diagnostic]);
}

export function isGraphFailure(error: unknown, code?: string): error is ShaderGraphError {
  return error instanceof ShaderGraphError && (code === undefined || error.diagnostics.some(d => d.code === code));
}

export function compileComputeGraph(description: Omit<ShaderGraphDocument, "version" | "stage">) {
  return compileShaderGraph({ ...description, version: 1, stage: "compute" }, "wgsl");
}

export const graphMathSources = {
  modInt: shaderGraphMathHelpers.modInt,
  hash: shaderGraphMathHelpers.hash
};

// The linker accepts only immutable parser output with an explicit source dialect.
export function parseFragment(source: string, file: string, dialect: "glsl" | "shadertoy"): ReturnType<typeof readGlslAst> & { readonly dialect: "glsl" | "shadertoy" } {
  const ast = { ...readGlslAst(source, file), dialect };
  const pending: object[] = [ast];
  while (pending.length) {
    const node = pending.pop()!;
    for (const child of Object.values(node)) if (child && typeof child === "object") pending.push(child);
    Object.freeze(node);
  }
  return ast;
}
