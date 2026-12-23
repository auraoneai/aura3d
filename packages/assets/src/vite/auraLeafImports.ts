/**
 * Build-time import narrowing for the Aura3D packages.
 *
 * Rollup parses and keeps the syntax tree of every module it can reach, used or not, so
 * `import { scene } from "@aura3d/engine"` costs the memory of the whole engine even though tree-shaking later drops
 * most of it. This rewrites such an import, in the app and inside the Aura3D packages, to name the module that declares
 * the export. Rollup then never loads the index files, nor what only they reach.
 *
 * It only looks through modules their package marks free of side effects. Rollup runs nothing from those when they are
 * just passed through, so the same code ends up in the bundle.
 */
import { readFileSync, statSync } from "node:fs";
import path from "node:path";

/** ESTree nodes, read structurally. */
interface Node { readonly type: string; readonly start: number; readonly end: number; readonly [key: string]: unknown }
type Binding = { readonly from: string; readonly name: string } | "own";
interface ModuleShape {
  readonly body: readonly Node[];
  readonly exports: ReadonlyMap<string, Binding>;
  readonly stars: readonly string[];
}
/** Import `name` from `file`; `origin` is the module and name behind it, which differ when the search ended early. */
interface Declaration { readonly file: string; readonly name: string; readonly origin: string }

/** The parts of Rollup's plugin context this uses. */
export interface LeafImportContext {
  parse(code: string): unknown;
}

