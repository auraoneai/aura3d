#!/usr/bin/env node
/**
 * Rebuild the parity matrix from the audit rows plus the per-step update files.
 *
 *   node tools/parity/apply-matrix-updates.mjs            # rewrite matrix.csv and print the summary
 *   node tools/parity/apply-matrix-updates.mjs --check    # exit 1 when matrix.csv is not current, or an update is invalid
 *
 * `docs/comparisons/threejs-r187-parity/matrix.audit.csv` holds the rows as audited and is never edited.
 * Each `updates/<step>.csv` has the header
 *   area,group,capability,old_status,new_status,aura3d_reference,test,note
 * and names a row by (area, group, capability). A row may become `equivalent` only with a test path that
 * exists and a source reference that exists; otherwise the update is rejected. Updates are applied in file
 * name order, and a later file wins.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const folder = path.join(root, "docs/comparisons/threejs-r187-parity");
const STATUSES = new Set(["equivalent", "weaker", "missing", "na"]);

/** RFC 4180 parser: quoted fields, doubled quotes, newlines inside quotes. */
function parseCsv(text) {
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") { row.push(field); field = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field); field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else field += char;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows;
}
const quote = (value) => /[",\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
const toCsv = (rows) => `${rows.map((row) => row.map(quote).join(",")).join("\n")}\n`;

const auditPath = path.join(folder, "matrix.audit.csv");
const matrixPath = path.join(folder, "matrix.csv");
const [header, ...audit] = parseCsv(readFileSync(auditPath, "utf8"));
const column = Object.fromEntries(header.map((name, index) => [name, index]));
const key = (area, group, capability) => `${area}\u0000${group}\u0000${capability}`;
const rows = audit.map((row) => [...row]);
const index = new Map(rows.map((row) => [key(row[column.area], row[column.group], row[column.capability]), row]));

const problems = [];
const applied = [];
const updatesFolder = path.join(folder, "updates");
const files = existsSync(updatesFolder) ? readdirSync(updatesFolder).filter((name) => name.endsWith(".csv")).sort() : [];
for (const file of files) {
  const [updateHeader, ...updates] = parseCsv(readFileSync(path.join(updatesFolder, file), "utf8"));
  const expected = "area,group,capability,old_status,new_status,aura3d_reference,test,note";
  if (!updateHeader || updateHeader.join(",") !== expected) { problems.push(`${file}: header must be ${expected}`); continue; }
  updates.forEach((update, line) => {
    const where = `${file}:${line + 2}`;
    if (update.length !== 8) { problems.push(`${where}: expected 8 fields, found ${update.length}`); return; }
    const [area, group, capability, oldStatus, newStatus, reference, test, note] = update.map((value) => value.trim());
    const row = index.get(key(area, group, capability));
    if (!row) { problems.push(`${where}: no matrix row "${area} / ${group} / ${capability}"`); return; }
    if (!STATUSES.has(newStatus)) { problems.push(`${where}: unknown status "${newStatus}"`); return; }
    if (oldStatus && oldStatus !== row[column.status]) problems.push(`${where}: old_status "${oldStatus}" but the row is "${row[column.status]}"`);
    if (newStatus === "equivalent") {
      const sourceFile = reference.split(":")[0];
      const testFiles = test.split(/[;\s]+/).filter(Boolean);
      if (!sourceFile || !existsSync(path.join(root, sourceFile))) { problems.push(`${where}: equivalent needs an existing source reference, got "${reference}"`); return; }
      if (testFiles.length === 0 || testFiles.some((testFile) => !existsSync(path.join(root, testFile.split(":")[0])))) { problems.push(`${where}: equivalent needs an existing test, got "${test}"`); return; }
      if (row[column.status] === "na") { problems.push(`${where}: row is not applicable and cannot become equivalent`); return; }
    }
    applied.push({ file, area, group, capability, from: row[column.status], to: newStatus });
    row[column.status] = newStatus;
    if (reference) row[column.aura3d_reference] = reference;
    row[column.gap] = newStatus === "equivalent" ? note : (note || row[column.gap]);
  });
}

const summary = new Map();
for (const row of rows) {
  const counts = summary.get(row[column.area]) ?? { equivalent: 0, weaker: 0, missing: 0, na: 0 };
  counts[row[column.status]] += 1;
  summary.set(row[column.area], counts);
}
const total = { equivalent: 0, weaker: 0, missing: 0, na: 0 };
console.log("area | equivalent | weaker | missing | na | total | equivalent share of applicable");
for (const [area, counts] of summary) {
  for (const status of Object.keys(total)) total[status] += counts[status];
  const applicable = counts.equivalent + counts.weaker + counts.missing;
  console.log(`${area} | ${counts.equivalent} | ${counts.weaker} | ${counts.missing} | ${counts.na} | ${applicable + counts.na} | ${(100 * counts.equivalent / applicable).toFixed(1)}%`);
}
const applicable = total.equivalent + total.weaker + total.missing;
console.log(`Total | ${total.equivalent} | ${total.weaker} | ${total.missing} | ${total.na} | ${applicable + total.na} | ${(100 * total.equivalent / applicable).toFixed(1)}%`);
const changed = applied.filter((entry) => entry.from !== entry.to);
console.log(`${files.length} update files, ${applied.length} rows updated, ${changed.length} status changes (${changed.filter((entry) => entry.to === "equivalent").length} to equivalent)`);
for (const problem of problems) console.error(`REJECTED ${problem}`);

const output = toCsv([header, ...rows]);
if (process.argv.includes("--check")) {
  const current = existsSync(matrixPath) && readFileSync(matrixPath, "utf8") === output;
  if (!current) console.error("matrix.csv is not current: run node tools/parity/apply-matrix-updates.mjs");
  process.exit(current && problems.length === 0 ? 0 : 1);
}
writeFileSync(matrixPath, output);
process.exit(problems.length === 0 ? 0 : 1);
