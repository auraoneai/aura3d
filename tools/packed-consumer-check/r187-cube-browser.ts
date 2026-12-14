// Run on the remote browser worker with the retained, untouched build directory.
// --freeze-budgets <new.json> writes measured caps once. Subsequent qualification
// requires --budgets <file> plus --budget-sha256 <pinned-sha256>.
import { chromium, type Browser } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import sharp from "sharp";
import { account, budgetCaps, evaluateConsumers, scriptCosts, type Budget, type Matrix, type TraceSpan, type Transfer } from "./r187-accounting";
import { base, profiles, solverVersion, type Profile } from "./r187-profiles";

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const gzip = (bytes: Buffer) => gzipSync(bytes, { level: 9 });

interface Output {
  file: string;
  sha256: string;
  optional: boolean;
  bytes: number;
  gzipBytes: number;
}
interface Build {
  schema: string;
  status: string;
  candidate: { sha256: string };
  source: { commit: string; lockfileSha256: string };
  lockfileSha256: string;
  locks: Record<string, string>;
  comparator: string;
  solver: string;
  esbuild: string;
  compression: string;
  zlib: string;
  builds: Record<string, { status: string; entryOutput: string; outputs: Output[] }>;
}

function verifyFiles(directory: string, name: string, record: Build["builds"][string]) {
  if (record?.status !== "pass") throw new Error("Missing passing build for " + name);
  const files = new Map<string, { body: Buffer; bytes: number; optional: boolean; mime: string }>();
  for (const file of record.outputs) {
    if (!/^dist\/(?:[\w-]+\/)*[\w-]+[\w.-]*$/u.test(file.file) || typeof file.optional !== "boolean" || files.has(base + file.file)) {
      throw new Error("Invalid output " + file.file);
    }
    const bytes = readFileSync(join(directory, name, file.file));
    const body = gzip(bytes);
    if (sha256(bytes) !== file.sha256 || bytes.length !== file.bytes || file.gzipBytes !== body.length) {
      throw new Error("Retained output mismatch " + file.file);
    }
    const mime = /\.m?js$/u.test(file.file) ? "text/javascript" : file.file.endsWith(".wasm") ? "application/wasm" : "application/octet-stream";
    files.set(base + file.file, { body, bytes: bytes.length, optional: file.optional, mime });
  }
  const entry = base + record.entryOutput;
  if (!files.has(entry)) throw new Error("Missing entry for " + name);
  const html = Buffer.from(`<!doctype html><link rel="icon" href="data:,"><main id="app" style="width:400px;height:300px"></main><script type="module" src="${entry}"></script>`);
  files.set(base, { body: gzip(html), bytes: html.length, optional: false, mime: "text/html" });
  return { files, entry };
}