const MENTIONS_AURA = /["']@aura3d\//;
const AURA_FILE = /\/(?:@aura3d\/[^/]+|packages\/[^/]+)\/dist\/.*\.m?js$/;
/** The physics plugin decides what this module becomes, after scanning the whole app. */
const LEAVE_ALONE = /\/rapierInit[^/]*$/;

const text = (node: unknown): string => {
  const value = node as { name?: string; value?: string };
  return value.name ?? value.value ?? "";
};
const nodes = (value: unknown): readonly Node[] => (Array.isArray(value) ? value as Node[] : []);
const isFile = (file: string): boolean => { try { return statSync(file).isFile(); } catch { return false; } };

function declaredNames(pattern: Node | null | undefined, add: (name: string) => void): void {
  if (!pattern) return;
  if (pattern.type === "Identifier") add(text(pattern));
  else if (pattern.type === "ObjectPattern") for (const property of nodes(pattern.properties)) declaredNames((property.value ?? property.argument) as Node, add);
  else if (pattern.type === "ArrayPattern") for (const element of nodes(pattern.elements)) declaredNames(element, add);
  else if (pattern.type === "AssignmentPattern") declaredNames(pattern.left as Node, add);
  else if (pattern.type === "RestElement") declaredNames(pattern.argument as Node, add);
}

/** Imported name of an import or re-export specifier. */
const importedName = (specifier: Node): string =>
  specifier.type === "ImportNamespaceSpecifier" ? "*"
    : specifier.type === "ImportDefaultSpecifier" ? "default"
      : text(specifier.type === "ExportSpecifier" ? specifier.local : specifier.imported);

function shapeOf(ast: Node): ModuleShape {
  const body = nodes(ast.body);
  const imports = new Map<string, { from: string; name: string }>();
  const exports = new Map<string, Binding>();
  const stars: string[] = [];
  for (const node of body) {
    if (node.type !== "ImportDeclaration") continue;
    for (const specifier of nodes(node.specifiers)) imports.set(text(specifier.local), { from: text(node.source), name: importedName(specifier) });
  }
  for (const node of body) {
    if (node.type === "ExportDefaultDeclaration") exports.set("default", "own");
    else if (node.type === "ExportAllDeclaration") {
      if (node.exported) exports.set(text(node.exported), { from: text(node.source), name: "*" });
      else stars.push(text(node.source));
    } else if (node.type === "ExportNamedDeclaration") {
      const declaration = node.declaration as Node | null;
      if (declaration?.declarations) for (const item of nodes(declaration.declarations)) declaredNames(item.id as Node, (name) => exports.set(name, "own"));
      else if (declaration) exports.set(text(declaration.id), "own");
      for (const specifier of nodes(node.specifiers)) {
        exports.set(text(specifier.exported), node.source
          ? { from: text(node.source), name: text(specifier.local) }
          : imports.get(text(specifier.local)) ?? "own");
      }
    }
  }
  return { body, exports, stars };
}

const globToRegExp = (glob: string): RegExp => {
  const pattern = glob.replace(/^\.\//, "").replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\/|\*\*|\*/g, (star) => (star === "**/" ? "(?:.*/)?" : star === "**" ? ".*" : "[^/]*"));
  return new RegExp(glob.includes("/") ? `^${pattern}$` : `(?:^|/)${pattern}$`);
};

/** Resolves a package specifier to a file without loading it (Vite's `config.createResolver()`). */
export type LeafPathResolver = (source: string, importer: string) => Promise<string | undefined>;

/** The transform, with caches for one build. */
export function createLeafImports() {
  let resolvePath: LeafPathResolver | undefined;
  const shapes = new Map<string, ModuleShape>();
  const packages = new Map<string, { dir: string; impure: true | readonly RegExp[] } | undefined>();
  const declarations = new Map<string, Declaration | undefined>();
  const bare = new Map<string, Promise<string | undefined>>();

  const packageOf = (dir: string): { dir: string; impure: true | readonly RegExp[] } | undefined => {
    if (packages.has(dir)) return packages.get(dir);
    let found: { dir: string; impure: true | readonly RegExp[] } | undefined;
    const manifest = path.join(dir, "package.json");
    if (isFile(manifest)) {
      const { sideEffects } = JSON.parse(readFileSync(manifest, "utf8")) as { sideEffects?: boolean | string[] };
      found = { dir, impure: sideEffects === false ? [] : Array.isArray(sideEffects) ? sideEffects.map(globToRegExp) : true };
    } else if (path.dirname(dir) !== dir) found = packageOf(path.dirname(dir));
    packages.set(dir, found);
    return found;
  };
  const isPure = (file: string): boolean => {
    const owner = packageOf(path.dirname(file));
    if (!owner || owner.impure === true) return false;
    const relative = path.relative(owner.dir, file).split(path.sep).join("/");
    return !owner.impure.some((pattern) => pattern.test(relative));
  };

  const auraFile = (file: string): boolean => AURA_FILE.test(file.split(path.sep).join("/"));

  /**
   * Never asks the bundler's plugins: the CommonJS plugin loads whatever it resolves, index files included, and the
   * physics plugin answers only after a scan that waits for this transform.
   */
  const locate = (source: string, importer: string): Promise<string | undefined> => {
    if (source.startsWith(".")) {
      const file = path.resolve(path.dirname(importer), source);
      return Promise.resolve(auraFile(file) && isFile(file) ? file : undefined);
    }
    if (!source.startsWith("@aura3d/") || !resolvePath) return Promise.resolve(undefined);
    const key = `${source}\n${packageOf(path.dirname(importer))?.dir ?? importer}`;
    let found = bare.get(key);
    if (!found) {
      found = resolvePath(source, importer).then((resolved) => {
        const file = resolved?.split("?", 1)[0];
        return file && auraFile(file) && isFile(file) ? path.normalize(file) : undefined;
      });
      bare.set(key, found);
    }
    return found;
  };

  const shape = (context: LeafImportContext, file: string): ModuleShape => {
    let known = shapes.get(file);
    if (!known) {
      const { exports, stars } = shapeOf(context.parse(readFileSync(file, "utf8")) as Node);
      shapes.set(file, known = { body: [], exports, stars });
    }
    return known;
  };

  /** Where `name`, as exported by `file`, is declared; `undefined` when `file` does not export it. */
  const declaration = async (context: LeafImportContext, file: string, name: string, trail: readonly string[] = []): Promise<Declaration | undefined> => {
    const key = `${file}\n${name}`;
    if (name === "*") return { file, name, origin: key };
    if (declarations.has(key)) return declarations.get(key);
    // Star re-exports may form a loop.
    if (trail.includes(key)) return undefined;
    const found = await lookup(file, name, context, [...trail, key]);
    // A module with side effects runs even when it only passes the name on, so the search ends at it.
    const result = found && !isPure(file) ? { file, name, origin: found.origin } : found;
    if (result || trail.length === 0) declarations.set(key, result);
    return result;
  };

  const lookup = async (file: string, name: string, context: LeafImportContext, trail: readonly string[]): Promise<Declaration | undefined> => {
    const own: Declaration = { file, name, origin: `${file}\n${name}` };
    const { exports, stars } = shape(context, file);
    const binding = exports.get(name);
    if (binding === "own") return own;
    if (binding) {
      const next = await locate(binding.from, file);
      return next && !LEAVE_ALONE.test(next) ? await declaration(context, next, binding.name, trail) ?? own : own;
    }
    if (name === "default") return undefined;
    let match: Declaration | undefined;
    for (const star of stars) {
      const next = await locate(star, file);
      // An unseen module could export the name too: leave the import as it is.
      if (!next) return own;
      const found = await declaration(context, next, name, trail);
      if (!found) continue;
      // The same binding by two routes: take the one through a module with side effects, so that it still runs.
      if (match && (match.origin !== found.origin || (match.file !== found.file && !isPure(match.file) && !isPure(found.file)))) return own;
      if (!match || !isPure(found.file)) match = found;
    }
    return match;
  };

  /** A relative path is resolved by the bundler like any other, with the package's own settings. */
  const specifierFor = (file: string, importer: string): string | undefined => {
    const relative = path.relative(path.dirname(importer), file);
    if (path.isAbsolute(relative)) return undefined;
    const specifier = relative.split(path.sep).join("/");
    return specifier.startsWith(".") ? specifier : `./${specifier}`;
  };

  return {
    /** Start a build. Without a resolver nothing is rewritten. */
    start(resolver: LeafPathResolver | undefined): void {
      resolvePath = resolver;
      for (const cache of [shapes, packages, declarations, bare]) cache.clear();
    },
    async transform(context: LeafImportContext, code: string, id: string): Promise<{ code: string; map: null } | null> {
      const file = id.split("?", 1)[0]!;
      if (!resolvePath || id.startsWith("\0") || !path.isAbsolute(file)) return null;
      if (!auraFile(file) && !MENTIONS_AURA.test(code)) return null;
      const edits: { start: number; end: number; text: string }[] = [];
      for (const node of shapeOf(context.parse(code) as Node).body) {
        const isImport = node.type === "ImportDeclaration";
        const specifiers = nodes(node.specifiers);
        if (!(isImport || node.type === "ExportNamedDeclaration") || !node.source || specifiers.length === 0) continue;
        const source = text(node.source);
        const target = await locate(source, file);
        if (!target) continue;
        const keyword = isImport ? "import" : "export";
        const kept = new Map<string, string[]>();
        const whole: string[] = [];
        let changed = false;
        for (const specifier of specifiers) {
          const name = importedName(specifier);
          const local = text(isImport ? specifier.local : specifier.exported);
          const found: Declaration | undefined = name === "*" ? undefined : await declaration(context, target, name);
          const direct = found && found.file !== target ? specifierFor(found.file, file) : undefined;
          changed ||= direct !== undefined;
          const from = direct ?? source;
          const finalName = direct ? found!.name : name;
          if (finalName === "*") whole.push(`${keyword} * as ${local} from ${JSON.stringify(from)};`);
          else kept.set(from, [...(kept.get(from) ?? []), finalName === local ? local : `${finalName} as ${local}`]);
        }
        if (!changed) continue;
        const lines = code.slice(node.start, node.end).split("\n").length - 1;
        edits.push({
          start: node.start,
          end: node.end,
          text: [...whole, ...[...kept].map(([from, names]) => `${keyword} { ${names.join(", ")} } from ${JSON.stringify(from)};`)].join(" ") + "\n".repeat(lines)
        });
      }
      if (edits.length === 0) return null;
      let output = code;
      for (const edit of edits.reverse()) output = output.slice(0, edit.start) + edit.text + output.slice(edit.end);
      return { code: output, map: null };
    }
  };
}

/** The parts of Vite's resolved configuration the plugin half reads. */
export interface LeafImportConfig {
  readonly command?: "build" | "serve";
  createResolver?(): (source: string, importer?: string) => Promise<string | undefined>;
}

/**
 * The hooks `auraDecodersPlugin()` carries. They act on `vite build` only; the development server
 * never loads the whole graph at once. Vite 8 loads index files lazily by itself, so there the rewrite stays off.
 */
export function leafImportHooks(enabled = true) {
  const leafs = createLeafImports();
  let config: LeafImportConfig | undefined;
  return {
    configResolved(resolved: LeafImportConfig): void { config = resolved; },
    buildStart(this: unknown): void {
      const rolldown = (this as { meta?: { rolldownVersion?: string } } | undefined)?.meta?.rolldownVersion;
      const active = enabled && config?.command === "build" && !rolldown;
      leafs.start(active ? config?.createResolver?.() : undefined);
    },
    transform(this: LeafImportContext, code: string, id: string) { return leafs.transform(this, code, id); }
  };
}
