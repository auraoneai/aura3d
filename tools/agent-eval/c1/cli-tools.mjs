// C1 native and bridge arms: the `aura3d` tool, which gives the agent the N6 CLI agent tools of the installed
// `@aura3d/cli` (info, examples, validate, render; docs/agents/agent-tools.md). The agent has no shell, so this is the
// only way it reaches them. `render` builds the project, screenshots it in a local headless Chrome over loopback CDP
// (the CLI's own driver, no Playwright) and returns its JSON report plus the screenshot as an image block, which is what
// "open the PNG it saves" means for an agent that cannot open files. Everything here runs inside the run's tool time.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveInside } from "../lib/sandbox.mjs";

export const AURA3D_COMMANDS = ["info", "examples", "validate", "render"];
const RENDER_OUT = ".aura3d/render.png";
const MAX_TEXT = 8000;

/**
 * C1 efficiency pass 2+ (AGENT_EVAL_RENDER_DESC=summary): the render clause matches the efficiency-branch CLI, whose render
 * prints a short summary and writes a PNG only with --screenshot. Wording is the branch's own `aura3d --help` line and
 * its llms.txt step 3 (exp/agent-efficiency 93c069d82), not new coaching. Default: the frozen C1 description below.
 */
export const RENDER_DESC_SUMMARY =
  "`render` (build, serve and render in local headless Chrome; prints a short text summary (--json: same, as JSON): subject framing (engine measureFrameFill), exposure, shadow, motion, errors, fps, backend, done/next. PNG only with --screenshot; --full prints the full diagnostics report. Add `--screenshot` only when you must see the pixels; an image costs far more context than the summary).";
const RENDER_DESC_FROZEN = "`render` (vite build, headless Chrome screenshot and diagnostics; returns the JSON report and the screenshot image).";
export const renderDescMode = () => (process.env.AGENT_EVAL_RENDER_DESC === "summary" ? "summary" : "frozen");

export const AURA3D_TOOL = {
  name: "aura3d",
  description:
    "Run an Aura3D CLI agent tool in this project (see docs/agents/agent-tools.md). Commands: `info` (installed versions and engine API surface; args [\"--name\", \"material.pbr\"] for one builder's signature and option keys), `examples` (args [\"<query>\"]: best matching working recipe or template with its source; [\"--id\", \"<id>\", \"--write\", \"src/main.ts\"] saves one), `validate` (static checks of src/ in about a second: colours, unknown options and members, framing, lighting), " + (renderDescMode() === "summary" ? RENDER_DESC_SUMMARY : RENDER_DESC_FROZEN),
  input_schema: {
    type: "object",
    properties: {
      command: { type: "string", enum: AURA3D_COMMANDS },
      args: { type: "array", items: { type: "string" }, description: "Arguments after the command, one string each" }
    },
    required: ["command"]
  }
};

/**
 * E1 A/B test arm (AGENT_EVAL_RENDER_SHOT=1): every `aura3d render` returns the real screenshot, and the published CLI's
 * done rule ("Done: ... stop and finish; do not keep polishing") is taken out of the report. Nothing replaces it.
 */
export const renderShotMode = () => process.env.AGENT_EVAL_RENDER_SHOT === "1";
const softwareGl = () => process.env.AGENT_EVAL_SOFTWARE_GL === "1";
export function withoutDoneRule(report) {
  if (!report || typeof report !== "object") return report;
  const { done, next, ...rest } = report;
  const cleaned = String(next ?? "").replace(/ If `aura3d validate` passes, stop and finish; do not keep polishing\.$/, "").replace(/^Done: n/, "N").replace(/; if they are expected for this scene and `aura3d validate` passes, stop\.$/, ".");
  return cleaned ? { ...rest, next: cleaned } : rest;
}

/** True when a render report shows a killed build, a lost browser or a lost page rather than a fault of the scene. */
export const machineFailure = (stdout) => /exited 137|BROWSER_UNAVAILABLE|Unable to capture screenshot|socket closed|Target closed|DevTools port within/i.test(stdout);

