// Headless Chrome WebGPU driver (Playwright primary + zero-dependency Chrome CDP fallback)
// and ephemeral loopback HTTP server for Aura3D MCP visual tools.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { extname, join, normalize, resolve } from "node:path";
import { tmpdir } from "node:os";

export interface ConsoleEntry {
  readonly level: string;
  readonly text: string;
}

export interface HeadlessPage {
  readonly driver: "playwright" | "chrome-cdp";
  readonly consoleMessages: ConsoleEntry[];
  readonly pageErrors: string[];
  readonly badResponses: string[];
  readonly failedRequests: string[];
  addInitScript(source: string): Promise<void>;
  goto(url: string, timeoutMs?: number): Promise<{ status: number | null }>;
  evaluate<T = unknown>(expression: string): Promise<T>;
  screenshot(): Promise<Buffer>;
  click(x: number, y: number): Promise<void>;
  drag(x1: number, y1: number, x2: number, y2: number, steps?: number): Promise<void>;
  keyDown(key: string): Promise<void>;
  keyUp(key: string): Promise<void>;
  waitForTimeout(ms: number): Promise<void>;
  close(): Promise<void>;
}

export interface LaunchOptions {
  readonly width?: number;
  readonly height?: number;
  readonly projectDir?: string;
  readonly chromePath?: string;
}

export interface StaticRoute {
  readonly contentType: string;
  readonly body: string | Buffer;
}

export interface EphemeralServer {
  readonly url: string;
  readonly port: number;
  close(): Promise<void>;
}

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".cjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".bin": "application/octet-stream",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".hdr": "application/octet-stream",
  ".exr": "application/octet-stream",
  ".ktx2": "image/ktx2",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8"
};

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

const CHROME_CANDIDATES = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser"
];

export function findChrome(explicit?: string): string | undefined {
  const env = explicit ?? process.env.AURA3D_CHROME ?? process.env.CHROME_PATH;
  if (env) return existsSync(env) ? env : undefined;
  const hit = CHROME_CANDIDATES.find((c) => existsSync(c));
  if (hit) return hit;
  for (const bin of ["google-chrome", "chromium", "chrome"]) {
    const out = spawnSync("which", [bin], { encoding: "utf8" });
    if (out.status === 0 && out.stdout.trim()) return out.stdout.trim();
  }
  return undefined;
}

export function webgpuChromeArgs(): string[] {
  const args = [
    "--headless=new",
    "--enable-unsafe-webgpu",
    "--ignore-gpu-blocklist",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--hide-scrollbars"
  ];
  if (process.platform === "darwin") {
    args.push("--use-angle=metal");
  }
  return args;
}

/** Start an ephemeral loopback HTTP server serving an optional directory and/or virtual routes. */
export function startStaticServer(options: { readonly rootDir?: string; readonly routes?: Readonly<Record<string, StaticRoute>> }): Promise<EphemeralServer> {
  const rootDir = options.rootDir ? resolve(options.rootDir) : undefined;
  const routes = options.routes ?? {};

  const handler = (req: IncomingMessage, res: ServerResponse): void => {
    const rawUrl = req.url ?? "/";
    let pathname = "/";
    try {
      pathname = decodeURIComponent(new URL(rawUrl, "http://127.0.0.1").pathname);
    } catch {
      res.writeHead(400);
      res.end("Bad Request");
      return;
    }

    const virtual = routes[pathname];
    if (virtual) {
      res.writeHead(200, { "Content-Type": virtual.contentType, "Cache-Control": "no-store" });
      res.end(virtual.body);
      return;
    }

    if (!rootDir) {
      res.writeHead(404);
      res.end("Not Found");
      return;
    }

    const safeRel = normalize(pathname).replace(/^(\.\.[/\\])+/, "").replace(/^[/\\]+/, "");
    let target = resolve(rootDir, safeRel);
    if (!target.startsWith(rootDir)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    if (existsSync(target) && statSync(target).isDirectory()) {
      target = join(target, "index.html");
    }
    if (!existsSync(target) || !statSync(target).isFile()) {
      const spaFallback = join(rootDir, "index.html");
      if (!extname(pathname) && existsSync(spaFallback)) {
        target = spaFallback;
      } else {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
    }

    const ext = extname(target).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream",
      "Cache-Control": "no-store"
    });
    res.end(readFileSync(target));
  };

  return new Promise((resolvePromise, rejectPromise) => {
    const server: Server = createHttpServer(handler);
    server.on("error", rejectPromise);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        rejectPromise(new Error("Failed to bind ephemeral HTTP server"));
        return;
      }
      resolvePromise({
        url: `http://127.0.0.1:${addr.port}`,
        port: addr.port,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
            server.closeAllConnections?.();
          })
      });
    });
  });
}

