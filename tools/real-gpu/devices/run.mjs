#!/usr/bin/env node
// Runs the device probes on real phones through Google Device Run and writes a results table. Usage in README.md.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const here = dirname(fileURLToPath(import.meta.url));
const { values: o } = parseArgs({ options: {
  platform: { type: "string" }, device: { type: "string" }, binary: { type: "string" }, base: { type: "string", default: "https://auraone.ai/aura3d" },
  games: { type: "string", default: "all" }, extra: { type: "string" }, out: { type: "string" }, timeout: { type: "string", default: "50m" },
  plain: { type: "boolean" }, test: { type: "string", default: "testWebView" }, project: { type: "string", default: "auraone-493412" }, collect: { type: "string" }
} });
const device = o.device ?? { android: "a54xue-36", ios: "iphone18pro-27-2" }[o.platform];
if (!device || (!o.binary && !o.collect)) {
  console.error("usage: run.mjs --platform android|ios --binary <a3d-android | iphoneos.zip> [--device ID] [--base URL] [--games all|none|slug,slug] [--extra pages.json] [--out DIR] [--test testWebView|testSafari] [--collect SESSION]");
  process.exit(2);
}
const out = resolve(o.out ?? join(here, "out", device + "-" + new Date().toISOString().replace(/[:.]/g, "-")));
mkdirSync(out, { recursive: true });
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28, ...opts });
const gcloud = (...args) => run(join(homedir(), ".local/bin/gcloud-credits"), [...args, "--project", o.project, "--quiet"], { stdio: ["ignore", "pipe", "pipe"] });

// gcloud prints the new session's id on stderr, so both streams are kept.
const submitSession = (...args) => {
  const r = spawnSync(join(homedir(), ".local/bin/gcloud-credits"), [...args, "--project", o.project, "--quiet"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error("submit failed: " + r.stderr);
  return r.stdout + r.stderr;
};

function pageList() {
  const live = JSON.parse(readFileSync(join(here, "../../../docs/workflows/game-inventory.json"), "utf8")).games.filter((g) => g.status === "live");
  const wanted = o.games === "all" ? live : o.games === "none" ? [] : o.games.split(",").map((slug) => live.find((g) => g.slug === slug) ?? (() => { throw new Error("no live game " + slug); })());
  const pages = wanted.map((g) => ({ id: g.slug, url: o.base.replace(/\/$/, "") + g.url + "?autoplay=1" }));
  return o.extra ? [...pages, ...JSON.parse(readFileSync(o.extra, "utf8"))] : pages;
}

function submit(pages) {
  const list = join(out, "pages.json");
  writeFileSync(list, JSON.stringify(pages));
  const common = ["--device", device, "--async", "--labels", "owner=gurbakshchahal,project=aura3d,purpose=real-devices"];
  if (o.platform === "android") {
    const tmp = "/data/local/tmp/";
    return submitSession("beta", "device-run", "sessions", "submit", "android-executable", "--executable", resolve(o.binary),
      "--other-files-to-push", list + "=" + tmp + "a3d-pages.json," + join(here, "probe.js") + "=" + tmp + "a3d-probe.js",
      "--paths-to-pull", tmp + "a3d-out", "--executable-timeout", o.timeout, ...(o.plain ? ["--executable-args=-plain"] : []), ...common);
  }
  // The page list and the chosen test go into the .xctestrun file, so one build serves every run.
  const work = join(out, "package");
  run("unzip", ["-qo", resolve(o.binary), "-d", work]);
  const name = readdirSync(work).find((f) => f.endsWith(".xctestrun"));
  const plist = JSON.parse(run("plutil", ["-convert", "json", "-o", "-", join(work, name)]));
  const targets = plist.TestConfigurations ? plist.TestConfigurations.flatMap((c) => c.TestTargets) : Object.entries(plist).filter(([k]) => k !== "__xctestrun_metadata__").map(([, v]) => v);
  for (const t of targets) {
    t.OnlyTestIdentifiers = ["DeviceRun/" + o.test];
    for (const key of ["EnvironmentVariables", "TestingEnvironmentVariables"]) t[key] = { ...t[key], A3D_PAGES: JSON.stringify(pages) };
  }
  writeFileSync(join(work, name), JSON.stringify(plist));
  run("plutil", ["-convert", "xml1", join(work, name)]);
  const zip = join(out, "package.zip");
  run("zip", ["-qry", zip, "."], { cwd: work });
  rmSync(work, { recursive: true });
  return submitSession("alpha", "device-run", "sessions", "submit", "xctest", "--test", zip, "--xcode-version", device.includes("-27-") ? "27.2" : "26.2",
    "--paths-to-pull", "dev.aura3d.devices:/Documents,dev.aura3d.devices.uitests.xctrunner:/Documents", "--xctest-timeout", o.timeout, ...common);
}

const files = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));

