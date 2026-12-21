import type { TslBlock, TslNode } from "./ir.js";

/**
 * Implicit sampling uses screen-space derivatives. Emit invariant samples in the
 * enclosing uniform scope on both backends, before any branch or loop can diverge.
 * A mutable variable, loop counter or statement-bearing call cannot be moved.
 */
export function hoistImplicitSamples(block: TslBlock, emit: (node: TslNode) => void): void {
  // A non-invariant gradient can still contain a derivative of invariant
  // coordinates (e.g. dFdx(uv) * loopScale). Only lift that derivative.
  const derivatives = new Set<TslNode>();
  function liftDerivatives(node: TslNode): void {
    if (derivatives.has(node)) return;
    derivatives.add(node);
    const d = node.data;
    if (d.k === "op" && (d.op === "dFdx" || d.op === "dFdy" || d.op === "fwidth") && visit(node)) {
      emit(node);
    } else if (d.k === "op" || d.k === "construct" || d.k === "matrix") {
      d.args.forEach(liftDerivatives);
    } else if (d.k === "swizzle") liftDerivatives(d.src);
    else if (d.k === "call") liftDerivatives(d.result);
  }
  const invariant = new Map<TslNode, boolean>();
  function visit(node: TslNode): boolean {
    const cached = invariant.get(node);
    if (cached !== undefined) return cached;
    const d = node.data;
    let safe = true;
    switch (d.k) {
      case "var": case "loopIndex": safe = false; break;
      case "swizzle": safe = visit(d.src); break;
      case "element": safe = visit(d.index); break;
      case "textureQuery": safe = visit(d.level) && (d.coord ? visit(d.coord) : true); break;
      case "op": case "construct": case "matrix":
        // Visit all arguments even when an earlier one varies.
        for (const arg of d.args) safe = visit(arg) && safe;
        break;
      case "call":
        for (const arg of d.args) safe = visit(arg) && safe;
        walk(d.block);
        safe = visit(d.result) && safe && d.block.length === 0;
        break;
      case "texture":
        safe = visit(d.uv);
        if (d.level) safe = visit(d.level) && safe;
        else if (d.gradients) {
          // Gradient expressions may themselves contain screen-space derivatives.
          for (const grad of d.gradients) {
            if (visit(grad)) emit(grad);
            else { liftDerivatives(grad); safe = false; }
          }
        } else if (safe) emit(node);
        break;
    }
    invariant.set(node, safe);
    return safe;
  }
  function walk(statements: TslBlock): void {
    for (const statement of statements) {
      switch (statement.s) {
        case "decl":
          if (statement.node.data.k === "var") visit(statement.node.data.init);
          break;
        case "assign": visit(statement.value); break;
        case "if":
          for (const branch of statement.branches) {
            visit(branch.cond);
            walk(branch.block);
          }
          if (statement.otherwise) walk(statement.otherwise);
          break;
        case "loop":
          visit(statement.start);
          visit(statement.end);
          walk(statement.block);
          break;
        case "return":
          if (statement.value) visit(statement.value);
          break;
        case "break":
        case "continue":
        case "discard":
          break;
      }
    }
  }
  walk(block);
}

/** Preserve invariant texture/derivative temporaries across writes, but recompute mutable reads. */
export function invalidateMutable(scopes: readonly Map<TslNode, string>[]): void {
  const seen = new Map<TslNode, boolean>();
  function readsMutable(node: TslNode): boolean {
    const cached = seen.get(node);
    if (cached !== undefined) return cached;
    const d = node.data;
    let mutable = false;
    switch (d.k) {
      case "var": case "loopIndex": mutable = true; break;
      case "op": case "construct": case "matrix": mutable = d.args.some(readsMutable); break;
      case "swizzle": mutable = readsMutable(d.src); break;
      case "element": mutable = readsMutable(d.index); break;
      case "textureQuery": mutable = readsMutable(d.level) || !!(d.coord && readsMutable(d.coord)); break;
      case "texture": mutable = readsMutable(d.uv) || !!(d.level && readsMutable(d.level)) || !!d.gradients?.some(readsMutable); break;
      case "call": mutable = !d.block.length && (readsMutable(d.result) || d.args.some(readsMutable)); break;
    }
    seen.set(node, mutable);
    return mutable;
  }
  for (const scope of scopes) for (const node of scope.keys()) if (readsMutable(node)) scope.delete(node);
}

export function leaveBlock(block: TslBlock, names: Map<TslNode, unknown>): void {
  for (const statement of block) if (statement.s === "decl") names.delete(statement.node);
}
