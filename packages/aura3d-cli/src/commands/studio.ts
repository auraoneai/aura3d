/**
 * Aura3D 6.4.0 (UE5 Pillar 4) — Live Browser Viewport Studio & AST Code-Sync CLI Command:
 * `aura3d studio [entry] [--port 4178] [--mcp] [--apply-patch <patch.json>] [--dry-run] [--write-diff <out.diff>]`
 *
 * Provides:
 *  - Strict CLI argument parser (`parseStudioArgs`) with RangeError validation.
 *  - Framework-agnostic dev middleware (`createStudioDevMiddleware`) for live dev TypeScript
 *    provenance stamping (`stampSourceProvenance`), safe surgical patch writeback
 *    (`applyScenePatchToTypeScript`), and unified MCP bridge routing (`ViewportStudio`).
 *  - Verifiable `--apply-patch` / `--dry-run` execution and optional HTTP bridge server
 *    (`startStudioBridgeServer`, `runStudioCommand`).
 */

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import {
  ViewportStudio,
  applyScenePatchToTypeScript,
  attachViewportStudio,
  parseScenePatch,
  stampSourceProvenance,
  type AppliedSourcePatchOp,
  type ScenePatch,
  type ScenePatchOperation,
  type SkippedSourcePatchOp,
  type StampSourceProvenanceResult,
  type StudioMcpAction
} from "../../../engine/src/agent-api/studio/ViewportStudio.js";

export const DEFAULT_STUDIO_PORT = 4178;

export const STUDIO_USAGE =
  "aura3d studio [entry] [--port 4178] [--host 127.0.0.1] [--mcp] [--apply-patch <patch.json>] [--write-diff <out.diff>] [--dry-run] [--serve] [--cwd <dir>] [--json]";

export interface StudioCliOptions {
  readonly entry?: string;
  readonly port?: number;
  readonly host?: string;
  readonly mcp?: boolean;
  readonly applyPatch?: string;
  readonly writeDiff?: string;
  readonly dryRun?: boolean;
  readonly serve?: boolean;
  readonly cwd?: string;
  readonly json?: boolean;
}

export interface StudioPatchFileReport {
  readonly filePath: string;
  readonly absolutePath: string;
  readonly changed: boolean;
  readonly written: boolean;
  readonly appliedOps: readonly AppliedSourcePatchOp[];
  readonly skippedOps: readonly SkippedSourcePatchOp[];
  readonly unifiedDiff: string;
}

export interface StudioPatchWritebackReport {
  readonly ok: boolean;
  readonly dryRun: boolean;
  readonly files: readonly StudioPatchFileReport[];
  readonly totalAppliedOps: number;
  readonly totalSkippedOps: number;
  readonly combinedDiff: string;
}

export interface StudioMiddlewareRequest {
  readonly method: string;
  readonly url: string;
  readonly body?: string;
}

export interface StudioMiddlewareResponse {
  readonly status: number;
  readonly contentType: string;
  readonly body: string;
}

export interface StudioDevMiddlewareOptions {
  readonly rootDir: string;
  readonly entry: string;
  readonly mcpEnabled?: boolean;
  readonly studio?: ViewportStudio;
  readonly callees?: readonly string[];
}

export interface StudioDevMiddleware {
  readonly rootDir: string;
  readonly entry: string;
  readonly mcpEnabled: boolean;
  readonly studio: ViewportStudio;
  transformTypeScriptSource(code: string, filePath: string): StampSourceProvenanceResult;
  applyPatchToDisk(patch: ScenePatch, options?: { readonly dryRun?: boolean }): StudioPatchWritebackReport;
  handleRequest(req: StudioMiddlewareRequest): Promise<StudioMiddlewareResponse | null>;
  asHttpHandler(): (req: IncomingMessage, res: ServerResponse, next?: () => void) => Promise<void>;
}

export interface StudioBridgeServer {
  readonly host: string;
  readonly port: number;
  readonly url: string;
  readonly middleware: StudioDevMiddleware;
  readonly studio: ViewportStudio;
  close(): Promise<void>;
}

