import ts from "typescript";
import type { MigrateRow } from "./emit.js";
import { applyMigrationEdits } from "./syntax.js";

const SPEC = /^(?:three\/addons|three\/examples\/jsm)\/loaders\/EXRLoader\.js$/;
const NOTE = "Uses texture.load for native linear EXR decode; port loading-manager and progress hooks separately.";

export function migrateExrImport(source: string) {
  if (!source.includes("/loaders/EXRLoader.js")) return;
  const file = ts.createSourceFile("migration.ts", source, ts.ScriptTarget.Latest, true);
  const imports = file.statements.filter(ts.isImportDeclaration).filter((node) =>
    ts.isStringLiteral(node.moduleSpecifier) && SPEC.test(node.moduleSpecifier.text));
  const [statement] = imports;
  if (imports.length !== 1 || !statement || !ts.isStringLiteral(statement.moduleSpecifier)) return;
  const clause = statement.importClause;
  const named = clause?.namedBindings;
  if (!named || !ts.isNamedImports(named) || named.elements.length !== 1 || clause?.name || clause?.isTypeOnly) return;
  const [entry] = named.elements;
  if (!entry || entry.isTypeOnly || (entry.propertyName ?? entry.name).text !== "EXRLoader") return;

  const identifiers: ts.Identifier[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) identifiers.push(node);
    ts.forEachChild(node, visit);
  };
  visit(file);
  const names = new Set(identifiers.map((id) => id.text));
  const fresh = (base: string) => {
    let local = base;
    for (let i = 2; names.has(local); i++) local = `${base}${i}`;
    return local;
  };
  const texture = fresh("a3d_exrTexture");
  const handle = fresh("a3d_exrHandle");
  const edits: { node: ts.Node; replacement: string }[] = [{
    node: statement, replacement: `import { texture as ${texture} } from "@aura3d/engine";`,
  }];
  const rows: MigrateRow[] = [];
  const record = (node: ts.Node, construct: string) => rows.push({
    construct, line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, mapping: "approximate", note: NOTE,
  });
  for (const id of identifiers) {
    if (id.text !== entry.name.text || id === entry.name || id === entry.propertyName) continue;
    const ctor = id.parent;
    if (!ts.isNewExpression(ctor) || ctor.expression !== id || ctor.arguments?.length || ctor.typeArguments) return;
    const access = ctor.parent;
    if (!ts.isPropertyAccessExpression(access) || access.expression !== ctor || access.questionDotToken) return;
    const call = access.parent;
    if (!ts.isCallExpression(call) || call.expression !== access || call.questionDotToken || call.typeArguments) return;
    const [url, callback] = call.arguments;
    if (!url || !ts.isStringLiteral(url) || !/\.exr(?:[?#].*)?$/i.test(url.text)) return;
    const method = access.name.text;
    const request = `${texture}.load(${url.getText(file)})`;
    if (method === "loadAsync" && call.arguments.length === 1) {
      edits.push({ node: call, replacement: request });
    } else if (method === "load" && call.arguments.length === 2 && callback &&
        ts.isExpressionStatement(call.parent) && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) &&
        callback.parameters.length <= 2 && (!ts.isFunctionExpression(callback) || !callback.asteriskToken) &&
        callback.parameters.every((p) => ts.isIdentifier(p.name) && p.name.text !== "this" && !p.dotDotDotToken && !p.initializer)) {
      const meta = callback.parameters[1]?.name;
      if (identifiers.some((ref) => ref.pos >= callback.pos && ref.end <= callback.end &&
        (ref.text === "arguments" || (meta && ts.isIdentifier(meta) && ref !== meta && ref.text === meta.text &&
          (!ts.isPropertyAccessExpression(ref.parent) || ref.parent.expression !== ref ||
           !["width", "height"].includes(ref.parent.name.text)))))) return;
      const metadata = meta ? `, { width: ${handle}.texture.width, height: ${handle}.texture.height }` : "";
      const continuation = meta ? `(${handle}) => (${callback.getText(file)})(${handle}${metadata})` : callback.getText(file);
      edits.push({ node: call, replacement: `void ${request}.then(${continuation})` });
    } else return;
    record(ctor, "EXRLoader");
    record(call, `EXRLoader.${method}`);
  }
  if (edits.length === 1) return;
  const ordered = [...edits].sort((a, b) => a.node.getStart(file) - b.node.getStart(file));
  if (ordered.some(({ node }, i) => i > 0 && ordered[i - 1]!.node.end > node.getStart(file))) return;
  record(statement, `import "${statement.moduleSpecifier.text}"`);
  return { source: applyMigrationEdits(file, edits), rows };
}
