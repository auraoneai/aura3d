/**
 * Aura3D 6.4.2 CLI command registrations (C-39):
 * - `aura3d assets compress` (`compressAfntc.ts`)
 * - `aura3d assets terrain` (`assetsTerrain.ts`)
 * - `aura3d render take` (`renderTake.ts`)
 * - `aura3d build --standalone` (`buildStandalone.ts`)
 * - `aura3d studio` (`studio.ts`)
 */

import { registerCliCommand } from "../contracts/commands.js";
import { formatFilmQaReport } from "../film-qa/command.js";
import { COMPRESS_AFNTC_USAGE, runCompressAfntcCommand } from "./compressAfntc.js";
import { ASSETS_TERRAIN_USAGE, runAssetsTerrainCommand } from "./assetsTerrain.js";
import { RENDER_TAKE_USAGE, runRenderTakeCommand } from "./renderTake.js";
import { BUILD_STANDALONE_USAGE, runBuildStandaloneCommand } from "./buildStandalone.js";
import { STUDIO_USAGE, runStudioCommand } from "./studio.js";

function withDefaultCwd(argv: readonly string[], cwd: string): readonly string[] {
  return argv.includes("--cwd") ? argv : [...argv, "--cwd", cwd];
}

registerCliCommand({
  name: "assets compress",
  owner: "v64",
  summary: "Compress a PBR texture set into an AF-NTC neural texture bundle (.afntc) with optional PSNR verification and manifest admission.",
  usage: COMPRESS_AFNTC_USAGE,
  run: async (argv, io) => {
    const report = await runCompressAfntcCommand(argv, {
      cwd: io.cwd,
      stdout: io.stdout,
      stderr: io.stderr
    });
    return report.exitCode;
  }
});

registerCliCommand({
  name: "assets terrain",
  owner: "v64",
  summary: "Fetch or ingest USGS 3DEP / GeoTIFF elevation data and pack a deterministic terrain .dem.bin tile.",
  usage: ASSETS_TERRAIN_USAGE,
  run: async (argv, io) => {
    const report = await runAssetsTerrainCommand(withDefaultCwd(argv, io.cwd));
    if (argv.includes("--json")) {
      io.stdout(JSON.stringify(report, null, 2));
    } else {
      io.stdout(
        `terrain ${report.source} ${report.width}x${report.height} (${report.precision}, ${report.resample}) -> ` +
          `${report.outPath} (${report.bytes} B, sha256:${report.sha256.slice(0, 12)}, elev ${report.minElevation}..${report.maxElevation} m)`
      );
    }
    return report.ok ? 0 : 1;
  }
});

registerCliCommand({
  name: "render take",
  owner: "v64",
  summary: "Render a deterministic offline camera take with linear-light shutter accumulation, optional procedural soundscape WAV, and FFmpeg MP4/ProRes encoding, then check the film for unsafe flashing.",
  usage: RENDER_TAKE_USAGE,
  run: async (argv, io) => {
    const report = await runRenderTakeCommand(withDefaultCwd(argv, io.cwd));
    if (argv.includes("--json")) {
      io.stdout(JSON.stringify(report, null, 2));
    } else {
      io.stdout(
        `render take "${report.take}" (${report.width}x${report.height} @ ${report.fps}fps, ` +
          `${report.totalFrames} frames / ${report.totalSubframes} subframes, ${report.codec}) -> ${report.mp4Out}`
      );
      if (report.qa) io.stdout(formatFilmQaReport(report.qa));
      if (report.qaSkippedReason) io.stderr(`film qa did not run: ${report.qaSkippedReason}`);
      if (report.error) io.stderr(report.error);
    }
    return report.ok ? 0 : 1;
  }
});

registerCliCommand({
  name: "build",
  owner: "v64",
  summary: "Bundle a built Aura3D application into a single self-contained offline standalone HTML file (--standalone).",
  usage: BUILD_STANDALONE_USAGE,
  run: async (argv, io) => {
    if (!argv.includes("--standalone")) {
      io.stderr(`Usage: ${BUILD_STANDALONE_USAGE}`);
      return 2;
    }
    const report = runBuildStandaloneCommand(withDefaultCwd(argv, io.cwd));
    if (argv.includes("--json")) {
      io.stdout(JSON.stringify(report, null, 2));
    } else {
      io.stdout(
        `standalone bundle -> ${report.outPath} (${report.bytes} B, ${report.embeddedAssets.length} embedded asset(s), sha256:${report.sha256.slice(0, 12)})`
      );
    }
    return report.ok ? 0 : 1;
  }
});

registerCliCommand({
  name: "studio",
  owner: "v64",
  summary: "Launch or dry-run the Aura3D Viewport Studio bridge server, AST source provenance stamper, and ScenePatch TypeScript write-back tool.",
  usage: STUDIO_USAGE,
  run: async (argv, io) => {
    const report = await runStudioCommand(withDefaultCwd(argv, io.cwd));
    const { server: _server, ...serializable } = report;
    if (argv.includes("--json")) {
      io.stdout(JSON.stringify(serializable, null, 2));
    } else {
      io.stdout(
        `studio (${report.mode}) entry=${report.entry} url=${report.url} applied=${report.totalAppliedOps} skipped=${report.totalSkippedOps}`
      );
    }
    return report.exitCode;
  }
});

export {};
