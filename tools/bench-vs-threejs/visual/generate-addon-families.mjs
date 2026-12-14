// Run with the path to the isolated benchmark comparator. Only names are retained.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { THREE_R187_VERSION } from "../shared/arms.mjs";

const [root, mode] = process.argv.slice(2);
assert(root && (!mode || mode === "--check"));
const read = name => readFileSync(join(root, name), "utf8");
const pkg = JSON.parse(read("package.json"));
assert.equal(pkg.name, "three");
assert.equal(pkg.version, THREE_R187_VERSION);
const families = {};
function add(n, names) {
  assert(names.length && names.length === new Set(names).size);
  families["R187-" + String(n).padStart(3, "0")] = names.sort();
}
function files(folder, recursive = false) {
  return readdirSync(join(root, folder), { recursive })
    .filter(file => file.endsWith(".js")).map(file => file.slice(0, -3).replaceAll("\\", "/"));
}
const addons = folder => files("examples/jsm/" + folder, true);
add(15, addons("inspector"));
add(16, readdirSync(join(root, "examples/jsm/libs")));
add(20, addons("transpiler"));
add(22, addons("tsl/display"));
add(25, addons("tsl/lighting/data"));
add(27, addons("tsl/shadows"));
add(28, addons("tsl/utils"));
const materials = files("src/materials/nodes").filter(name => name.endsWith("NodeMaterial"));
const specialized = /^(Line|Points|Sprite|Volume)/;
add(29, materials.filter(name => specialized.test(name)));
add(30, [...files("src/nodes/lighting"), ...files("src/nodes/functions").filter(name => name.endsWith("LightingModel"))]);
add(32, materials.filter(name => !specialized.test(name)));
add(78, [...files("src/renderers/common", true), ...["descriptors", "nodes", "utils"]
  .flatMap(folder => files("src/renderers/webgpu/" + folder, true).map(name => "webgpu/" + folder + "/" + name))]);
add(288, addons("objects").filter(name => /^(Sky|GroundedSkybox|ShadowMesh|Lensflare)/.test(name)));
const city = addons("generators/city").filter(name => name.endsWith("Generator"));
const vehicles = /^(Car|Person|Skyscraper|InstancedMesh)/;
add(300, city.filter(name => !vehicles.test(name)));
add(301, city.filter(name => vehicles.test(name)));
add(427, addons("lines/webgpu"));
add(462, [...read("src/constants.js").matchAll(/^export const (\w+ColorSpace) =/gm)].map(match => match[1]));
add(496, files("src/loaders/nodes"));
add(746, read("src/math/MathUtils.js").split("export {").at(-1).split("}")[0].split(",")
  .map(name => name.trim()).filter(name => name && name !== "MathUtils"));
const target = new URL("./addon-families.json", import.meta.url);
const bytes = JSON.stringify(families, null, 2) + "\n";
if (mode) assert.equal(readFileSync(target, "utf8"), bytes);
else writeFileSync(target, bytes);
