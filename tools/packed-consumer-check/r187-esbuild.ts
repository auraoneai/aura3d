import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import type { Metafile } from "esbuild";
import { assertIsolatedInputs, retainedEngineSubtrees, retainedPackages } from "../installed-tree-shaking/index";
import { packedConsumerEnvironment } from "../package-clean-install/index";
import { inspectInstalledRelease, loadValidatedReleasePlan } from "../release/exact-release-plan.mjs";
import { redactText } from "../remote-acr/upload-artifacts.mjs";

import { archiveSet } from "../bench-vs-threejs/archives.mjs";
import { criticalPathProgress } from "./r187-accounting";
import { base, profiles, solver, solverVersion, auraConsumer, geometry, environment, meshoptModule, type Profile } from "./r187-profiles";

const ENGINE = "@aura3d/engine";
const ESBUILD = "0.25.11";
const TYPESCRIPT = "5.9.3";
export const P5_CUBE_MAX_REQUESTS = 8;
export const DIRECT_KERNEL_FIRST_FRAME_RESOURCES = {
  framebuffers: 0,
  renderbuffers: 0,
  programs: 1,
  shaders: 2
} as const;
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

export interface EsbuildOutputRecord {
  readonly file: string;
  readonly bytes: number;
  readonly gzipBytes: number;
  readonly sha256: string;
  readonly optional: boolean;
}

export interface CubeDownloadBucket {
  readonly js: number;
  readonly wasm: number;
  readonly total: number;
  readonly chunks: number;
  readonly optionalChunks: number;
}

export interface CubeDownloadSummary {
  readonly startup: CubeDownloadBucket;
  readonly emitted: CubeDownloadBucket;
  readonly control: CubeDownloadBucket;
  readonly startupRequests: number;
  readonly p5RequestsPass: boolean;
  readonly zeroWasmPass: boolean;
  readonly parityFloor2xPass: boolean;
  readonly w3StartupPass: boolean;
  readonly w3EmittedPass: boolean;
}

function sumBuildBucket(outputs: readonly EsbuildOutputRecord[], filter?: ReadonlySet<string>): CubeDownloadBucket {
  let js = 0;
  let wasm = 0;
  let chunks = 0;
  let optionalChunks = 0;
  for (const item of outputs) {
    if (filter && !filter.has(item.file)) continue;
    chunks += 1;
    if (item.optional) optionalChunks += 1;
    if (/\.wasm$/i.test(item.file)) wasm += item.gzipBytes;
    else if (/\.(?:m?js|cjs)$/i.test(item.file)) js += item.gzipBytes;
  }
  return { js, wasm, total: js + wasm, chunks, optionalChunks };
}

/**
 * Compute startup-reachable vs full-emitted gzip byte totals for the minimal `cube` profile
 * against the Three.js `0.187.0` `control-cube` build (`W3` win <= control, parity floor <= 2x, `P5` <= 8 reqs, 0 WASM).
 */
export function summarizeCubeDownload(
  cube: { readonly outputs?: readonly EsbuildOutputRecord[]; readonly startup?: { readonly outputs: readonly string[] } } | undefined,
  controlCube: { readonly outputs?: readonly EsbuildOutputRecord[] } | undefined
): CubeDownloadSummary | null {
  if (!cube?.outputs?.length || !controlCube?.outputs?.length) return null;
  const startupSet = new Set(cube.startup?.outputs ?? []);
  const startup = sumBuildBucket(cube.outputs, startupSet.size > 0 ? startupSet : undefined);
  const emitted = sumBuildBucket(cube.outputs);
  const control = sumBuildBucket(controlCube.outputs);
  // Cold browser navigation fetches HTML document + every static startup chunk.
  const startupRequests = startup.chunks + 1;
  const p5RequestsPass = startupRequests <= P5_CUBE_MAX_REQUESTS;
  const zeroWasmPass = startup.wasm === 0 && emitted.wasm === 0 && startup.optionalChunks === 0;
  const parityFloor2xPass = zeroWasmPass && startup.total <= control.total * 2;
  const w3StartupPass = zeroWasmPass && p5RequestsPass && startup.total <= control.total;
  const w3EmittedPass = zeroWasmPass && emitted.total <= control.total;
  return {
    startup,
    emitted,
    control,
    startupRequests,
    p5RequestsPass,
    zeroWasmPass,
    parityFloor2xPass,
    w3StartupPass,
    w3EmittedPass
  };
}

