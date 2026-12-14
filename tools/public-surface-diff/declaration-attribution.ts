import { relative, sep } from "node:path";
import ts from "typescript";
import type { DeclarationClosureBudget } from "./index.js";

type SymbolPair = readonly [ts.Symbol, ts.Symbol];

/** Match the resolved declaration graph, stopping only at pairs already reported at the same severity. */
export function createDeclarationAttribution(checker: ts.TypeChecker, root: string, budget: DeclarationClosureBudget) {
  const nodes = new Map<ts.Symbol, { declarations: readonly string[]; references: readonly (ts.Symbol | undefined)[] }>();
  const resolveAlias = (symbol: ts.Symbol) => symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  const describe = (symbol: ts.Symbol) => {
    const cached = nodes.get(symbol);
    if (cached) return cached;
    const references: (ts.Symbol | undefined)[] = [];
    const declarations = (symbol.getDeclarations() ?? []).map((node) => {
      const path = relative(root, node.getSourceFile().fileName).split(sep);
      if (path[0] === "before" || path[0] === "after") path.shift();
      const visit = (child: ts.Node): void => {
        if (ts.isIdentifier(child)) {
          const reference = checker.getSymbolAtLocation(child);
          references.push(reference && resolveAlias(reference));
        }
        ts.forEachChild(child, visit);
      };
      ts.forEachChild(node, visit);
      return JSON.stringify([path, node.kind, node.getText()]);
    });
    const result = { declarations, references };
    nodes.set(symbol, result);
    return result;
  };
  return (before: ts.Symbol, after: ts.Symbol, reported: ReadonlyMap<ts.Symbol, ReadonlySet<ts.Symbol>>, label: string): boolean => {
    if (!reported.size) return false;
    const pending: SymbolPair[] = [[before, after]];
    const visited = new Map<ts.Symbol, ts.Symbol>(), reverse = new Map<ts.Symbol, ts.Symbol>();
    let attributed = false;
    while (pending.length) {
      const [old, next] = pending.pop()!;
      if (old === next) continue;
      if (visited.has(old)) {
        if (visited.get(old) !== next) return false;
        continue;
      }
      if (reverse.has(next)) return false;
      visited.set(old, next);
      reverse.set(next, old);
      if (visited.size > budget.perEntrypoint) throw new Error(`Declaration dependency attribution exceeds limit: ${label} reaches more than ${budget.perEntrypoint} symbols`);
      budget.spent += 1;
      if (budget.spent > budget.global) throw new Error(`Declaration dependency attribution exceeds the global limit of ${budget.global} symbols at ${label}`);
      if (old !== before && next !== after && reported.get(old)?.has(next)) {
        attributed = true;
        continue;
      }
      const a = describe(old), b = describe(next);
      if (a.declarations.length !== b.declarations.length || a.declarations.some((text, i) => text !== b.declarations[i])
        || a.references.length !== b.references.length) return false;
      for (let i = a.references.length - 1; i >= 0; i -= 1) {
        const left = a.references[i], right = b.references[i];
        if (left && right) pending.push([left, right]);
        else if (left !== right) return false;
      }
    }
    return attributed;
  };
}
