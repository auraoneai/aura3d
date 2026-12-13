import ts from "typescript";

const RENDERER = /^(?:THREE\.)?Web(?:GL|GPU)Renderer$/;
const RENDERER_METHODS = new Set(["setSize", "setPixelRatio", "setClearColor", "setAnimationLoop", "render"]);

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
