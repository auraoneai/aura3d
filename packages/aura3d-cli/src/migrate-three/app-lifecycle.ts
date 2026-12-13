import ts from "typescript";
import type { MigrateRow } from "./emit.js";
import { applyMigrationEdits } from "./syntax.js";

export function migrateAppLifecycle(source: string) {
  if (!source.includes("THREE.WebGLRenderer") || !source.includes("THREE.Mesh")) return;
  const file = ts.createSourceFile("migration.ts", source, ts.ScriptTarget.Latest, true);
  const nodes: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    nodes.push(node);
    ts.forEachChild(node, visit);
  };
  visit(file);
  const identifiers = nodes.filter(ts.isIdentifier);
  const text = (node: ts.Node) => node.getText(file);
  const edits: { node: ts.Node; replacement: string }[] = [];
  const rows: MigrateRow[] = [];
  const add = (node: ts.Node, replacement: string, construct?: string, note?: string) => {
    edits.push({ node, replacement });
    if (construct) rows.push({
      construct, line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
      mapping: "approximate", note: note ?? "Uses the native app, scene and runtime node lifecycle.",
    });
  };
  const root = file.statements.find((node) => ts.isImportDeclaration(node) &&
    ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text === "three" &&
    node.importClause && !node.importClause.isTypeOnly && node.importClause.namedBindings &&
    ts.isNamespaceImport(node.importClause.namedBindings) && node.importClause.namedBindings.name.text === "THREE");
  if (!root || identifiers.some((id) => ["THREE", "window", "document", "queueMicrotask"].includes(id.text) &&
      !(ts.isPropertyAccessExpression(id.parent) && id.parent.expression === id) &&
      !(id.text === "THREE" && ts.isNamespaceImport(id.parent)) &&
      !(id.text === "window" && ts.isCallExpression(id.parent) && id.parent.arguments.includes(id)))) return;
  const path = (node: ts.Node): string => ts.isIdentifier(node) ? node.text :
    ts.isPropertyAccessExpression(node) && !node.questionDotToken ? `${path(node.expression)}.${node.name.text}` : "";
  const call = (node: ts.Expression, name: string, count: number): ts.CallExpression | undefined =>
    ts.isCallExpression(node) && !node.questionDotToken && !node.typeArguments &&
    path(node.expression) === name && node.arguments.length === count && !node.arguments.some(ts.isSpreadElement) ? node : undefined;
  const ctor = (node: ts.Expression, name: string, count: number): ts.NewExpression | undefined =>
    ts.isNewExpression(node) && !node.typeArguments && path(node.expression) === `THREE.${name}` &&
    (node.arguments?.length ?? 0) === count && !node.arguments?.some(ts.isSpreadElement) ? node : undefined;
  const expr = (s: ts.Statement | undefined) => s && ts.isExpressionStatement(s) ? s.expression : undefined;
  const assignment = (s: ts.Statement | undefined, operator = ts.SyntaxKind.EqualsToken) => {
    const e = expr(s);
    return e && ts.isBinaryExpression(e) && e.operatorToken.kind === operator ? e : undefined;
  };
  const local = (st: ts.Statement | undefined) => {
    if (!st || !ts.isVariableStatement(st) || st.modifiers?.length || !(st.declarationList.flags & ts.NodeFlags.Const) ||
        st.declarationList.declarations.length !== 1) return;
    const [d] = st.declarationList.declarations;
    return d && ts.isIdentifier(d.name) && !d.type && d.initializer ? { left: d.name, right: d.initializer } : undefined;
  };
  const number = (n: ts.Expression): boolean => ts.isNumericLiteral(n) ||
    ts.isPrefixUnaryExpression(n) && n.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(n.operand);
  const simple = (n: ts.Expression) => ts.isIdentifier(n) && n.text !== "undefined";
  const fn = (name: string) => {
    const found = file.statements.filter((s): s is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(s) && s.name?.text === name);
    const f = found[0];
    return found.length === 1 && f?.body && !f.parameters.length && !f.modifiers?.length && !f.asteriskToken ? f : undefined;
  };

  const setups = file.statements.filter((s): s is ts.FunctionDeclaration =>
    ts.isFunctionDeclaration(s) && !!s.name && !!s.body && s.body.statements.some((statement) => {
      const a = assignment(statement);
      return a && ctor(a.right, "WebGLRenderer", 1);
    }));
  const setup = setups[0];
  if (setups.length !== 1 || !setup?.name || fn(setup.name.text) !== setup ||
      identifiers.filter((id) => id.text === setup.name!.text).length !== 2) return;
  const setupCall = file.statements.find((st) => {
    const e = expr(st);
    return e && call(e, setup.name!.text, 0);
  });
  if (!setupCall) return;
  const statsImport = file.statements.find((node): node is ts.ImportDeclaration => ts.isImportDeclaration(node) &&
    ts.isStringLiteral(node.moduleSpecifier) && /^(?:three\/addons|three\/examples\/jsm)\/libs\/stats\.module\.js$/.test(node.moduleSpecifier.text));
  const statsFactory = statsImport?.importClause?.name;
  const statsInit = statsFactory && setup.body!.statements.find((st) => {
    const a = assignment(st);
    return a && simple(a.left) && ts.isNewExpression(a.right) && a.right.expression.getText(file) === statsFactory.text &&
      !a.right.arguments?.length && !a.right.typeArguments;
  });
  const statsAssignment = statsInit && assignment(statsInit);
  const statsName = statsAssignment && path(statsAssignment.left);
  const statsAppend = statsName && setup.body!.statements[setup.body!.statements.indexOf(statsInit!) + 1];
  const statsAppendExpr = statsAppend && expr(statsAppend);
  const statsDom = statsAppendExpr && call(statsAppendExpr, "document.body.appendChild", 1)?.arguments[0];
  const stats = statsImport && statsFactory && statsInit && statsAssignment && statsName && statsAppend &&
    statsDom && path(statsDom) === `${statsName}.dom` &&
    !statsImport.importClause?.isTypeOnly && !statsImport.importClause?.namedBindings &&
    identifiers.filter((id) => id.text === statsFactory.text).length === 2 ?
    { import: statsImport, init: statsInit, append: statsAppend, name: statsName } : undefined;
  const body = setup.body!.statements.filter((st) => st !== stats?.init && st !== stats?.append);
  const textureDecl = local(body[3]);
  const textureSpace = assignment(body[4]);
  const loader = textureDecl && ts.isCallExpression(textureDecl.right) && !textureDecl.right.questionDotToken &&
    !textureDecl.right.typeArguments && ts.isPropertyAccessExpression(textureDecl.right.expression) &&
    !textureDecl.right.expression.questionDotToken && textureDecl.right.expression.name.text === "load" &&
    ctor(textureDecl.right.expression.expression, "TextureLoader", 0) ? textureDecl.right : undefined;
  const url = loader?.arguments[0];
  const image = loader && loader.arguments.length === 1 && url && ts.isStringLiteral(url) && textureDecl &&
    textureSpace && path(textureSpace.left) === `${textureDecl.left.text}.colorSpace` &&
    path(textureSpace.right) === "THREE.SRGBColorSpace" &&
    identifiers.filter((id) => id.text === textureDecl.left.text).length === 3 ?
    { decl: body[3]!, space: body[4]!, url, name: textureDecl.left.text } : undefined;
  if (image) {
    if (!file.statements.slice(file.statements.indexOf(setupCall) + 1).every(ts.isFunctionDeclaration)) return;
    body.splice(3, 2);
  }
  const geometryDecl = local(body[3]);
  const geometryLocal = geometryDecl && (ctor(geometryDecl.right, "BoxGeometry", 3) ?? ctor(geometryDecl.right, "BoxGeometry", 0)) ?
    { node: body[3]!, ...geometryDecl } : undefined;
  if (geometryLocal) {
    if (identifiers.filter((id) => id.text === geometryLocal.left.text).length !== 2) return;
    body.splice(3, 1);
  }
  if (body.length !== 12) return;
  const [cam, eye, world, mat, mesh, attach, renderer, ratio, size, loop, insert, resize] = body;
  const [c, p, s, b, r] = [cam, eye, world, mesh, renderer].map((node) => assignment(node));
  const materialLocal = local(mat);
  const m = materialLocal ?? assignment(mat);
  if (!c || !p || !s || !m || !b || !r || ![c, s, m, b, r].every((a) => simple(a.left))) return;
  const [camera, scene, material, meshName, render] = [c, s, m, b, r].map((a) => path(a.left));
  const perspective = ctor(c.right, "PerspectiveCamera", 4);
  const aspect = perspective?.arguments?.[1];
  if (!perspective || !aspect || !ts.isBinaryExpression(aspect) || aspect.operatorToken.kind !== ts.SyntaxKind.SlashToken ||
      path(aspect.left) !== "window.innerWidth" || path(aspect.right) !== "window.innerHeight" ||
      !perspective.arguments!.every((arg, i) => i === 1 || number(arg)) || !number(p.right) ||
      path(p.left) !== `${camera}.position.z` || !ctor(s.right, "Scene", 0)) return;
  const basic = ctor(m.right, "MeshBasicMaterial", 0) ?? ctor(m.right, "MeshBasicMaterial", 1);
  const opts = basic?.arguments?.[0];
  if (!basic || image && !opts || opts && (!ts.isObjectLiteralExpression(opts) || opts.properties.length !== 1 ||
      !opts.properties.every((prop) => ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) &&
        (image ? prop.name.text === "map" && path(prop.initializer) === image.name :
          prop.name.text === "color" && (ts.isNumericLiteral(prop.initializer) || ts.isStringLiteral(prop.initializer)))))) return;
  const meshCtor = ctor(b.right, "Mesh", 2);
  const inputGeometry = meshCtor?.arguments?.[0];
  if (geometryLocal && (!inputGeometry || path(inputGeometry) !== geometryLocal.left.text)) return;
  const geometry = geometryLocal?.right ?? inputGeometry;
  const geometryArgs = geometry && (ctor(geometry, "BoxGeometry", 3) ?? ctor(geometry, "BoxGeometry", 0))?.arguments;
  const attachExpr = expr(attach);
  const attachCall = attachExpr && call(attachExpr, `${scene}.add`, 1);
  if (!geometryArgs?.every(number) || path(meshCtor!.arguments![1]!) !== material ||
      !attachCall || path(attachCall.arguments[0]!) !== meshName) return;
  const rendererOptions = ctor(r.right, "WebGLRenderer", 1)?.arguments?.[0];
  if (!rendererOptions || !ts.isObjectLiteralExpression(rendererOptions) || rendererOptions.properties.length !== 1 ||
      !rendererOptions.properties.every((prop) => ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) &&
        prop.name.text === "antialias" && prop.initializer.kind === ts.SyntaxKind.TrueKeyword)) return;
  const ratioExpr = expr(ratio), sizeExpr = expr(size), loopExpr = expr(loop), insertExpr = expr(insert), resizeExpr = expr(resize);
  const pixel = ratioExpr && call(ratioExpr, `${render}.setPixelRatio`, 1);
  const viewport = sizeExpr && call(sizeExpr, `${render}.setSize`, 2);
  const animate = loopExpr && call(loopExpr, `${render}.setAnimationLoop`, 1)?.arguments[0];
  const dom = insertExpr && call(insertExpr, "document.body.appendChild", 1)?.arguments[0];
  const resizeCall = resizeExpr && call(resizeExpr, "window.addEventListener", 2);
  const [event, listener] = resizeCall?.arguments ?? [];
  if (!pixel || path(pixel.arguments[0]!) !== "window.devicePixelRatio" ||
      !viewport || path(viewport.arguments[0]!) !== "window.innerWidth" || path(viewport.arguments[1]!) !== "window.innerHeight" ||
      !animate || !ts.isIdentifier(animate) || !dom || path(dom) !== `${render}.domElement` ||
      !event || !ts.isStringLiteral(event) || event.text !== "resize" || !listener || !ts.isIdentifier(listener)) return;
  const onResize = fn(listener.text);
  const onFrame = fn(animate.text);
  if (!onResize?.body || !onFrame?.body || onResize.body.statements.length !== 3 ||
      identifiers.filter((id) => id.text === listener.text).length !== 2 ||
      identifiers.filter((id) => id.text === animate.text).length !== 2) return;
  const [resizeAspect, projection, resizeRenderer] = onResize.body.statements;
  const aspectWrite = assignment(resizeAspect);
  const project = expr(projection), resizeTo = expr(resizeRenderer);
  if (!aspectWrite || path(aspectWrite.left) !== `${camera}.aspect` ||
      !ts.isBinaryExpression(aspectWrite.right) || aspectWrite.right.operatorToken.kind !== ts.SyntaxKind.SlashToken ||
      path(aspectWrite.right.left) !== "window.innerWidth" || path(aspectWrite.right.right) !== "window.innerHeight" ||
      !project || !call(project, `${camera}.updateProjectionMatrix`, 0) || !resizeTo ||
      !ts.isCallExpression(resizeTo) || path(resizeTo.expression) !== `${render}.setSize` || resizeTo.arguments.length !== 2 ||
      path(resizeTo.arguments[0]!) !== "window.innerWidth" || path(resizeTo.arguments[1]!) !== "window.innerHeight") return;
  const statements = [...onFrame.body.statements];
  const statsFrames: ts.Statement[] = [];
  if (stats) {
    const hasStatsCall = (st: ts.Statement | undefined, method: string) => {
      const e = expr(st);
      return e && call(e, `${stats.name}.${method}`, 0);
    };
    if (hasStatsCall(statements.at(-1), "update")) statsFrames.push(statements.pop()!);
    else if (hasStatsCall(statements.at(-1), "end") && hasStatsCall(statements.at(-3), "begin")) {
      statsFrames.push(statements.pop()!, ...statements.splice(statements.length - 2, 1));
    } else return;
  }
  const renderStatement = statements.at(-1);
  const draw = expr(renderStatement);
  const frameRender = draw && call(draw, `${render}.render`, 2);
  if (!frameRender || path(frameRender.arguments[0]!) !== scene || path(frameRender.arguments[1]!) !== camera) return;
  const rotations = statements.slice(0, -1).map((st) => assignment(st, ts.SyntaxKind.PlusEqualsToken));
  const axes = ["x", "y", "z"];
  if (rotations.some((a) => !a || !number(a.right) || !axes.some((axis) => path(a.left) === `${meshName}.rotation.${axis}`))) return;

  const tracked = [camera, scene, material, meshName, render];
  const used = new Set(tracked);
  if (used.size !== tracked.length) return;
  const decls = file.statements.filter(ts.isVariableStatement).flatMap((st) =>
    st.declarationList.flags & ts.NodeFlags.Let ? [...st.declarationList.declarations] : []);
  if (!tracked.every((name) => materialLocal && name === material ?
    identifiers.filter((id) => id.text === name).length === 2 :
    decls.filter((d) => ts.isIdentifier(d.name) && d.name.text === name && !d.initializer && !d.type).length === 1)) return;
  const statsDecls = stats ? decls.filter((d) => ts.isIdentifier(d.name) && d.name.text === stats.name &&
    !d.initializer && !d.type && ts.isVariableDeclarationList(d.parent) && d.parent.declarations.length === 1) : [];
  const statsDecl = statsDecls[0];
  if (stats && (statsDecls.length !== 1 ||
      identifiers.filter((id) => id.text === stats.name).length !== statsFrames.length + 3)) return;
  const occupied = new Set(identifiers.map((id) => id.text));
  const fresh = (base: string) => {
    let name = `a3d_${base}`;
    for (let i = 2; occupied.has(name); i++) name = `a3d_${base}${i}`;
    occupied.add(name);
    return name;
  };
  const boot = fresh("createApp"), cameraApi = fresh("camera"), materialApi = fresh("material");
  const primitiveApi = fresh("primitives"), sceneApi = fresh("scene"), host = fresh("host");
  const tex = fresh("liveMap"), textureApi = fresh("texture"), angles = fresh("rotation"), pixelName = fresh("pixelRatio");
  const outside = identifiers.filter((id) => used.has(id.text) &&
    !decls.some((d) => d.name === id) &&
    ![setup.body, onResize.body, onFrame.body].some((block) => block && block.pos <= id.pos && id.end <= block.end));
  const mapWrites = nodes.filter(ts.isExpressionStatement).map((st) => assignment(st)).filter((a) =>
    a && path(a.left) === `${material}.map` && ctor(a.right, "CanvasTexture", 1));
  if (mapWrites.length > 1 || outside.some((id) => {
    if (id.text !== material || !mapWrites.length || !ts.isPropertyAccessExpression(id.parent) || id.parent.expression !== id) return true;
    const parent = id.parent;
    return parent !== mapWrites[0]!.left && (parent.name.text !== "map" ||
      !ts.isPropertyAccessExpression(parent.parent) || path(parent.parent) !== `${material}.map.needsUpdate`);
  })) return;
  const write = mapWrites[0];
  if (image && write) return;
  if (write && !outside.some((id) => id.parent === write.left)) return;
  if (write) {
    const block = write.parent?.parent;
    const initCall = file.statements.findIndex((st) => { const e = expr(st); return e && call(e, setup.name!.text, 0); });
    if (!block || !ts.isBlock(block) || !ts.isFunctionDeclaration(block.parent) || !block.parent.name) return;
    const setupTexture = block.parent.name.text;
    if (fn(setupTexture) !== block.parent ||
        identifiers.filter((id) => id.text === setupTexture).length !== 2 ||
        !file.statements.slice(initCall + 1).some((st) => {
          const e = expr(st);
          return e && call(e, setupTexture, 0);
        })) return;
  }
  const dimensions = geometryArgs.length ? `{ size: [${geometryArgs.map(text).join(", ")}] }` : "";
  const colorValue = !image ? (opts as ts.ObjectLiteralExpression | undefined)?.properties[0] as ts.PropertyAssignment | undefined : undefined;
  const color = colorValue && (ts.isNumericLiteral(colorValue.initializer) ?
    JSON.stringify(`#${Number(colorValue.initializer.text).toString(16).padStart(6, "0")}`) : text(colorValue.initializer));
  if (colorValue && ts.isNumericLiteral(colorValue.initializer) && (!Number.isInteger(Number(colorValue.initializer.text)) ||
      Number(colorValue.initializer.text) > 0xffffff)) return;
  const matOpts = [color ? `color: ${color}` : "", write || image ? `map: ${image?.name ?? tex}` : ""].filter(Boolean).join(", ");
  const imports = `import { createAuraApp as ${boot}, camera as ${cameraApi}, material as ${materialApi}, primitives as ${primitiveApi}, scene as ${sceneApi}${write || image ? `, texture as ${textureApi}` : ""} } from "@aura3d/engine";`;
  add(root, `${text(root)}\n${imports} const ${angles} = [0, 0, 0];${write ? ` let ${tex};` : ""}`);
  const [fov, , near, far] = perspective.arguments!.map(text);
  add(cam!, `${camera} = ${cameraApi}.perspective({ fov: ${fov}, near: ${near}, far: ${far}, position: [0, 0, ${text(p.right)}], target: [0, 0, 0] });`, "PerspectiveCamera");
  add(eye!, "");
  add(world!, `${scene} = ${sceneApi}().camera(${camera});`, "Scene");
  add(mat!, "", "MeshBasicMaterial");
  add(mesh!, "", "Mesh");
  add(attach!, "", "BoxGeometry");
  if (geometryLocal) add(geometryLocal.node, "");
  add(renderer!, `const ${host} = document.createElement("div"); ${host}.style.cssText = "position:fixed;inset:0";`, "WebGLRenderer");
  add(ratio!, `const ${pixelName} = window.devicePixelRatio;`, "renderer.setPixelRatio");
  add(size!, "", "renderer.setSize");
  add(loop!, "", "renderer.setAnimationLoop");
  const diagnostics = stats ? ", diagnostics: { overlay: true }" : "";
  const mount = `${materialLocal ? "const " : ""}${material} = ${materialApi}.basic({ ${matOpts} }); ${scene}.add(${primitiveApi}.box(${dimensions}).material(${material}).runtime({ id: ${JSON.stringify(meshName)} })); ${render} = ${boot}(${host}, { scene: ${scene}, pixelRatio: ${pixelName}, resize: true${diagnostics} }); ${meshName} = ${render}.nodes.require(${JSON.stringify(meshName)}); ${render}.onFrame(${animate.text});`;
  add(insert!, `document.body.appendChild(${host}); ${write ? `queueMicrotask(() => { ${mount} });` : mount}`);
  add(resize!, "");
  add(onResize, "");
  for (const [i, rotate] of rotations.entries()) {
    const axis = axes.indexOf(path(rotate!.left).split(".").at(-1)!);
    add(statements[i]!, `${angles}[${axis}] += ${text(rotate!.right)};`);
  }
  add(renderStatement!, rotations.length ? `${meshName}.setRotation(${angles}[0], ${angles}[1], ${angles}[2]);` : "", "renderer.render");
  if (write) {
    const canvas = (write.right as ts.NewExpression).arguments![0]!;
    add(write, `${tex} = ${textureApi}.canvas({ canvas: ${text(canvas)}, colorSpace: "linear" })`, "CanvasTexture");
    for (const id of outside) if (id.parent !== write.left) add(id.parent, tex);
  }
  if (image) {
    const fnToken = setup.getChildren(file).find((node) => node.kind === ts.SyntaxKind.FunctionKeyword);
    if (!fnToken) return;
    add(fnToken, "async function");
    add(setupCall, `await ${text(setupCall)}`);
    add(image.decl, `const ${image.name} = await ${textureApi}.load(${text(image.url)}, { colorSpace: "srgb" });`,
      "TextureLoader", "Waits for a decoded sRGB texture before mounting rather than updating a placeholder.");
    add(image.space, "");
  }
  if (stats && statsDecl) {
    const note = "Uses the app's native diagnostics overlay and frame metrics; Stats.js panels and manual timings differ.";
    add(stats.import, "", `import ${text(stats.import.moduleSpecifier)}`, note);
    add(statsDecl.parent.parent, "");
    add(stats.init, "", "Stats", note);
    add(stats.append, "", "stats.dom", note);
    for (const frame of statsFrames) {
      const metric = path((expr(frame) as ts.CallExpression).expression).split(".").at(-1);
      add(frame, "", `stats.${metric}`, note);
    }
  }
  return { source: applyMigrationEdits(file, edits), rows };
}