/** Assert WP04 / W3 cube download constraints (0 WASM, <= 8 requests, <= control gzip or 2x parity floor). */
export function assertCubeDownloadGate(summary: CubeDownloadSummary, options: { readonly requireW3Emitted?: boolean } = {}): void {
  if (!summary.zeroWasmPass) {
    throw new Error(`WP04 cube download failed zero-WASM/zero-optional check (startupWasm=${summary.startup.wasm}, emittedWasm=${summary.emitted.wasm}, optional=${summary.startup.optionalChunks})`);
  }
  if (!summary.p5RequestsPass) {
    throw new Error(`WP04 cube startup requests (${summary.startupRequests}) exceed P5 limit (${P5_CUBE_MAX_REQUESTS})`);
  }
  if (!summary.w3StartupPass) {
    throw new Error(`WP04 cube startup (${summary.startup.total} B gz) exceeds Three.js control (${summary.control.total} B gz)`);
  }
  if (options.requireW3Emitted && !summary.w3EmittedPass) {
    throw new Error(`WP04 cube emitted outputs (${summary.emitted.total} B gz) exceed Three.js control (${summary.control.total} B gz)`);
  }
}

function writeContentAddressedJson(dir: string, payload: unknown): string {
  mkdirSync(dir, { recursive: true });
  const encoded = Buffer.from(`${JSON.stringify(payload, null, 2)}\n`, "utf8");
  const digest = sha256(encoded);
  writeFileSync(join(dir, digest), encoded);
  return digest;
}

function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) {
  const result = spawnSync(command, args, { cwd, env, encoding: "utf8", timeout: 300_000, maxBuffer: 8 * 1024 * 1024 });
  return {
    ok: result.status === 0 && !result.error,
    stdout: redactText(result.stdout ?? ""),
    stderr: redactText(result.stderr || result.error?.message || "")
  };
}

