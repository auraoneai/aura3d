import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { scenarioSources } from "./scenario-sources.mjs";

test("counts nested, re-exported and lazy helpers exactly once despite cycles", t => {
  const root = mkdtempSync(join(tmpdir(), "scenario-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const entry = join(root, "scene.ts");
  writeFileSync(entry, 'import "./one"; export * from "./two.js"; import("three");');
  writeFileSync(join(root, "one.ts"), 'import "./scene"; export * from "./two.js";');
  writeFileSync(join(root, "two.ts"), 'export const third = import("./three.ts");');
  writeFileSync(join(root, "three.ts"), "export const n = 1;");
  assert.deepEqual([...scenarioSources(root, entry).keys()], ["scene.ts", "one.ts", "two.ts", "three.ts"]);
});

test("a missing, unknown or out-of-tree helper cannot silently lower source totals", t => {
  const root = mkdtempSync(join(tmpdir(), "scenario-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const entry = join(root, "scene.ts");
  writeFileSync(entry, 'import "./missing";');
  assert.throws(() => scenarioSources(root, entry), /Missing scenario helper/);
  writeFileSync(entry, "import(path);");
  assert.throws(() => scenarioSources(root, entry), /Dynamic helper path/);
  assert.throws(() => scenarioSources(root, import.meta.filename), /Outside benchmark root/);
});
