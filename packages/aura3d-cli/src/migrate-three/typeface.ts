import ts from "typescript";
import type { MigrateRow } from "./emit.js";
import { applyMigrationEdits } from "./syntax.js";

const FONT_LOADER = /^(?:three\/addons|three\/examples\/jsm)\/loaders\/FontLoader\.js$/;
const LOAD_NOTE = "Fetch the typeface JSON and pass it to parseTypeface; LoadingManager, caching and progress hooks are not carried over.";

export function migrateTypefaceImport(source: string) {
  if (!source.includes("/loaders/FontLoader.js") || source.includes("/geometries/TextGeometry.js")) return;
  const file = ts.createSourceFile("migration.ts", source, ts.ScriptTarget.Latest, true);
  const imports = file.statements.filter(ts.isImportDeclaration).filter((node) =>
    ts.isStringLiteral(node.moduleSpecifier) && FONT_LOADER.test(node.moduleSpecifier.text));
  const statement = imports[0];
  if (imports.length !== 1 || !statement) return;
  const clause = statement.importClause;
  const bindings = clause?.namedBindings;
  if (!bindings || !ts.isNamedImports(bindings) || bindings.elements.length !== 1 || clause?.isTypeOnly || clause?.name) return;
  const binding = bindings.elements[0]!;
  if (binding.isTypeOnly || (binding.propertyName ?? binding.name).text !== "FontLoader") return;

  const identifiers = new Map<string, ts.Identifier[]>();
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) {
      const entries = identifiers.get(node.text) ?? [];
      entries.push(node);
      identifiers.set(node.text, entries);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  if (identifiers.has("globalThis")) return;
  const fresh = (name: string) => {
    let local = name;
    for (let i = 2; identifiers.has(local); i++) local = `${name}${i}`;
    return local;
  };
  const parse = fresh("parseTypeface");
  const lineOf = (node: ts.Node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
  const rows: MigrateRow[] = [{
    construct: `import "${(statement.moduleSpecifier as ts.StringLiteral).text}"`,
    line: lineOf(statement.moduleSpecifier), mapping: "approximate", note: LOAD_NOTE,
  }];
  const parser = parse === "parseTypeface" ? parse : `parseTypeface as ${parse}`;
  const edits: { node: ts.Node; replacement: string }[] = [{
    node: statement, replacement: `import { ${parser} } from "@aura3d/engine/geometry-tools";`,
  }];
  const text = (node: ts.Node) => node.getText(file);
  const addCall = (receiver: ts.Expression): boolean => {
    const access = receiver.parent;
    if (!ts.isPropertyAccessExpression(access) || access.expression !== receiver || access.questionDotToken) return false;
    const call = access.parent;
    if (!ts.isCallExpression(call) || call.expression !== access || call.questionDotToken ||
        call.typeArguments || call.arguments.some(ts.isSpreadElement)) return false;
    const method = access.name.text;
    const [arg, callback] = call.arguments;
    if (!arg) return false;
    let replacement: string;
    if (method === "parse" && call.arguments.length === 1) {
      replacement = `${parse}(${text(arg)})`;
    } else {
      const withCallback = method === "load" && call.arguments.length === 2 && callback &&
        ts.isExpressionStatement(call.parent) && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback));
      if (!(method === "loadAsync" && call.arguments.length === 1) && !withCallback) return false;
      const request = `globalThis.fetch(${text(arg)}).then((response) => { if (!response.ok) throw new globalThis.Error(\`Typeface request failed: \${response.status}\`); return response.json(); }).then(${parse})`;
      replacement = withCallback ? `void ${request}.then(${text(callback)})` : request;
    }
    edits.push({ node: call, replacement });
    rows.push({
      construct: `FontLoader.${method}`, line: lineOf(call), mapping: "approximate",
      note: method === "parse" ? "Parse with parseTypeface; the returned font is an AuraTypeface, not a Three.js Font." : LOAD_NOTE,
    });
    return true;
  };
  for (const identifier of identifiers.get(binding.name.text) ?? []) {
    if (identifier === binding.name || identifier === binding.propertyName) continue;
    const ctor = identifier.parent;
    if (!ts.isNewExpression(ctor) || ctor.expression !== identifier || ctor.arguments?.length || ctor.typeArguments) return;
    if (ts.isVariableDeclaration(ctor.parent) && ctor.parent.initializer === ctor && ts.isIdentifier(ctor.parent.name)) {
      const declaration = ctor.parent;
      const list = declaration.parent;
      if (!ts.isVariableDeclarationList(list) || !(list.flags & ts.NodeFlags.Const) || list.declarations.length !== 1 ||
          !ts.isVariableStatement(list.parent) || list.parent.modifiers?.length) return;
      const references = identifiers.get((declaration.name as ts.Identifier).text) ?? [];
      if (references.length < 2 || references.some((ref) => ref !== declaration.name &&
          (ref.getStart(file) < declaration.end || !addCall(ref)))) return;
      edits.push({ node: list.parent, replacement: ";" });
    } else if (!addCall(ctor)) return;
    rows.push({ construct: "FontLoader", line: lineOf(ctor), mapping: "approximate", note: LOAD_NOTE });
  }
  if (rows.length < 2) return;
  const ordered = [...edits].sort((a, b) => a.node.getStart(file) - b.node.getStart(file));
  if (ordered.some(({ node }, i) => i > 0 && ordered[i - 1]!.node.end > node.getStart(file))) return;
  return { source: applyMigrationEdits(file, edits), rows };
}
