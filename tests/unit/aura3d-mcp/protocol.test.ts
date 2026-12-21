import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { describe, expect, it } from "vitest";
import { createServer, SERVER_INFO, SUPPORTED_PROTOCOLS } from "../../../packages/aura3d-mcp/src/protocol.js";
import { TOOL_ALIASES } from "../../../packages/aura3d-mcp/src/tools.js";
import { context, makeProject, repoRoot } from "./helpers.js";

type Reply = { result?: Record<string, unknown>; error?: { code: number } };

const EXPECTED_TOOLS = [
  "animation_explainer_catalog",
  "animation_look_recipe_get",
  "animation_look_recipes_find",
  "animation_style_pack_get",
  "animation_style_packs_list",
  "assets_generate",
  "assets_inspect",
  "assets_resolve",
  "check_deploy",
  "compare_takes",
  "episode_frame",
  "episode_inspect",
  "episode_look",
  "episode_patch",
  "explain_error",
  "get_recipe",
  "get_symbol",
  "material_preview",
  "playtest",
  "profile_scene",
  "reference_grid",
  "scaffold",
  "scene_check",
  "screenshot_compare",
  "search_docs"
];

describe("MCP protocol (in process)", () => {
  const project = makeProject();
  const server = createServer(context(project));

  it("reads SERVER_INFO.version dynamically from packages/aura3d-mcp/package.json", () => {
    // invariant: the manifest is the published package contract: @aura3d/mcp is public (6.2.0), ships both bin names,
    // and the server must report the exact version npm installs, never a pinned literal.
    const pkg = JSON.parse(readFileSync(join(repoRoot, "packages/aura3d-mcp/package.json"), "utf8")) as { version: string; private?: boolean; bin?: Record<string, string> };
    expect(pkg.private).toBeUndefined();
    expect(pkg.bin).toEqual({ mcp: "dist/cli.js", "aura3d-mcp": "dist/cli.js" });
    expect(SERVER_INFO.version).toBe(pkg.version);
    expect(SERVER_INFO.version).not.toBe("5.0.2");
  });

  it("negotiates the protocol version", async () => {
    const ok = await server.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } });
    expect((ok?.result as { protocolVersion: string }).protocolVersion).toBe("2024-11-05");
    expect((ok?.result as { serverInfo: { version: string } }).serverInfo.version).toBe(SERVER_INFO.version);
    const other = await server.handle({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } });
    expect((other?.result as { protocolVersion: string }).protocolVersion).toBe(SUPPORTED_PROTOCOLS[0]);
  });

  it("lists clean snake_case tool names and resolves dot-style aliases in tools/call", async () => {
    const list = await server.handle({ jsonrpc: "2.0", id: 10, method: "tools/list" });
    const names = ((list?.result as { tools: Array<{ name: string }> }).tools).map((t) => t.name).sort();
    expect(names).toEqual(EXPECTED_TOOLS);
    for (const name of names) {
      expect(name).toMatch(/^[a-z0-9_]+$/);
    }

    expect(TOOL_ALIASES).toEqual({
      "aura.scene.check": "scene_check",
      "aura.playtest": "playtest",
      "aura.screenshot.compare": "screenshot_compare",
      "aura.material.preview": "material_preview",
      "aura.profile": "profile_scene",
      "aura.assets.resolve": "assets_resolve",
      "aura.assets.generate": "assets_generate",
      "aura.deploy.check": "check_deploy"
    });

    // Call dot aliases directly through JSON-RPC tools/call
    const check = await server.handle({ jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "aura.scene.check", arguments: { projectDir: project } } });
    expect(check?.error).toBeUndefined();
    const checkText = ((check?.result as { content: Array<{ text: string }> }).content[0]!).text;
    expect(JSON.parse(checkText)).toMatchObject({ ok: true, score: 100 });

    const resolveAlias = await server.handle({ jsonrpc: "2.0", id: 12, method: "tools/call", params: { name: "aura.assets.resolve", arguments: { need: "robot", name: "robot", projectDir: project } } });
    expect(resolveAlias?.error).toBeUndefined();
    const resolveText = ((resolveAlias?.result as { content: Array<{ text: string }> }).content[0]!).text;
    expect(JSON.parse(resolveText)).toMatchObject({ ok: true });

    const deployAlias = await server.handle({ jsonrpc: "2.0", id: 13, method: "tools/call", params: { name: "aura.deploy.check", arguments: { projectDir: project } } });
    expect(deployAlias?.error).toBeUndefined();
    const deployText = ((deployAlias?.result as { content: Array<{ text: string }> }).content[0]!).text;
    expect(JSON.parse(deployText)).toMatchObject({ ok: true });
  });

  it("answers errors with JSON-RPC codes and stays silent on notifications", async () => {
    expect((await server.handle({ jsonrpc: "2.0", id: 3, method: "nope" }))?.error?.code).toBe(-32601);
    expect((await server.handle({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "nope" } }))?.error?.code).toBe(-32602);
    expect(await server.handle({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeUndefined();
    expect((await server.handle("garbage"))?.error?.code).toBe(-32600);
  });
});

