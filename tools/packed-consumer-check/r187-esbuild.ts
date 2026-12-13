import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import type { Metafile } from "esbuild";
import { assertIsolatedInputs, retainedEngineSubtrees, retainedPackages } from "../installed-tree-shaking/index";
import { packedConsumerEnvironment } from "../package-clean-install/index";
import { inspectInstalledRelease, loadValidatedReleasePlan } from "../release/exact-release-plan.mjs";
import { redactText } from "../remote-acr/upload-artifacts.mjs";
import { CUBE_REQUEST_LIMIT } from "./r187-cube-budget";
import { wp04Profiles } from "./r187-profiles";

const ENGINE = "@aura3d/engine";
const ESBUILD = "0.25.11";
const HISTORICAL = ["glass", "snap", "paired", "omit"] as const;
const OPTIONAL_PACKAGE = /(?:^|\/)(?:@aura3d\/navigation-recast|recast-navigation|@recast-navigation\/[^/]+|@aura3d\/physics-rapier|@dimforge\/rapier3d-compat)(?:\/|$)/u;
const PACKED_OPTIONAL_ADAPTER = /(?:^|\/)node_modules\/@aura3d\/engine\/dist\/(?:navigation-recast|physics-rapier)\//u;
const OPTIONAL_PEER_IMPORT = /^(?:@dimforge\/rapier3d-compat|recast-navigation(?:\/generators)?)$/u;
const NODE_POLYFILL = /^(?:node-stdlib-browser|node-libs-browser|@jspm\/core|.*node-polyfills.*)$/u;
const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