async function measure(browser: Browser, directory: string, build: Build, profile: Profile, name: string) {
  const { files, entry } = verifyFiles(directory, name, build.builds[name]);
  const transfers: Transfer[] = [];
  const errors: string[] = [];
  // Count requests at the server, including workers, dynamic chunks and
  // duplicate downloads. Content-Length is the actual gzip response body.
  const server = createServer((request, response) => {
    const path = request.url ?? "";
    const output = files.get(path);
    if (!output || request.method !== "GET") {
      errors.push("Unexpected request " + path);
      response.writeHead(404).end();
      return;
    }
    transfers.push({ path, startedMs: Date.now(), bytes: output.bytes, gzipBytes: output.body.length, optional: output.optional });
    response.writeHead(200, { "content-type": output.mime, "content-length": output.body.length,
      "content-encoding": "gzip", "cache-control": "no-store" });
    response.end(output.body);
  });
  const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 400, height: 300 }, deviceScaleFactor: 1 });
  try {
    await new Promise<void>((listen, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", listen);
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Could not bind consumer server");
    const origin = "http://127.0.0.1:" + address.port;
    await context.route("**/*", route => {
      if (route.request().url().startsWith(origin + base)) return route.continue();
      errors.push("Out-of-profile request " + route.request().url());
      return route.abort();
    });
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error.message));
    page.on("requestfailed", request => errors.push(request.url() + ": " + request.failure()?.errorText));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    await page.addInitScript(() => {
      for (const key of ["instantiate", "instantiateStreaming", "compile", "compileStreaming"] as const) {
        const original = WebAssembly[key];
        if (original) Object.defineProperty(WebAssembly, key, { configurable: true, writable: true,
          value: new Proxy(original, { apply(target, receiver, args) {
            performance.mark("wp04-wasm-" + key);
            return Reflect.apply(target, receiver, args);
          } }) });
      }
      const observer = new MutationObserver(() => {
        if (!document.documentElement?.dataset.r187CubeReady) return;
        observer.disconnect();
        requestAnimationFrame(() => requestAnimationFrame(() => performance.mark("wp04-presented")));
      });
      observer.observe(document, { subtree: true, attributes: true, attributeFilter: ["data-r187-cube-ready"] });
    });
    const cdp = await context.newCDPSession(page);
    const trace: TraceSpan[] = [];
    cdp.on("Tracing.dataCollected", ({ value }) => {
      for (const span of value) if (span.ph === "X") {
        trace.push({ name: span.name, ts: Number(span.ts), dur: Number(span.dur), pid: Number(span.pid), tid: Number(span.tid) });
      }
    });
    await cdp.send("Tracing.start", { categories: "v8,devtools.timeline,disabled-by-default-v8.compile", transferMode: "ReportEvents" });
    await page.goto(origin + base, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => performance.getEntriesByName("wp04-presented").length > 0, undefined, { timeout: 45_000 });
    // Wait for a post-frame quiet interval even when DOMContentLoaded was
    // already idle before a late solver import or decode kicked off.
    await page.evaluate(async () => {
      for (let n = 0; n < 10; n++) await new Promise<void>(resolveFrame => requestAnimationFrame(() => resolveFrame()));
    });
    await page.waitForLoadState("networkidle");
    const receipt = await page.evaluate(() => ({
      backend: document.documentElement.dataset.r187CubeReady,
      firstUsefulMs: performance.getEntriesByName("wp04-presented")[0].startTime,
      origin: performance.timeOrigin,
      wasm: performance.getEntriesByType("mark").filter(event => event.name.startsWith("wp04-wasm-"))
        .map(event => ({ operation: event.name, at: event.startTime }))
    }));
    const done = new Promise<void>(finish => cdp.once("Tracing.tracingComplete", () => finish()));
    await cdp.send("Tracing.end");
    await done;
    const scripts = scriptCosts(trace);
    if (scripts.parseCompileMs === null || scripts.evaluateMs === null) errors.push("Missing V8 cost samples");
    if (receipt.backend !== (profile === "compute" ? "webgpu" : "webgl2")) errors.push("Renderer mismatch");
    const screenshot = await page.locator("#app canvas").first().screenshot({ path: join(directory, name + ".png") });
    const { data, info } = await sharp(screenshot).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const center = (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * info.channels;
    const pixel = [...data.subarray(center, center + 3)];
    const rendered = pixel.length === 3 && pixel[0] > (profile === "cube" ? 80 : 10) &&
      (profile === "hdr" || (pixel[0] > pixel[1] && pixel[1] > pixel[2]));
    if (!rendered) errors.push("Missing rendered subject");
    const requests = transfers.map(item => ({ ...item, startedMs: Math.max(0, item.startedMs - receipt.origin) }));
    const costs = account(profile, entry, requests, receipt.firstUsefulMs, receipt.wasm.length);
    costs.errors.push(...errors);
    return { ...costs, backend: receipt.backend, scripts, wasm: receipt.wasm, requests, rendered, pixel, screenshotSha256: sha256(screenshot) };
  } catch (error) {
    throw new Error([String(error), ...errors].join("; "));
  } finally {
    await context.close();
    if (server.listening) await new Promise<void>(close => server.close(() => close()));
  }
}