describe("MCP protocol conformance over stdio", () => {
  it("spawns the server and speaks initialize, tools, dot aliases, resources", async () => {
    const project = makeProject();
    const child = spawn(process.execPath, ["--import", "tsx", join(repoRoot, "packages/aura3d-mcp/src/cli.ts")], { cwd: repoRoot, env: { ...process.env, AURA3D_PROJECT_DIR: project }, stdio: ["pipe", "pipe", "pipe"] });
    const replies = new Map<number, Reply>();
    const waiters = new Map<number, () => void>();
    const extraneous: string[] = [];
    createInterface({ input: child.stdout }).on("line", (line) => {
      let msg: { id?: number };
      try {
        msg = JSON.parse(line) as { id?: number };
      } catch {
        extraneous.push(line);
        return;
      }
      if (typeof msg.id === "number") {
        replies.set(msg.id, msg as Reply);
        waiters.get(msg.id)?.();
      }
    });
    const rpc = (id: number, method: string, params: Record<string, unknown> = {}): Promise<Reply> =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`timeout waiting for ${method}`)), 45_000);
        waiters.set(id, () => {
          clearTimeout(timer);
          resolve(replies.get(id)!);
        });
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });
    try {
      const init = await rpc(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } });
      expect(init.result?.serverInfo).toMatchObject({ name: "aura3d-mcp", version: SERVER_INFO.version });
      expect(init.result?.capabilities).toHaveProperty("tools");
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
      const list = await rpc(2, "tools/list");
      const names = (list.result?.tools as Array<{ name: string }>).map((t) => t.name).sort();
      expect(names).toEqual(EXPECTED_TOOLS);
      const sym = await rpc(3, "tools/call", { name: "get_symbol", arguments: { name: "createAuraApp" } });
      expect(JSON.stringify(sym.result)).toContain("9.9.9-fixture");
      const err = await rpc(4, "tools/call", { name: "explain_error", arguments: { code: "KTX2_CSP_BLOCKED" } });
      expect(JSON.stringify(err.result)).toContain("unsafe-eval");
      const aliasCall = await rpc(9, "tools/call", { name: "aura.scene.check", arguments: {} });
      const aliasText = ((aliasCall.result as { content: Array<{ text: string }> }).content[0]!).text;
      expect(JSON.parse(aliasText)).toMatchObject({ ok: true, score: 100 });
      const res = await rpc(5, "resources/list");
      expect((res.result?.resources as Array<{ uri: string }>).map((r) => r.uri)).toContain("aura3d://llms.txt");
      const read = await rpc(6, "resources/read", { uri: "aura3d://llms.txt" });
      expect(JSON.stringify(read.result)).toContain("aura3d-mcp docs@");
      expect((await rpc(7, "resources/read", { uri: "aura3d://nope" })).error?.code).toBe(-32002);
      expect((await rpc(8, "ping")).result).toEqual({});
      expect(extraneous).toEqual([]);
    } finally {
      child.stdin.end();
      await new Promise((resolve) => child.on("close", resolve));
    }
  }, 90_000);
});