// ---------------------------------------------------------------------------
// Playwright dynamic loader (optional dependency)
// ---------------------------------------------------------------------------

interface PlaywrightLike {
  chromium: {
    launchPersistentContext(
      userDataDir: string,
      options: Record<string, unknown>
    ): Promise<{
      pages(): PlaywrightPageLike[];
      newPage(): Promise<PlaywrightPageLike>;
      addInitScript(script: string): Promise<void>;
      close(): Promise<void>;
    }>;
  };
}

interface PlaywrightPageLike {
  on(event: string, listener: (...args: unknown[]) => void): void;
  addInitScript(script: string): Promise<void>;
  goto(url: string, options?: Record<string, unknown>): Promise<{ status(): number } | null>;
  evaluate<T>(expr: string): Promise<T>;
  screenshot(options?: Record<string, unknown>): Promise<Buffer>;
  mouse: {
    click(x: number, y: number): Promise<void>;
    move(x: number, y: number, options?: { steps?: number }): Promise<void>;
    down(): Promise<void>;
    up(): Promise<void>;
  };
  keyboard: {
    down(key: string): Promise<void>;
    up(key: string): Promise<void>;
  };
  waitForTimeout(ms: number): Promise<void>;
  setViewportSize(size: { width: number; height: number }): Promise<void>;
}

async function tryLoadPlaywright(projectDir?: string): Promise<PlaywrightLike | undefined> {
  if (process.env.AURA3D_MCP_FORCE_CDP === "1") return undefined;
  const attempts: Array<() => Promise<unknown>> = [];
  if (projectDir) {
    attempts.push(async () => {
      const req = createRequire(join(resolve(projectDir), "package.json"));
      const resolved = req.resolve("playwright");
      return import(resolved);
    });
  }
  attempts.push(() => import("playwright"));
  for (const load of attempts) {
    try {
      const mod = (await load()) as { chromium?: PlaywrightLike["chromium"]; default?: PlaywrightLike };
      const pw = mod.chromium ? (mod as PlaywrightLike) : mod.default;
      if (pw?.chromium) return pw;
    } catch {
      // try next loader
    }
  }
  return undefined;
}

