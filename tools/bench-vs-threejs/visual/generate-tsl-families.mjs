// node generate-tsl-families.mjs /path/to/isolated/node_modules/three [--check]
// Read only benchmark control metadata. No upstream code is executed or copied.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { THREE_R187_VERSION } from "../shared/arms.mjs";

const [root, mode] = process.argv.slice(2);
assert(root && (!mode || mode === "--check"), "Supply isolated three package directory [--check]");
const read = (path) => readFileSync(join(root, path), "utf8");
const pkg = JSON.parse(read("package.json"));
assert.equal(pkg.name, "three");
assert.equal(pkg.version, THREE_R187_VERSION);
const bundle = read("build/three.tsl.js");
assert.equal(createHash("sha256").update(bundle).digest("hex"),
  "d8f3cdb8b85b799a5631bd9a8d77e185d88ce1eb1bb051f48b332728a5423e3f");
const exportsLine = bundle.match(/^export \{ (.*) \};\s*$/m)[1];
const pending = new Set(exportsLine.split(", ").map((s) => s.split(" as ").at(-1)));
assert.equal(pending.size, 819);

// Reconstruct the register's directory families from named source declarations.
// The register supplies counts only. Assign shared names in row order (core
// owns hash), and group ShaderNode with the other capitalized node types.
// Barrel aliases, default exports and remaining bundle names belong to 010.
const families = {};
function family(row, expected, directories) {
  const names = [];
  function claim(name) {
    if (name !== "ShaderNode" && pending.delete(name)) names.push(name);
  }
  for (const dir of directories) {
    const base = join("src/nodes", dir);
    for (const file of readdirSync(join(root, base), { recursive: true })) {
      if (!file.endsWith(".js")) continue;
      const source = read(join(base, file));
      for (const [, name] of source.matchAll(/^export (?:const|function|class|let) (\w+)/gm)) claim(name);
      for (const [, list] of source.matchAll(/^export \{ ([^}]+) \};/gm)) {
        for (const name of list.split(", ")) claim(name);
      }
    }
  }
  assert.equal(names.length, expected, row);
  families[row] = names.sort();
}
family("R187-002", 168, ["accessors"]);
family("R187-003", 20, ["code", "fog", "functions", "procedural", "pmrem", "geometry", "shapes"]);
family("R187-004", 89, ["core"]);
family("R187-005", 64, ["display"]);
family("R187-006", 46, ["gpgpu"]);
family("R187-007", 12, ["lighting"]);
family("R187-008", 49, ["materialx"]);
family("R187-009", 132, ["math"]);
family("R187-012", 96, ["utils", "tsl"]);
assert.equal(pending.size, 143);
families["R187-010"] = [...pending].sort();

const json = JSON.stringify(families, Object.keys(families).sort(), 2) + "\n";
const path = new URL("./tsl-families.json", import.meta.url);
if (mode === "--check") assert.equal(readFileSync(path, "utf8"), json);
else writeFileSync(path, json);
