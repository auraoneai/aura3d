#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const games=[
['turbo-drift-circuit','apps/showcase-turbo-drift-circuit'],['aura-clash-arena','apps/aura-clash-showcase'],['neon-corridor-strike','examples/neon-corridor-strike'],['blockfall-reactor','apps/showcase-blockfall-reactor'],['skyline-runner','apps/showcase-skyline-runner'],['neon-swarm','apps/showcase-neon-swarm'],['aurora-lander','apps/showcase-aurora-lander'],['gravity-post','apps/showcase-gravity-post'],['courier-rush','apps/showcase-courier-rush'],['pulse-tunnel','apps/showcase-pulse-tunnel'],['mech-hangar','apps/showcase-mech-hangar'],['vault-breakers','apps/showcase-vault-breakers'],['bank-shot','apps/showcase-bank-shot'],['patrol-wing','apps/showcase-patrol-wing'],['gallery-shift','apps/showcase-gallery-shift'],['deep-recovery','apps/showcase-deep-recovery'],['rooftop-buckets','apps/showcase-rooftop-buckets']];
const rows=[];
for(const [slug,dir] of games){
 const manifestPath=join(dir,'aura.assets.json');
 if(!existsSync(manifestPath)){rows.push({slug,error:'missing manifest'});continue}
 const m=JSON.parse(readFileSync(manifestPath,'utf8'));
 const missing=[]; const present=[]; const external=[];
 for(const a of m.assets??[]){
  const url=a.url??a.path;
  if(!url) continue;
  const rel=String(url).replace(/^\/+/, '');
  const distFile=join(dir,'dist',rel);
  const rootFile=join(rel);
  if(existsSync(distFile)) present.push(a.id);
  else { missing.push({id:a.id,url,rootExists:existsSync(rootFile),outputPath:a.outputPath}); if(a.outputPath?.includes('../')) external.push(a.id); }
 }
 rows.push({slug,assets:(m.assets??[]).length,present:present.length,missing,externalOutputDir:m.outputDir,external});
}
writeFileSync('tests/reports/retired-17-rebuild/dist-asset-audit.json',JSON.stringify(rows,null,2));
for(const r of rows) console.log(r.slug,`present ${r.present}/${r.assets}`,'missing',r.missing?.length??'-',r.missing?.slice(0,4).map(x=>x.id).join(',')??'');