async function launchPlaywrightPage(pw: PlaywrightLike, options: LaunchOptions): Promise<HeadlessPage> {
  const width = options.width ?? 1280;
  const height = options.height ?? 720;
  const profileDir = mkdtempSync(join(tmpdir(), "aura3d-mcp-pw-"));
  const args = webgpuChromeArgs();
  const executablePath = options.chromePath ?? process.env.AURA3D_CHROME ?? process.env.CHROME_PATH;

  let context: Awaited<ReturnType<PlaywrightLike["chromium"]["launchPersistentContext"]>>;
  try {
    try {
      context = await pw.chromium.launchPersistentContext(profileDir, {
        ...(executablePath ? { executablePath } : { channel: "chrome" }),
        headless: true,
        viewport: { width, height },
        args
      });
    } catch {
      // Fallback to Playwright's bundled Chromium or explicit Chrome executable if channel:"chrome" fails
      const chromeBin = findChrome(options.chromePath);
      context = await pw.chromium.launchPersistentContext(profileDir, {
        ...(chromeBin ? { executablePath: chromeBin } : {}),
        headless: true,
        viewport: { width, height },
        args
      });
    }
  } catch (error) {
    rmSync(profileDir, { recursive: true, force: true });
    throw error;
  }

  const page = context.pages()[0] ?? (await context.newPage());
  await page.setViewportSize({ width, height });

  const consoleMessages: ConsoleEntry[] = [];
  const pageErrors: string[] = [];
  const badResponses: string[] = [];
  const failedRequests: string[] = [];

  page.on("console", (msg: unknown) => {
    const m = msg as { type(): string; text(): string };
    const level = m.type() === "warning" ? "warning" : m.type();
    consoleMessages.push({ level, text: m.text().slice(0, 600) });
  });
  page.on("pageerror", (err: unknown) => {
    pageErrors.push(String((err as Error)?.message ?? err).slice(0, 600));
  });
  page.on("response", (res: unknown) => {
    const r = res as { status(): number; url(): string };
    if (r.status() >= 400) badResponses.push(`${r.status()} ${r.url()}`);
  });
  page.on("requestfailed", (req: unknown) => {
    const r = req as { url(): string; failure(): { errorText?: string } | null };
    failedRequests.push(`${r.url()} (${r.failure()?.errorText ?? "failed"})`);
  });

  return {
    driver: "playwright",
    consoleMessages,
    pageErrors,
    badResponses,
    failedRequests,
    async addInitScript(source) {
      await context.addInitScript(source);
    },
    async goto(url, timeoutMs = 30_000) {
      const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
      return { status: response ? response.status() : null };
    },
    async evaluate<T = unknown>(expression: string): Promise<T> {
      // Evaluate a JS expression string directly in the browser context
      return page.evaluate<T>(`(0, eval)(${JSON.stringify(expression)})`);
    },
    async screenshot() {
      return Buffer.from(await page.screenshot({ type: "png" }));
    },
    async click(x, y) {
      await page.mouse.click(x, y);
    },
    async drag(x1, y1, x2, y2, steps = 8) {
      await page.mouse.move(x1, y1);
      await page.mouse.down();
      await page.mouse.move(x2, y2, { steps });
      await page.mouse.up();
    },
    async keyDown(key) {
      await page.keyboard.down(key);
    },
    async keyUp(key) {
      await page.keyboard.up(key);
    },
    async waitForTimeout(ms) {
      await page.waitForTimeout(ms);
    },
    async close() {
      try {
        await context.close();
      } finally {
        rmSync(profileDir, { recursive: true, force: true });
      }
    }
  };
}

// ---------------------------------------------------------------------------
// Zero-dependency Chrome DevTools Protocol fallback (Node 22 WebSocket)
// ---------------------------------------------------------------------------

type CdpListener = (params: Record<string, unknown>, sessionId?: string) => void;

class CdpClient {
  private nextId = 1;
  private readonly pending = new Map<number, { resolve(v: Record<string, unknown>): void; reject(e: Error): void }>();
  private readonly listeners = new Map<string, CdpListener[]>();

