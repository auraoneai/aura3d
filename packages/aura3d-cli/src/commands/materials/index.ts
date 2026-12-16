/**
 * `aura3d materials preview` ("Three Lights Check") and `aura3d mcp` (stdio MCP server launcher).
 * Registered via C-39 command registry (imported by ../registry.ts).
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { registerCliCommand } from "../../contracts/commands.js";
import {
  analyzeMaterialPng,
  evaluateMaterialCritic,
  parseMaterialTarget,
  runMaterialsPreview,
  SUPPORTED_MATERIAL_PRESETS,
  THREE_LIGHTS_RIGS,
  type MaterialsPreviewReport
} from "./threeLights.js";

type Io = Parameters<Parameters<typeof registerCliCommand>[0]["run"]>[1];

export const MATERIALS_PREVIEW_USAGE =
  "aura3d materials preview <preset-or-json> [--out <dir>] [--url <url>] [--dist <dir>] [--route <path>] [--width <n>] [--height <n>] [--json]\n" +
  "  Three Lights Check: renders an Aura3D material preset (28+ presets including architectural/organic PBR: carPaint,\n" +
  "  damascusSteel, opal, patina, brushedMetal, gold, chrome, glass, tooledLeather, asphalt, powderCoat, castIron,\n" +
  "  galvanizedZinc, turnedMetal, anodizedTitanium, carbonFiber, diamondPlate, brick, ceramicTile, marble, terrazzo,\n" +
  "  wovenFabric, bark, sandRipples, rubber, wood, plastic, pbr) or custom PBR JSON — or a live --url / --dist route —\n" +
  "  under 3 standard lighting rigs (afternoon-sun, backlight, dusk) in headless Chrome WebGPU, saving PNGs and emitting\n" +
  "  luminance/clipping metrics.\n" +
  "  Exit 0 when no error-level critic or console issue, 1 on failure, 2 on usage error.";

export const MCP_USAGE =
  "aura3d mcp [--project <dir>]\n" +
  "  Launch the @aura3d/mcp closed-loop stdio MCP server (resolved from node_modules/.bin/aura3d-mcp, monorepo build, or npx @aura3d/mcp).";

function readFlagValue(argv: readonly string[], flag: string): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (token === flag && argv[i + 1] && !argv[i + 1]!.startsWith("--")) return argv[i + 1];
    if (token.startsWith(`${flag}=`)) return token.slice(flag.length + 1);
  }
  return undefined;
}

function readPositionalMaterial(argv: readonly string[]): string | undefined {
  const valueFlags = new Set(["--out", "--url", "--dist", "--route", "--width", "--height", "--settle-ms", "--project"]);
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (valueFlags.has(token)) { i++; continue; }
    if (token.startsWith("--") || token === "-h") continue;
    return token;
  }
  return undefined;
}

function formatTextReport(report: MaterialsPreviewReport): string {
  const lines = [
    `Aura3D Three Lights Check — ${report.summary}`,
    `  outDir: ${report.outDir}`
  ];
  for (const rig of THREE_LIGHTS_RIGS) {
    const entry = report.rigs[rig];
    if (!entry) continue;
    const m = entry.metrics;
    lines.push(
      `  [${rig}] mean=${m.meanLuminance} p5=${m.p5Luminance} p50=${m.p50Luminance} p95=${m.p95Luminance} p99=${m.p99Luminance} ` +
        `clip=${m.clippedWhitePct}% crush=${m.crushedBlackPct}% dr=${m.dynamicRange} sat=${m.meanSaturation} -> ${entry.path}`
    );
  }
  for (const issue of report.issues) {
    lines.push(`  ${issue.severity.toUpperCase()} [${issue.code}] (${issue.rig}): ${issue.message}`);
    lines.push(`    fix: ${issue.fix}`);
  }
  for (const err of report.consoleErrors) {
    lines.push(`  CONSOLE ERROR: ${err}`);
  }
  return lines.join("\n");
}

export async function materialsPreviewCommand(argv: readonly string[], io: Io): Promise<number> {
  const json = argv.includes("--json");
  const url = readFlagValue(argv, "--url");
  const dist = readFlagValue(argv, "--dist");
  const route = readFlagValue(argv, "--route");
  const outDir = readFlagValue(argv, "--out");
  const widthRaw = readFlagValue(argv, "--width");
  const heightRaw = readFlagValue(argv, "--height");
  const materialArg = readPositionalMaterial(argv);

  if (!materialArg && !url && !dist) {
    io.stderr("Usage error: pass a material preset name or JSON spec, or pass --url / --dist.");
    io.stderr(`Presets: ${SUPPORTED_MATERIAL_PRESETS.join(", ")}`);
    io.stderr(MATERIALS_PREVIEW_USAGE);
    return 2;
  }

  if (materialArg && materialArg.trim().startsWith("{")) {
    try {
      JSON.parse(materialArg);
    } catch (error) {
      io.stderr(`Invalid JSON material spec: ${(error as Error).message}`);
      return 2;
    }
  }

  const width = widthRaw ? Number(widthRaw) : undefined;
  const height = heightRaw ? Number(heightRaw) : undefined;
  if ((widthRaw && (!Number.isFinite(width) || (width ?? 0) <= 0)) || (heightRaw && (!Number.isFinite(height) || (height ?? 0) <= 0))) {
    io.stderr("--width and --height must be positive numbers.");
    return 2;
  }

  const report = await runMaterialsPreview({
    material: materialArg,
    url,
    dist,
    route,
    outDir,
    width,
    height,
    projectDir: io.cwd
  });

  if (json) {
    io.stdout(JSON.stringify(report, null, 2));
  } else {
    io.stdout(formatTextReport(report));
  }

  return report.ok ? 0 : 1;
}

const here = dirname(fileURLToPath(import.meta.url));

/** Locate the @aura3d/mcp launcher binary (local node_modules/.bin, monorepo dist, or npx fallback). */
export function resolveMcpLauncher(cwd: string): { readonly command: string; readonly args: readonly string[] } {
  let dir = resolve(cwd);
  for (let depth = 0; depth < 8; depth++) {
    for (const binName of ["aura3d-mcp", "mcp"]) {
      const bin = join(dir, "node_modules", ".bin", binName);
      if (existsSync(bin)) return { command: bin, args: [] };
    }
    const localDist = join(dir, "packages", "aura3d-mcp", "dist", "cli.js");
    if (existsSync(localDist)) return { command: process.execPath, args: [localDist] };
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const repoDist = resolve(here, "..", "..", "..", "..", "aura3d-mcp", "dist", "cli.js");
  if (existsSync(repoDist)) return { command: process.execPath, args: [repoDist] };
  return { command: "npx", args: ["--yes", "@aura3d/mcp"] };
}

export async function mcpCommand(argv: readonly string[], io: Io): Promise<number> {
  const projectArg = readFlagValue(argv, "--project");
  const projectDir = resolve(io.cwd, projectArg ?? ".");
  const launcher = resolveMcpLauncher(io.cwd);
  const fullArgs = [...launcher.args, "--project", projectDir];

  return new Promise<number>((resolveExit) => {
    const child = spawn(launcher.command, fullArgs, {
      cwd: io.cwd,
      stdio: "inherit",
      env: { ...process.env, AURA3D_PROJECT_DIR: projectDir }
    });
    child.on("error", (err) => {
      io.stderr(`Failed to launch @aura3d/mcp (${launcher.command}): ${err.message}`);
      resolveExit(1);
    });
    child.on("close", (code) => {
      resolveExit(typeof code === "number" ? code : 1);
    });
  });
}

registerCliCommand({
  name: "materials preview",
  owner: "materials",
  summary: "Render a material preset, custom PBR JSON, or live route under the Three Lights Check (afternoon-sun, backlight, dusk) with luminance and clipping metrics.",
  usage: MATERIALS_PREVIEW_USAGE,
  run: (argv, io) => materialsPreviewCommand(argv, io)
});

registerCliCommand({
  name: "mcp",
  owner: "materials",
  summary: "Start the @aura3d/mcp closed-loop stdio MCP server for coding agents.",
  usage: MCP_USAGE,
  run: (argv, io) => mcpCommand(argv, io)
});

export {
  analyzeMaterialPng,
  evaluateMaterialCritic,
  parseMaterialTarget,
  runMaterialsPreview,
  SUPPORTED_MATERIAL_PRESETS,
  THREE_LIGHTS_RIGS
};
