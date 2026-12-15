import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import ts from "typescript";

// W5 counts the source of scenario helpers once per arm, including shared
// procedural textures. Only the neutral harness type contract is excluded.
export function scenarioSources(root, entry) {
  const base = realpathSync(root);
  const files = new Map();
  function visit(file) {
    const path = realpathSync(file);
    if (!path.startsWith(base + sep)) throw new Error("Outside benchmark root: " + path);
    const name = relative(base, path).split(sep).join("/");
    if (files.has(name)) return;
    const source = readFileSync(path, "utf8");
    files.set(name, source);
    const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    function walk(node) {
      let spec;
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) spec = node.moduleSpecifier;
      if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === "require"))) {
        spec = node.arguments[0];
        if (!spec || !ts.isStringLiteralLike(spec)) throw new Error("Dynamic helper path in " + name);
      }
      if (spec && ts.isStringLiteralLike(spec) && spec.text.startsWith(".")) {
        const target = resolve(dirname(path), spec.text);
        if (target === resolve(base, "shared/glue") && node.importClause?.isTypeOnly) return;
        const dep = [target + ".ts", target.replace(/\.js$/, ".ts"), target, resolve(target, "index.ts")].find(existsSync);
        if (!dep) throw new Error("Missing scenario helper: " + spec.text);
        visit(dep);
      }
      ts.forEachChild(node, walk);
    }
    walk(ast);
  }
  visit(entry);
  return files;
}
