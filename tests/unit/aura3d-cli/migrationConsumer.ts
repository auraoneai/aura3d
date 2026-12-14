import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";

// External fixture values are typed as the same public resources the behavior
// probes supply. Keep them outside the emitted code so declaration resolution
// cannot fall back to local source aliases.
const types: Record<string, string> = {
  listener: 'import("@aura3d/engine/audio").AudioListener',
  camera: 'import("@aura3d/engine/scene").MigrationPerspectiveCamera',
  cameras: 'import("@aura3d/engine/scene").MigrationPerspectiveCamera[]',
  manager: 'import("@aura3d/engine/assets").MigratedLoadingManager',
  canvas: "HTMLCanvasElement",
  mat: 'ReturnType<typeof import("@aura3d/engine").material.pbr>',
  lut: 'ReturnType<typeof import("@aura3d/engine").texture.data3d>',
  volume: 'ReturnType<typeof import("@aura3d/engine").texture.data3d>',
  img: 'ReturnType<typeof import("@aura3d/engine").texture.data>',
  tex: 'ReturnType<typeof import("@aura3d/engine").texture.data>'
};

export function withTypedBindings(code: string, bindings: Record<string, unknown>): string {
  const declarations = Object.entries(bindings).map(([key, value]) => {
    if (types[key]) return `declare const ${key}: ${types[key]};`;
    if (key.startsWith("arg") && value && typeof value === "object") {
      return `declare const ${key}: import("@aura3d/math/three").Vector3;`;
    }
    if (typeof value === "function") return `declare const ${key}: () => void;`;
    return `const ${key} = ${JSON.stringify(value)};`;
  });
  return declarations.join("\n") + "\n" + code;
}

/** AURA3D_MIGRATION_CONSUMER points at a clean project with the candidate tarballs installed. */
export function checkMigrationConsumer(root: string, sources: ReadonlySet<string>): void {
  const cwd = resolve(root);
  for (const name of ["engine", "math"]) {
    if (!existsSync(join(cwd, "node_modules/@aura3d", name, "package.json"))) throw new Error(`Missing installed @aura3d/${name} in ${cwd}`);
  }
  const tmp = mkdtempSync(join(cwd, ".migration-consumer-"));
  try {
    const files = [...sources].map((source, index) => {
      const file = join(tmp, `port-${index}.mts`);
      writeFileSync(file, source);
      return file;
    });
    const program = ts.createProgram(files, {
      strict: true, noEmit: true, skipLibCheck: true, types: [],
      module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, target: ts.ScriptTarget.ES2022
    });
    const errors = ts.getPreEmitDiagnostics(program);
    if (errors.length) throw new Error(ts.formatDiagnosticsWithColorAndContext(errors, {
      getCanonicalFileName: path => path, getCurrentDirectory: () => cwd, getNewLine: () => "\n"
    }));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
