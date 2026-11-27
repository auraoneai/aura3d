#!/usr/bin/env node
import { readFileSync, existsSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const games=[
['turbo-drift-circuit','apps/showcase-turbo-drift-circuit'],['aura-clash-arena','apps/aura-clash-showcase'],['neon-corridor-strike','examples/neon-corridor-strike'],['blockfall-reactor','apps/showcase-blockfall-reactor'],['skyline-runner','apps/showcase-skyline-runner'],['neon-swarm','apps/showcase-neon-swarm'],['aurora-lander','apps/showcase-aurora-lander'],['gravity-post','apps/showcase-gravity-post'],['courier-rush','apps/showcase-courier-rush'],['pulse-tunnel','apps/showcase-pulse-tunnel'],['mech-hangar','apps/showcase-mech-hangar'],['vault-breakers','apps/showcase-vault-breakers'],['bank-shot','apps/showcase-bank-shot'],['patrol-wing','apps/showcase-patrol-wing'],['gallery-shift','apps/showcase-gallery-shift'],['deep-recovery','apps/showcase-deep-recovery'],['rooftop-buckets','apps/showcase-rooftop-buckets']];
const rows=[];
for(const [slug,dir] of games){
 const specPath=join(dir,'assets/idol-spec.json');
 if(!existsSync(specPath)) continue;
 const spec=JSON.parse(readFileSync(specPath,'utf8'));
 const srcFiles=[]; const walk=(d)=>{for(const f of readdirSync(d,{withFileTypes:true})){const p=join(d,f.name); if(f.isDirectory()) walk(p); else if(/\.(ts|tsx|js|mjs)$/.test(f.name)) srcFiles.push(p)}};
 walk(join(dir,'src'));
 const src=srcFiles.map(f=>readFileSync(f,'utf8')).join('\n');
 const generated=existsSync(join(dir,'assets/idol'))?readdirSync(join(dir,'assets/idol')).filter(f=>f.endsWith('.glb')).map(f=>f.slice(0,-4)):[];
 const specKeys=spec.items.map(x=>x.key);
 const used=specKeys.filter(k=>new RegExp(`assets\\.${k}\\b`).test(src));
 rows.push({slug,specItems:specKeys.length,generatedGlbs:generated.length,specKeys,generated,used,unusedGenerated:generated.filter(k=>!used.includes(k)),pendingSpec:specKeys.filter(k=>!generated.includes(k))});
}
mkdirSync('tests/reports/retired-17-rebuild',{recursive:true});
writeFileSync('tests/reports/retired-17-rebuild/generated-usage.json',JSON.stringify(rows,null,2));
for(const r of rows) console.log(`${r.slug}: spec ${r.specItems}, generated ${r.generatedGlbs}, used ${r.used.length}, pending ${r.pendingSpec.join(',')||'-'}; unused ${r.unusedGenerated.join(',')||'-'}`);
