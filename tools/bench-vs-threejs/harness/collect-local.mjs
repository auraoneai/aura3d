#!/usr/bin/env node
/* Merge the per-scene parts of a local run (harness/run-local.sh) into one results file, a table and paired-frame contact sheets.
   Usage: node collect-local.mjs <reportsDir> <outDir> <label> [--before <reportsDir of a run on the scenes before equalisation>]
          [--before-note <text saying which scene sources the --before run used>]
   Writes <outDir>/<label>.json, <label>.md, <label>.<scene>.png and, with --before, <label>.before-equalisation.json and
   <label>.before.<scene>.png. Uses sharp from the repository's node_modules for the contact sheets (no new dependency). */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { classifyRenderer } from "../shared/arms.mjs";
import { isHarnessReadPixels } from "../shared/console.mjs";
import { networkOf } from "./tally.mjs";

const args = process.argv.slice(2);
const beforeAt = args.indexOf("--before");
const beforeDir = beforeAt >= 0 ? args.splice(beforeAt, 2)[1] : null;
const noteAt = args.indexOf("--before-note");
const beforeNote = noteAt >= 0 ? args.splice(noteAt, 2)[1] : null;
const [reportsDir, outDir, label] = args;
if (!reportsDir || !outDir || !label) throw new Error("usage: collect-local.mjs <reportsDir> <outDir> <label> [--before <reportsDir>]");
const sharp = createRequire(import.meta.url)("sharp");

const SCENES = ["baseline", "pbr-viewer", "forest", "skinned-character", "game-loop", "shader-water"];
const TITLES = { baseline: "one cube", "pbr-viewer": "PBR viewer", forest: "forest", "skinned-character": "skinned character", "game-loop": "game loop", "shader-water": "shader water" };
const ARMS = ["three", "three-msaa", "aura-auto", "aura-production"];
const REF = "three-msaa";
const WIDTH = 640, HEIGHT = 360;

const num = (n, d = 1) => (n === null || n === undefined || Number.isNaN(n) ? "n/a" : Number(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));
const pair = (xs, d) => (xs ? `${num(xs[0], d)} / ${num(xs[1], d)}` : "n/a");
const ratio = (a, b) => (a && b ? `${num(a / b, 2)}x` : "n/a");
/** Console warnings and errors of one app; Chrome's own readPixels stall notices come from the harness and are not counted. */
const consoleOf = (run) => (run.console ?? []).filter((m) => !isHarnessReadPixels(m));

function loadParts(dir) {
  const parts = {};
  for (const scene of SCENES) {
    const file = join(dir, `${scene}.json`);
    if (existsSync(file)) parts[scene] = JSON.parse(readFileSync(file, "utf8"));
  }
  return parts;
}

/** One flat row per scene and arm: the numbers the table prints. */
function rowsOf(parts) {
  const rows = [];
  for (const scene of SCENES) {
    const part = parts[scene];
    if (!part) continue;
    for (const arm of ARMS) {
      const run = part.results[arm];
      if (!run) continue;
      if (run.failed) { rows.push({ scene, arm, failed: true, errors: run.errors }); continue; }
      const image = part.imageVsThreeMsaa?.[arm];
      const refLuma = part.imageVsThreeMsaa?.three?.threeMsaaMeanLuma;
      rows.push({
        scene, arm,
        frameMs: run.totalMs.median, frameP95Ms: run.totalMs.p95, cpuMs: run.cpuMs.median, firstFrameMs: run.ttffMs?.median ?? null,
        draws: run.perFrame.draws, triangles: run.perFrame.tris,
        heapMbAfterGc: run.memory?.heapMbAfterGc ?? null, garbageKbPerFrame: run.memory?.garbageKbPerFrame ?? null, windowKbPerFrame: run.memory?.windowKbPerFrame ?? null,
        firstLoadJsGzipBytes: run.firstLoadJs?.gzipBytes ?? null, firstLoadJsFiles: run.firstLoadJs?.files ?? null,
        sessionJsGzipBytes: run.sessionJs?.gzipBytes ?? null, sessionJsFiles: run.sessionJs?.files ?? null,
        rmseVsThreeMsaa: image ? [image.rmseA, image.rmseB] : null,
        meanLuma: image ? image.meanLuma : arm === REF && refLuma ? refLuma : null,
        consoleMessages: consoleOf(run).length
      });
    }
  }
  return rows;
}

