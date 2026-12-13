import { chromium } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import sharp from "sharp";
import { cubeFirstLoadPass, CUBE_REQUEST_LIMIT } from "./r187-cube-budget";

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

interface CubeBuild {
  readonly schema: string;
  readonly status: string;
  readonly candidate: unknown;
  readonly lockfileSha256: string;
  readonly builds: { readonly cube: {
    readonly entryOutput: string;
    readonly outputs: readonly { readonly file: string; readonly sha256: string; readonly optional: boolean }[];
  } };
}

async function runCube(buildPath: string): Promise<void> {
  const directory = dirname(buildPath);
  const reportBytes = readFileSync(buildPath);
  const build = JSON.parse(reportBytes.toString("utf8")) as CubeBuild;
  if (build.schema !== "aura3d.r187-esbuild-source/1" || build.status !== "pass") {
    throw new Error("A passing exact-candidate r187 esbuild report is required");
  }
  if (sha256(readFileSync(join(directory, "package-lock.json"))) !== build.lockfileSha256) {
    throw new Error("The consumer lockfile does not match the build report");
  }
  const cube = build.builds.cube;
  const outputs = new Map(cube.outputs.map(output => {
    if (!/^dist\/[\w.-]+$/u.test(output.file) || typeof output.optional !== "boolean") {
      throw new Error(`Invalid reported cube output ${output.file}`);
    }
    const bytes = readFileSync(join(directory, "cube", output.file));
    if (sha256(bytes) !== output.sha256) throw new Error(`Cube output hash mismatch: ${output.file}`);
    return [`/${output.file}`, { bytes, optional: output.optional }];
  }));
  const entry = `/${cube.entryOutput}`;
  if (!outputs.has(entry)) throw new Error("The cube entry is missing from its build report");
  const server = createServer((request, response) => {
    const path = request.url ?? "/";
    const output = outputs.get(path);
    if (output) {
      response.writeHead(200, { "content-type": path.endsWith(".js") ? "text/javascript" : "application/octet-stream" });
      response.end(output.bytes);
    } else if (path === "/") {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(`<!doctype html><link rel="icon" href="data:,"><main id="app" style="width:400px;height:300px"></main><script type="module" src="${entry}"></script>`);
    } else {
      response.writeHead(404).end();
    }
  });

  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    await new Promise<void>((listen, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", listen);
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Could not bind the cube server");
    const origin = `http://127.0.0.1:${address.port}`;
    const page = await browser.newPage();
    const requests: string[] = [];
    const successfulRequests: string[] = [];
    const errors: string[] = [];
    page.on("request", request => requests.push(request.url()));
    page.on("pageerror", error => errors.push(error.message));
    page.on("requestfailed", request => errors.push(`${request.url()}: ${request.failure()?.errorText}`));
    page.on("response", response => {
      if (response.ok()) {
        const url = new URL(response.url());
        successfulRequests.push(url.origin === origin ? url.pathname : url.href);
      } else if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
    });
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    let pixel: number[] = [];
    let screenshotSha256: string | null = null;
    try {
      await page.goto(origin, { waitUntil: "networkidle" });
      await page.waitForFunction(() => document.documentElement.dataset.r187CubeReady === "webgl2", undefined, { timeout: 20_000 });
      const screenshot = await page.locator("#app canvas").screenshot({ path: join(directory, "cube.png") });
      screenshotSha256 = sha256(screenshot);
      const { data, info } = await sharp(screenshot).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const center = (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * info.channels;
      pixel = [...data.subarray(center, center + 3)];
    } catch (error) {
      errors.push(String(error));
    }
    const startup = requests.map(url => new URL(url));
    const optionalRequests = startup.filter(url => url.origin === origin && outputs.get(url.pathname)?.optional).map(url => url.pathname);
    const unexpectedRequests = startup.filter(url => url.origin !== origin || (url.pathname !== "/" && !outputs.has(url.pathname))).map(url => url.href);
    const rendered = pixel.length === 3 && pixel[0]! > 80 && pixel[0]! > pixel[1]! && pixel[1]! > pixel[2]!;
    const pass = cubeFirstLoadPass({ successfulRequests, pixel, optionalRequests, unexpectedRequests, errors });
    writeFileSync(join(directory, "browser.json"), JSON.stringify({
      schema: "aura3d.r187-esbuild-browser/1",
      status: pass ? "pass" : "fail",
      candidate: build.candidate,
      buildSha256: sha256(reportBytes),
      lockfileSha256: build.lockfileSha256,
      browser: { name: "Chromium", version: browser.version(), profile: "SwiftShader" },
      screenshotSha256, pixel, rendered,
      requests: startup.map(url => url.origin === origin ? url.pathname : url.href),
      successfulRequests, requestLimit: CUBE_REQUEST_LIMIT, optionalRequests, unexpectedRequests, errors,
    }, null, 2) + "\n");
    if (!pass) throw new Error(`Stock cube failed: ${successfulRequests.length}/${CUBE_REQUEST_LIMIT} successful requests, pixel [${pixel}], optional requests ${optionalRequests.length}, unexpected requests ${unexpectedRequests.length}, errors [${errors.join("; ")}]`);
  } finally {
    await browser.close();
    if (server.listening) await new Promise<void>((close, reject) => server.close(error => error ? reject(error) : close()));
  }
}

const buildPath = process.argv[2];
if (!buildPath) throw new Error("Usage: r187-cube-browser <build.json>");
await runCube(resolve(buildPath));
