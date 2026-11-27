#!/usr/bin/env node
// Restore Bank Shot's original CC0 gameplay model/audio keys into the app-local
// manifest without disturbing the generated Idol set.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
const root=process.cwd();const app=path.join(root,'apps/showcase-bank-shot');const cli=path.join(root,'packages/aura3d-cli/dist/cli.js');
function run(args,label){const r=spawnSync(process.execPath,[cli,...args],{cwd:app,encoding:'utf8',timeout:120000});if(r.status!==0)throw new Error(`${label} failed\n${r.stderr}\n${r.stdout}`);console.log(label);}
function modelArgs(){return ['--license','CC0-1.0','--license-name','CC0 1.0 Universal','--license-url','https://creativecommons.org/publicdomain/zero/1.0/','--author','Aura3D synthesis','--source-family','aura3d-original','--source-page','https://github.com/auraoneai/aura3d/blob/main/apps/showcase-bank-shot/scripts/build-models.mjs','--attribution','Aura3D synthesis — original CC0 Bank Shot billiards family','--provenance-evidence','Deterministically generated from apps/showcase-bank-shot/scripts/build-models.mjs; table, cue, solids/stripes and ball identity marks are reproducible.','--retrieved-at','2026-08-23T23:00:00.000Z','--quality','candidate'];}
const models=[
 ['bankShotTable','Original CC0 metre-scale billiards table gameplay prop.'],
 ['bankShotCue','Original CC0 cue-stick gameplay prop.'],
 ...Array.from({length:16},(_,n)=>[`bankShotBall${String(n).padStart(2,'0')}`,n===0?'Original CC0 cue-ball prop.':`Original CC0 billiards-ball prop ${n}.`])
];
for(const [id,suit] of models)run(['assets','add',`assets/models/${id}.glb`,'--name',id,'--type','model',...modelArgs(),'--role','prop','--suitability',suit],`model-${id}`);
const audio=[['ambientHall','bankShotAmbientHallSfx','Looping after-hours hall ambience.'],['ballHit','bankShotBallHitSfx','Ball-on-ball impact cue.'],['comboChime','bankShotComboChimeSfx','Combo extension cue.'],['cueStrike','bankShotCueStrikeSfx','Cue strike cue.'],['cushionHit','bankShotCushionHitSfx','Cushion contact cue.'],['eightWin','bankShotEightWinSfx','Eight-ball win sting.'],['foulWhistle','bankShotFoulWhistleSfx','Foul cue.'],['pocketDrop','bankShotPocketDropSfx','Pocket drop cue.'],['rackClear','bankShotRackClearSfx','Rack-clear cue.'],['rackFail','bankShotRackFailSfx','Rack-fail cue.']];
for(const [file,id,suit] of audio)run(['assets','add',`assets/sfx/${file}.wav`,'--name',id,'--type','audio','--license','CC0-1.0','--license-name','CC0 1.0 Universal','--license-url','https://creativecommons.org/publicdomain/zero/1.0/','--author','Aura3D synthesis','--source-family','aura3d-original','--source-page','https://github.com/auraoneai/aura3d/blob/main/apps/showcase-bank-shot/scripts/build-sfx.mjs','--attribution','Aura3D synthesis — original CC0 Bank Shot audio','--provenance-evidence','Deterministically synthesized by apps/showcase-bank-shot/scripts/build-sfx.mjs; contains no sampled material.','--retrieved-at','2026-08-23T23:00:00.000Z','--quality','candidate','--role','unknown','--suitability',suit],`audio-${id}`);
console.log('bank legacy assets restored');