export function historicalEsbuildEntries(listing: string): Record<string, string> {
  const fences = [...listing.matchAll(/^## ([\w-]+)\.mjs\r?\n\r?\n```js\r?\n([\s\S]*?)^```\s*$/gm)];
  return Object.fromEntries(HISTORICAL.map(name => {
    const sources = fences.filter(fence => fence[1] === name);
    if (sources.length !== 1) throw new Error(`Expected exactly one ${name}.mjs listing`);
    return [name, sources[0]![2]!];
  }));
}

export function esbuildDependencyReport(metafile: Metafile) {
  const moduleEdges = Object.entries(metafile.inputs).flatMap(([importer, input]) =>
    input.imports.flatMap(edge =>
      PACKED_OPTIONAL_ADAPTER.test(edge.path.replaceAll("\\", "/"))
        || [edge.original, edge.path].some(name => name && (isBuiltin(name) || OPTIONAL_PACKAGE.test(name)))
        ? [{ importer, ...edge }]
        : []));
  const outputExternals = Object.entries(metafile.outputs).flatMap(([output, file]) =>
    file.imports.filter(edge => edge.external).map(edge => ({ output, ...edge })));
  const packages = retainedPackages(metafile);
  const engineSubtrees = retainedEngineSubtrees(metafile);
  const retainedOptionalPackages = Object.keys(packages).filter(name => packages[name]! > 0 && OPTIONAL_PACKAGE.test(name));
  const retainedNodePolyfills = Object.keys(packages).filter(name => packages[name]! > 0 && NODE_POLYFILL.test(name));
  return { moduleEdges, outputExternals, retainedOptionalPackages, retainedNodePolyfills, engineSubtrees };
}

/** Static output closure of the cube, including shared chunks. Browser receipts
 * separately measure dynamic imports that the app actually invokes at startup. */
export function stockCubeStartup(metafile: Metafile, entry: string) {
  const queue = Object.keys(metafile.outputs).filter(output => metafile.outputs[output]?.entryPoint === entry);
  if (queue.length !== 1) throw new Error(`Expected one stock esbuild output for ${entry}`);
  const startup: Metafile = { inputs: {}, outputs: {} };
  while (queue.length) {
    const path = queue.pop()!;
    if (startup.outputs[path]) continue;
    const output = metafile.outputs[path];
    if (!output) throw new Error(`Missing esbuild output ${path}`);
    startup.outputs[path] = output;
    for (const edge of output.imports) {
      if (!edge.external && edge.kind !== "dynamic-import") queue.push(edge.path);
    }
  }
  const { retainedOptionalPackages, retainedNodePolyfills, engineSubtrees } = esbuildDependencyReport(startup);
  return { outputs: Object.keys(startup.outputs).sort(), retainedOptionalPackages, retainedNodePolyfills, engineSubtrees };
}

function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) {
  const result = spawnSync(command, args, { cwd, env, encoding: "utf8", timeout: 300_000, maxBuffer: 8 * 1024 * 1024 });
  return {
    ok: result.status === 0 && !result.error,
    stdout: redactText(result.stdout ?? ""),
    stderr: redactText(result.stderr || result.error?.message || "")
  };
}

function bundle(project: string, name: string, source: string, historical: boolean, env: NodeJS.ProcessEnv) {
  const cwd = join(project, name);
  mkdirSync(cwd);
  writeFileSync(join(cwd, `${name}.mjs`), source);
  const entry = `${name}.mjs`;
  const args = [entry, "--bundle", "--format=esm", "--minify", "--loader:.wasm=file", "--metafile=graph.json"];
  if (historical) args.push("--outfile=bundle.js", "--external:recast-navigation", "--external:node:*", "--external:@dimforge/rapier3d-compat");
  else args.push("--splitting", "--outdir=dist");
  const build = run(join(project, "node_modules/.bin/esbuild"), args, cwd, env);
  const input = { args, sourceSha256: sha256(source) };
  if (!build.ok) return { ...input, status: "fail", diagnostic: build.stderr };
  const graph = JSON.parse(readFileSync(join(cwd, "graph.json"), "utf8")) as Metafile;
  assertIsolatedInputs(project, Object.keys(graph.inputs).map(path => resolve(cwd, path)));
  const dependencies = esbuildDependencyReport(graph);
  const startup = historical ? undefined : stockCubeStartup(graph, entry);
  const outputs = Object.entries(graph.outputs).map(([file, output]) => {
    const bytes = readFileSync(join(cwd, file));
    const optional = Object.entries(output.inputs).some(([path, input]) => {
      const normalized = path.replaceAll("\\", "/");
      return input.bytesInOutput > 0 && (PACKED_OPTIONAL_ADAPTER.test(normalized) || OPTIONAL_PACKAGE.test(normalized));
    });
    return { file, bytes: bytes.length, gzipBytes: gzipSync(bytes, { level: 9 }).length, sha256: sha256(bytes), optional };
  });
  const allowedExternals = dependencies.outputExternals.every(edge => edge.kind === "dynamic-import" && OPTIONAL_PEER_IMPORT.test(edge.path));
  const stockBuildClean = startup && allowedExternals && startup.retainedOptionalPackages.length === 0 &&
    dependencies.retainedNodePolyfills.length === 0 && !startup.engineSubtrees["navigation-recast"] &&
    !startup.engineSubtrees["physics-rapier"];
  const entryOutput = historical ? undefined : Object.keys(graph.outputs).find(file => graph.outputs[file]?.entryPoint === entry);
  const staticRequests = startup && 1 + startup.outputs.length;
  const withinCubeBudget = name !== "cube" || (staticRequests !== undefined && staticRequests <= CUBE_REQUEST_LIMIT);
  return { ...input, status: (name !== "cube" || stockBuildClean) && withinCubeBudget ? "pass" : "fail",
    dependencies, startup, staticRequests, outputs, entryOutput, diagnostic: build.stderr };
}

export function checkR187Esbuild(root: string, planPath: string, retainCube = false): void {
  const plan = loadValidatedReleasePlan(root, planPath);
  const engine = plan?.packages.find(pkg => pkg.name === ENGINE);
  if (!plan || !engine || !/^[a-f0-9]{40}$/u.test(plan.source.commit)) throw new Error("An exact candidate release plan with the engine archive is required");
  const listing = readFileSync(join(root, "docs/comparisons/threejs-r187-parity/plan/evidence/probes.md"), "utf8");
  const entries = historicalEsbuildEntries(listing);
  const cube = readFileSync(join(root, "tools/packed-consumer-check/r187-cube.mjs"), "utf8");
  const workspace = mkdtempSync(join(tmpdir(), "aura3d-r187-esbuild-"));
  try {
    const project = join(workspace, "consumer");
    const home = join(workspace, "home");
    mkdirSync(home);
    mkdirSync(join(project, "tarballs"), { recursive: true });
    const archive = join("tarballs", basename(engine.tarball));
    cpSync(resolve(root, engine.tarball), join(project, archive));
    const manifest = {
      name: "r187-esbuild-consumer", version: "0.0.0", private: true, type: "module",
      dependencies: { [ENGINE]: `file:./${archive}` },
      devDependencies: { esbuild: ESBUILD }
    };
    writeFileSync(join(project, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    const env = packedConsumerEnvironment(join(workspace, "cache"), home);
    const install = run("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund"], project, env);
    if (!install.ok) throw new Error(`Clean esbuild consumer install failed:\n${install.stderr}`);
    const installed = inspectInstalledRelease(root, project, plan);
    const esbuildVersion = JSON.parse(readFileSync(join(project, "node_modules/esbuild/package.json"), "utf8")).version;
    if (esbuildVersion !== ESBUILD) throw new Error(`Unexpected esbuild version ${esbuildVersion}`);
    const builds = Object.fromEntries(Object.entries(entries).map(([name, source]) => [name, bundle(project, name, source, true, env)]));
    builds.cube = bundle(project, "cube", cube, false, env);
    const physicsProject = join(workspace, "physics-consumer");
    mkdirSync(physicsProject);
    cpSync(join(project, "tarballs"), join(physicsProject, "tarballs"), { recursive: true });
    writeFileSync(join(physicsProject, "package.json"), JSON.stringify({
      ...manifest, dependencies: { ...manifest.dependencies, "@dimforge/rapier3d-compat": "0.20.0" },
    }));
    const physicsInstall = run("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund"], physicsProject, env);
    if (!physicsInstall.ok) throw new Error(`Clean physics consumer install failed:\n${physicsInstall.stderr}`);
    const physicsLock = inspectInstalledRelease(root, physicsProject, plan).lockfileSha256;
    const profiles = Object.fromEntries(Object.entries(wp04Profiles).map(([name, profile]) => {
      const physics = name === "physics-game";
      const build = bundle(physics ? physicsProject : project, name, profile.source, false, env);
      const startup = "outputs" in build
        ? build.outputs.filter(output => build.startup?.outputs.includes(output.file))
        : undefined;
      return [name, {
        ...build,
        lockfileSha256: physics ? physicsLock : installed.lockfileSha256,
        staticBytes: startup?.reduce((bytes, output) => bytes + output.bytes, 0),
        staticGzipBytes: startup?.reduce((bytes, output) => bytes + output.gzipBytes, 0),
        assets: profile.assets.map(path => {
          const data = readFileSync(join(root, path));
          return { path, bytes: data.length, sha256: sha256(data) };
        }),
        sessionRequests: null, firstUsefulFrameMs: null,
      }];
    }));
    const status = [...Object.values(builds), ...Object.values(profiles)].every(result => result.status === "pass") ? "pass" : "fail";
    const report = {
      schema: "aura3d.r187-esbuild-source/1", status, candidate: plan.reference, source: plan.source, engine,
      node: process.version, npm: run("npm", ["--version"], project, env).stdout.trim(), esbuild: esbuildVersion,
      lockfileSha256: installed.lockfileSha256, listingSha256: sha256(listing), builds, profiles, browser: "not-run"
    };
    const output = join(root, "tests/reports/r187-esbuild", plan.source.commit);
    mkdirSync(output, { recursive: true });
    if (retainCube) {
      const retainedCube = join(output, "cube");
      rmSync(retainedCube, { recursive: true, force: true });
      if ("entryOutput" in builds.cube && builds.cube.entryOutput) {
        cpSync(join(project, "cube", "dist"), join(retainedCube, "dist"), { recursive: true });
      }
    }
    const lockfile = join(project, "package-lock.json");
    cpSync(lockfile, join(output, "package-lock.json"));
    cpSync(join(physicsProject, "package-lock.json"), join(output, "physics-package-lock.json"));
    writeFileSync(join(output, "build.json"), `${JSON.stringify(report, null, 2)}\n`);
    console.log(`r187 esbuild ${status}: ${output}/build.json`);
    if (status === "fail") process.exitCode = 1;
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}
