#!/usr/bin/env node
// Retarget an already-paid motion.json set onto another rig without new fal spend.
// usage: node tools/retired17/retarget-motion-set.mjs <appDir> <motionGame> <motionSpecJson> <ontoGlb> <outGlb>
import {existsSync,readFileSync,copyFileSync,rmSync,mkdirSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
const [appDir,game,specFile,onto,outRel]=process.argv.slice(2);
if(!appDir||!game||!specFile||!onto||!outRel)throw new Error('usage: retarget-motion-set.mjs <appDir> <motionGame> <motionSpecJson> <ontoGlb> <outGlb>');
const root=process.cwd(),cli=path.join(root,'packages/aura3d-cli/dist/cli.js'),dir=path.join(root,appDir);
const spec=JSON.parse(readFileSync(path.join(dir,specFile),'utf8'));
const out=path.join(dir,outRel);mkdirSync(path.dirname(out),{recursive:true});
function names(f){if(!existsSync(f))return[];const b=readFileSync(f);return (JSON.parse(b.toString('utf8',20,20+b.readUInt32LE(12))).animations??[]).map(a=>a.name)}
const rows=[];
for(const clip of spec.clips){
 if(names(out).includes(clip.key)){rows.push({clip:clip.key,status:'already'});continue}
 const motion=path.join(dir,'.aura3d/fal/motion',game,clip.key,'motion.json');
 if(!existsSync(motion)){rows.push({clip:clip.key,status:'missing-motion'});continue}
 const current=existsSync(out)?out:path.join(dir,onto);
 const tmp=path.join(dir,'assets/motion',`.tmp-retarget-${clip.key}.glb`);
 const args=[cli,'animation','import',motion,'--onto',current,'--out',tmp,'--name',clip.key,'--json'];
 if(clip.loop)args.push('--loop');
 if(existsSync(out))args.push('--keep-base-animations');
 const r=spawnSync(process.execPath,args,{cwd:dir,encoding:'utf8',timeout:120000});
 if(existsSync(tmp)&&names(tmp).includes(clip.key)){copyFileSync(tmp,out);rmSync(tmp,{force:true});rows.push({clip:clip.key,status:r.status===0?'imported':'imported-with-failing-check',exit:r.status});}
 else rows.push({clip:clip.key,status:'failed',exit:r.status,error:(r.stderr||r.stdout||'').slice(-300)});
 console.log(game,clip.key,rows.at(-1).status);
}
writeFileSync(path.join(dir,'assets/motion',`${path.basename(outRel,'.glb')}.retarget-report.json`),JSON.stringify(rows,null,2)+'\n');
