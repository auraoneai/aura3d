/** Bake a GLB to static geometry when gameplay never plays its embedded skeletal clips.
 * Removes animations, skin bindings and node skin references while preserving rest-pose mesh geometry. */
import { readGlbFile, writeGlbFile } from "../../packages/aura3d-cli/src/skin/gltf.ts";

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error("usage: bake-glb-static.ts <in.glb> <out.glb>");
const glb = readGlbFile(input);
const json = structuredClone(glb.json) as Record<string, any>;
const clips = json.animations?.length ?? 0;
const skins = json.skins?.length ?? 0;
if (!clips && !skins) throw new Error(`${input}: no animations or skins to remove`);
delete json.animations;
delete json.skins;
for (const node of json.nodes ?? []) delete node.skin;
for (const mesh of json.meshes ?? []) {
  for (const primitive of mesh.primitives ?? []) {
    if (primitive.attributes) {
      delete primitive.attributes.JOINTS_0;
      delete primitive.attributes.WEIGHTS_0;
    }
  }
}
writeGlbFile(output, { json: json as never, bin: glb.bin });
console.log(`baked static: removed ${clips} clip(s), ${skins} skin(s): ${input} -> ${output}`);
