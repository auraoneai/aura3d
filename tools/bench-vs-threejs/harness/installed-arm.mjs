// Generate a browser entry only inside an isolated benchmark installation.
// A product build never imports a control package or any benchmark addon.
import { readFileSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { THREE_R187_VERSION } from "../shared/arms.mjs";

function controlSource(id) {
  const addons = [];
  if (["B01", "B04", "B05", "B06", "B09", "B10"].includes(id)) addons.push(["loaders", "GLTFLoader"]);
  if (id === "B04") addons.push(["csm", "CSM"]);
  if (["B01", "B02", "B06"].includes(id)) addons.push(["lights", "RectAreaLightUniformsLib"]);
  if (id === "B02") {
    for (const name of ["EffectComposer", "RenderPass", "BokehPass", "OutputPass"]) addons.push(["postprocessing", name]);
  }
  return [
    'import * as three from "three";',
    ...addons.map(([dir, name]) => `import { ${name} } from "three/examples/jsm/${dir}/${name}.js";`),
    `export const runtime = { ${["three", ...addons.map(([, name]) => name)].join(", ")} };`
  ].join("\n");
}

export function installedArm(arm, id, installRoot) {
  if (!installRoot || !["aura", "three"].includes(arm)) throw new Error("isolated benchmark installation required");
  const root = realpathSync(installRoot);
  const modules = join(root, "node_modules") + sep;
  const harness = import.meta.dirname + sep;
  const fixtures = resolve(harness, "../visual/fixtures") + sep;
  const name = arm === "aura" ? "@aura3d/engine" : "three";
  const folder = realpathSync(join(modules, name)) + sep;
  const pkg = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
  if (!folder.startsWith(modules) || pkg.name !== name || !pkg.version ||
      (arm === "three" && pkg.version !== THREE_R187_VERSION)) {
    throw new Error("unexpected installed benchmark package " + name);
  }
  return {
    root,
    source: arm === "aura" ? 'import * as aura from "@aura3d/engine"; export const runtime = { aura };' : controlSource(id),
    verify(inputs) {
      const files = inputs.filter(path => path !== "<stdin>").map(path => resolve(path));
      const allowed = [harness, fixtures, arm === "three" ? folder : modules];
      const escaped = files.find(path => path !== resolve(harness, "../visual/manifest.json") &&
        !allowed.some(prefix => path.startsWith(prefix)));
      if (escaped || !files.some(path => path.startsWith(folder))) {
        throw new Error("benchmark dependencies escaped the isolated installation: " + (escaped ?? name));
      }
    }
  };
}
