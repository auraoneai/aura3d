import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface ExportViolation {
  packageName: string;
  message: string;
}

export interface ExportReport {
  ok: boolean;
  packages: string[];
  violations: ExportViolation[];
}

interface PackageJson {
  name?: string;
  private?: boolean;
  exports?: Record<string, unknown>;
  types?: string;
  main?: string;
}

interface ApprovedSubpathExport {
  readonly types: string;
  readonly import: string;
}

interface ApprovedAssetSubpathExport {
  readonly asset: string;
}

type ApprovedSubpath = ApprovedSubpathExport | ApprovedAssetSubpathExport;

const approvedSubpathExports: Record<string, Readonly<Record<string, ApprovedSubpath>>> = {
  "@aura3d/animation": {
    "./pose": { types: "./dist/contracts/pose.d.ts", import: "./dist/contracts/pose.js" },
    "./lanes": { types: "./dist/lanes/index.d.ts", import: "./dist/lanes/index.js" },
    "./contracts": { types: "./dist/contracts/index.d.ts", import: "./dist/contracts/index.js" }
  },
  "@aura3d/assets": {
    "./browser": { types: "./dist/browser-index.d.ts", import: "./dist/browser-index.js" },
    "./runtime": { types: "./dist/runtime.d.ts", import: "./dist/runtime.js" },
    "./gltf-runtime": { types: "./dist/gltf-runtime.d.ts", import: "./dist/gltf-runtime.js" },
    "./vite": { types: "./dist/vite/auraDecoders.d.ts", import: "./dist/vite/auraDecoders.js" },
    "./vite-client": { types: "./vite-client.d.ts", import: "./vite-client.js" }
  },
  "@aura3d/math": {
    // Mutable three.js-compatible math classes (beat-three.js part 2, WP-2); the root entry stays the immutable classes.
    "./three": { types: "./dist/three/index.d.ts", import: "./dist/three/index.js" }
  },
  "@aura3d/physics": {
    "./solverless": { types: "./dist/solverless.d.ts", import: "./dist/solverless.js" },
    "./world": { types: "./dist/world.d.ts", import: "./dist/world.js" }
  },
  "@aura3d/rendering": {
    "./lanes": { types: "./dist/lanes/index.d.ts", import: "./dist/lanes/index.js" },
    "./webgpu": { types: "./dist/webgpu.d.ts", import: "./dist/webgpu.js" },
    "./production-runtime": { types: "./dist/production-runtime/index.d.ts", import: "./dist/production-runtime/index.js" },
    "./extension-scalar-atlas": { types: "./dist/extension-scalar-atlas.d.ts", import: "./dist/extension-scalar-atlas.js" },
    "./reflection-surfaces": { types: "./dist/reflection-surfaces.d.ts", import: "./dist/reflection-surfaces.js" },
    "./contracts": { types: "./dist/contracts/index.d.ts", import: "./dist/contracts/index.js" },
    "./contracts/*": { types: "./dist/contracts/*.d.ts", import: "./dist/contracts/*.js" },
    "./reference": { types: "./dist/reference/index.d.ts", import: "./dist/reference/index.js" },
    "./world": { types: "./dist/world/index.d.ts", import: "./dist/world/index.js" }
  },
  "@aura3d/scene": {
    "./math": { types: "./dist/MathTypes.d.ts", import: "./dist/MathTypes.js" }
  },
  "@aura3d/engine-runtime": {
    // Existing v3.0.0 internal runtime contract; validate exact emitted targets.
    "./production-runtime": { types: "./dist/production-runtime/index.d.ts", import: "./dist/production-runtime/index.js" },
    "./advanced-runtime": { types: "./dist/advanced-runtime/index.d.ts", import: "./dist/advanced-runtime/index.js" },
    "./animation-studio": { types: "./dist/animation-studio/index.d.ts", import: "./dist/animation-studio/index.js" },
    "./contracts": { types: "./dist/contracts/index.d.ts", import: "./dist/contracts/index.js" },
    "./renderer": { types: "./dist/renderer/index.d.ts", import: "./dist/renderer/index.js" },
    "./devtools": { types: "./dist/devtools/index.d.ts", import: "./dist/devtools/index.js" },
    "./lanes": { types: "./dist/lanes/index.d.ts", import: "./dist/lanes/index.js" }
  },
  "@aura3d/game": {
    "./capture": { types: "./dist/capture/index.d.ts", import: "./dist/capture/index.js" },
    "./art": { types: "./dist/art/index.d.ts", import: "./dist/art/index.js" },
    "./util": { types: "./dist/util/index.d.ts", import: "./dist/util/index.js" },
    "./styles.css": { asset: "./src/styles.css" }
  },
  "@aura3d/three-compat": {
    "./controls": { types: "./dist/controls/index.d.ts", import: "./dist/controls/index.js" },
    "./loaders": { types: "./dist/loaders/index.d.ts", import: "./dist/loaders/index.js" }
  }
};

