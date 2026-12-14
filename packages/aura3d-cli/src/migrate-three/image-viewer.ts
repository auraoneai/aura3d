import ts from "typescript";
import type { MigrateRow } from "./emit.js";
import { applyMigrationEdits } from "./syntax.js";

const LOADER = /^(?:three\/addons|three\/examples\/jsm)\/loaders\/(HDRLoader|RGBELoader|EXRLoader)\.js$/;
const template = (text: string) => ts.createSourceFile("pattern.ts", text, ts.ScriptTarget.Latest, true).statements;
const setupPattern = template(`
  $renderer = new THREE.WebGLRenderer();
  $renderer.setPixelRatio(window.devicePixelRatio);
  $renderer.setSize(window.innerWidth, window.innerHeight);
  document.body.appendChild($renderer.domElement);
  $renderer.toneMapping = THREE.ReinhardToneMapping;
  $renderer.toneMappingExposure = $model.$exposure;
  $scene = new THREE.Scene();
  const $aspect = window.innerWidth / window.innerHeight;
  $camera = new THREE.OrthographicCamera(-$aspect, $aspect, $top, -$top, $near, $far);
  new $loader().load($url, function ($map, $data) {
    const $surface = new THREE.MeshBasicMaterial({ map: $map });
    const $plane = new THREE.PlaneGeometry($height * $data.width / $data.height, $height);
    const $mesh = new THREE.Mesh($plane, $surface);
    $scene.add($mesh);
    $render();
  });
`);
const resizePattern = template(`
  const $aspect = window.innerWidth / window.innerHeight;
  const $frustum = $camera.top - $camera.bottom;
  $camera.left = -$frustum * $aspect / 2;
  $camera.right = $frustum * $aspect / 2;
  $camera.updateProjectionMatrix();
  $renderer.setSize(window.innerWidth, window.innerHeight);
  $render();
`);
const resizeCall = template('window.addEventListener("resize", $resize);')[0]!;
const setupCall = template("$setup();")[0]!;
const renderPattern = template(`
  $renderer.toneMappingExposure = $model.$exposure;
  $renderer.render($scene, $camera);
`);

function match(node: ts.Node, pattern: ts.Node, bindings: Map<string, string>): boolean {
  if (ts.isIdentifier(pattern) && pattern.text.startsWith("$")) {
    if (["$top", "$near", "$far", "$height"].includes(pattern.text) ?
      !ts.isNumericLiteral(node) : pattern.text === "$url" ? !ts.isStringLiteral(node) : !ts.isIdentifier(node)) return false;
    const value = (node as ts.Identifier | ts.NumericLiteral | ts.StringLiteral).text;
    if (bindings.has(pattern.text)) return bindings.get(pattern.text) === value;
    bindings.set(pattern.text, value);
    return true;
  }
  if (node.kind !== pattern.kind) return false;
  if (ts.isStringLiteral(node) && ts.isStringLiteral(pattern)) return node.text === pattern.text;
  const actual = node.getChildren(), expected = pattern.getChildren();
  return expected.length ? expected.length === actual.length && expected.every((child, i) => match(actual[i]!, child, bindings)) :
    !actual.length && node.getText() === pattern.getText();
}

