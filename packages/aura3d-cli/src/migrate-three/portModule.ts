import ts from "typescript";
import type { MigrateResult, MigrateRow } from "./emit.js";
import { threeMappingFor } from "./mappings.js";
import { supportsTextureMember } from "./ports.texture.js";
import { supportsFormatMember } from "./ports.formats.js";
import { supportsLoaderMember } from "./ports.load.js";
import { constructorPort } from "./portRegistry.js";

const engine = "@aura3d/engine";
const isThree = (specifier: string) => specifier === "three" || specifier.startsWith("three/");
const lens = ["lookAt", "updateProjectionMatrix", "updateMatrixWorld", "setViewOffset", "clearViewOffset", "position", "zoom", "near", "far"];
const perspective = [...lens, "fov", "aspect", "getFocalLength", "setFocalLength", "getEffectiveFOV"];
const graph = ["position", "scale", "updateMatrixWorld", "children", "matrixWorld"];
const navigation = ["update", "dispose"];
const members: Record<string, readonly string[]> = {
  PerspectiveCamera: perspective, ArrayCamera: [...perspective, "cameras"],
  OrthographicCamera: lens, StereoCamera: ["eyeSep", "aspect", "update"],
  AnimationMixer: ["getRoot", "time", "timeScale", "stopAllAction", "uncacheRoot", "setTime", "update"],
  AnimationObjectGroup: ["add", "remove", "uncache", "stats", "isAnimationObjectGroup"],
  Group: graph, Object3D: graph,
  Layers: ["mask", "enable", "disable", "enableAll", "disableAll", "test", "isEnabled", "set", "toggle"],
  OrbitControls: navigation, MapControls: navigation, TrackballControls: navigation
};

function supportsMember(family: string, name: string, key: string): boolean {
  if (family === "texture") return supportsTextureMember(name, key);
  if (family === "load") return supportsLoaderMember(name, key);
  if (family === "formats") return supportsFormatMember(name, key);
  return members[name]?.includes(key) ?? false;
}

interface Edit { start: number; end: number; text: string }

/**
 * Automatic ports are atomic at module scope. A mixed module with an unsupported
 * operation must retain its original imports and source verbatim. The preview
 * emitter can still suggest manual migrations, but never supplies --write bytes.
 */
