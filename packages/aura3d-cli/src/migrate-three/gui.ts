import ts from "typescript";
import type { MigrateRow } from "./emit.js";
import { applyMigrationEdits } from "./syntax.js";

const SPEC = /^(?:three\/addons|three\/examples\/jsm)\/libs\/lil-gui\.module\.min\.js$/;
const NOTE = "Uses a native tuning overlay for sliders and choices; overlay layout and controls differ from lil-gui.";
const FOLDER_NOTE = "Uses the folder path as a label prefix; the native overlay has no collapsible groups.";

export function migrateTuneGui(source: string) {
  if (!source.includes("/libs/lil-gui.module.min.js")) return;
  const file = ts.createSourceFile("migration.ts", source, ts.ScriptTarget.Latest, true);
  const imports = file.statements.filter(ts.isImportDeclaration).filter((node) =>
    ts.isStringLiteral(node.moduleSpecifier) && SPEC.test(node.moduleSpecifier.text));
  const [statement] = imports;
  if (imports.length !== 1 || !statement || !ts.isStringLiteral(statement.moduleSpecifier)) return;
  const clause = statement.importClause;
  if (!clause || clause.isTypeOnly) return;
  let binding = clause.name;
  if (clause.namedBindings) {
    const named = clause.namedBindings;
    if (binding || !ts.isNamedImports(named) || named.elements.length !== 1) return;
    const [entry] = named.elements;
    if (!entry || entry.isTypeOnly || (entry.propertyName ?? entry.name).text !== "GUI") return;
    binding = entry.name;
  }
  if (!binding) return;
  const identifiers: ts.Identifier[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) identifiers.push(node);
    ts.forEachChild(node, visit);
  };
  visit(file);
  const uses = identifiers.filter((id) => id.text === binding.text && !ts.isImportSpecifier(id.parent) && id !== binding);
  if (uses.length !== 1) return;
  const [use] = uses;
  if (!use || !ts.isNewExpression(use.parent) || use.parent.expression !== use || use.parent.typeArguments ||
      (use.parent.arguments?.length ?? 0) > 1) return;
  const ctor = use.parent;
  const options = ctor.arguments?.[0];
  let panelWidth: number | undefined;
  let panelTitle: string | undefined;
  if (options) {
    if (!ts.isObjectLiteralExpression(options)) return;
    for (const prop of options.properties) {
      if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name)) return;
      if (prop.name.text === "width" && panelWidth === undefined && ts.isNumericLiteral(prop.initializer)) {
        panelWidth = Number(prop.initializer.text);
        if (!Number.isFinite(panelWidth) || panelWidth <= 0) return;
      } else if (prop.name.text === "title" && panelTitle === undefined && ts.isStringLiteral(prop.initializer)) {
        panelTitle = prop.initializer.text;
      } else return;
    }
  }
  const decl = ctor.parent;
  let panel: ts.Identifier;
  let declaration: ts.Statement;
  let uninitialized: ts.Identifier | undefined;
  if (ts.isVariableDeclaration(decl) && decl.initializer === ctor && ts.isIdentifier(decl.name)) {
    const list = decl.parent;
    if (!ts.isVariableDeclarationList(list) || list.declarations.length !== 1 || !(list.flags & ts.NodeFlags.Const) ||
        !ts.isVariableStatement(list.parent) || list.parent.modifiers?.length) return;
    panel = decl.name;
    declaration = list.parent;
  } else if (ts.isBinaryExpression(decl) && decl.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      decl.right === ctor && ts.isIdentifier(decl.left) && ts.isExpressionStatement(decl.parent)) {
    panel = decl.left;
    declaration = decl.parent;
    const definitions = file.statements.filter(ts.isVariableStatement).flatMap((st) =>
      st.declarationList.flags & ts.NodeFlags.Let && !st.modifiers?.length && st.getStart(file) < declaration.getStart(file) ?
        st.declarationList.declarations.filter((d) => ts.isIdentifier(d.name) && d.name.text === panel.text && !d.initializer && !d.type) : []);
    if (definitions.length !== 1) return;
    uninitialized = definitions[0]!.name as ts.Identifier;
  } else return;
  const scope = declaration.parent;
  if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) return;
  const numeric = (node: ts.Expression) =>
    ts.isNumericLiteral(node) ? Number(node.text) : ts.isPrefixUnaryExpression(node) &&
      node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand) ? -Number(node.operand.text) : NaN;
  const bound = (node: ts.Expression): number => {
    if (!ts.isIdentifier(node)) return numeric(node);
    const same = identifiers.filter((id) => id.text === node.text);
    const declarations = same.filter((id) => {
      const parent = id.parent;
      return (ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isBindingElement(parent) ||
        ts.isFunctionDeclaration(parent) || ts.isFunctionExpression(parent) || ts.isClassDeclaration(parent) ||
        ts.isClassExpression(parent) || ts.isEnumDeclaration(parent) || ts.isModuleDeclaration(parent) ||
        ts.isImportClause(parent) || ts.isNamespaceImport(parent) || ts.isImportSpecifier(parent)) && parent.name === id;
    });
    const definition = declarations[0]?.parent;
    if (declarations.length !== 1 || !definition || !ts.isVariableDeclaration(definition) ||
        !ts.isVariableDeclarationList(definition.parent) || !(definition.parent.flags & ts.NodeFlags.Const) ||
        !ts.isVariableStatement(definition.parent.parent) || definition.getStart(file) >= node.getStart(file) ||
        (definition.parent.parent.parent !== scope && definition.parent.parent.parent !== file) || !definition.initializer) return NaN;
    return numeric(definition.initializer);
  };
  const asCall = (node: ts.Node, method: string) => {
    if (!ts.isCallExpression(node) || node.questionDotToken || node.typeArguments) return;
    const access = node.expression;
    if (!ts.isPropertyAccessExpression(access) || access.questionDotToken || access.name.text !== method) return;
    return { receiver: access.expression, args: node.arguments };
  };
  const modelInitializer = (target: ts.Identifier): ts.Expression | undefined => {
    const declarations = identifiers.filter((id) => id.text === target.text &&
      ts.isVariableDeclaration(id.parent) && id.parent.name === id);
    const model = declarations[0]?.parent;
    if (declarations.length !== 1 || !model || !ts.isVariableDeclaration(model) ||
        !ts.isVariableDeclarationList(model.parent) || !(model.parent.flags & ts.NodeFlags.Const)) return;
    return model.initializer;
  };
  const objectInitializer = (target: ts.Identifier): ts.ObjectLiteralExpression | undefined => {
    const initial = modelInitializer(target);
    if (initial && ts.isObjectLiteralExpression(initial)) return initial;
  };
  const constructorProperties = (object: ts.NewExpression): Map<string, ts.Expression> | undefined => {
    if (!ts.isIdentifier(object.expression) || object.arguments?.length) return;
    const name = object.expression.text;
    const fn = scope.statements.filter(ts.isFunctionDeclaration).find((st) => st.name?.text === name);
    if (!fn?.body || fn.parameters.length || fn.modifiers?.length || fn.asteriskToken ||
        identifiers.some((id) => id.text === name && id !== fn.name &&
          !(ts.isNewExpression(id.parent) && id.parent.expression === id))) return;
    const properties = new Map<string, ts.Expression>();
    for (const st of fn.body.statements) {
      if (!ts.isExpressionStatement(st) || !ts.isBinaryExpression(st.expression)) return;
      const { left, operatorToken, right } = st.expression;
      if (!ts.isPropertyAccessExpression(left) || left.expression.kind !== ts.SyntaxKind.ThisKeyword ||
          !ts.isIdentifier(left.name) || left.name.text in Object.prototype ||
          operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
          !(ts.isStringLiteral(right) || Number.isFinite(numeric(right)) ||
            right.kind === ts.SyntaxKind.TrueKeyword || right.kind === ts.SyntaxKind.FalseKeyword)) return;
      properties.set(left.name.text, right);
    }
    return properties;
  };
  const propertyInitializer = (target: ts.Expression, key: string): ts.Expression | undefined => {
    const object = ts.isIdentifier(target) ? modelInitializer(target) :
      ts.isPropertyAccessExpression(target) && !target.questionDotToken && ts.isIdentifier(target.name) ?
        propertyInitializer(target.expression, target.name.text) : target;
    if (!object) return;
    let value: ts.Expression | undefined;
    if (ts.isObjectLiteralExpression(object)) {
      for (const prop of object.properties) {
        if (!ts.isPropertyAssignment(prop) || (!ts.isIdentifier(prop.name) && !ts.isStringLiteral(prop.name))) return;
        if (prop.name.text === key) value = prop.initializer;
      }
    } else if (ts.isNewExpression(object)) return constructorProperties(object)?.get(key);
    return value;
  };
  const stringChoices = (options: ts.Expression, initial: ts.Expression | undefined): string | undefined => {
    let array: ts.Expression | undefined = options;
    if (ts.isIdentifier(options)) {
      const uses = identifiers.filter((id) => id.text === options.text && id !== options);
      const definition = uses[0]?.parent;
      if (uses.length !== 1 || !definition || !ts.isVariableDeclaration(definition) || definition.name !== uses[0] ||
          !ts.isVariableDeclarationList(definition.parent) || !(definition.parent.flags & ts.NodeFlags.Const) ||
          !ts.isVariableStatement(definition.parent.parent) ||
          (definition.parent.parent.parent !== scope && definition.parent.parent.parent !== file) ||
          definition.getStart(file) >= options.getStart(file)) return;
      array = definition.initializer;
    }
    if (array && ts.isArrayLiteralExpression(array)) {
      if (!initial || !ts.isStringLiteral(initial) || !array.elements.every(ts.isStringLiteral)) return;
      const values = array.elements.filter(ts.isStringLiteral).map((option) => option.text);
      if (values.length < 2 || new Set(values).size !== values.length || !values.includes(initial.text)) return;
      return options.getText(file);
    }
    const keys = asCall(options, "keys");
    const input = keys?.args[0];
    if (!keys || !ts.isIdentifier(keys.receiver) || keys.receiver.text !== "Object" ||
        keys.args.length !== 1 || !input || !ts.isIdentifier(input) ||
        identifiers.some((id) => id.text === "Object" &&
          !(ts.isPropertyAccessExpression(id.parent) && id.parent.expression === id))) return;
    const object = objectInitializer(input);
    if (!object || !object.properties.every((prop) => ts.isPropertyAssignment(prop) &&
        (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) && prop.name.text !== "__proto__")) return;
    const names = new Set(object.properties.map((prop) => (prop.name as ts.Identifier | ts.StringLiteral).text));
    if (names.size < 2 || !initial) return;
    if (ts.isStringLiteral(initial)) return names.has(initial.text) ? options.getText(file) : undefined;
    if (!ts.isElementAccessExpression(initial) || initial.questionDotToken ||
        !ts.isNumericLiteral(initial.argumentExpression)) return;
    const initialKeys = asCall(initial.expression, "keys");
    const initialInput = initialKeys?.args[0];
    if (!initialKeys || !ts.isIdentifier(initialKeys.receiver) || initialKeys.receiver.text !== "Object" ||
        initialKeys.args.length !== 1 || !initialInput || !ts.isIdentifier(initialInput) || initialInput.text !== input.text) return;
    const index = Number(initial.argumentExpression.text);
    return Number.isInteger(index) && index >= 0 && index < names.size ? options.getText(file) : undefined;
  };
  const labeledChoices = (options: ts.Expression, initial: ts.Expression | undefined) => {
    if (!ts.isObjectLiteralExpression(options) || !initial || options.properties.length < 2) return;
    const labels: string[] = [];
    const values: (string | number)[] = [];
    for (const property of options.properties) {
      if (!ts.isPropertyAssignment(property) ||
          !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) ||
          property.name.text === "__proto__" || labels.includes(property.name.text)) return;
      const value = ts.isStringLiteral(property.initializer) ? property.initializer.text : numeric(property.initializer);
      if (typeof value === "number" && !Number.isFinite(value) || values.includes(value)) return;
      labels.push(property.name.text);
      values.push(value);
    }
    const initialValue = ts.isStringLiteral(initial) ? initial.text : numeric(initial);
    return values.includes(initialValue) ? { labels, values } : undefined;
  };
  const safeCallback = (node: ts.Expression): boolean => {
    if (ts.isIdentifier(node) || ts.isArrowFunction(node)) return true;
    if (!ts.isFunctionExpression(node) || node.asteriskToken) return false;
    const usesReceiver = (child: ts.Node): boolean => child.kind === ts.SyntaxKind.ThisKeyword ||
      ts.forEachChild(child, usesReceiver) === true;
    return !usesReceiver(node);
  };
  const names = new Set(identifiers.map((id) => id.text));
  const fresh = (base: string) => {
    let local = base;
    for (let i = 2; names.has(local); i++) local = `${base}${i}`;
    return local;
  };
  const factory = fresh("a3d_tuneOverlay");
  const change = fresh("a3d_tuneChange");
  const rows: MigrateRow[] = [];
  const record = (node: ts.Node, construct: string, note = NOTE) => rows.push({
    construct, line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, mapping: "approximate", note,
  });
  const keys = new Set<string>();
  const controls = new Set<string>();
  const receiverPath = (node: ts.Expression): string | undefined => {
    if (ts.isIdentifier(node)) return node.text;
    if (!ts.isPropertyAccessExpression(node) || node.questionDotToken || !ts.isIdentifier(node.name)) return;
    const parent = receiverPath(node.expression);
    if (parent !== undefined) return `${parent}.${node.name.text}`;
  };
  const handled = new Set<ts.Node>([panel]);
  if (uninitialized) handled.add(uninitialized);
  const schema: string[] = [];
  const handlers: string[] = [];
  const extras: string[] = [];
  const element = fresh("a3d_tuneElement");
  const edits: { node: ts.Node; replacement: string }[] = [];
  const folders = new Map<string, string>();
  const receiverName = (receiver: ts.Expression): string | undefined => ts.isIdentifier(receiver) &&
    (receiver.text === panel.text || folders.has(receiver.text)) ? receiver.text : undefined;
  let lastController: { node: ts.Node; replacement: string } | undefined;
  let visibility: "open" | "close" | undefined;
  for (const node of scope.statements.slice(scope.statements.indexOf(declaration) + 1)) {
    if (!edits.length && ts.isExpressionStatement(node) && ts.isBinaryExpression(node.expression)) {
      const { left, operatorToken, right } = node.expression;
      if (operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(left) &&
          !left.questionDotToken && ts.isIdentifier(left.expression) && left.expression.text === panel.text &&
          left.name.text === "width" && ts.isNumericLiteral(right)) {
        const width = Number(right.text);
        if (!Number.isFinite(width) || width <= 0) return;
        panelWidth = width;
        handled.add(left.expression);
        edits.push({ node, replacement: "" });
        record(node, "GUI.width");
        continue;
      }
    }
    const folderDeclaration = ts.isVariableStatement(node) && !node.modifiers?.length &&
      (node.declarationList.flags & ts.NodeFlags.Const) && node.declarationList.declarations.length === 1 ?
      node.declarationList.declarations[0] : undefined;
    const folderCall = folderDeclaration?.initializer && asCall(folderDeclaration.initializer, "addFolder");
    if (folderDeclaration && folderCall) {
      const parent = receiverName(folderCall.receiver);
      const folderLabel = folderCall.args[0];
      if (!parent || !ts.isIdentifier(folderDeclaration.name) || folderDeclaration.type || folderCall.args.length !== 1 ||
          !folderLabel || !ts.isStringLiteral(folderLabel) || !folderLabel.text || folderDeclaration.name.text === panel.text ||
          folders.has(folderDeclaration.name.text)) return;
      const prefix = folders.get(parent);
      folders.set(folderDeclaration.name.text, prefix ? `${prefix} / ${folderLabel.text}` : folderLabel.text);
      handled.add(folderCall.receiver);
      handled.add(folderDeclaration.name);
      edits.push({ node, replacement: "" });
      record(node, "GUI.addFolder", FOLDER_NOTE);
      continue;
    }
    if (!lastController && !folders.size && ts.isVariableStatement(node) && (node.declarationList.flags & ts.NodeFlags.Const)) continue;
    if (ts.isFunctionDeclaration(node)) continue;
    if (ts.isVariableStatement(node) && (node.declarationList.flags & ts.NodeFlags.Const) &&
        node.declarationList.declarations.every((d) => ts.isIdentifier(d.name) && d.initializer &&
          ((ts.isPropertyAccessExpression(d.initializer) && receiverPath(d.initializer)) ||
           (ts.isNewExpression(d.initializer) && constructorProperties(d.initializer))))) continue;
    if (!ts.isExpressionStatement(node)) break;
    const open = asCall(node.expression, "open");
    const visibilityCall = open ?? asCall(node.expression, "close");
    if (open && !open.args.length && ts.isIdentifier(open.receiver) && folders.has(open.receiver.text)) {
      handled.add(open.receiver);
      edits.push({ node, replacement: "" });
      record(node, "GUI.folder.open", FOLDER_NOTE);
      continue;
    }
    if (visibilityCall && !visibilityCall.args.length && ts.isIdentifier(visibilityCall.receiver) &&
        visibilityCall.receiver.text === panel.text) {
      handled.add(visibilityCall.receiver);
      visibility = open ? "open" : "close";
      break;
    }
    const onChange = asCall(node.expression, "onChange");
    let controller = onChange?.receiver ?? node.expression;
    const modifiers = new Map<string, ts.Expression>();
    for (;;) {
      const modifier = ["name", "min", "max", "step"].find((method) => asCall(controller, method));
      if (!modifier) break;
      const { receiver, args } = asCall(controller, modifier)!;
      if (args.length !== 1 || ts.isSpreadElement(args[0]!) || modifiers.has(modifier)) return;
      modifiers.set(modifier, args[0]!);
      controller = receiver;
    }
    const colorCall = asCall(controller, "addColor");
    const add = colorCall ?? asCall(controller, "add");
    const parent = add && receiverName(add.receiver);
    if (!add || !parent || ![2, 3, 4, 5].includes(add.args.length)) break;
    const [target, key, lower, upper, step] = add.args;
    const path = receiverPath(target!);
    if ((!path && !(colorCall && ts.isObjectLiteralExpression(target!))) || !ts.isStringLiteral(key!) ||
        key.text in Object.prototype) return;
    const controlKey = JSON.stringify([path ?? target!.getStart(file), key.text]);
    if (controls.has(controlKey)) return;
    const min = modifiers.get("min") ?? lower, max = modifiers.get("max") ?? upper;
    const stepValue = modifiers.get("step") ?? step;
    const hasSliderModifier = ["min", "max", "step"].some((modifier) => modifiers.has(modifier));
    if (hasSliderModifier && (add.args.length === 3 || !min || !max ||
        (lower && !Number.isFinite(bound(lower))) || (upper && !Number.isFinite(bound(upper))) ||
        (step && (!Number.isFinite(bound(step)) || bound(step) <= 0)))) return;
    const range = min && max ? [bound(min), bound(max)] : undefined;
    const initial = !range ? propertyInitializer(target!, key.text) : undefined;
    const choices = min && !max ? stringChoices(min, initial) : undefined;
    const labeled = min && !max ? labeledChoices(min, initial) : undefined;
    const colorString = colorCall && initial && ts.isStringLiteral(initial) && /^#[0-9a-f]{6}$/i.test(initial.text);
    const colorNumber = colorCall && initial && Number.isInteger(numeric(initial)) && numeric(initial) >= 0 && numeric(initial) <= 0xffffff;
    const action = !colorCall && !onChange && !min && initial &&
      (ts.isArrowFunction(initial) || ts.isFunctionExpression(initial));
    const increment = stepValue ? bound(stepValue) : range ? (range[1]! - range[0]!) / 1000 : 0;
    if (colorCall && (add.args.length !== 2 || hasSliderModifier || (!colorString && !colorNumber))) return;
    if (range ? !range.every(Number.isFinite) || range[0]! >= range[1]! || !Number.isFinite(increment) || increment <= 0 :
        min ? !choices && !labeled : !colorCall && !action &&
          initial?.kind !== ts.SyntaxKind.TrueKeyword && initial?.kind !== ts.SyntaxKind.FalseKeyword) return;
    const title = modifiers.get("name");
    if (title && !ts.isStringLiteral(title)) return;
    const callback = onChange?.args[0];
    if ((onChange && onChange.args.length !== 1) || (callback && !safeCallback(callback))) return;
    const index = keys.size;
    controls.add(controlKey);
    let schemaKey = key.text;
    for (let i = index; keys.has(schemaKey); i++) schemaKey = `a3d_control_${i}`;
    keys.add(schemaKey);
    const ref = fresh(`a3d_tuneModel_${index}`);
    const choiceRef = choices && fresh(`a3d_tuneChoices_${index}`);
    const labelsRef = labeled && fresh(`a3d_tuneLabels_${index}`);
    const valuesRef = labeled && fresh(`a3d_tuneValues_${index}`);
    const listener = callback && fresh(`a3d_tuneListener_${index}`);
    const label = JSON.stringify(key.text);
    const folder = folders.get(parent);
    const caption = title && ts.isStringLiteral(title) ? title.text : undefined;
    const display = folder ? `${folder} / ${caption ?? key.text}` : caption ?? (schemaKey !== key.text ? key.text : undefined);
    if (colorCall || action) {
      const doc = `${element}.ownerDocument`;
      const control = fresh("a3d_tuneControl");
      const initialRead = `${ref}[${label}]`;
      const name = JSON.stringify(display ?? key.text);
      if (colorCall) {
        const row = fresh("a3d_tuneColorRow");
        const initialColor = colorNumber ? `"#" + ${initialRead}.toString(16).padStart(6, "0")` : initialRead;
        const value = fresh("a3d_tuneColor");
        const colorValue = colorNumber ? `+("0x" + ${control}.value.slice(1))` : `${control}.value`;
        extras.push(`{ const ${row} = ${doc}.createElement("label"); ${row}.textContent = ${name}; ${row}.style.display = "block"; const ${control} = ${doc}.createElement("input"); ${control}.type = "color"; ${control}.value = ${initialColor}; ${control}.addEventListener("input", () => { const ${value} = ${colorValue}; ${initialRead} = ${value};${listener ? ` ${listener}(${value});` : ""} }); ${row}.append(${control}); ${element}.append(${row}); }`);
      } else {
        extras.push(`{ const ${control} = ${doc}.createElement("button"); ${control}.type = "button"; ${control}.textContent = ${name}; ${control}.addEventListener("click", () => { ${initialRead}(); }); ${element}.append(${control}); }`);
      }
      lastController = { node, replacement: `const ${ref} = ${target.getText(file)};${callback ? ` const ${listener} = ${callback.getText(file)};` : ""}` };
      edits.push(lastController);
      handled.add(add.receiver);
      record(node, colorCall ? "GUI.addColor" : "GUI.add action", "Mounts a browser-native control beside Aura tuning sliders; layout and reset behavior differ from lil-gui.");
      continue;
    }
    const boundRefs = new Map<ts.Expression, string>();
    for (const node of [lower, upper, step, ...[...modifiers.values()].reverse()]) {
      if (node && ts.isIdentifier(node) && !boundRefs.has(node)) {
        boundRefs.set(node, fresh(`a3d_tuneBound_${index}_${boundRefs.size}`));
      }
    }
    const boundDecls = range ? [...boundRefs].map(([node, name]) => ` const ${name} = ${node.getText(file)};`).join("") : "";
    const options = range ? `value: ${ref}[${label}], min: ${boundRefs.get(min!) ?? range[0]}, max: ${boundRefs.get(max!) ?? range[1]}, step: ${(stepValue && boundRefs.get(stepValue)) ?? increment}` :
      choices ? `value: ${ref}[${label}], options: ${choiceRef}` :
      labeled ? `value: ${labelsRef}[${valuesRef}.indexOf(${ref}[${label}])], options: ${labelsRef}` :
      `value: ${ref}[${label}] ? "On" : "Off", options: ["Off", "On"]`;
    const schemaLabel = JSON.stringify(schemaKey);
    schema.push(`[${schemaLabel}]: { ${options}${display !== undefined ? `, label: ${JSON.stringify(display)}` : ""} }`);
    const value = range || choices ? `${change}.value` : labeled ? `${valuesRef}[${labelsRef}.indexOf(${change}.value)]` :
      `${change}.value === "On"`;
    handlers.push(`case ${schemaLabel}: ${ref}[${label}] = ${value};${listener ? ` ${listener}(${value});` : ""} break;`);
    const choiceDecl = choices ? ` const ${choiceRef} = ${choices};` :
      labeled ? ` const ${labelsRef} = ${JSON.stringify(labeled.labels)}; const ${valuesRef} = ${JSON.stringify(labeled.values)};` : "";
    lastController = { node, replacement: `const ${ref} = ${target.getText(file)};${boundDecls}${choiceDecl}${callback ? ` const ${listener} = ${callback.getText(file)};` : ""}` };
    edits.push(lastController);
    handled.add(add.receiver);
    record(node, "GUI.add");
  }
  if (!lastController || identifiers.some((id) => (id.text === panel.text || folders.has(id.text)) && !handled.has(id) &&
      !(ts.isPropertyAssignment(id.parent) && id.parent.name === id) &&
      !(ts.isPropertyAccessExpression(id.parent) && id.parent.name === id))) return;
  if (visibility && (panelWidth !== undefined || panelTitle !== undefined)) return;
  const last = lastController;
  const toggle = visibility === "close" ? ', toggleKey: "Backquote", hideHint: false' : ", toggleKey: false";
  const onChange = handlers.length ? `, onChange: (${change}) => { switch (${change}.key) { ${handlers.join(" ")} } }` : "";
  last.replacement += ` ${uninitialized ? "" : "const "}${panel.text} = ${factory}({ id: ${JSON.stringify(panel.text)}, schema: { ${schema.join(", ")} }${onChange}${toggle}, autoOpenParam: false, storage: null, eventTarget: null });${visibility ? "" : ` ${panel.text}.open();`}`;
  if (extras.length && visibility) last.replacement += ` ${panel.text}.open();`;
  if (panelWidth !== undefined || panelTitle !== undefined || extras.length) {
    last.replacement += ` const ${element} = ${panel.text}.element; if (${element}) {`;
    if (panelWidth !== undefined) last.replacement += ` ${element}.style.width = ${JSON.stringify(`${panelWidth}px`)};`;
    if (panelTitle !== undefined) last.replacement += ` ${element}.title = ${JSON.stringify(panelTitle)}; ${element}.setAttribute("aria-label", ${JSON.stringify(panelTitle)});`;
    last.replacement += ` ${extras.join(" ")} }`;
  }
  edits.push({ node: declaration, replacement: "" });
  edits.push({ node: statement, replacement: `import { createAuraTuneOverlay as ${factory} } from "@aura3d/engine/devtools";` });
  record(statement, `import "${statement.moduleSpecifier.text}"`);
  record(ctor, "GUI");
  return { source: applyMigrationEdits(file, edits), rows };
}
