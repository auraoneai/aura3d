#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
const root=process.cwd();
const cli=path.join(root,'packages/aura3d-cli/dist/cli.js');
const plan=JSON.parse(readFileSync('tests/reports/retired-17-rebuild/motion/motion-plan.json','utf8'));
const reportDir='tests/reports/retired-17-rebuild/motion-admission';mkdirSync(reportDir,{recursive:true});
const rows=[];
for(const spec of plan){
 const dir=path.join(root,spec.dir);
 const output=`assets/motion/${spec.key}.animated.glb`;
 const abs=path.join(dir,output);
 const manifestPath=path.join(dir,'aura.assets.json');
 if(!existsSync(abs)||!existsSync(manifestPath)){rows.push({slug:spec.slug,key:spec.key,status:'missing-output-or-manifest'});continue}
 const manifest=JSON.parse(readFileSync(manifestPath,'utf8'));
 const prior=manifest.assets.find(a=>a.id===spec.key);
 if(prior?.source===output){rows.push({slug:spec.slug,key:spec.key,status:'already'});continue}
 const prov=prior?.provenance??{};
 const evidence=`assets/idol/${spec.key}.idol.json`;
 const args=[cli,'assets','add',output,'--name',spec.key,'--type','model',
  '--role',prior?.role&&prior.role!=='unknown'?prior.role:'character',
  '--quality',prior?.quality??'candidate',
  '--license',prov.license??'LicenseRef-fal-idol-generated',
  '--license-name',prov.licenseName??'fal.ai generated output (speridlabs/idol/max)',
  '--license-url',prov.licenseUrl??'https://fal.ai/models/speridlabs/idol/max',
  '--license-raw',`Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. HY-Motion clips generated with fal-ai/hunyuan-motion. Provenance: ${evidence} and .aura3d/fal/motion/${spec.slug}/.`,
  '--source-page',prov.sourcePage??'https://fal.ai/models/speridlabs/idol/max',
  '--author','Generated with speridlabs/idol/max and HY-Motion on fal.ai',
  '--source-family','idol',
  '--retrieved-at',prov.retrievedAt??new Date().toISOString(),
  '--suitability',`Generated rigged character with route-specific HY-Motion clips for ${spec.slug}.`];
 if(existsSync(path.join(dir,evidence)))args.push('--provenance-evidence',evidence);
 const r=spawnSync(process.execPath,args,{cwd:dir,encoding:'utf8',timeout:120000});
 writeFileSync(`${reportDir}/${spec.slug}.log`,(r.stdout??'')+(r.stderr??''));
 rows.push({slug:spec.slug,key:spec.key,status:r.status===0?'admitted':'failed',exit:r.status,error:r.status===0?undefined:(r.stderr??r.stdout??'').slice(0,500)});
 console.log(spec.slug,r.status===0?'admitted':'failed');
}
writeFileSync(`${reportDir}/summary.json`,JSON.stringify(rows,null,2)+'\n');