export function migrateImageViewer(source: string) {
  if (!source.includes("ReinhardToneMapping") || !source.includes("THREE.OrthographicCamera")) return;
  const file = ts.createSourceFile("migration.ts", source, ts.ScriptTarget.Latest, true);
  const loaders = file.statements.filter((s): s is ts.ImportDeclaration =>
    ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && LOADER.test(s.moduleSpecifier.text));
  const loader = loaders[0];
  const imported = loader?.importClause?.namedBindings;
  if (loaders.length !== 1 || !loader || loader.importClause?.name || loader.importClause?.isTypeOnly ||
      !imported || !ts.isNamedImports(imported) || imported.elements.length !== 1) return;
  const [entry] = imported.elements;
  const type = LOADER.exec((loader.moduleSpecifier as ts.StringLiteral).text)?.[1];
  if (!entry || entry.isTypeOnly || (entry.propertyName ?? entry.name).text !== type) return;
  const functions = file.statements.filter((s): s is ts.FunctionDeclaration =>
    ts.isFunctionDeclaration(s) && !!s.body && !!s.name && !s.parameters.length && !s.modifiers?.length && !s.asteriskToken);
  const identifiers: ts.Identifier[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) identifiers.push(node);
    ts.forEachChild(node, visit);
  };
  visit(file);
  for (const setup of functions) {
    const statements = setup.body!.statements;
    if (statements.length <= setupPattern.length) continue;
    if (identifiers.filter((id) => id.text === setup.name!.text).length !== 2 ||
        !file.statements.some((st) => match(st, setupCall, new Map([["$setup", setup.name!.text]])))) continue;
    const ids = new Map([["$loader", entry.name.text]]);
    if (!setupPattern.every((p, i) => match(statements[i]!, p, ids)) ||
        !match(statements.at(-1)!, resizeCall, ids)) continue;
    const get = (key: string) => ids.get(`$${key}`)!;
    const url = get("url"), height = +get("height"), top = +get("top"), near = +get("near"), far = +get("far");
    if (!(type === "EXRLoader" ? /\.exr(?:[?#]|$)/i : /\.hdr(?:[?#]|$)/i).test(url) ||
        ![height, top, near, far].every(Number.isFinite) || height <= 0 || top <= 0 || near >= far) continue;
    const resize = functions.find((f) => f.name?.text === get("resize"));
    const render = functions.find((f) => f.name?.text === get("render"));
    if (!resize || !render || resize === setup || render === setup || resize === render) continue;
    const resizeIds = new Map([...ids].filter(([name]) => name !== "$aspect"));
    if (resize.body!.statements.length !== resizePattern.length ||
        !resizePattern.every((p, i) => match(resize.body!.statements[i]!, p, resizeIds)) ||
        render.body!.statements.length !== renderPattern.length ||
        !renderPattern.every((p, i) => match(render.body!.statements[i]!, p, ids))) continue;
    const runtimeNames = [get("renderer"), get("scene"), get("camera")];
    const locals = [get("aspect"), get("map"), get("data"), get("surface"), get("plane"), get("mesh")];
    if (new Set([...runtimeNames, ...locals, get("model"), get("loader"), get("render"), "THREE", "window", "document"]).size !== 15) continue;
    const declarations = file.statements.filter(ts.isVariableStatement).flatMap((s) =>
      s.declarationList.flags & ts.NodeFlags.Let ? [...s.declarationList.declarations] : []);
    if (new Set(runtimeNames).size !== 3 || !runtimeNames.every((name) =>
      declarations.filter((d) => ts.isIdentifier(d.name) && d.name.text === name && !d.initializer).length === 1)) continue;
    const stWithin = [loader, resize, render, ...statements.slice(0, setupPattern.length), statements.at(-1)!];
    const allowed = (id: ts.Identifier) => stWithin.some((st) => id.pos >= st.pos && id.end <= st.end);
    const three = file.statements.find((s): s is ts.ImportDeclaration => ts.isImportDeclaration(s) &&
      ts.isStringLiteral(s.moduleSpecifier) && s.moduleSpecifier.text === "three" && !!s.importClause?.namedBindings &&
      ts.isNamespaceImport(s.importClause.namedBindings) && s.importClause.namedBindings.name.text === "THREE" &&
      !s.importClause.name && !s.importClause.isTypeOnly);
    if (!three || identifiers.some((id) => {
      if (runtimeNames.includes(id.text)) return !declarations.some((d) => d.name === id) && !allowed(id);
      if (id.text === get("loader") || id.text === get("resize")) return !allowed(id);
      if (id.text === "THREE") return !(id.pos >= three.pos && id.end <= three.end) && !allowed(id);
      if (id.text === "window" || id.text === "document") return !ts.isPropertyAccessExpression(id.parent) || id.parent.expression !== id;
      return false;
    })) continue;
    const occupied = new Set(identifiers.map((id) => id.text));
    const fresh = (base: string) => {
      let name = `a3d_${base}`;
      for (let i = 2; occupied.has(name); i++) name = `a3d_${base}${i}`;
      occupied.add(name);
      return name;
    };
    const app = fresh("createApp"), camera = fresh("camera"), scene = fresh("scene"), texture = fresh("texture"),
      geometry = fresh("geometry"), material = fresh("material"), host = fresh("host"), pixel = fresh("pixelRatio"),
      handle = fresh("image"), halfWidth = fresh("halfWidth"), halfHeight = fresh("halfHeight");
    const sourceCamera = get("camera"), sourceScene = get("scene"), renderer = get("renderer");
    const exposure = `${get("model")}.${get("exposure")}`;
    const rows: MigrateRow[] = [];
    const edits: { node: ts.Node; replacement: string }[] = [];
    const edit = (node: ts.Node, replacement: string, ...constructs: string[]) => {
      edits.push({ node, replacement });
      for (const construct of constructs) rows.push({
        construct, mapping: "approximate", line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
        note: "Uses the native orthographic image viewer, responsive mount, and output exposure controls.",
      });
    };
    edit(three, "");
    edit(loader, `import { createAuraApp as ${app}, camera as ${camera}, scene as ${scene}, texture as ${texture}, geometry as ${geometry}, material as ${material} } from "@aura3d/engine";`,
      `import "${(loader.moduleSpecifier as ts.StringLiteral).text}"`);
    edit(statements[0]!, `const ${host} = document.createElement("div"); ${host}.style.cssText = "position:fixed;inset:0";`, "WebGLRenderer");
    edit(statements[1]!, `const ${pixel} = window.devicePixelRatio;`, "renderer.setPixelRatio");
    edit(statements[2]!, "", "renderer.setSize");
    edit(statements[3]!, `document.body.appendChild(${host});`);
    edit(statements[4]!, "", "ReinhardToneMapping");
    edit(statements[5]!, "");
    edit(statements[6]!, `${sourceScene} = ${scene}();`, "Scene");
    edit(statements[7]!, "");
    edit(statements[8]!, `${sourceCamera} = ${camera}.orthographic({ orthographicSize: ${top}, near: ${near}, far: ${far}, position: [0, 0, ${(near + far) / 2}], target: [0, 0, 0] }); ${sourceScene}.camera(${sourceCamera});`, "OrthographicCamera");
    edit(statements[9]!, `void ${texture}.load(${JSON.stringify(url)}).then((${handle}) => { const ${halfHeight} = ${height / 2}; const ${halfWidth} = ${halfHeight} * ${handle}.texture.width / ${handle}.texture.height; ${sourceScene}.add(${geometry}.custom(${geometry}.dynamic({ positions: [-${halfWidth}, -${halfHeight}, 0, ${halfWidth}, -${halfHeight}, 0, ${halfWidth}, ${halfHeight}, 0, -${halfWidth}, ${halfHeight}, 0], uvs: [[0, 0], [1, 0], [1, 1], [0, 1]], indices: [0, 1, 2, 0, 2, 3] }), { material: ${material}.basic({ map: ${handle} }) })); ${renderer} = ${app}(${host}, { scene: ${sourceScene}, pixelRatio: ${pixel}, resize: true, output: { toneMapping: "reinhard", exposure: ${exposure} } }); });`, type!, "MeshBasicMaterial", "PlaneGeometry", "Mesh");
    edit(statements.at(-1)!, "");
    edit(resize, "");
    edit(render.body!, `{ ${renderer}?.setOutput?.({ exposure: ${exposure} }); }`, "renderer.render");
    return { source: applyMigrationEdits(file, edits), rows };
  }
}