export interface StudioCommandReport {
  readonly ok: boolean;
  readonly mode: "apply-patch" | "dry-run" | "dev-plan" | "server";
  readonly dryRun: boolean;
  readonly cwd: string;
  readonly entry: string;
  readonly entryExists: boolean;
  readonly host: string;
  readonly port: number;
  readonly url: string;
  readonly mcpEnabled: boolean;
  readonly endpoints: {
    readonly health: string;
    readonly stamp: string;
    readonly patch: string;
    readonly mcp: string | null;
  };
  readonly stampedSites?: number;
  readonly patchPath?: string;
  readonly diffOutputPath?: string;
  readonly files: readonly StudioPatchFileReport[];
  readonly totalAppliedOps: number;
  readonly totalSkippedOps: number;
  readonly combinedDiff: string;
  readonly exitCode: number;
  readonly server?: StudioBridgeServer;
}

function normalizePosix(p: string): string {
  return p.replaceAll("\\", "/").replace(/^\.\//, "");
}

function validatePort(port: number): number {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new RangeError(`--port must be an integer in [1, 65535] (got ${String(port)}).`);
  }
  return port;
}

function assertConfinedPath(rootDir: string, targetPath: string, label: string): { absPath: string; relPath: string } {
  const absRoot = resolve(rootDir);
  const absTarget = resolve(absRoot, targetPath);
  const rel = relative(absRoot, absTarget);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new RangeError(`${label} "${targetPath}" escapes studio root directory "${absRoot}".`);
  }
  return { absPath: absTarget, relPath: normalizePosix(rel) };
}

function resolveDefaultEntry(cwd: string): string {
  const candidates = ["src/main.ts", "src/scene.ts", "src/index.ts", "main.ts"];
  for (const candidate of candidates) {
    if (existsSync(resolve(cwd, candidate))) return candidate;
  }
  return "src/main.ts";
}

export function parseStudioArgs(argv: readonly string[]): StudioCliOptions {
  let entry: string | undefined;
  let port: number | undefined;
  let host: string | undefined;
  let mcp = false;
  let applyPatch: string | undefined;
  let writeDiff: string | undefined;
  let dryRun = false;
  let serve = false;
  let cwd: string | undefined;
  let json = false;

  const readValue = (flag: string, idx: number): string => {
    const val = argv[idx + 1];
    if (val === undefined || val.startsWith("--")) {
      throw new RangeError(`Option ${flag} requires a value.`);
    }
    return val;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--port") {
      const raw = readValue(arg, i);
      port = validatePort(Number(raw));
      i++;
    } else if (arg.startsWith("--port=")) {
      port = validatePort(Number(arg.slice("--port=".length)));
    } else if (arg === "--host") {
      host = readValue(arg, i);
      i++;
    } else if (arg.startsWith("--host=")) {
      host = arg.slice("--host=".length);
    } else if (arg === "--mcp") {
      mcp = true;
    } else if (arg === "--apply-patch") {
      applyPatch = readValue(arg, i);
      i++;
    } else if (arg.startsWith("--apply-patch=")) {
      applyPatch = arg.slice("--apply-patch=".length);
    } else if (arg === "--write-diff") {
      writeDiff = readValue(arg, i);
      i++;
    } else if (arg.startsWith("--write-diff=")) {
      writeDiff = arg.slice("--write-diff=".length);
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--serve") {
      serve = true;
    } else if (arg === "--cwd") {
      cwd = readValue(arg, i);
      i++;
    } else if (arg.startsWith("--cwd=")) {
      cwd = arg.slice("--cwd=".length);
    } else if (arg === "--json") {
      json = true;
    } else if (arg.startsWith("-")) {
      throw new RangeError(`Unknown studio CLI flag "${arg}". Usage: ${STUDIO_USAGE}`);
    } else if (!entry) {
      entry = arg;
    } else {
      throw new RangeError(`Unexpected extra positional argument "${arg}". Usage: ${STUDIO_USAGE}`);
    }
  }

  if (host !== undefined && host.trim().length === 0) {
    throw new RangeError("--host must be a non-empty hostname or IP address.");
  }
  if (applyPatch !== undefined && applyPatch.trim().length === 0) {
    throw new RangeError("--apply-patch requires a non-empty file path.");
  }

  return {
    entry,
    port: port ?? DEFAULT_STUDIO_PORT,
    host: host?.trim() ?? "127.0.0.1",
    mcp,
    applyPatch,
    writeDiff,
    dryRun,
    serve,
    cwd,
    json
  };
}