const label22 = (text, width) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="22"><rect width="100%" height="100%" fill="#16181d"/><text x="8" y="16" font-family="DejaVu Sans, Arial, sans-serif" font-size="13" fill="#e8eaee">${text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</text></svg>`);

/** Contact sheet of one scene: three-msaa beside the Aura3D arm, capture A above capture B, each column labelled. */
async function contactSheet(dir, scene, part, auraArm, outFile, note) {
  const captures = ["a", "b"].filter((tag) => existsSync(join(dir, "frames", `${scene}-${REF}-${tag}.png`)) && existsSync(join(dir, "frames", `${scene}-${auraArm}-${tag}.png`)));
  if (!captures.length) return false;
  const image = part.imageVsThreeMsaa?.[auraArm];
  const composite = [];
  let y = 0;
  for (const tag of captures) {
    const i = tag === "a" ? 0 : 1;
    const rmse = image ? num(i ? image.rmseB : image.rmseA, 4) : "n/a";
    composite.push({ input: label22(`${TITLES[scene]}, capture ${tag.toUpperCase()}${note}: three.js 0.187.0 with 4x MSAA, mean luma ${image ? num(image.threeMsaaMeanLuma[i]) : "n/a"}`, WIDTH), left: 0, top: y });
    composite.push({ input: label22(`Aura3D (${auraArm}), mean luma ${image ? num(image.meanLuma[i]) : "n/a"}, RMSE ${rmse}`, WIDTH), left: WIDTH, top: y });
    y += 22;
    composite.push({ input: join(dir, "frames", `${scene}-${REF}-${tag}.png`), left: 0, top: y });
    composite.push({ input: join(dir, "frames", `${scene}-${auraArm}-${tag}.png`), left: WIDTH, top: y });
    y += HEIGHT;
  }
  await sharp({ create: { width: WIDTH * 2, height: y, channels: 3, background: "#16181d" } }).composite(composite).png({ compressionLevel: 9 }).toFile(outFile);
  return true;
}

const parts = loadParts(reportsDir);
const missing = SCENES.filter((scene) => !parts[scene]);
const rows = rowsOf(parts);
const first = Object.values(parts)[0];
if (!first) throw new Error(`no scene parts in ${reportsDir}`);
mkdirSync(outDir, { recursive: true });

// Preserve per-request evidence for the release gate's successful-response counts.
const merged = { label, collectedUtc: new Date().toISOString(), renderer: classifyRenderer(first.env?.renderer), env: first.env, installed: first.installed, cpuCount: first.cpuCount, scenes: parts, rows };
writeFileSync(join(outDir, `${label}.json`), `${JSON.stringify(merged, null, 1)}\n`);

const out = [];
const table = (head, body) => { out.push(`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...body.map((r) => `| ${r.join(" | ")} |`), ""); };
const byKey = new Map(rows.map((r) => [`${r.scene}/${r.arm}`, r]));
const kind = merged.renderer === "software" ? "software WebGL2" : merged.renderer === "gpu" ? "GPU WebGL2" : "WebGL2 on an unclassified renderer";

out.push(`# Aura3D against three.js ${first.installed.three}: ${label}`, "");
out.push(`**Every number here is ${kind}${merged.renderer === "software" ? " (SwiftShader, a CPU rasteriser). None of it is real-GPU evidence: fill cost dominates on a CPU, so the frame-time ratios can be very different on a GPU" : ""}.**`, "");
out.push(`- Renderer: \`${first.env?.renderer}\`. Browser: \`${first.env?.ua}\`. ${first.cpuCount} logical CPUs, shared with other jobs while this ran.`);
out.push(`- Aura3D: ${first.installed.aura}${first.installed.gitSha ? `, git \`${first.installed.gitSha}\`` : ""}. three.js ${first.installed.three}. Vite ${first.installed.vite}.`);
out.push(`- 640x360, device pixel ratio 1. Frame time is the median of ${parts.baseline?.plan.measure ?? 60} frames after 10 warm-up frames (forest: ${parts.forest?.plan.measure ?? 12}); first frame is the median of ${parts.baseline?.plan.loads ?? 3} cold loads (forest: ${parts.forest?.plan.loads ?? 1}).`);
out.push(`- Collected ${merged.collectedUtc}; scene parts generated ${Object.values(parts).map((p) => p.generatedUtc).sort()[0]} to ${Object.values(parts).map((p) => p.generatedUtc).sort().at(-1)}. Method: \`tools/bench-vs-threejs/METHODOLOGY.md\`. Raw data: \`${label}.json\`.`);
if (missing.length) out.push(`- **Missing scenes (no part file): ${missing.join(", ")}.**`);
const failed = rows.filter((r) => r.failed);
out.push(failed.length ? `- **Apps that failed: ${failed.map((r) => `${r.scene}/${r.arm} (${(r.errors ?? []).join("; ").slice(0, 200)})`).join(", ")}.**` : `- All ${rows.length} apps produced a result. Console warnings or errors (other than Chrome's readPixels stall notice, which the harness causes): ${rows.reduce((a, r) => a + (r.consoleMessages ?? 0), 0)}.`);
out.push("");

