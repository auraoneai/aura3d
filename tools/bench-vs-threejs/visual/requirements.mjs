import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseCsv } from "../../parity/csv.mjs";

const root = resolve(import.meta.dirname, "../../..");
const plan = "docs/comparisons/threejs-r187-parity/plan/";
const catalogs = {
  "001-169": "fe97a542420609e34641bc2559fe0e3d79c5db6d",
  "170-373": "c057eaef4ddd4b2add988c8b6ef2cc2876daf476",
  "374-541": "2261b78bc1bce84b8e94a84ea2d865a1e893abea",
  "542-715": "dbaa0467e694d9a8d9d364bc9d0dcab30aa7236d",
  "716-798": "df89af8401293901e4d037a4dad6557842140ddc"
};

function pinned(path, blob) {
  const bytes = readFileSync(resolve(root, path));
  if (createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex") !== blob) {
    throw new Error(`frozen input differs: ${path}`);
  }
  return bytes.toString("utf8");
}

export function registerRows() {
  const [header, ...records] = parseCsv(pinned(plan + "source-audit.csv", "5bfaa50626648c995b9cfd9ca5a0bcc7707924fe"));
  return records.map(row => Object.fromEntries(header.map((key, i) => [key, row[i]])));
}

function probes() {
  const result = new Map();
  for (const [range, blob] of Object.entries(catalogs)) {
    const [start, end] = range.split("-").map(Number);
    const source = pinned(plan + "R187-" + range + ".md", blob);
    let next = start;
    for (const [, id, body] of source.matchAll(/^\| \*\*(R187-\d{3})\*\* (.+)\|\s*$/gm)) {
      if (+id.slice(5) !== next++ || result.has(id)) throw new Error("invalid probe " + id);
      const probe = body.split(" | ").at(-1).trim();
      if (!probe) throw new Error("missing probe " + id);
      result.set(id, probe);
    }
    if (next !== end + 1) throw new Error("incomplete catalog " + range);
  }
  return result;
}

const gl = {backend:"WebGL2",platform:"macOS"};
const gpu = {backend:"WebGPU",platform:"Windows"};
function cells(row) {
  if (row.work_package === "WP16") return [{backend:"WebGL2",platform:"physical-XR"}];
  if (/^WP1[245]$/.test(row.work_package)) return [{backend:"CPU",platform:"browser"}];
  if (/^R187-0(06|11|14)$/.test(row.id)) return [gpu];
  if (row.id === "R187-013") return [gl];
  return [gl, gpu];
}

function nonRows() {
  const lines = pinned(plan + "PR-1414-FULL-PARITY-AND-PRODUCTION.md", "e5317a188e2e82ef8ebf1ae7219b5131eb5d7c36").split("\n");
  const obligations = [];
  let wp;
  lines.forEach((line, i) => {
    const n = i + 1;
    const heading = line.match(/^### (WP\d\d) /);
    if (heading) wp = heading[1];
    if (n < 302 || n > 1137 || (n >= 342 && n < 425) || !line.trim() || /^(#|\| *[-:]|\x60\x60\x60)/.test(line)) return;
    // The consolidated B and W tables below supersede these brief rows.
    if (/^\| (B\d\d|W\d+)\b/.test(line) || n === 431) return;
    if (line.startsWith("|") && lines[i+1]?.match(/^\| *[-:]/)) return;
    const owner = n < 342 ? "WP24" : n >= 1075 ? "WP19" : n >= 968 ? "WP24" : wp;
    obligations.push({id: owner + "/brief-L" + n, requirement:line.trim()});
  });
  // Aura3DPRD-6.1.md gains dated implementation handoff sections above its frozen
  // tables, so pin the F/B/W obligation rows themselves (frozen at 1e2b22128) rather
  // than the whole document's blob.
  const prdRows = [...readFileSync(resolve(root, "docs/archive/root/Aura3DPRD-6.1.md"), "utf8").matchAll(/^\| (F\d|B\d\d|W\d+)\b(.+)$/gm)];
  if (createHash("sha256").update(prdRows.map(match => match[0]).join("\n")).digest("hex")
    !== "b1ab66ef2ecd6f0dc392c21bd0ed3480c79d596d60393ac0b79ec585349cb444") {
    throw new Error("frozen input differs: Aura3DPRD-6.1.md obligation rows");
  }
  for (const [, id, body] of prdRows) {
    obligations.push({id:(id.startsWith("F") ? "WP18/" : "WP24/") + id, requirement:body.trim()});
  }
  if (new Set(obligations.map(x => x.id)).size !== obligations.length) throw new Error("duplicate non-row mapping");
  return obligations.map(item => {
    const offline = /^(WP00|WP01|WP19)\//.test(item.id);
    return { ...item, requiredCells: offline ? [{backend:"CPU", platform:"node"}] : [gl,gpu] };
  });
}

export function requirements() {
  const tests = probes();
  const families = JSON.parse(pinned("tools/bench-vs-threejs/visual/tsl-families.json", "4f73c955d17c8ffb12c3e78b0a24cfe320ad2b12"));
  Object.assign(families, JSON.parse(pinned("tools/bench-vs-threejs/visual/addon-families.json", "d311518adb4033da202c4ac17c2bf825be118b0b")));
  const rows = registerRows().map(row => {
    const {id} = row;
    const probe = tests.get(id);
    if (!probe || !tests.delete(id)) throw new Error("unmapped " + id);
    const requiredCells = cells(row);
    const members = families[id] ?? [];
    if (members.length !== new Set(members).size) throw new Error("duplicate family member " + id);
    // The frozen descriptions counted more files than the published package.
    // Preserve the discrepancy as a boundary requiring explicit upstream proof.
    if (id === "R187-015" || id === "R187-022") members.push("inventory-reconciliation");
    const children = members.map(name => ({id:id + "/" + name,requirement:name + " — " + probe,requiredCells}));
    return {id,probe,requiredCells,children};
  });
  if (tests.size || rows.length !== 798) throw new Error("unmatched catalog rows");
  return {rows, obligations: nonRows()};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {rows, obligations} = requirements();
  const entries = items => items.map(item => JSON.stringify(item)).join(",\n");
  writeFileSync(new URL("./requirements.json", import.meta.url),
    '{"rows":[\n' + entries(rows) + '\n],"obligations":[\n' + entries(obligations) + '\n]}\n');
}