function groupPatchOperationsByFile(
  patch: ScenePatch,
  fallbackEntry: string
): ReadonlyMap<string, ScenePatchOperation[]> {
  const groups = new Map<string, ScenePatchOperation[]>();
  const defaultFile = normalizePosix(patch.baseEntry ?? fallbackEntry);
  for (const op of patch.operations) {
    const targetFile = normalizePosix(op.provenance?.file ?? defaultFile);
    const list = groups.get(targetFile) ?? [];
    list.push(op);
    groups.set(targetFile, list);
  }
  return groups;
}

export function createStudioDevMiddleware(options: StudioDevMiddlewareOptions): StudioDevMiddleware {
  const rootDir = resolve(options.rootDir);
  const entry = normalizePosix(options.entry);
  const mcpEnabled = options.mcpEnabled === true;
  const studioInstance = options.studio ?? attachViewportStudio({ baseEntry: entry });

  const transformTypeScriptSource = (code: string, filePath: string): StampSourceProvenanceResult =>
    stampSourceProvenance(code, normalizePosix(filePath), { callees: options.callees });

  const applyPatchToDisk = (
    patch: ScenePatch,
    writeOptions: { readonly dryRun?: boolean } = {}
  ): StudioPatchWritebackReport => {
    const dryRun = writeOptions.dryRun === true;
    const grouped = groupPatchOperationsByFile(patch, entry);
    const files: StudioPatchFileReport[] = [];
    const diffs: string[] = [];
    let totalAppliedOps = 0;
    let totalSkippedOps = 0;

    for (const [relTarget, ops] of grouped.entries()) {
      const { absPath, relPath } = assertConfinedPath(rootDir, relTarget, "patch target file");
      if (!existsSync(absPath) || !statSync(absPath).isFile()) {
        throw new RangeError(`Patch target TypeScript file does not exist: ${absPath}`);
      }
      const original = readFileSync(absPath, "utf8");
      const filePatch: ScenePatch = {
        version: 1,
        generatedAtIso: patch.generatedAtIso,
        baseEntry: relPath,
        operations: ops
      };
      const result = applyScenePatchToTypeScript(original, filePatch, {
        filePath: relPath,
        callees: options.callees
      });

      let written = false;
      if (result.changed && !dryRun) {
        writeFileSync(absPath, result.code, "utf8");
        written = true;
      }
      if (result.unifiedDiff) diffs.push(result.unifiedDiff);
      totalAppliedOps += result.appliedOps.length;
      totalSkippedOps += result.skippedOps.length;

      files.push({
        filePath: relPath,
        absolutePath: absPath,
        changed: result.changed,
        written,
        appliedOps: result.appliedOps,
        skippedOps: result.skippedOps,
        unifiedDiff: result.unifiedDiff
      });
    }

    return {
      ok: true,
      dryRun,
      files,
      totalAppliedOps,
      totalSkippedOps,
      combinedDiff: diffs.join("")
    };
  };

  const jsonResponse = (status: number, payload: unknown): StudioMiddlewareResponse => ({
    status,
    contentType: "application/json; charset=utf-8",
    body: JSON.stringify(payload)
  });

  const handleRequest = async (req: StudioMiddlewareRequest): Promise<StudioMiddlewareResponse | null> => {
    const parsedUrl = new URL(req.url, "http://studio.local");
    const pathname = parsedUrl.pathname;
    const method = req.method.toUpperCase();

    if (!pathname.startsWith("/__aura-studio/")) return null;

    if (pathname === "/__aura-studio/health" && method === "GET") {
      return jsonResponse(200, {
        ok: true,
        mode: "studio",
        rootDir,
        entry,
        mcpEnabled,
        nodeCount: studioInstance.listNodes().length,
        lookDevMode: studioInstance.getLookDevMode()
      });
    }

    if (pathname === "/__aura-studio/stamp" && method === "GET") {
      const target = parsedUrl.searchParams.get("file") ?? entry;
      try {
        const { absPath, relPath } = assertConfinedPath(rootDir, target, "stamp file");
        if (!existsSync(absPath) || !statSync(absPath).isFile()) {
          return jsonResponse(404, { ok: false, error: `File not found: ${relPath}` });
        }
        const source = readFileSync(absPath, "utf8");
        const stamped = transformTypeScriptSource(source, relPath);
        return jsonResponse(200, { ok: true, ...stamped });
      } catch (err) {
        const status = err instanceof RangeError ? 403 : 400;
        return jsonResponse(status, { ok: false, error: (err as Error).message });
      }
    }

    if (pathname === "/__aura-studio/patch" && method === "POST") {
      try {
        const rawBody = req.body ?? "";
        const parsedBody = JSON.parse(rawBody) as { patch?: unknown; dryRun?: boolean } | Record<string, unknown>;
        const dryRun =
          parsedUrl.searchParams.get("dryRun") === "1" ||
          parsedUrl.searchParams.get("dryRun") === "true" ||
          Boolean((parsedBody as { dryRun?: boolean }).dryRun);
        const patchPayload =
          "patch" in parsedBody && parsedBody.patch !== undefined
            ? JSON.stringify(parsedBody.patch)
            : rawBody;
        const patch = parseScenePatch(patchPayload);
        const report = applyPatchToDisk(patch, { dryRun });
        return jsonResponse(200, report);
      } catch (err) {
        const msg = (err as Error).message;
        const status = msg.includes("escapes studio root") ? 403 : 400;
        return jsonResponse(status, { ok: false, error: msg });
      }
    }

    if (pathname === "/__aura-studio/mcp" && method === "POST") {
      if (!mcpEnabled) {
        return jsonResponse(403, { ok: false, error: "Studio MCP bridge is disabled (start with --mcp)." });
      }
      try {
        const payload = JSON.parse(req.body ?? "") as StudioMcpAction | { action: "apply-patch"; dryRun?: boolean };
        if (payload.action === "apply-patch") {
          const patch = studioInstance.exportScenePatch(entry);
          const report = applyPatchToDisk(patch, { dryRun: payload.dryRun === true });
          return jsonResponse(200, { ok: true, action: "apply-patch", data: report });
        }
        const res = studioInstance.handleMcpAction(payload);
        return jsonResponse(res.ok ? 200 : 400, res);
      } catch (err) {
        return jsonResponse(400, { ok: false, error: (err as Error).message });
      }
    }

    return jsonResponse(404, { ok: false, error: `Unknown studio endpoint: ${method} ${pathname}` });
  };

  const asHttpHandler = () => async (req: IncomingMessage, res: ServerResponse, next?: () => void): Promise<void> => {
    const method = req.method ?? "GET";
    const url = req.url ?? "/";
    let body: string | undefined;
    if (method === "POST" || method === "PUT" || method === "PATCH") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
      }
      body = Buffer.concat(chunks).toString("utf8");
    }
    const handled = await handleRequest({ method, url, body });
    if (!handled) {
      next?.();
      return;
    }
    res.statusCode = handled.status;
    res.setHeader("content-type", handled.contentType);
    res.end(handled.body);
  };

  return {
    rootDir,
    entry,
    mcpEnabled,
    studio: studioInstance,
    transformTypeScriptSource,
    applyPatchToDisk,
    handleRequest,
    asHttpHandler
  };
}