out.push("## Timing, draw work and memory", "");
out.push("`three-msaa` is the equal-work arm for both Aura3D arms (Aura3D renders into 4x multisampled targets). Heap is the used JS heap after a forced collection. Garbage is the median heap growth per frame over the frames in which V8 did not collect. The window column is (heap after the frames minus heap before) / frames, the older method: V8 collects inside the window, so it under-reports heavy allocators and is shown only to compare with older results.", "");
table(["Scene", "Arm", "Frame ms (median)", "CPU ms", "First frame ms", "Draw calls", "Triangles", "Heap MB after GC", "Garbage KB / frame", "Window KB / frame"],
  rows.filter((r) => !r.failed).map((r) => [TITLES[r.scene], `\`${r.arm}\``, num(r.frameMs), num(r.cpuMs), num(r.firstFrameMs), num(r.draws, 0), num(r.triangles, 0), num(r.heapMbAfterGc, 2), num(r.garbageKbPerFrame), num(r.windowKbPerFrame)]));

out.push("## Image comparison against `three-msaa`", "");
out.push("RMSE over the RGB bytes of the two frames on a 0 to 1 scale, at the same frame index (capture A / capture B: frames 25 and 85 after load; forest 10 and 21; skinned character 25 and 280). The `three` row is the noise floor: the same three.js scene without MSAA. Mean luma is on a 0 to 255 scale.", "");
table(["Scene", "Arm", "RMSE A / B", "Mean luma A / B", "three-msaa mean luma A / B"],
  rows.filter((r) => !r.failed && r.arm !== REF).map((r) => [TITLES[r.scene], r.arm === "three" ? "`three` (noise floor)" : `\`${r.arm}\``, pair(r.rmseVsThreeMsaa, 4), pair(r.meanLuma), pair(byKey.get(`${r.scene}/${REF}`)?.meanLuma)]));

out.push("## JS fetched on first load", "");
out.push("JS files the browser requested on the first cold load, gzip level 9 of each built file. \"Whole load\" counts everything the page requested through its last measurement and is reproducible. \"Up to the first frame\" stops when the first frame is ready: a chunk the library imports lazily around that moment falls on either side of it from run to run, so that column can move by one file. The Aura3D arms are source builds through a Vite alias (candidate mode), so these are not published-package sizes.", "");
table(["Scene", "Arm", "Gzip bytes, whole load", "Files, whole load", "Gzip bytes up to the first frame", "Files up to the first frame"], rows.filter((r) => !r.failed).map((r) => [TITLES[r.scene], `\`${r.arm}\``, num(r.sessionJsGzipBytes, 0), num(r.sessionJsFiles, 0), num(r.firstLoadJsGzipBytes, 0), num(r.firstLoadJsFiles, 0)]));

out.push("## Network through the first cold session", "");
table(["Scene", "Arm", "Successful responses", "JS body bytes", "Total body bytes"], rows.filter((r) => !r.failed).map((r) => {
  const net = networkOf(parts[r.scene].results[r.arm]);
  return [TITLES[r.scene], r.arm, num(net?.count, 0), num(net?.jsBytes, 0), num(net?.bytes, 0)];
}));

