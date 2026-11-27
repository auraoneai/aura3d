#!/usr/bin/env node
// Machine inventory for the retired-17 fal generation-upgrade lane.
// Scans route-local Idol provenance, GLB skin/clip metadata, motion specs/output, and source usage.
import { existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const routes = [
  ['turbo-drift-circuit','apps/showcase-turbo-drift-circuit'],
  ['aura-clash-arena','apps/aura-clash-showcase'],
  ['neon-corridor-strike','examples/neon-corridor-strike'],
  ['blockfall-reactor','apps/showcase-blockfall-reactor'],
  ['skyline-runner','apps/showcase-skyline-runner'],
  ['neon-swarm','apps/showcase-neon-swarm'],
  ['aurora-lander','apps/showcase-aurora-lander'],
  ['gravity-post','apps/showcase-gravity-post'],
  ['courier-rush','apps/showcase-courier-rush'],
  ['pulse-tunnel','apps/showcase-pulse-tunnel'],
  ['mech-hangar','apps/showcase-mech-hangar'],
  ['vault-breakers','apps/showcase-vault-breakers'],
  ['bank-shot','apps/showcase-bank-shot'],
  ['patrol-wing','apps/showcase-patrol-wing'],
  ['gallery-shift','apps/showcase-gallery-shift'],
  ['deep-recovery','apps/showcase-deep-recovery'],
  ['rooftop-buckets','apps/showcase-rooftop-buckets']
];
function glbJson(file){
  try{
    const b=readFileSync(file);
    if(b.length<20||b.readUInt32LE(0)!==0x46546C67) return null;
    const len=b.readUInt32LE(12);
    return JSON.parse(b.toString('utf8',20,20+len));
  }catch{ return null }
}
function inspectGlb(file){
  if(!existsSync(file)) return { exists:false, clips:[], skinCount:0, jointCount:0, meshCount:0, animationCount:0 };
  const json=glbJson(file)??{};
  const animations=(json.animations??[]).map((a,i)=>({name:a.name??`clip${i}`,channels:(a.channels??[]).length,samplers:(a.samplers??[]).length}));
  const skins=(json.skins??[]).map(s=>({joints:(s.joints??[]).length,name:s.name??null}));
  return {
    exists:true,
    bytes:existsSync(file)?readFileSync(file).byteLength:0,
    clips:animations.map(a=>a.name),
    clipDetails:animations,
    animationCount:animations.length,
    skinCount:skins.length,
    jointCount:Math.max(0,...skins.map(s=>s.joints)),
    meshCount:(json.meshes??[]).length,
    nodeCount:(json.nodes??[]).length,
    materialCount:(json.materials??[]).length
  };
}
function readJson(file, fallback=undefined){ try{return JSON.parse(readFileSync(file,'utf8'))}catch{return fallback} }
function walkFiles(dir, out=[]){
  if(!existsSync(dir)) return out;
  for(const ent of readdirSync(dir,{withFileTypes:true})){
    const p=path.join(dir,ent.name);
    if(ent.isDirectory()){ if(!['node_modules','dist','.aura3d'].includes(ent.name)) walkFiles(p,out); }
    else if(/\.(ts|tsx|mts|cts|js|mjs)$/.test(ent.name)) out.push(p);
  }
  return out;
}
function sourceText(appDir){ return walkFiles(path.join(root,appDir,'src')).map(f=>{try{return readFileSync(f,'utf8')}catch{return''}}).join('\n'); }
const games=[];
const rigged=[];
const generated=[];
for(const [slug,dir] of routes){
  const abs=path.join(root,dir);
  const idolDir=path.join(abs,'assets/idol');
  const provFiles=existsSync(idolDir)?readdirSync(idolDir).filter(f=>f.endsWith('.idol.json')).sort():[];
  const items=[];
  const src=sourceText(dir);
  for(const pf of provFiles){
    const prov=readJson(path.join(idolDir,pf),{});
    const key=prov.key??pf.replace(/\.idol\.json$/,'');
    const glb=path.join(abs,prov.finalGlb??`assets/idol/${key}.glb`);
    const info=inspectGlb(glb);
    const motionOut=path.join(abs,'assets/motion',`${key}.animated.glb`);
    const motionInfo=inspectGlb(motionOut);
    const motionProvDir=path.join(abs,'.aura3d/fal/motion');
    let motionGames=[];
    if(existsSync(motionProvDir)) motionGames=readdirSync(motionProvDir,{withFileTypes:true}).filter(e=>e.isDirectory()).map(e=>e.name);
    const item={
      key, role:prov.role??null, rig:prov.rig===true, finalGlb:prov.finalGlb??null, preview:prov.preview??null,
      usd:prov.usd??null, prompt:prov.prompt??null, settings:prov.settings??{}, skinProvenance:prov.skin??null,
      glb:{vertices:info.meshCount?undefined:undefined,...info},
      motion:{ exists:motionInfo.exists, file:existsSync(motionOut)?`assets/motion/${key}.animated.glb`:null, clips:motionInfo.clips, clipCount:motionInfo.animationCount, skinCount:motionInfo.skinCount, jointCount:motionInfo.jointCount, provenanceGames:motionGames }
    };
    item.sourceReferences=src.includes(key);
    items.push(item); generated.push({game:slug,appDir:dir,...item});
    if(item.rig) rigged.push({game:slug,appDir:dir,...item});
  }
  const motionSpecs=existsSync(path.join(abs,'assets'))?readdirSync(path.join(abs,'assets')).filter(f=>/^motion-spec.*\.json$/.test(f)).sort().map(f=>{
    const spec=readJson(path.join(abs,'assets',f),{});
    return {file:`assets/${f}`,game:spec.game,onto:spec.onto,outGlb:spec.outGlb,clips:(spec.clips??[]).map(c=>({key:c.key,prompt:c.prompt,duration:c.duration??2,loop:c.loop===true}))};
  }):[];
  games.push({slug,dir,idolProvCount:provFiles.length,riggedCount:items.filter(i=>i.rig).length,motionSpecs,items});
}
const summary={
  schema:'retired-17-generation-upgrade-inventory/1.0',
  generatedAt:new Date().toISOString(),
  totals:{
    games:games.length,
    idolProvenance:generated.length,
    riggedHumanoids:rigged.length,
    riggedWithAnimatedOutput:rigged.filter(r=>r.motion.exists).length,
    riggedReferencedBySource:rigged.filter(r=>r.sourceReferences).length,
    animatedOutputClips:rigged.reduce((n,r)=>n+r.motion.clipCount,0),
    hunyuanProvenanceGameDirs:rigged.reduce((n,r)=>n+r.motion.provenanceGames.length,0)
  },
  games,
  riggedHumanoids:rigged.map(r=>({game:r.game,appDir:r.appDir,key:r.key,file:r.finalGlb,role:r.role,baseGlbClips:r.glb.clips,animatedOutput:r.motion.file,animatedClips:r.motion.clips,animatedClipCount:r.motion.clipCount,sourceReferences:r.sourceReferences,preview:r.preview}))
};
mkdirSync('tests/reports/retired-17-rebuild',{recursive:true});
writeFileSync('tests/reports/retired-17-rebuild/generation-upgrade-inventory.json',JSON.stringify(summary,null,2)+'\n');
console.log(JSON.stringify(summary.totals));