/** Reject arguments that reach outside the project or swap the browser; paths a command writes must stay in src/ or .aura3d/. */
export function checkArgs(command, args, dir) {
  const out = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = String(args[i]);
    const prev = String(args[i - 1] ?? "");
    if (a === "--chrome") throw new Error("--chrome is not available here; render uses the local Chrome");
    if (prev === "--url") {
      if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(a)) throw new Error("--url must be a loopback http URL");
    } else if (prev === "--write") {
      if (!/^src\/[\w./-]+\.ts$/.test(a)) throw new Error("--write must name a .ts file under src/");
      resolveInside(dir, a);
    } else if (prev === "--out") {
      if (!/^\.aura3d\/[\w.-]+\.png$/.test(a)) throw new Error("--out must be a .png under .aura3d/");
    } else if (a.startsWith("/") || a.split(/[\\/]/).includes("..")) {
      throw new Error(`argument ${a} leaves the project`);
    }
    out.push(a);
  }
  if (command === "render") {
    if (!out.includes("--json")) out.push("--json");
    if (!out.includes("--out")) out.push("--out", RENDER_OUT);
    if (renderShotMode() && !out.includes("--screenshot") && !out.includes("--image")) out.push("--screenshot");
    // A runner without a GPU (AGENT_EVAL_SOFTWARE_GL=1) draws with SwiftShader, in every arm alike: at the canvas size, so
    // no black page border enters the luma checks, and with a longer wait for the first frame.
    if (softwareGl()) {
      if (!out.includes("--software-gl")) out.push("--software-gl");
      if (!out.includes("--width") && !out.includes("--height")) out.push("--width", "640", "--height", "360");
      if (!out.includes("--ready-timeout-ms")) out.push("--ready-timeout-ms", "60000");
    }
  }
  return out;
}

const clip = (text) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n[truncated]` : text);

/**
 * Returns a handler (input) => string | content blocks. `record(event)` receives { type: "aura3d", command, exit, ms }.
 * `images: false` (AGENT_EVAL_RENDER_IMAGE=0) returns the render report without the screenshot.
 */
export function createAura3dHandler({ dir, record = () => {}, run = execFileSync, now = () => Date.now(), images = process.env.AGENT_EVAL_RENDER_IMAGE !== "0" }) {
  const bin = join(dir, "node_modules/.bin/aura3d");
  return function aura3d(input = {}, attempt = 0) {
    const command = String(input.command ?? "");
    if (!AURA3D_COMMANDS.includes(command)) throw new Error(`command must be one of ${AURA3D_COMMANDS.join(", ")}`);
    const args = checkArgs(command, Array.isArray(input.args) ? input.args : [], dir);
    const started = now();
    let stdout = "";
    let exit = 0;
    try {
      stdout = String(run(bin, [command, ...args], { cwd: dir, encoding: "utf8", timeout: Number(process.env.AGENT_EVAL_CLI_TIMEOUT_MS ?? 240000), maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NO_COLOR: "1" } }));
    } catch (error) {
      if (error.status == null) {
        record({ type: "aura3d", command, exit: null, ms: now() - started });
        throw new Error(`aura3d ${command} did not run: ${String(error.message).slice(0, 300)}`);
      }
      exit = error.status;
      stdout = `${error.stdout ?? ""}${error.stderr ? `\n${error.stderr}` : ""}`;
    }
    // A shared runner can lose the browser or a build to the kernel's memory killer. That is the machine's failure, not the
    // scene's: run the command again (AGENT_EVAL_RENDER_RETRIES) instead of showing it to the agent.
    if (command === "render" && attempt < Number(process.env.AGENT_EVAL_RENDER_RETRIES ?? 0) && machineFailure(stdout)) {
      record({ type: "aura3d-retry", command, exit, ms: now() - started });
      return aura3d(input, attempt + 1);
    }
    record({ type: "aura3d", command, exit, ms: now() - started });
    if (command !== "render") return clip(`exit ${exit}\n${stdout.trim()}`);
    let report = null;
    try {
      report = JSON.parse(stdout.slice(stdout.indexOf("{")));
      if (renderShotMode()) report = withoutDoneRule(report);
      // The software renderer's frame rate says nothing about the scene; no arm sees it.
      if (softwareGl() && "fps" in report) report = { ...report, fps: null };
    } catch {
      return clip(`exit ${exit}\n${stdout.trim()}`);
    }
    const shot = join(dir, args[args.indexOf("--out") + 1]);
    // Absolute sandbox paths mean nothing to the agent; show project-relative ones.
    const text = clip(`exit ${exit}\n${JSON.stringify(report)}`.split(`/private${dir}/`).join("").split(`${dir}/`).join(""));
    if (!images || !existsSync(shot)) return text;
    return [
      { type: "text", text },
      { type: "image", source: { type: "base64", media_type: "image/png", data: readFileSync(shot).toString("base64") } }
    ];
  };
}
