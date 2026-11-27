#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';
const run=promisify(execFile);
const root=process.cwd();
const cli=`${root}/packages/aura3d-cli/dist/cli.js`;
const games=[
['turbo-drift-circuit','apps/showcase-turbo-drift-circuit'],['aura-clash-arena','apps/aura-clash-showcase'],['neon-corridor-strike','examples/neon-corridor-strike'],['blockfall-reactor','apps/showcase-blockfall-reactor'],['skyline-runner','apps/showcase-skyline-runner'],['neon-swarm','apps/showcase-neon-swarm'],['aurora-lander','apps/showcase-aurora-lander'],['gravity-post','apps/showcase-gravity-post'],['courier-rush','apps/showcase-courier-rush'],['pulse-tunnel','apps/showcase-pulse-tunnel'],['mech-hangar','apps/showcase-mech-hangar'],['vault-breakers','apps/showcase-vault-breakers'],['bank-shot','apps/showcase-bank-shot'],['patrol-wing','apps/showcase-patrol-wing'],['gallery-shift','apps/showcase-gallery-shift'],['deep-recovery','apps/showcase-deep-recovery'],['rooftop-buckets','apps/showcase-rooftop-buckets']];
mkdirSync('tests/reports/retired-17-rebuild/asset-validation',{recursive:true});
async function one([slug,dir]){
 const out={slug,dir};
 for(const kind of ['validate','validate-game']){
   const args=kind==='validate'?['assets','validate','--no-placeholders','--require-license']:['assets','validate-game'];
   try{const r=await run(process.execPath,[cli,...args],{cwd:`${root}/${dir}`,maxBuffer:20*1024*1024,timeout:180000}); out[kind]={exit:0,stdout:r.stdout,stderr:r.stderr};}
   catch(e){out[kind]={exit:e.code??1,stdout:e.stdout??'',stderr:e.stderr??String(e.message)};}
 }
 writeFileSync(`tests/reports/retired-17-rebuild/asset-validation/${slug}.json`,JSON.stringify(out,null,2));
 const summarize=(k)=>{const x=out[k]; let ok=null,failures=[]; try{const j=JSON.parse(x.stdout); ok=j.ok; failures=j.failures??j.errors??[];}catch{} return `${k}:${x.exit}${ok===null?'':ok?':ok':':fail'}${failures.length?`(${failures.length})`:''}`};
 console.log(slug,summarize('validate'),summarize('validate-game'));
}
const conc=4;
for(let i=0;i<games.length;i+=conc) await Promise.all(games.slice(i,i+conc).map(one));