function table(report, billed) {
  const rows = (report.results ?? []).map((r) => {
    const s = r.state ?? {}, main = (s.contexts ?? []).filter((c) => c.attached).at(-1) ?? s.contexts?.at(-1);
    const backend = main ? main.type + (main.renderer ? " (" + main.renderer + ")" : s.adapter ? " (" + [s.adapter.vendor, s.adapter.architecture].filter(Boolean).join(" ") + ")" : "") : "none seen";
    const errors = [...new Set(s.errors ?? [])], bad = [...new Set([...(r.failedRequests ?? []), ...(s.badResponses ?? [])])];
    return [r.id, r.ready ? "yes" : "NO", r.readySeconds?.toFixed(1) ?? "-", r.fps?.fps ?? "-", r.fps?.p95Ms ?? "-", backend, r.tapReachedPage ? "yes" : "NO", errors.length, bad.length, r.thermalStatus ?? "", r.failure ?? ""];
  });
  const head = ["page", "ready", "seconds", "fps", "p95 ms", "backend", "tap", "errors", "bad requests", "thermal", "failure"];
  return ["# " + report.model + ", " + report.os, "", "- " + report.kind + ", " + report.browser, "- Browser version: " + (report.chromeVersion ?? report.results?.[0]?.state?.userAgent ?? "unknown"), "- Billed device time: " + billed, "",
    ...[head, head.map(() => "---"), ...rows].map((r) => "| " + r.map((c) => String(c).replace(/\|/g, "/")).join(" | ") + " |"), ""].join("\n");
}

const session = o.collect ?? (() => {
  const text = submit(pageList());
  writeFileSync(join(out, "submit.txt"), text);
  return text.match(/session-[0-9a-f-]{8,}/)?.[0] ?? (() => { throw new Error("no session id in: " + text.slice(0, 500)); })();
})();
console.log("session " + session + " -> " + out);
let info;
for (;;) {
  info = JSON.parse(gcloud("beta", "device-run", "sessions", "describe", session, "--full", "--format", "json"));
  if (info.sessionReport?.status?.statusType === "DONE") break;
  await new Promise((r) => setTimeout(r, 20000));
}
writeFileSync(join(out, "session.json"), JSON.stringify(info, null, 1));
const raw = join(out, "raw");
mkdirSync(raw, { recursive: true });
gcloud("storage", "cp", "-r", "gs://" + o.project + "-devicerun/automation/sessions/" + session + "/*", raw);
for (const f of files(raw)) if (/\.(png|jpg)$/.test(f)) copyFileSync(f, join(out, basename(f)));
console.log("result " + info.sessionReport.result?.resultType + " " + JSON.stringify(info.sessionReport.billingReport ?? {}));
const found = files(raw).find((f) => basename(f) === "results.json");
if (found && existsSync(found)) {
  const report = JSON.parse(readFileSync(found, "utf8"));
  writeFileSync(join(out, "results.json"), JSON.stringify(report, null, 1));
  const md = table(report, info.sessionReport.billingReport?.physicalDeviceDuration ?? "not reported");
  writeFileSync(join(out, "results.md"), md);
  console.log(md);
} else console.log("no results.json; look in " + raw);