// These packages are intentionally installed as standalone tools/adapters rather
// than re-exported through the browser-focused @aura3d/engine facade.
const standaloneRootPackages = new Set([
  "@aura3d/asset-index",
  "@aura3d/addons",
  "@aura3d/cli",
  "@aura3d/core",
  "@aura3d/debug",
  "@aura3d/product-studio",
  "@aura3d/react",
  "@aura3d/three-compat",
  "@aura3d/navigation-recast",
  "@aura3d/physics-rapier",
  "create-aura3d"
]);

function readJson(path: string): PackageJson {
  return JSON.parse(readFileSync(path, "utf8")) as PackageJson;
}

function getPackageDirs(root: string): string[] {
  const packagesDir = join(root, "packages");
  if (!existsSync(packagesDir)) return [];
  return readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(packagesDir, entry.name))
    .sort();
}

/** The slice of /aura.exports.json (tools/generate-resolution-maps) this verifier reads. */
interface ExportsRegistry {
  readonly entries?: Readonly<Record<string, unknown>>;
  readonly deprecated?: Readonly<Record<string, unknown>>;
  readonly paths?: readonly (readonly [string, string, ...unknown[]])[];
  readonly workspaceExports?: Readonly<Record<string, Readonly<Record<string, { readonly source?: string; readonly literal?: unknown }>>>>;
}

/** Registry-declared subpaths of one workspace package, as the generator emits them (src/<rest>.ts -> ./dist/<rest>). */
function registryWorkspaceSubpaths(registry: ExportsRegistry | undefined, packageDir: string): Record<string, ApprovedSubpath> {
  const out: Record<string, ApprovedSubpath> = {};
  for (const [subpath, entry] of Object.entries(registry?.workspaceExports?.[`packages/${packageDir}`] ?? {})) {
    if (subpath === ".") continue;
    if (typeof entry.source === "string") {
      const match = /^src\/(.+)\.tsx?$/.exec(entry.source);
      if (match) out[subpath] = { types: `./dist/${match[1]}.d.ts`, import: `./dist/${match[1]}.js` };
      continue;
    }
    const literal = entry.literal as { types?: unknown; import?: unknown } | string | undefined;
    if (typeof literal === "string") out[subpath] = { asset: literal };
    else if (literal && typeof literal.types === "string" && typeof literal.import === "string") out[subpath] = { types: literal.types, import: literal.import };
  }
  return out;
}

export interface VerifyExportsOptions {
  readonly packages?: readonly string[];
}

