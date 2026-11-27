#!/usr/bin/env node
// Rebuild Neon Swarm's custom versioned manifest as current aura3d.assets/1.0.
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
const root=process.cwd();
const app=path.join(root,'apps/showcase-neon-swarm');
const cli=path.join(root,'packages/aura3d-cli/dist/cli.js');
const backupDir=path.join(root,'tests/reports/retired-17-rebuild/manifest-backups');mkdirSync(backupDir,{recursive:true});
for(const f of ['aura.assets.json','src/aura-assets.ts']){const p=path.join(app,f);if(existsSync(p))copyFileSync(p,path.join(backupDir,`neon-swarm-${f.replaceAll('/','-')}.before-rebuild`));}
writeFileSync(path.join(app,'aura.assets.json'),JSON.stringify({schema:'aura3d.assets/1.0',assetBasePath:'/aura-assets/',outputDir:'public/aura-assets',typegen:'src/aura-assets.ts',assets:[]},null,2)+'\n');
function run(args,label){const r=spawnSync(process.execPath,[cli,...args],{cwd:app,encoding:'utf8',timeout:120000});if(r.status!==0)throw new Error(`${label} failed\n${r.stderr}\n${r.stdout}`);console.log(label);}
const models=[
 {id:'neonCourierAvatar',file:'neonCourierAvatar.glb',role:'character',author:'Daniel Darko',retrievedAt:'2026-08-21T23:01:29.333Z',sourcePage:'https://sketchfab.com/3d-models/low-poly-robot-19ccf1fa9c5f47ba8e7a1703a7c0d7ae',downloadUrl:'https://huggingface.co/datasets/allenai/objaverse/resolve/main/glbs/000-026/19ccf1fa9c5f47ba8e7a1703a7c0d7ae.glb',suitability:'Static stylized courier player avatar salvaged for the Neon Swarm rebuild.'},
 {id:'neonBarricadeProp',file:'neonBarricadeProp.glb',role:'prop',author:'Kyle Burton',retrievedAt:'2026-08-21T23:01:50.009Z',sourcePage:'https://sketchfab.com/3d-models/barricade-03ebcc6f5320400394f781a47388751b',downloadUrl:'https://huggingface.co/datasets/allenai/objaverse/resolve/main/glbs/000-127/03ebcc6f5320400394f781a47388751b.glb',suitability:'Textured street barricade obstacle prop.'},
 {id:'neonStreetLampProp',file:'neonStreetLampProp.glb',role:'prop',author:'Humphrorange',retrievedAt:'2026-08-21T23:01:58.590Z',sourcePage:'https://sketchfab.com/3d-models/lamppost-street-light-cf3993d33aa64114a98bbe99ff3d2a83',downloadUrl:'https://huggingface.co/datasets/allenai/objaverse/resolve/main/glbs/000-131/cf3993d33aa64114a98bbe99ff3d2a83.glb',suitability:'Textured street-lamp arena landmark prop.'}
];
for(const m of models)run(['assets','add',`assets/models/${m.file}`,'--name',m.id,'--type','model','--license','CC-BY-4.0','--license-name','Creative Commons Attribution 4.0 International','--license-url','https://creativecommons.org/licenses/by/4.0/','--source-page',m.sourcePage,'--download-url',m.downloadUrl,'--author',m.author,'--retrieved-at',m.retrievedAt,'--quality','candidate','--role',m.role,'--suitability',m.suitability],`model-${m.id}`);
function idol(key){return ['--license','LicenseRef-fal-idol-generated','--license-name','fal.ai generated output (speridlabs/idol/max)','--license-url','https://fal.ai/models/speridlabs/idol/max','--license-raw',`Generated through the authenticated fal.ai API with speridlabs/idol/max (commercial use listed as supported); prompts name no brand, logo or real person. Provenance: assets/idol/${key}.idol.json.`,'--source-page','https://fal.ai/models/speridlabs/idol/max','--author','Generated with speridlabs/idol/max on fal.ai','--source-family','idol','--retrieved-at','2026-11-25T15:57:31.033Z','--provenance-evidence',`assets/idol/${key}.idol.json`,'--quality','candidate'];}
const generated=[
 ['swarmArenaPylon','prop','Generated neon arena pylon obstacle/landmark.'],
 ['swarmBurstPickup','prop','Generated radial-burst pickup.'],
 ['swarmEnemyBulwark','enemy','Generated bulwark swarm enemy drone.'],
 ['swarmEnemyNeedle','enemy','Generated needle swarm enemy drone.'],
 ['swarmEnemySplitter','enemy','Generated splitter swarm enemy drone.'],
 ['swarmHeroDroneA','vehicle','Generated hero drone candidate A.'],
 ['swarmHeroDroneB','vehicle','Generated hero drone candidate B.'],
 ['swarmHeroDroneC','vehicle','Generated hero drone candidate C.']
];
for(const [key,role,suit] of generated)run(['assets','add',`assets/idol/${key}.glb`,'--name',key,'--type','model',...idol(key),'--role',role,'--suitability',suit],`idol-${key}`);
const audio=[
 ['neonPulseFireSfx','Directional pulse cue.'],['neonDroneHitSfx','Drone-hit tick.'],['neonDroneDieSfx','Drone-destruction cue.'],['neonPlayerHurtSfx','Courier damage cue.'],['neonDashSfx','Dash cue.'],['neonPickupSfx','Upgrade collection cue.'],['neonWaveStartSfx','Wave-start warning.'],['neonWaveClearSfx','Wave-clear cue.'],['neonDeathStingSfx','Failure cue.'],['neonAmbientHumSfx','Looped abstract city ambience.'],['neonBurstSfx','Charged radial-burst cue.'],['neonGrazeSfx','Near-miss cue.'],['neonComboBreakSfx','Combo-break cue.']
];
for(const [id,suit] of audio)run(['assets','add',`assets/sfx/${id}.wav`,'--name',id,'--type','audio','--license','CC0-1.0','--license-name','CC0 1.0 Universal','--license-url','https://creativecommons.org/publicdomain/zero/1.0/','--source-page','https://github.com/auraoneai/aura3d/blob/main/apps/showcase-neon-swarm/scripts/build-sfx.mjs','--author','Aura3D synthesis','--source-family','aura3d-original','--attribution','Aura3D synthesis — original CC0 Neon Swarm audio','--provenance-evidence','Deterministically synthesized by apps/showcase-neon-swarm/scripts/build-sfx.mjs; contains no sampled material.','--retrieved-at','2026-08-23T18:40:00Z','--quality','candidate','--role','unknown','--suitability',suit],`audio-${id}`);
console.log('neon swarm manifest rebuilt');