out.push("## Ratios, `aura-auto` over `three-msaa`", "");
table(["Scene", "Frame ms", "CPU ms", "First frame ms", "Draw calls", "Triangles", "Heap MB", "Garbage KB / frame", "JS gzip bytes"],
  SCENES.filter((s) => byKey.get(`${s}/aura-auto`)?.frameMs !== undefined && byKey.get(`${s}/${REF}`)?.frameMs !== undefined).map((s) => {
    const a = byKey.get(`${s}/aura-auto`), t = byKey.get(`${s}/${REF}`);
    return [TITLES[s], ratio(a.frameMs, t.frameMs), a.cpuMs && t.cpuMs ? ratio(a.cpuMs, t.cpuMs) : `${num(a.cpuMs)} against ${num(t.cpuMs)}`, ratio(a.firstFrameMs, t.firstFrameMs), `${a.draws} / ${t.draws}`, ratio(a.triangles, t.triangles), ratio(a.heapMbAfterGc, t.heapMbAfterGc), ratio(a.garbageKbPerFrame, t.garbageKbPerFrame), ratio(a.sessionJsGzipBytes ?? a.firstLoadJsGzipBytes, t.sessionJsGzipBytes ?? t.firstLoadJsGzipBytes)];
  }));

const sheets = [];
for (const scene of SCENES) {
  if (!parts[scene]) continue;
  const file = `${label}.${scene}.png`;
  if (await contactSheet(reportsDir, scene, parts[scene], "aura-auto", join(outDir, file), "")) sheets.push(file);
}

if (beforeDir) {
  const beforeParts = loadParts(beforeDir);
  const beforeRows = rowsOf(beforeParts);
  const beforeKey = new Map(beforeRows.map((r) => [`${r.scene}/${r.arm}`, r]));
  writeFileSync(join(outDir, `${label}.before-equalisation.json`), `${JSON.stringify({ label: `${label} before equalisation`, ...(beforeNote ? { sceneSources: beforeNote } : {}), env: Object.values(beforeParts)[0]?.env, installed: Object.values(beforeParts)[0]?.installed, generatedUtc: Object.values(beforeParts).map((p) => p.generatedUtc), rows: beforeRows }, null, 1)}\n`);
  out.push("## Before and after the scenes were made equal", "");
  out.push(`"Before" is a run of the same harness, the same Aura3D sources and three.js ${Object.values(beforeParts)[0]?.installed.three} on the scene sources as they were (\`${label}.before-equalisation.json\`).${beforeNote ? ` ${beforeNote}` : ""} \`aura-auto\` against \`three-msaa\`, capture A.`, "");
  table(["Scene", "", "RMSE", "Mean luma Aura3D", "Mean luma three-msaa", "Triangles Aura3D", "Triangles three-msaa", "Draw calls Aura3D", "Frame ms Aura3D", "Frame ms three-msaa"],
    SCENES.filter((s) => beforeKey.has(`${s}/aura-auto`)).flatMap((s) => [["before", beforeKey], ["after", byKey]].map(([when, map]) => {
      const a = map.get(`${s}/aura-auto`), t = map.get(`${s}/${REF}`);
      return a && t && !a.failed && !t.failed ? [TITLES[s], when, num(a.rmseVsThreeMsaa?.[0], 4), num(a.meanLuma?.[0]), num(t.meanLuma?.[0]), num(a.triangles, 0), num(t.triangles, 0), num(a.draws, 0), num(a.frameMs), num(t.frameMs)] : [TITLES[s], when, "n/a", "n/a", "n/a", "n/a", "n/a", "n/a", "n/a", "n/a"];
    })));
  for (const scene of SCENES) {
    if (!beforeParts[scene]) continue;
    const file = `${label}.before.${scene}.png`;
    if (await contactSheet(beforeDir, scene, { ...beforeParts[scene] }, "aura-auto", join(outDir, file), " (before equalisation)")) sheets.push(file);
  }
}

out.push("## Paired frames", "");
out.push("Left: `three-msaa`. Right: `aura-auto`. Capture A above capture B.", "");
for (const file of sheets) out.push(`- \`${file}\``);
out.push("");
const notes = join(outDir, `${label}.notes.md`);
if (existsSync(notes)) out.push(readFileSync(notes, "utf8").trimEnd(), "");
writeFileSync(join(outDir, `${label}.md`), out.join("\n"));
console.log(`wrote ${join(outDir, `${label}.md`)}, ${label}.json and ${sheets.length} contact sheets; scenes: ${Object.keys(parts).join(", ")}${missing.length ? `; MISSING ${missing.join(", ")}` : ""}`);