export function verifyExports(root = process.cwd(), options: VerifyExportsOptions = {}): ExportReport {
  const packageFilter = options.packages ? new Set(options.packages.map((name) => name.replace("@aura3d/", ""))) : undefined;
  const packageDirs = getPackageDirs(root).filter((dir) => {
    if (!packageFilter) return true;
    return packageFilter.has(dir.split(/[\\/]/).at(-1) ?? "");
  });
  const violations: ExportViolation[] = [];
  const packages: string[] = [];
  const publicPackages: string[] = [];
  const registryPath = join(root, "aura.exports.json");
  const registry = existsSync(registryPath)
    ? JSON.parse(readFileSync(registryPath, "utf8")) as ExportsRegistry
    : undefined;

  for (const dir of packageDirs) {
    const manifestPath = join(dir, "package.json");
    const indexPath = join(dir, "src", "index.ts");
    if (!existsSync(manifestPath)) {
      // Untracked legacy build directories (dist/node_modules only) are not
      // packages; skip them rather than failing the release inventory.
      if (!existsSync(join(dir, "src"))) continue;
      violations.push({ packageName: dir, message: "Missing package.json." });
      continue;
    }
    const manifest = readJson(manifestPath);
    const name = manifest.name ?? dir;
    packages.push(name);
    if (manifest.private !== true) publicPackages.push(name);

    if (!existsSync(indexPath)) {
      violations.push({ packageName: name, message: "Missing src/index.ts public barrel." });
    }

    const exportsMap = manifest.exports;
    if (!exportsMap || typeof exportsMap !== "object" || !("." in exportsMap)) {
      violations.push({ packageName: name, message: "Package must expose only an explicit \".\" export." });
    } else {
      // Registry-declared workspace subpaths (aura.exports.json#workspaceExports) are approved; the hard-coded
      // table above still pins the historical targets it names.
      const approvedSubpaths: Record<string, ApprovedSubpath> = {
        ...registryWorkspaceSubpaths(registry, dir.split(/[\\/]/).at(-1) ?? ""),
        ...(approvedSubpathExports[name] ?? {})
      };
      // New opt-in subpaths use the same authoritative registry as dev aliases
      // and dist generation, rather than a second hand-maintained list.
      for (const [specifier, source] of registry?.paths ?? []) {
        if (!specifier.startsWith(`${name}/`)) continue;
        const sourcePrefix = `packages/${dir.split(/[\\/]/).at(-1)}/src/`;
        if (!source.startsWith(sourcePrefix) || !source.endsWith('.ts')) continue;
        const subpath = `.${specifier.slice(name.length)}`;
        // The registry also carries source-only aliases; their presence does
        // not make them published exports.
        if (!(subpath in exportsMap)) continue;
        const emitted = source.slice(sourcePrefix.length).replace(/\.ts$/, '');
        approvedSubpaths[subpath] ??= { types: `./dist/${emitted}.d.ts`, import: `./dist/${emitted}.js` };
      }
      const unapprovedSubpaths = Object.keys(exportsMap).filter((key) => key !== "." && !(key in approvedSubpaths));
      if (unapprovedSubpaths.length > 0) {
        violations.push({ packageName: name, message: `Unapproved package subpath export found: ${unapprovedSubpaths.join(", ")}.` });
      }
      const mainExport = exportsMap["."];
      if (typeof mainExport === "object" && mainExport !== null) {
        const exportObject = mainExport as Record<string, unknown>;
        if (exportObject.types !== "./dist/index.d.ts") {
          violations.push({ packageName: name, message: "Package export types must point to ./dist/index.d.ts." });
        }
        if (exportObject.import !== "./dist/index.js") {
          violations.push({ packageName: name, message: "Package export import must point to ./dist/index.js." });
        }
      } else if (mainExport !== "./dist/index.js") {
        violations.push({ packageName: name, message: "Package string export must point to ./dist/index.js." });
      }
      for (const [subpath, expectedExport] of Object.entries(approvedSubpaths)) {
        const subpathExport = exportsMap[subpath];
        if ("asset" in expectedExport) {
          if (subpathExport !== expectedExport.asset) {
            violations.push({ packageName: name, message: `Package subpath export ${subpath} must point to ${expectedExport.asset}.` });
          }
          continue;
        }
        if (typeof subpathExport !== "object" || subpathExport === null) {
          violations.push({ packageName: name, message: `Package subpath export ${subpath} must be an explicit object export.` });
          continue;
        }
        const exportObject = subpathExport as Record<string, unknown>;
        if (exportObject.types !== expectedExport.types) {
          violations.push({ packageName: name, message: `Package subpath export ${subpath} types must point to ${expectedExport.types}.` });
        }
        if (exportObject.import !== expectedExport.import) {
          violations.push({ packageName: name, message: `Package subpath export ${subpath} import must point to ${expectedExport.import}.` });
        }
      }
    }

    if (manifest.types !== undefined && manifest.types !== "./dist/index.d.ts") {
      violations.push({ packageName: name, message: "Package types must point to ./dist/index.d.ts." });
    }
    if (manifest.main !== undefined && manifest.main !== "./dist/index.js") {
      violations.push({ packageName: name, message: "Package main must point to ./dist/index.js." });
    }
  }

  const rootManifestPath = join(root, "package.json");
  if (existsSync(rootManifestPath)) {
    const rootManifest = readJson(rootManifestPath);
    // The root workspace manifest is itself a published package (@aura3d/engine),
    // and its exports are validated below. Without recording it here the report's
    // inventory omits the published root, so a release check that requires every
    // planned package to appear cannot be satisfied.
    if (!packageFilter || packageFilter.has((rootManifest.name ?? "").replace("@aura3d/", ""))) {
      if (rootManifest.name !== undefined && !packages.includes(rootManifest.name)) packages.push(rootManifest.name);
    }
    const rootExports = rootManifest.exports;
    if (!rootExports || typeof rootExports !== "object") {
      violations.push({ packageName: rootManifest.name ?? "root", message: "Root package must define exports." });
    } else if (registry?.entries) {
      // The root subpath set is declared in aura.exports.json (entries + deprecated stubs), the same registry that
      // generates package.json#exports. Deriving it from the workspace package list would resurrect the legacy
      // subpaths removed in 5.0.0 (docs/migration/4-to-5.md B15: ./apps, ./rendering, ...).
      const declared = [...Object.keys(registry.entries), ...Object.keys(registry.deprecated ?? {})];
      for (const subpath of declared) {
        if (!(subpath in rootExports)) {
          violations.push({ packageName: rootManifest.name ?? "root", message: `Missing root export ${subpath === "." ? "." : subpath}.` });
        }
      }
    } else {
      for (const packageName of publicPackages) {
        if (standaloneRootPackages.has(packageName)) continue;
        const shortName = packageName.replace("@aura3d/", "");
        if (!(`./${shortName}` in rootExports)) {
          violations.push({ packageName: rootManifest.name ?? "root", message: `Missing root export ./${shortName}.` });
        }
      }
    }
  }

  return { ok: violations.length === 0, packages, violations };
}

function writeReport(root: string, report: ExportReport): void {
  const path = join(root, "tests", "reports", "exports.json");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  const rootArg = process.argv[2] === "--root" ? process.argv[3] : undefined;
  const packagesIndex = process.argv.indexOf("--packages");
  const packages = packagesIndex === -1 ? undefined : process.argv[packagesIndex + 1]?.split(",").map((entry) => entry.trim()).filter(Boolean);
  const root = rootArg ?? process.cwd();
  const report = verifyExports(root, packages === undefined ? {} : { packages });
  writeReport(root, report);
  if (!report.ok) {
    console.error(JSON.stringify(report.violations, null, 2));
    process.exitCode = 1;
  } else {
    console.log(`Export verification passed for ${report.packages.length} packages.`);
  }
}