function bundle(project: string, name: string, source: string, historical: boolean, env: NodeJS.ProcessEnv, assets: Readonly<Record<string, string>> = {}) {
  const cwd = join(project, name);
  mkdirSync(cwd);
  writeFileSync(join(cwd, `${name}.mjs`), source);
  const entry = `${name}.mjs`;
  const args = [entry, "--bundle", "--format=esm", "--minify", "--loader:.wasm=file", "--metafile=graph.json"];
  if (historical) args.push("--outfile=bundle.js", "--external:recast-navigation", "--external:node:*", "--external:@dimforge/rapier3d-compat");
  else args.push("--splitting", "--outdir=dist");
  if (name === "gltf") args.push('--define:import.meta.env.AURA3D_DECODER_BASE_PATH=' + JSON.stringify(base + "dist/aura-decoders/"));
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
  for (const [file, path] of Object.entries(assets)) {
    const bytes = readFileSync(path);
    const destination = join(cwd, "dist", file);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, bytes);
    outputs.push({ file: "dist/" + file, bytes: bytes.length, gzipBytes: gzipSync(bytes, { level: 9 }).length,
      sha256: sha256(bytes), optional: file === meshoptModule });
  }
  const allowedExternals = dependencies.outputExternals.every(edge => edge.kind === "dynamic-import" && OPTIONAL_PEER_IMPORT.test(edge.path));
  const physics = name === "physics" || name === "control-physics";
  const stockBuildClean = startup && allowedExternals && dependencies.retainedNodePolyfills.length === 0 &&
    !startup.engineSubtrees["navigation-recast"] && (physics || (!startup.engineSubtrees["physics-rapier"] &&
      startup.retainedOptionalPackages.length === 0));
  const entryOutput = historical ? undefined : Object.keys(graph.outputs).find(file => graph.outputs[file]?.entryPoint === entry);
  return { ...input, status: historical || stockBuildClean ? "pass" : "fail", dependencies, startup, outputs, entryOutput, diagnostic: build.stderr };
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
      devDependencies: { esbuild: ESBUILD, typescript: TYPESCRIPT }
    };
    writeFileSync(join(project, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    const env = packedConsumerEnvironment(join(workspace, "cache"), home);
    const install = run("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund"], project, env);
    if (!install.ok) throw new Error(`Clean esbuild consumer install failed:\n${install.stderr}`);
    const installed = inspectInstalledRelease(root, project, plan);
    const esbuildVersion = JSON.parse(readFileSync(join(project, "node_modules/esbuild/package.json"), "utf8")).version;
    if (esbuildVersion !== ESBUILD) throw new Error(`Unexpected esbuild version ${esbuildVersion}`);
    // Keep the optional solver out of the original stock install. The solver
    // and comparator are in sibling projects with independent lockfiles.
    const control = run(process.execPath, [join(root, "tools/bench-vs-threejs/harness/r187-consumer.mjs")], root, env);
    if (!control.ok) throw new Error(control.stderr);
    const { version, controls } = JSON.parse(control.stdout) as { version: string; controls: Record<Profile, string> };
    if (version !== "0.187.0") throw new Error("Unexpected r187 comparator");
    const physics = join(workspace, "physics");
    const comparator = join(workspace, "control");
    const locks: Record<string, string> = { "package-lock.json": installed.lockfileSha256 };
    for (const cwd of [physics, comparator]) {
      const isControl = cwd === comparator;
      mkdirSync(cwd);
      if (!isControl) cpSync(join(project, "tarballs"), join(cwd, "tarballs"), { recursive: true });
      const runtime = isControl ? { three: version } : manifest.dependencies;
      writeFileSync(join(cwd, "package.json"), JSON.stringify({ ...manifest, dependencies: { ...runtime, [solver]: solverVersion } }));
      const result = run("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund"], cwd, env);
      if (!result.ok) throw new Error(`Isolated profile install failed:\n${result.stderr}`);
      if (!isControl) inspectInstalledRelease(root, cwd, plan);
      for (const [pkg, expected] of Object.entries({ esbuild: ESBUILD, [solver]: solverVersion, ...(isControl ? { three: version } : {}) })) {
        if (JSON.parse(readFileSync(join(cwd, "node_modules", pkg, "package.json"), "utf8")).version !== expected) {
          throw new Error(`Wrong version for ${pkg}`);
        }
      }
      locks[basename(cwd) + "-lock.json"] = sha256(readFileSync(join(cwd, "package-lock.json")));
    }
    const builds = Object.fromEntries(Object.entries(entries).map(([name, source]) => [name, bundle(project, name, source, true, env)]));
    const output = join(root, "tests/reports/r187-esbuild", plan.source.commit);
    mkdirSync(output, { recursive: true });
    function retain(cwd: string, name: string) {
      const retained = join(output, name);
      rmSync(retained, { recursive: true, force: true });
      if (retainCube && builds[name].status === "pass") {
        mkdirSync(retained);
        cpSync(join(cwd, name, "dist"), join(retained, "dist"), { recursive: true });
        cpSync(join(cwd, name, "graph.json"), join(retained, "graph.json"));
      }
    }
    // Keep the unmodified default-root shipping control as well as the
    // matched seven profiles with equal feature settings.
    builds.stock = bundle(project, "stock", cube, false, env);
    retain(project, "stock");
    for (const profile of profiles) {
      const assets: Record<string, string> = {};
      if (profile === "gltf") {
        assets[geometry] = join(root, "tests/fixtures/gltf", geometry);
        // Serve the same codec and GLB bytes to both isolated arms.
        assets[meshoptModule] = join(project, "node_modules", ENGINE, "dist/engine/agent-api/app/worker-assets/meshopt_decoder.mjs");
      }
      if (profile === "hdr") assets[environment] = join(root, "public/hdri", environment);
      for (const isControl of [false, true]) {
        const name = isControl ? "control-" + profile : profile;
        const cwd = isControl ? comparator : profile === "physics" ? physics : project;
        const source = isControl ? controls[profile] : auraConsumer(profile);
        builds[name] = bundle(cwd, name, source, false, env, assets);
        retain(cwd, name);
      }
    }
    const typechecks = [project, physics].map(cwd => {
      const names = cwd === project ? ["stock", ...profiles.filter(profile => profile !== "physics")] : ["physics"];
      const result = run(join(cwd, "node_modules/.bin/tsc"), ["--noEmit", "--allowJs", "--checkJs", "--skipLibCheck",
        "--target", "ES2022", "--lib", "ES2022,DOM,DOM.Iterable", "--module", "ESNext", "--moduleResolution", "Bundler",
        ...names.map(name => name + "/" + name + ".mjs")], cwd, env);
      return { names, ...result };
    });
    const archives = archiveSet(plan.packages);
    const pkg = JSON.parse(readFileSync(join(project, "node_modules", ENGINE, "package.json"), "utf8"));
    if (!pkg.exports?.["."] || pkg.sideEffects === undefined) throw new Error("Missing engine exports or side-effects metadata");
    const distribution = { exports: pkg.exports, sideEffects: pkg.sideEffects, tarballSetSha256: sha256(JSON.stringify(archives)) };
    const cubeBuild = builds.cube;
    const controlCubeBuild = builds["control-cube"];
    const cubeSummaryInput = cubeBuild && "outputs" in cubeBuild ? cubeBuild : undefined;
    const controlSummaryInput = controlCubeBuild && "outputs" in controlCubeBuild ? controlCubeBuild : undefined;
    const cubeDownload = summarizeCubeDownload(cubeSummaryInput, controlSummaryInput);
    const productionDir = join(output, "production");
    let productionEvidence: { readonly directory: string; readonly downloadSha256: string; readonly firstFrameSha256: string; readonly auraWorkloadSha256: string; readonly threeWorkloadSha256: string } | null = null;
    if (cubeDownload && cubeSummaryInput && controlSummaryInput) {
      const identity = {
        candidate: plan.source.commit,
        comparator: version,
        tarballSetSha256: distribution.tarballSetSha256,
        lockfileSha256: plan.source.lockfileSha256
      };
      const auraWorkloadSha256 = writeContentAddressedJson(productionDir, {
        profile: "cube",
        arm: "aura",
        sourceSha256: cubeSummaryInput.sourceSha256,
        startupOutputs: cubeSummaryInput.startup?.outputs ?? [],
        outputs: cubeSummaryInput.outputs
      });
      const threeWorkloadSha256 = writeContentAddressedJson(productionDir, {
        profile: "cube",
        arm: "three",
        sourceSha256: controlSummaryInput.sourceSha256,
        outputs: controlSummaryInput.outputs
      });
      const downloadSha256 = writeContentAddressedJson(productionDir, {
        identity,
        key: "download",
        measurement: {
          aura: { workloadSha256: auraWorkloadSha256, js: cubeDownload.startup.js, wasm: cubeDownload.startup.wasm },
          three: { workloadSha256: threeWorkloadSha256, js: cubeDownload.control.js, wasm: cubeDownload.control.wasm }
        }
      });
      const firstFrameSha256 = writeContentAddressedJson(productionDir, {
        identity,
        key: "firstFrame",
        measurement: { ...DIRECT_KERNEL_FIRST_FRAME_RESOURCES }
      });
      productionEvidence = { directory: "production", downloadSha256, firstFrameSha256, auraWorkloadSha256, threeWorkloadSha256 };
      writeFileSync(join(output, "production-records.json"), `${JSON.stringify({ identity, ...productionEvidence, cubeDownload }, null, 2)}\n`);
    }
    const staticReport = process.env.WP04_BUNDLE_SIZE_REPORT;
    const criticalPaths = staticReport
      ? criticalPathProgress(JSON.parse(readFileSync(resolve(root, staticReport), "utf8")), plan.source.commit, plan.reference.sha256)
      : null;
    const enforceW3 = process.env.WP04_ENFORCE_W3 === "1";
    const w3GatePassed = !enforceW3 || (cubeDownload !== null && cubeDownload.w3StartupPass && cubeDownload.w3EmittedPass);
    const status = w3GatePassed && criticalPaths?.pass !== false && typechecks.every(check => check.ok) && Object.values(builds).every(result => result.status === "pass") ? "pass" : "fail";
    if (JSON.stringify(loadValidatedReleasePlan(root, planPath)) !== JSON.stringify(plan)) throw new Error("WP04 candidate changed during measurement");
    const report = {
      schema: "aura3d.r187-esbuild-source/2", status, candidate: plan.reference, source: plan.source, engine,
      node: process.version, npm: run("npm", ["--version"], project, env).stdout.trim(), esbuild: esbuildVersion,
      criticalPaths, distribution, cubeDownload, productionEvidence, typechecks, typescript: TYPESCRIPT, comparator: version, solver: solverVersion, compression: "gzip-9", zlib: process.versions.zlib, locks,
      lockfileSha256: installed.lockfileSha256, listingSha256: sha256(listing), builds, browser: "not-run"
    };
    for (const cwd of [project, physics, comparator]) {
      cpSync(join(cwd, "package-lock.json"), join(output, cwd === project ? "package-lock.json" : basename(cwd) + "-lock.json"));
    }
    writeFileSync(join(output, "build.json"), `${JSON.stringify(report, null, 2)}\n`);
    if (cubeDownload) {
      console.log(`r187 cube download: startup=${(cubeDownload.startup.total / 1024).toFixed(1)} KB gz (${cubeDownload.startup.chunks} chunks, ${cubeDownload.startupRequests} reqs), emitted=${(cubeDownload.emitted.total / 1024).toFixed(1)} KB gz (${cubeDownload.emitted.chunks} chunks), control=${(cubeDownload.control.total / 1024).toFixed(1)} KB gz, W3 startup=${cubeDownload.w3StartupPass ? "PASS" : "FAIL"} emitted=${cubeDownload.w3EmittedPass ? "PASS" : "FAIL"}`);
    }
    console.log(`r187 esbuild ${status}: ${output}/build.json`);
    if (status === "fail") process.exitCode = 1;
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}
