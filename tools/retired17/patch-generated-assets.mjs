#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';

function patch(file, fn) { const s0=readFileSync(file,'utf8'); const s1=fn(s0); if(s1!==s0) writeFileSync(file,s1); return s1!==s0; }
function addHdr(file, exportName, hash) {
  return patch(file,(s)=>{
    if(!s.includes('data_galaxy_deep_space_1k.hdr?url')) {
      s=s.replace('import { defineAuraAssets } from "@aura3d/engine";','import { defineAuraAssets } from "@aura3d/engine";\nimport hdriUrl from "../assets/env/data_galaxy_deep_space_1k.hdr?url";');
    }
    if(!s.includes(`export const ${exportName}`)) {
      s += `\n/** Vendored CC0 deep-space HDRI retained outside generated typegen output. */\nexport const ${exportName} = {\n  type: "texture",\n  format: "hdr",\n  url: hdriUrl,\n  hash: "${hash}",\n  metadata: {\n    license: "polyhaven cc0",\n    sourcePath: "fixtures/environment-corpus/hdri/data_galaxy_deep_space_1k.hdr"\n  }\n} as unknown as import("@aura3d/engine").AuraAssetRef<"texture">;\n`;
    }
    return s;
  });
}
addHdr('apps/showcase-gravity-post/src/aura-assets.ts','deepSpaceDomeHdr','sha256-3fc87bc71a2f823fd81bf5fa9f12eb2a343b247b831c8321b82f9d5161f61278');
addHdr('apps/showcase-pulse-tunnel/src/aura-assets.ts','synthwaveDomeHdr','sha256-abbab6e3a136126aa88932440b4242d53def7b1b0ca83b0701f547f085fbeab2');
patch('apps/showcase-gravity-post/src/main.ts',(s)=>s.replace('import { assets } from "./aura-assets";','import { assets, deepSpaceDomeHdr } from "./aura-assets";').replace('texture: assets.deepSpaceDomeHdr','texture: deepSpaceDomeHdr'));
patch('apps/showcase-pulse-tunnel/src/main.ts',(s)=>s.replace('import { assets } from "./aura-assets";','import { assets, synthwaveDomeHdr } from "./aura-assets";').replace('texture: assets.synthwaveDomeHdr','texture: synthwaveDomeHdr'));
patch('apps/showcase-skyline-runner/src/aura-assets.ts',(s)=>{
  if(!s.includes('export const HERO_CLIPS')) {
    s += `\n/** Embedded GLB clip names of the platformer hero rig, preserved across asset typegen. */\nexport const HERO_CLIPS: readonly string[] =\n  assets.showcaseKenneyOobiPlatformerHero.metadata.animations;\n`;
  }
  return s;
});
console.log('generated asset compatibility patches applied');
