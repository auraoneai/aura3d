import type { TslBlock, TslNode } from "./ir.js";

/**
 * Implicit sampling uses screen-space derivatives. Emit invariant samples in the
 * enclosing uniform scope on both backends, before any branch or loop can diverge.
 * A mutable variable, loop counter or statement-bearing call cannot be moved.
 */
export function hoistImplicitSamples(block: TslBlock, emit: (node: TslNode) => void): void {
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
            else safe = false;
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
      }
    }
  }
  walk(block);
}