export function portThreeModule(source: string, filename = "module.ts"): MigrateResult {
  const file = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true);
  const direct = new Map<string, string>();
  const namespaces = new Set<string>();
  const excludedImports = new Map<string, ts.ImportSpecifier>();
  const instanceNames = new Map<string, string>();
  const imports: ts.ImportDeclaration[] = [];
  const rows: MigrateRow[] = [];
  const lineOf = (n: ts.Node) => file.getLineAndCharacterOfPosition(n.getStart(file)).line + 1;
  const unchanged = (): MigrateResult => ({
    code: source, rewrittenConstructs: 0, rows: rows.map((r) => r.mapping === "exact"
      ? { ...r, mapping: "approximate", note: `Module unchanged. Resolve other diagnostics before converting ${r.construct}. ${r.note}` } : r)
  });
  function reject(node: ts.Node, construct: string, reason: string) {
    const row = threeMappingFor(construct);
    rows.push({ construct, line: lineOf(node), mapping: row && row.mapping !== "exact" ? row.mapping : row ? "approximate" : "none",
      note: `Module unchanged. ${reason}${row ? " " + row.note : ""}` });
  }
  for (const s of file.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier) || !isThree(s.moduleSpecifier.text)) continue;
    const binding = s.importClause?.namedBindings;
    if (!binding || s.importClause?.name || s.importClause?.isTypeOnly) {
      reject(s, s.moduleSpecifier.text, "Use explicit runtime named imports or one namespace import.");
      continue;
    }
    imports.push(s);
    if (ts.isNamespaceImport(binding)) namespaces.add(binding.name.text);
    else for (const element of binding.elements) {
      if (element.isTypeOnly) reject(element, element.name.text, "Port this type separately.");
      const imported = (element.propertyName ?? element.name).text;
      const name = s.moduleSpecifier.text === "three/tsl" && imported === "compute" ? "ComputeNode" : imported;
      direct.set(element.name.text, name);
      if (threeMappingFor(name)?.mapping === "none") excludedImports.set(name, element);
    }
  }
  function checkDependencies(n: ts.Node): void {
    const specifier = ts.isExportDeclaration(n) ? n.moduleSpecifier :
      ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(n.expression) && n.expression.text === "require")) ? n.arguments[0] : undefined;
    if (specifier && ts.isStringLiteralLike(specifier) && isThree(specifier.text)) {
      reject(n, specifier.text, "Convert the re-export or dynamic dependency to explicit named imports first.");
    }
    ts.forEachChild(n, checkDependencies);
  }
  checkDependencies(file);
  if (!imports.length) return unchanged();
  if ((file as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics?.length) {
    reject(imports[0]!, "module", "Check the module syntax before porting.");
    return unchanged();
  }
  const edits: Edit[] = [];
  const required = new Map<string, Set<string>>();
  const transferred = new Map<string, { family: string; name: string }>();
  const uses: ts.Identifier[] = [];
  const reserved = new Set<string>();
  const seen = new Set<string>();
  const identify = (expr: ts.Expression): string | undefined => {
    if (ts.isIdentifier(expr)) return direct.get(expr.text);
    if (ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.expression) && namespaces.has(expr.expression.text)) return expr.name.text;
    return undefined;
  };
  function visit(node: ts.Node): void {
    if (ts.isImportDeclaration(node) && imports.includes(node)) return;
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const invoked = identify(callee);
      if (invoked === "ComputeNode" || invoked === "compute") {
        reject(callee, "ComputeNode", "Migrate the compute kernel separately.");
        return;
      }
    }
    if (ts.isPropertyAccessExpression(node)) {
      // Give member-specific advice even when the receiver itself has no
      // automatic port. Never replace an assignment or discard callbacks.
      const member = node.name.text;
      const shadow = ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "shadow";
      const receiver = shadow ? node.expression.expression : node.expression;
      const name = ts.isNewExpression(receiver) ? identify(receiver.expression)
        : (ts.isIdentifier(receiver) ? instanceNames.get(receiver.text) : undefined) ?? identify(receiver);
      if (name) {
        const key = shadow && member === "radius" && ["DirectionalLight", "PointLight", "SpotLight"].includes(name)
          ? "LightShadow.radius" : name + (shadow ? ".shadow." : ".") + member;
        const mapping = threeMappingFor(key)?.mapping;
        if (mapping === "none" || mapping === "approximate") {
          reject(node.name, key, member === "load" ? "Preserve callback behavior when migrating this loader." : "Port this member explicitly.");
        }
      }
    }
    if (ts.isIdentifier(node)) {
      const owner = node.parent;
      if ((ts.isPropertyAccessExpression(owner) && owner.name === node) || (ts.isPropertyAssignment(owner) && owner.name === node)) return;
      uses.push(node);
      reserved.add(node.text);
      if (direct.has(node.text) || namespaces.has(node.text)) reject(node, direct.get(node.text) ?? node.text, "Rewrite this reference or shadowed import before converting constructors.");
    }
    if (ts.isNewExpression(node)) {
      const name = identify(node.expression);
      if (name) {
        const adapter = constructorPort(name);
        const row = threeMappingFor(name);
        if (ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) {
          instanceNames.set(node.parent.name.text, name);
        }
        if (row?.mapping === "none") {
          reject(node, name, "This construct requires a manual port.");
          return;
        }
        let call: ts.NewExpression | ts.CallExpression = node;
        let raw = node.arguments ? source.slice(node.arguments.pos, node.arguments.end).trim() : "";
        if (name === "LineGeometry" || name === "LineSegmentsGeometry") {
          const member = node.parent;
          if (raw || !ts.isPropertyAccessExpression(member) || member.name.text !== "setPositions"
            || !ts.isCallExpression(member.parent) || member.parent.arguments.length !== 1) {
            reject(node, name, "Use an empty constructor followed by setPositions with a literal position array.");
            return;
          }
          call = member.parent;
          raw = source.slice(node.end, call.end);
        }
        // Inline geometry and post snapshots may consume nested constructors.
        // Never fold a local class with the same spelling as a Three.js class.
        function verifyNested(n: ts.Node): void {
          if (ts.isNewExpression(n) && n !== node) {
            const imported = identify(n.expression);
            if (imported && threeMappingFor(imported)?.mapping === "none") {
              reject(n, imported, "Migrate this nested construct separately.");
              return;
            }
            const spelling = n.expression.getText(file);
            if ((spelling.startsWith("THREE.") || direct.has(spelling) ||
                /^(?:Vector[23]|WebGLCubeRenderTarget|SphericalHarmonics3|BufferGeometry|Float32BufferAttribute|Line(?:Segments)?Geometry|(?:LineBasic|Line|Sprite|Points)Material)$/.test(spelling)) &&
                identify(n.expression) !== spelling.replace(/^THREE\./, "")) {
              reject(n, spelling, "Use an explicit Three.js import for this nested constructor.");
            }
          }
          ts.forEachChild(n, verifyNested);
        }
        verifyNested(call);
        let expression = adapter?.emit(name, raw);
        // Mutable math/three classes retain constructor arguments and instance methods.
        const mutable = row?.engineImportFrom === "@aura3d/math/three" && row.emit === "new";
        if (mutable) expression = `new ${row.target}(${raw})`;
        if (!row || !expression || node.typeArguments || node.arguments?.some(ts.isSpreadElement)) {
          reject(node, name, "No verified conversion for these arguments.");
          return;
        }
        if ((name === "BloomPass" || name === "SavePass") && seen.has(name)) {
          reject(node, name, "Assign distinct intermediate targets to each pass.");
          return;
        }
        seen.add(name);
        const start = node.getStart(file);
        const end = call.end;
        const parent = call.parent;
        if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) {
          if (!mutable) transferred.set(parent.name.text, { family: adapter!.family, name });
        } else if (!mutable && !ts.isExpressionStatement(parent) && !ts.isExportAssignment(parent) && !ts.isReturnStatement(parent)) {
          reject(node, name, "Move this nested result into a standalone declaration and migrate the consuming API.");
          return;
        }
        const pkg = row.engineImportFrom ?? engine;
        if (row.engineImport) {
          const names = required.get(pkg) ?? new Set<string>();
          names.add(row.engineImport);
          for (const extra of adapter?.port.extraImports ?? []) names.add(extra);
          required.set(pkg, names);
        }
        rows.push({ construct: name, line: lineOf(node), mapping: "exact", note: row.note });
        edits.push({ start, end, text: `(${expression})` });
        return;
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  // A valid constructor elsewhere must never erase an excluded add-on import.
  for (const [name, element] of excludedImports) {
    if (!rows.some(row => row.construct === name)) reject(element, name, "Review this import before removing it.");
  }
  for (const ref of uses) {
    const obj = transferred.get(ref.text);
    if (!obj) continue;
    const parent = ref.parent;
    if (ts.isVariableDeclaration(parent) && parent.name === ref) continue;
    if (ts.isExportAssignment(parent) || ts.isExportSpecifier(parent) || ts.isReturnStatement(parent)) continue;
    if (ts.isPropertyAccessExpression(parent) && parent.expression === ref && supportsMember(obj.family, obj.name, parent.name.text)) {
      if (obj.name === "AnimationMixer" && parent.name.text === "update" &&
          (!ts.isCallExpression(parent.parent) || !ts.isExpressionStatement(parent.parent.parent))) {
        reject(ref, obj.name, "Call mixer.update as a separate statement. The native mixer returns events.");
      }
      if ((obj.family === "load" || obj.family === "formats" || obj.family === "texture") && parent.name.text === "load") {
        const method = `${obj.name}.load`;
        const entry = threeMappingFor(method);
        if (!ts.isCallExpression(parent.parent) || parent.parent.expression !== parent || !parent.parent.arguments.length) {
          reject(ref, method, "Call load on the loader instance with a URL and preserve callback arguments.");
          continue;
        }
        if (entry?.mapping === "exact") rows.push({ construct: method, line: lineOf(ref), mapping: "exact", note: entry.note });
        else if (!rows.some(row => row.construct === method && row.line === lineOf(parent.name))) {
          reject(ref, method, "Convert callbacks explicitly.");
        }
      }
      continue;
    }
    reject(ref, obj.name, "Migrate this use of the constructed value separately.");
  }
  if (!rows.length) reject(imports[0]!, "three", "Review unused imports before removing the dependency.");
  if (!edits.length || rows.some((r) => r.mapping !== "exact")) return unchanged();
  const declarations: string[] = [];
  for (const [pkg, names] of required) {
    for (const name of names) {
      if (reserved.has(name)) reject(imports[0]!, name, "Rename the conflicting local binding before importing the Aura target.");
    }
    declarations.push(`import { ${[...names].sort().join(", ")} } from "${pkg}";`);
  }
  for (const [i, n] of imports.entries()) edits.push({ start: n.getStart(file), end: n.end, text: i === 0 ? declarations.join("\n") : "" });
  let code = source;
  for (const e of edits.sort((a, b) => b.start - a.start)) code = code.slice(0, e.start) + e.text + code.slice(e.end);
  const output = ts.createSourceFile(filename, code, ts.ScriptTarget.Latest, true);
  function checkOutput(node: ts.Node): void {
    // A converter must consume all nested uses of the original namespace.
    if (ts.isIdentifier(node) && (namespaces.has(node.text) || (direct.has(node.text) && ![...required.values()].some((names) => names.has(node.text))))) {
      if (!ts.isPropertyAccessExpression(node.parent) || node.parent.expression === node) {
        reject(imports[0]!, node.text, "A nested reference to the original binding needs a manual port.");
      }
    }
    ts.forEachChild(node, checkOutput);
  }
  checkOutput(output);
  if ((output as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics?.length) {
    reject(imports[0]!, "module", "Check the module syntax before porting.");
  }
  return rows.every((r) => r.mapping === "exact") ? { code, rows, rewrittenConstructs: rows.length } : unchanged();
}
