#!/usr/bin/env node
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';

const root=process.cwd();
const cli=path.join(root,'packages/aura3d-cli/dist/cli.js');
const reportDir='tests/reports/retired-17-rebuild/motion-complete';
mkdirSync(reportDir,{recursive:true});
const plan=JSON.parse(readFileSync('tests/reports/retired-17-rebuild/motion/motion-plan.json','utf8'));
function glbJson(file){const b=readFileSync(file);const len=b.readUInt32LE(12);return JSON.parse(b.toString('utf8',20,20+len));}
function clipNames(file){if(!existsSync(file))return[];return (glbJson(file).animations??[]).map(a=>a.name).filter(Boolean)}
function run(args,cwd,log){return new Promise(resolve=>{const c=spawn(process.execPath,args,{cwd,stdio:['ignore','pipe','pipe']});let out='';c.stdout.on('data',d=>{out+=d;log.write(d)});c.stderr.on('data',d=>{out+=d;log.write(d)});c.on('exit',code=>resolve({code,out}))});}
async function complete(spec){
 const dir=path.join(root,spec.dir);
 const motionSpec=JSON.parse(readFileSync(path.join(dir,'assets/motion-spec.json'),'utf8'));
 const out=path.join(dir,'assets','motion',`${spec.key}.animated.glb`);
 const results=[]; const logFile=`${reportDir}/${spec.slug}.log`; writeFileSync(logFile,'');
 for(const clip of motionSpec.clips){
   const before=clipNames(out);
   if(before.includes(clip.key)){results.push({clip:clip.key,status:'already'});continue}
   const motion=path.join(dir,'.aura3d/fal/motion',spec.slug,clip.key,'motion.json');
   if(!existsSync(motion)){results.push({clip:clip.key,status:'missing-motion-json'});continue}
   const onto=existsSync(out)?out:path.join(dir,spec.onto);
   const tmp=path.join(dir,'assets','motion',`.tmp-${spec.key}-${clip.key}.glb`);
   const args=[cli,'animation','import',motion,'--onto',onto,'--out',tmp,'--name',clip.key,'--json'];
   if(clip.loop)args.push('--loop');
   if(existsSync(out))args.push('--keep-base-animations');
   if(spec.slug==='deep-recovery')args.push('--map','assets/deep-diver-target-map.json');
   const r=await run(args,dir,{write(d){appendFileSync(logFile,d)}});
   if(existsSync(tmp)){
     const names=clipNames(tmp);
     if(names.includes(clip.key)){
       mkdirSync(path.dirname(out),{recursive:true}); copyFileSync(tmp,out); rmSync(tmp,{force:true});
       results.push({clip:clip.key,status:r.code===0?'imported':'imported-with-failing-check',exit:r.code});
       continue;
     }
   }
   results.push({clip:clip.key,status:'failed',exit:r.code});
 }
 const finalClips=clipNames(out);
 const row={slug:spec.slug,output:path.relative(root,out),exists:existsSync(out),expected:motionSpec.clips.map(c=>c.key),finalClips,missing:motionSpec.clips.map(c=>c.key).filter(k=>!finalClips.includes(k)),results};
 writeFileSync(`${reportDir}/${spec.slug}.json`,JSON.stringify(row,null,2)+'\n');
 console.log(spec.slug,'clips',finalClips.length+'/'+motionSpec.clips.length,'missing',row.missing.join(',')||'-');
}
const queue=[...plan];
await Promise.all(Array.from({length:3},async()=>{while(queue.length)await complete(queue.shift())}));
