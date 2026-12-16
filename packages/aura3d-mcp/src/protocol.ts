// Minimal MCP over newline-delimited JSON-RPC 2.0 on stdio. The official @modelcontextprotocol/sdk is not in the
// offline pnpm store, so the handful of methods an agent client needs are implemented directly:
// initialize, notifications/initialized, ping, tools/list, tools/call, resources/list, resources/read.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { RESOURCES, resolveToolName, TOOLS, type ToolContext } from "./tools.js";

const FALLBACK_VERSION = "6.2.0";

function readPackageVersion(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 4; depth++) {
    const candidate = join(dir, "package.json");
    if (existsSync(candidate)) {
      try {
        const parsed = JSON.parse(readFileSync(candidate, "utf8")) as { name?: string; version?: string };
        if (parsed.name === "@aura3d/mcp" && typeof parsed.version === "string" && parsed.version.trim()) {
          return parsed.version.trim();
        }
      } catch {
        // continue walking
      }
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return FALLBACK_VERSION;
}

export const SUPPORTED_PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;
export const SERVER_INFO = { name: "aura3d-mcp", version: readPackageVersion() } as const;

interface RpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

interface RpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

const fail = (id: RpcRequest["id"], code: number, message: string): RpcResponse => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

export function createServer(ctx: ToolContext): { handle(message: unknown): Promise<RpcResponse | undefined> } {
  return {
    async handle(message) {
      if (!message || typeof message !== "object" || Array.isArray(message)) return fail(null, -32600, "Invalid Request");
      const req = message as RpcRequest;
      const isNotification = req.id === undefined;
      if (typeof req.method !== "string") return isNotification ? undefined : fail(req.id, -32600, "Invalid Request: method missing");
      const params = req.params ?? {};
      const ok = (result: unknown): RpcResponse | undefined => (isNotification ? undefined : { jsonrpc: "2.0", id: req.id ?? null, result });
      switch (req.method) {
        case "initialize": {
          const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : undefined;
          const protocolVersion = asked && (SUPPORTED_PROTOCOLS as readonly string[]).includes(asked) ? asked : SUPPORTED_PROTOCOLS[0];
          return ok({
            protocolVersion,
            capabilities: { tools: { listChanged: false }, resources: { listChanged: false, subscribe: false } },
            serverInfo: SERVER_INFO,
            instructions: "Closed-loop Aura3D MCP server. Prefer get_symbol for exact signatures, get_recipe or search_docs before authoring, scene_check for static look-lint before opening Chrome, material_preview (Three Lights Check) for PBR calibration, playtest and screenshot_compare for interactive/visual proof, profile_scene for WebGPU hotspot ranking, and explain_error for any Aura3D error code."
          });
        }
        case "ping":
          return ok({});
        case "tools/list":
          return ok({ tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) });
        case "tools/call": {
          const rawName = typeof params.name === "string" ? params.name : "";
          const canonical = resolveToolName(rawName);
          const tool = TOOLS.find((t) => t.name === canonical);
          if (!tool) return isNotification ? undefined : fail(req.id, -32602, `Unknown tool: ${String(params.name)}`);
          const args = params.arguments && typeof params.arguments === "object" ? (params.arguments as Record<string, unknown>) : {};
          try {
            const result = await tool.call(args, ctx);
            return ok({ content: [{ type: "text", text: result.text }], isError: result.isError === true });
          } catch (error) {
            return ok({ content: [{ type: "text", text: `${tool.name} failed: ${(error as Error).message}` }], isError: true });
          }
        }
        case "resources/list":
          return ok({ resources: RESOURCES.map((r) => ({ uri: r.uri, name: r.name, description: r.description, mimeType: r.path.endsWith(".md") ? "text/markdown" : "text/plain" })) });
        case "resources/read": {
          const resource = RESOURCES.find((r) => r.uri === params.uri);
          const text = resource ? ctx.knowledge.file(resource.path) : undefined;
          if (!resource || text === undefined) return isNotification ? undefined : fail(req.id, -32002, `Resource not found: ${String(params.uri)}`);
          const stamped = `<!-- aura3d-mcp docs@${ctx.knowledge.bundle.docsVersion} -->\n${text}`;
          return ok({ contents: [{ uri: resource.uri, mimeType: resource.path.endsWith(".md") ? "text/markdown" : "text/plain", text: stamped }] });
        }
        default:
          if (req.method.startsWith("notifications/")) return undefined;
          return isNotification ? undefined : fail(req.id, -32601, `Method not found: ${req.method}`);
      }
    }
  };
}

export function serveStdio(ctx: ToolContext, input: Readable = process.stdin, output: Writable = process.stdout): Promise<void> {
  const server = createServer(ctx);
  const rl = createInterface({ input, crlfDelay: Infinity });
  const pending = new Set<Promise<void>>();
  rl.on("line", (line) => {
    if (!line.trim()) return;
    const work = (async () => {
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        output.write(`${JSON.stringify(fail(null, -32700, "Parse error"))}\n`);
        return;
      }
      const reply = await server.handle(message);
      if (reply) output.write(`${JSON.stringify(reply)}\n`);
    })();
    pending.add(work);
    void work.finally(() => pending.delete(work));
  });
  return new Promise((resolvePromise) => rl.on("close", () => void Promise.all(pending).then(() => resolvePromise())));
}
