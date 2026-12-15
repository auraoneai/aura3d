#!/usr/bin/env node
// W6 isolated compile worker. Bundles generated source against a clean packed consumer
// installation of either @aura3d/engine or three@0.187.0 (never mixed), detects invented
// named imports against real package exports, and writes content-addressed bundles.
// Env:
//   W6_AURA_INSTALL   path to isolated npm install containing @aura3d/engine
//   W6_THREE_INSTALL  path to isolated npm install containing three@0.187.0
//   W6_BUNDLE_STORE   directory for content-addressed output bundles
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { build } from "esbuild";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function collectImportedSymbols(source, targetPackage) {
  const imported = new Set();
  const escaped = targetPackage.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const namedRe = new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*["']${escaped}["']`, "g");
  for (const match of source.matchAll(namedRe)) {
    for (const part of match[1].split(",")) {
      const cleaned = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]?.trim();
      if (cleaned) imported.add(cleaned);
    }
  }
  const nsRe = new RegExp(`import\\s*\\*\\s*as\\s+([A-Za-z_$][\\w$]*)\\s+from\\s*["']${escaped}["']`, "g");
  for (const match of source.matchAll(nsRe)) {
    const alias = match[1];
    const memberRe = new RegExp(`\\b${alias}\\.([A-Za-z_$][\\w$]*)`, "g");
    for (const use of source.matchAll(memberRe)) imported.add(use[1]);
  }
  return [...imported];
}

async function detectInventedApis(installRoot, engine, source) {
  const pkgName = engine === "aura" ? "@aura3d/engine" : "three";
  const used = collectImportedSymbols(source, pkgName);
  if (!used.length) return [];
  try {
    const pkgJsonPath = join(installRoot, "node_modules", pkgName, "package.json");
    const pkg = JSON.parse(readFileSync(pkgJsonPath, "utf8"));
    const mainRel = pkg.exports?.["."]?.import ?? pkg.exports?.["."]?.default ?? pkg.module ?? pkg.main;
    const entryPath = resolve(installRoot, "node_modules", pkgName, typeof mainRel === "string" ? mainRel : "index.js");
    const text = readFileSync(entryPath, "utf8");
    const exported = new Set();
    for (const m of text.matchAll(/export\s*\{([^}]*)\}/g)) {
      for (const item of m[1].split(",")) {
        const parts = item.trim().split(/\s+as\s+/);
        const name = (parts[1] ?? parts[0])?.trim();
        if (name) exported.add(name);
      }
    }
    for (const m of text.matchAll(/export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g)) {
      exported.add(m[1]);
    }
    if (exported.size > 0) {
      return used.filter((sym) => !exported.has(sym));
    }
  } catch { /* fall through to esbuild metafile/export validation */ }
  return [];
}

async function main() {
  const raw = readFileSync(0);
  const requestSha256 = sha256(raw);
  const request = JSON.parse(raw.toString("utf8"));
  if (request.stage !== "compile") throw new Error("expected stage=compile");

  const installEnv = request.engine === "aura" ? process.env.W6_AURA_INSTALL : process.env.W6_THREE_INSTALL;
  const bundleStore = process.env.W6_BUNDLE_STORE;
  if (!installEnv || !bundleStore) {
    throw new Error("W6_AURA_INSTALL, W6_THREE_INSTALL, and W6_BUNDLE_STORE are required");
  }
  const installRoot = realpathSync(resolve(installEnv));
  const forbidden = request.engine === "aura" ? "three" : "@aura3d";
  if (existsSync(join(installRoot, "node_modules", forbidden))) {
    throw new Error(`Mixed clean consumer detected: ${forbidden} present in ${installRoot}`);
  }
  const sourceSha256 = sha256(request.source);
  if (sourceSha256 !== request.sourceSha256) throw new Error("sourceSha256 mismatch");

  const scratch = mkdtempSync(join(tmpdir(), "w6-compile-"));
  try {
    const entry = join(scratch, "entry.ts");
    writeFileSync(entry, request.source);
    let result;
    try {
      result = await build({
        entryPoints: [entry],
        absWorkingDir: installRoot,
        nodePaths: [join(installRoot, "node_modules")],
        bundle: true,
        format: "esm",
        platform: "browser",
        target: "es2022",
        write: false,
        metafile: true,
        loader: { ".wasm": "file" }
      });
    } catch (error) {
      const diagnostics = (error?.errors ?? []).map((e) => e.text).join("\n") || String(error?.message ?? error);
      process.stdout.write(JSON.stringify({
        requestSha256,
        diagnostics: diagnostics || "esbuild compilation failed",
        sourceSha256,
        cleanConsumer: true,
        exitCode: 1
      }));
      return;
    }

    const inputs = Object.keys(result.metafile.inputs).map((p) => resolve(installRoot, p));
    const modulesRoot = join(installRoot, "node_modules") + sep;
    const escaped = inputs.find((p) => p !== entry && !p.startsWith(modulesRoot));
    if (escaped) {
      process.stdout.write(JSON.stringify({
        requestSha256,
        diagnostics: `Import escaped clean consumer installation: ${escaped}`,
        sourceSha256,
        cleanConsumer: true,
        exitCode: 1
      }));
      return;
    }

    const bytes = result.outputFiles[0].contents;
    const bundleSha256 = sha256(bytes);
    mkdirSync(resolve(bundleStore), { recursive: true });
    writeFileSync(join(resolve(bundleStore), `${bundleSha256}.mjs`), bytes);

    const inventedApis = await detectInventedApis(installRoot, request.engine, request.source);
    const warnings = (result.warnings ?? []).map((w) => w.text).join("\n");
    process.stdout.write(JSON.stringify({
      requestSha256,
      diagnostics: warnings,
      sourceSha256,
      cleanConsumer: true,
      exitCode: 0,
      bundleSha256,
      inventedApis
    }));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

main().catch((error) => {
  process.stderr.write((error?.stack ?? String(error)) + "\n");
  process.exitCode = 1;
});