export async function startStudioBridgeServer(
  options: StudioDevMiddlewareOptions & { readonly host?: string; readonly port?: number }
): Promise<StudioBridgeServer> {
  const host = options.host?.trim() || "127.0.0.1";
  const requestedPort = options.port ?? DEFAULT_STUDIO_PORT;
  if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
    throw new RangeError(`port must be an integer in [0, 65535] (got ${String(requestedPort)}).`);
  }
  const middleware = createStudioDevMiddleware(options);
  const handler = middleware.asHttpHandler();

  const server: Server = createServer((req, res) => {
    void handler(req, res, () => {
      res.statusCode = 404;
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ ok: false, error: "Not found" }));
    });
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(requestedPort, host, () => {
      server.off("error", rejectListen);
      resolveListen();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : requestedPort;

  return {
    host,
    port: actualPort,
    url: `http://${host}:${actualPort}`,
    middleware,
    studio: middleware.studio,
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        server.close((err) => (err ? rejectClose(err) : resolveClose()));
      })
  };
}

export async function runStudioCommand(
  args: readonly string[] | StudioCliOptions
): Promise<StudioCommandReport> {
  const opts = Array.isArray(args) ? parseStudioArgs(args) : (args as StudioCliOptions);
  const cwd = opts.cwd ? resolve(opts.cwd) : process.cwd();
  const port = validatePort(opts.port ?? DEFAULT_STUDIO_PORT);
  const host = opts.host?.trim() || "127.0.0.1";
  const mcpEnabled = opts.mcp === true;
  const dryRun = opts.dryRun === true;
  const entry = normalizePosix(opts.entry ?? resolveDefaultEntry(cwd));
  const absEntry = resolve(cwd, entry);
  const entryExists = existsSync(absEntry) && statSync(absEntry).isFile();

  const url = `http://${host}:${port}`;
  const endpoints = {
    health: `${url}/__aura-studio/health`,
    stamp: `${url}/__aura-studio/stamp`,
    patch: `${url}/__aura-studio/patch`,
    mcp: mcpEnabled ? `${url}/__aura-studio/mcp` : null
  };

  const middleware = createStudioDevMiddleware({
    rootDir: cwd,
    entry,
    mcpEnabled
  });

  if (opts.applyPatch) {
    const absPatchPath = resolve(cwd, opts.applyPatch);
    if (!existsSync(absPatchPath) || !statSync(absPatchPath).isFile()) {
      throw new RangeError(`Patch file does not exist: ${absPatchPath}`);
    }
    const patch = parseScenePatch(readFileSync(absPatchPath, "utf8"));
    const writeback = middleware.applyPatchToDisk(patch, { dryRun });

    let diffOutputPath: string | undefined;
    if (opts.writeDiff) {
      diffOutputPath = resolve(cwd, opts.writeDiff);
      if (!dryRun) {
        mkdirSync(dirname(diffOutputPath), { recursive: true });
        writeFileSync(diffOutputPath, writeback.combinedDiff, "utf8");
      }
    }

    return {
      ok: writeback.ok,
      mode: "apply-patch",
      dryRun,
      cwd,
      entry,
      entryExists,
      host,
      port,
      url,
      mcpEnabled,
      endpoints,
      patchPath: absPatchPath,
      diffOutputPath,
      files: writeback.files,
      totalAppliedOps: writeback.totalAppliedOps,
      totalSkippedOps: writeback.totalSkippedOps,
      combinedDiff: writeback.combinedDiff,
      exitCode: 0
    };
  }

  let stampedSites: number | undefined;
  if (entryExists) {
    const source = readFileSync(absEntry, "utf8");
    stampedSites = middleware.transformTypeScriptSource(source, entry).stamps.length;
  }

  if (opts.serve === true && !dryRun) {
    const server = await startStudioBridgeServer({
      rootDir: cwd,
      entry,
      mcpEnabled,
      host,
      port,
      studio: middleware.studio
    });
    return {
      ok: true,
      mode: "server",
      dryRun: false,
      cwd,
      entry,
      entryExists,
      host: server.host,
      port: server.port,
      url: server.url,
      mcpEnabled,
      endpoints: {
        health: `${server.url}/__aura-studio/health`,
        stamp: `${server.url}/__aura-studio/stamp`,
        patch: `${server.url}/__aura-studio/patch`,
        mcp: mcpEnabled ? `${server.url}/__aura-studio/mcp` : null
      },
      stampedSites,
      files: [],
      totalAppliedOps: 0,
      totalSkippedOps: 0,
      combinedDiff: "",
      exitCode: 0,
      server
    };
  }

  return {
    ok: true,
    mode: dryRun ? "dry-run" : "dev-plan",
    dryRun,
    cwd,
    entry,
    entryExists,
    host,
    port,
    url,
    mcpEnabled,
    endpoints,
    stampedSites,
    files: [],
    totalAppliedOps: 0,
    totalSkippedOps: 0,
    combinedDiff: "",
    exitCode: 0
  };
}