async function runProfiles(buildPath: string, options: string[]) {
  const directory = dirname(buildPath);
  const bytes = readFileSync(buildPath);
  const build = JSON.parse(bytes.toString()) as Build;
  if (build.schema !== "aura3d.r187-esbuild-source/2" || build.status !== "pass" || build.comparator !== "0.187.0" ||
      build.esbuild !== "0.25.11" || build.compression !== "gzip-9" || build.zlib !== process.versions.zlib ||
      build.solver !== solverVersion || !/^[a-f0-9]{40}$/u.test(build.source.commit) || !/^[a-f0-9]{64}$/u.test(build.candidate.sha256)) {
    throw new Error("A passing exact-candidate WP04 report and matching compressor are required");
  }
  for (const lock of ["package-lock.json", "physics-lock.json", "control-lock.json"]) {
    if (sha256(readFileSync(join(directory, lock))) !== build.locks[lock]) throw new Error("Consumer lock mismatch " + lock);
  }
  const freeze = options[0] === "--freeze-budgets" ? options[1] : undefined;
  let caps: Record<string, Budget> | undefined;
  if (options[0] === "--budgets") {
    const frozen = readFileSync(options[1]);
    if (options[2] !== "--budget-sha256" || sha256(frozen) !== options[3]) throw new Error("Expected pinned WP04 budget digest");
    const budgets = JSON.parse(frozen.toString());
    if (budgets.schema !== "aura3d.wp04-budgets/1" || budgets.compression !== build.compression || budgets.esbuild !== build.esbuild ||
        budgets.zlib !== build.zlib || !/^[a-f0-9]{40}$/u.test(budgets.source)) throw new Error("Invalid WP04 baseline");
    caps = budgets.caps;
  } else if (options.length && !freeze) throw new Error("Expected --freeze-budgets <file> or --budgets <file> --budget-sha256 <sha>");
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
    "--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-features=Vulkan", "--use-vulkan=swiftshader"] });
  const matrix = {} as Matrix;
  const errors: string[] = [];
  let stock;
  try {
    try {
      stock = await measure(browser, directory, build, "cube", "stock");
      errors.push(...stock.errors.map(reason => "stock: " + reason));
    } catch (error) {
      errors.push("stock: " + String(error));
    }
    for (const profile of profiles) {
      const arms = {} as Matrix[Profile];
      matrix[profile] = arms;
      for (const arm of ["aura", "control"] as const) {
        try {
          const name = arm === "aura" ? profile : "control-" + profile;
          const result = await measure(browser, directory, build, profile, name);
          arms[arm] = result;
          errors.push(...result.errors.map(reason => name + ": " + reason));
        } catch (error) {
          errors.push(profile + "/" + arm + ": " + String(error));
        }
      }
    }
    const complete = profiles.every(profile => matrix[profile].aura && matrix[profile].control);
    if (freeze && complete && errors.length === 0) {
      const frozen = Buffer.from(JSON.stringify({ schema: "aura3d.wp04-budgets/1", source: build.source.commit,
        compression: build.compression, zlib: build.zlib, esbuild: build.esbuild, caps: budgetCaps(matrix) }, null, 2) + "\n");
      writeFileSync(freeze, frozen, { flag: "wx" });
      console.log("Frozen WP04 budgets " + sha256(frozen));
    }
    const analysis = complete ? evaluateConsumers(matrix, caps) : null;
    const failures = [...new Set([...errors, ...(analysis?.problems ?? ["Missing consumer results"])])];
    const collected = Boolean(freeze && complete && errors.length === 0);
    const pass = failures.length === 0;
    writeFileSync(join(directory, "browser.json"), JSON.stringify({
      schema: "aura3d.r187-esbuild-browser/2", status: collected ? "baseline" : pass ? "pass" : "fail",
      source: build.source, candidate: build.candidate, buildSha256: sha256(bytes), locks: build.locks,
      comparator: build.comparator, budgetSha256: caps ? options[3] : null,
      browser: { name: "Chromium", version: browser.version(), profile: "SwiftShader", viewport: [400, 300], dpr: 1 },
      stock, profiles: matrix, analysis, failures
    }, null, 2) + "\n");
    if (!pass && !collected) throw new Error("WP04 incomplete: " + failures.join("; "));
  } finally {
    await browser.close();
  }
}

const [buildPath, ...options] = process.argv.slice(2);
if (!buildPath) throw new Error("Usage: r187-cube-browser <build.json> [--freeze-budgets <file> | --budgets <file> --budget-sha256 <sha>]");
await runProfiles(resolve(buildPath), options);
