/** Strip embedded animation clips from a GLB whose runtime use is static/transform-driven.
 * This is not a skin repair; it removes unused deformation evidence so validation matches use. */
import { readGlbFile, writeGlbFile } from "../../packages/aura3d-cli/src/skin/gltf.ts";

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error("usage: strip-glb-animations.ts <in.glb> <out.glb>");
const glb = readGlbFile(input);
const count = glb.json.animations?.length ?? 0;
if (!count) throw new Error(`${input}: no embedded animations to strip`);
const json = { ...glb.json };
delete json.animations;
writeGlbFile(output, { json, bin: glb.bin });
console.log(`stripped ${count} animation clip(s): ${input} -> ${output}`);
