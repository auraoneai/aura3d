import ts from "typescript";

const RENDERER = /^(?:THREE\.)?Web(?:GL|GPU)Renderer$/;
const RENDERER_METHODS = new Set(["setSize", "setPixelRatio", "setClearColor", "setAnimationLoop", "render"]);

export function applyMigrationEdits(
  file: ts.SourceFile,
  edits: { readonly node: ts.Node; readonly replacement: string }[],
): string {
  let source = file.text;
  for (const { node, replacement } of edits.sort((a, b) => b.node.getStart(file) - a.node.getStart(file))) {
    const start = node.getStart(file);
    const lines = (node.getText(file).match(/\n/g)?.length ?? 0) - (replacement.match(/\n/g)?.length ?? 0);
    const padding = lines > 0 ? `/*${"\n".repeat(lines)}*/` : "";
    source = source.slice(0, start) + padding + replacement + source.slice(node.end);
  }
  return source;
}

export function readLiteralOptions(args: string) {
  const file = ts.createSourceFile("options.ts", `factory(${args})`, ts.ScriptTarget.Latest, true);
  const statement = file.statements[0];
  if (!statement || !ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) return;
  const [options] = statement.expression.arguments;
  if (statement.expression.arguments.length !== 1 || !options || !ts.isObjectLiteralExpression(options)) return;
  return options.properties.map((property) => {
    if (ts.isShorthandPropertyAssignment(property)) return { key: property.name.text, value: property.name.text };
    if (ts.isPropertyAssignment(property) && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))) {
      return { key: property.name.text, value: property.initializer.getText(file) };
    }
    return { unsupported: property.getText(file) };
  });
}

export function migrateWebGpuCapabilityImport(source: string) {
  const specifier = /^(?:three\/addons|three\/examples\/jsm)\/capabilities\/WebGPU\.js$/;
  if (!source.includes("/capabilities/WebGPU.js")) return;
  const file = ts.createSourceFile("migration.ts", source, ts.ScriptTarget.Latest, true);
  const imports = file.statements.filter(ts.isImportDeclaration).filter((node) =>
    ts.isStringLiteral(node.moduleSpecifier) && specifier.test(node.moduleSpecifier.text));
  if (imports.length !== 1) return;
  const [statement] = imports;
  const clause = statement!.importClause;
  if (!clause?.name || clause.isTypeOnly || clause.namedBindings) return;
  // The upstream loader awaits the adapter before the module body executes.
  if (!file.statements.slice(0, file.statements.indexOf(statement!)).every(ts.isImportDeclaration)) return;

  const identifiers = new Set<string>();
  const calls: { node: ts.CallExpression; probe: boolean }[] = [];
  let unsupported = false;
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) {
      identifiers.add(node.text);
      if (node !== clause.name && node.text === clause.name!.text) {
        const access = node.parent;
        if (ts.isPropertyAccessExpression(access) && access.expression === node && !access.questionDotToken &&
            ts.isCallExpression(access.parent) && access.parent.expression === access && !access.parent.questionDotToken &&
            !access.parent.typeArguments && access.parent.arguments.length === 0 &&
            (access.name.text === "isAvailable" || access.name.text === "getErrorMessage")) {
          calls.push({ node: access.parent, probe: access.name.text === "isAvailable" });
        } else unsupported = true;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  if (unsupported || calls.length === 0) return;
  const fresh = (name: string): string => {
    let local = name;
    for (let i = 2; identifiers.has(local); i++) local = `${name}${i}`;
    identifiers.add(local);
    return local;
  };
  const request = fresh("requestWebGPUAvailability");
  const available = fresh("webGPUAvailable");
  const error = fresh("getWebGPUErrorMessage");
  const probe = calls.some((call) => call.probe);
  const message = calls.some((call) => !call.probe);
  const alias = (name: string, local: string) => name === local ? name : `${name} as ${local}`;
  const names = [alias("requestWebGPUAvailability", request), ...(message ? [alias("getWebGPUErrorMessage", error)] : [])];
  const importsText = `import { ${names.join(", ")} } from "@aura3d/engine/renderer";`;
  const initialization = probe ? `const ${available} = await ${request}();` : `await ${request}();`;
  const edits = [
    { node: statement!, replacement: `${importsText} ${initialization}` },
    ...calls.map(({ node, probe }) => ({ node, replacement: probe ? available : `${error}()` })),
  ];
  return {
    source: applyMigrationEdits(file, edits),
    specifier: (statement!.moduleSpecifier as ts.StringLiteral).text,
    line: file.getLineAndCharacterOfPosition(statement!.moduleSpecifier.getStart(file)).line + 1,
  };
}

export function inspectMigrationSyntax(source: string) {
  const file = ts.createSourceFile("migration.ts", source, ts.ScriptTarget.Latest, true);
  const identifiers = new Set<string>();
  const bindings = new Set<string>();
  const rendererReferences = new Set<string>();
  const calls: ts.CallExpression[] = [];
  const addBinding = (name: ts.BindingName): void => {
    if (ts.isIdentifier(name)) bindings.add(name.text);
    else for (const element of name.elements) if (ts.isBindingElement(element)) addBinding(element.name);
  };
  const receiverKey = (node: ts.Node): string | undefined => {
    if (ts.isIdentifier(node) || node.kind === ts.SyntaxKind.ThisKeyword) return node.getText(file);
    if (!ts.isPropertyAccessExpression(node)) return;
    const parent = receiverKey(node.expression);
    if (parent) return `${parent}.${node.name.text}`;
  };
  const rememberRenderer = (left: ts.Node, initializer: ts.Expression | undefined): void => {
    if (!initializer || !ts.isNewExpression(initializer) || !RENDERER.test(initializer.expression.getText(file))) return;
    const key = receiverKey(left);
    if (key) rendererReferences.add(key);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) identifiers.add(node.text);
    if (ts.isVariableDeclaration(node) || ts.isParameter(node)) addBinding(node.name);
    if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isEnumDeclaration(node)) && node.name) addBinding(node.name);
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) &&
        !/^(?:three|three\/webgpu|three\/src\/three\.module\.js)$/.test(node.moduleSpecifier.text)) {
      const clause = node.importClause;
      if (clause?.name) addBinding(clause.name);
      const named = clause?.namedBindings;
      if (named && ts.isNamespaceImport(named)) addBinding(named.name);
      if (named && ts.isNamedImports(named)) for (const { name } of named.elements) addBinding(name);
    }
    if (ts.isVariableDeclaration(node)) rememberRenderer(node.name, node.initializer);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) rememberRenderer(node.left, node.right);
    if (ts.isCallExpression(node)) calls.push(node);
    ts.forEachChild(node, visit);
  };
  visit(file);
  const rendererCalls = calls.flatMap((node) => {
    if (!ts.isPropertyAccessExpression(node.expression)) return [];
    const method = node.expression.name.text;
    if (!RENDERER_METHODS.has(method) || !rendererReferences.has(receiverKey(node.expression.expression) ?? "")) return [];
    const start = node.getStart(file);
    return [{ method, line: file.getLineAndCharacterOfPosition(start).line + 1, construct: node.getText(file).replace(/\s*\n\s*/g, " ") }];
  });
  return { bindings, identifiers, rendererCalls };
}