  private constructor(private readonly ws: WebSocket) {
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data)) as {
        id?: number;
        result?: Record<string, unknown>;
        error?: { message: string };
        method?: string;
        params?: Record<string, unknown>;
        sessionId?: string;
      };
      if (msg.id !== undefined) {
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        if (msg.error) entry.reject(new Error(msg.error.message));
        else entry.resolve(msg.result ?? {});
      } else if (msg.method) {
        for (const fn of this.listeners.get(msg.method) ?? []) fn(msg.params ?? {}, msg.sessionId);
      }
    });
    ws.addEventListener("close", () => {
      for (const entry of this.pending.values()) entry.reject(new Error("CDP WebSocket closed"));
      this.pending.clear();
    });
  }

  static connect(url: string): Promise<CdpClient> {
    return new Promise((resolvePromise, rejectPromise) => {
      const ws = new WebSocket(url);
      ws.addEventListener("open", () => resolvePromise(new CdpClient(ws)), { once: true });
      ws.addEventListener("error", () => rejectPromise(new Error(`Failed to open CDP socket: ${url}`)), { once: true });
    });
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    return new Promise((resolvePromise, rejectPromise) => {
      this.pending.set(id, { resolve: resolvePromise, reject: rejectPromise });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  on(method: string, listener: CdpListener): void {
    this.listeners.set(method, [...(this.listeners.get(method) ?? []), listener]);
  }

  close(): void {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

const KEY_CODES: Readonly<Record<string, { code: string; key: string; keyCode: number }>> = {
  ArrowLeft: { code: "ArrowLeft", key: "ArrowLeft", keyCode: 37 },
  ArrowUp: { code: "ArrowUp", key: "ArrowUp", keyCode: 38 },
  ArrowRight: { code: "ArrowRight", key: "ArrowRight", keyCode: 39 },
  ArrowDown: { code: "ArrowDown", key: "ArrowDown", keyCode: 40 },
  Space: { code: "Space", key: " ", keyCode: 32 },
  " ": { code: "Space", key: " ", keyCode: 32 },
  Enter: { code: "Enter", key: "Enter", keyCode: 13 },
  Escape: { code: "Escape", key: "Escape", keyCode: 27 },
  KeyW: { code: "KeyW", key: "w", keyCode: 87 },
  KeyA: { code: "KeyA", key: "a", keyCode: 65 },
  KeyS: { code: "KeyS", key: "s", keyCode: 83 },
  KeyD: { code: "KeyD", key: "d", keyCode: 68 }
};

async function launchCdpPage(options: LaunchOptions): Promise<HeadlessPage> {
  const chromeBin = findChrome(options.chromePath);
  if (!chromeBin) {
    throw new Error(
      "Headless Chrome not found and Playwright is not installed. Install Google Chrome (or set AURA3D_CHROME) or run `npm i -D playwright && npx playwright install chromium`."
    );
  }
  const width = options.width ?? 1280;
  const height = options.height ?? 720;
  const profileDir = mkdtempSync(join(tmpdir(), "aura3d-mcp-cdp-"));
  const args = [
    ...webgpuChromeArgs(),
    "--remote-debugging-port=0",
    "--remote-debugging-address=127.0.0.1",
    `--user-data-dir=${profileDir}`,
    "about:blank"
  ];

  const proc: ChildProcess = spawn(chromeBin, args, { stdio: "ignore" });
  const portFile = join(profileDir, "DevToolsActivePort");
  const deadline = Date.now() + 20_000;
  while (!existsSync(portFile)) {
    if (proc.exitCode !== null) {
      rmSync(profileDir, { recursive: true, force: true });
      throw new Error(`Chrome exited prematurely with code ${proc.exitCode}`);
    }
    if (Date.now() > deadline) {
      proc.kill("SIGKILL");
      rmSync(profileDir, { recursive: true, force: true });
      throw new Error("Chrome did not expose DevToolsActivePort within 20s");
    }
    await sleep(80);
  }
  await sleep(100);
  const [port, wsPath] = readFileSync(portFile, "utf8").trim().split("\n");
  const cdp = await CdpClient.connect(`ws://127.0.0.1:${port}${wsPath}`);
  const { targetId } = (await cdp.send("Target.createTarget", { url: "about:blank" })) as { targetId: string };
  const { sessionId } = (await cdp.send("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string };
  const send = (method: string, params: Record<string, unknown> = {}) => cdp.send(method, params, sessionId);

  const consoleMessages: ConsoleEntry[] = [];
  const pageErrors: string[] = [];
  const badResponses: string[] = [];
  const failedRequests: string[] = [];
  let loaded = false;
  let docStatus: number | null = null;

  cdp.on("Runtime.consoleAPICalled", (p, sid) => {
    if (sid !== sessionId) return;
    const type = String(p.type ?? "log");
    const callArgs = (p.args as Array<{ value?: unknown; description?: string }> | undefined) ?? [];
    const text = callArgs.map((a) => (a.value !== undefined ? String(a.value) : a.description ?? "")).join(" ").slice(0, 600);
    consoleMessages.push({ level: type === "warning" ? "warning" : type, text });
  });
  cdp.on("Runtime.exceptionThrown", (p, sid) => {
    if (sid !== sessionId) return;
    const d = (p.exceptionDetails ?? {}) as { text?: string; exception?: { description?: string } };
    pageErrors.push(String(d.exception?.description ?? d.text ?? "exception").slice(0, 600));
  });
  cdp.on("Network.responseReceived", (p, sid) => {
    if (sid !== sessionId) return;
    const resp = (p.response ?? {}) as { status?: number; url?: string };
    if (p.type === "Document" && docStatus === null) docStatus = resp.status ?? null;
    if ((resp.status ?? 0) >= 400) badResponses.push(`${resp.status} ${resp.url ?? ""}`);
  });
  cdp.on("Network.loadingFailed", (p, sid) => {
    if (sid !== sessionId || p.canceled) return;
    failedRequests.push(`${String(p.requestId)} (${String(p.errorText ?? "failed")})`);
  });
  cdp.on("Page.loadEventFired", (_p, sid) => {
    if (sid === sessionId) loaded = true;
  });

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => undefined);

  const keyInfo = (rawKey: string) => {
    if (KEY_CODES[rawKey]) return KEY_CODES[rawKey]!;
    if (rawKey.length === 1) {
      const upper = rawKey.toUpperCase();
      return { code: `Key${upper}`, key: rawKey, keyCode: upper.charCodeAt(0) };
    }
    return { code: rawKey, key: rawKey, keyCode: 0 };
  };

  return {
    driver: "chrome-cdp",
    consoleMessages,
    pageErrors,
    badResponses,
    failedRequests,
    async addInitScript(source) {
      await send("Page.addScriptToEvaluateOnNewDocument", { source });
    },
    async goto(url, timeoutMs = 30_000) {
      loaded = false;
      docStatus = null;
      const nav = (await send("Page.navigate", { url })) as { errorText?: string };
      if (nav.errorText) throw new Error(`Navigation failed: ${nav.errorText}`);
      const navDeadline = Date.now() + timeoutMs;
      while (!loaded && Date.now() < navDeadline) await sleep(50);
      return { status: docStatus };
    },
    async evaluate<T = unknown>(expression: string): Promise<T> {
      const res = (await send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true
      })) as { result?: { value?: T }; exceptionDetails?: { text?: string; exception?: { description?: string } } };
      if (res.exceptionDetails) {
        throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? "Evaluation error");
      }
      return res.result?.value as T;
    },
    async screenshot() {
      const res = (await send("Page.captureScreenshot", { format: "png" })) as { data: string };
      return Buffer.from(res.data, "base64");
    },
    async click(x, y) {
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
    },
    async drag(x1, y1, x2, y2, steps = 8) {
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x1, y: y1 });
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x: x1, y: y1, button: "left", clickCount: 1 });
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        await send("Input.dispatchMouseEvent", {
          type: "mouseMoved",
          x: x1 + (x2 - x1) * t,
          y: y1 + (y2 - y1) * t,
          button: "left",
          buttons: 1
        });
        await sleep(16);
      }
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x2, y: y2, button: "left", clickCount: 1 });
    },
    async keyDown(key) {
      const k = keyInfo(key);
      await send("Input.dispatchKeyEvent", {
        type: "keyDown",
        code: k.code,
        key: k.key,
        windowsVirtualKeyCode: k.keyCode,
        nativeVirtualKeyCode: k.keyCode
      });
    },
    async keyUp(key) {
      const k = keyInfo(key);
      await send("Input.dispatchKeyEvent", {
        type: "keyUp",
        code: k.code,
        key: k.key,
        windowsVirtualKeyCode: k.keyCode,
        nativeVirtualKeyCode: k.keyCode
      });
    },
    async waitForTimeout(ms) {
      await sleep(ms);
    },
    async close() {
      await cdp.send("Target.closeTarget", { targetId }).catch(() => undefined);
      cdp.close();
      if (proc.exitCode === null) proc.kill("SIGTERM");
      await sleep(150);
      if (proc.exitCode === null) proc.kill("SIGKILL");
      rmSync(profileDir, { recursive: true, force: true });
    }
  };
}

/** Launch a headless Chrome WebGPU page (Playwright primary, zero-dep Chrome CDP fallback). */
export async function launchHeadlessPage(options: LaunchOptions = {}): Promise<HeadlessPage> {
  const pw = await tryLoadPlaywright(options.projectDir);
  if (pw) {
    try {
      return await launchPlaywrightPage(pw, options);
    } catch {
      // Fall through to direct Chrome CDP if Playwright launch fails (e.g. missing browser cache)
    }
  }
  return launchCdpPage(options);
}
