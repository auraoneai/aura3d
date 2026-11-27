#!/usr/bin/env node
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';

const root=process.cwd();
const cli=path.join(root,'packages/aura3d-cli/dist/cli.js');
const outRoot='tests/reports/retired-17-rebuild/motion';
mkdirSync(outRoot,{recursive:true});
const clip=(key,prompt,duration=2,loop=false,extra={})=>({key,prompt,duration,loop,...extra});
const specs=[
{slug:'aura-clash-arena',dir:'apps/aura-clash-showcase',onto:'assets/idol/clashJadeFighterA.glb',key:'clashJadeFighterA',clips:[
clip('idle','loose fighting stance idle, subtle breathing, feet planted',2.5,true),
clip('walk','balanced fighting walk forward, guard hands up',2,true),
clip('run','short explosive fighting dash forward, low center of gravity',1.2,true),
clip('air','controlled vertical jump with knees tucked and guard up',1.1),
clip('down','lying knocked down on the ground then beginning to rise',2.2),
clip('guard','tight martial arts blocking guard, forearms raised, weight shifting',2,true),
clip('attack','fast orthodox punch combination and recover to guard',1.1),
clip('hit','sharp upper body hit reaction, recoiling backward while staying standing',1.1),
clip('death','heavy knockout collapse to the ground and remain down',2.5),
clip('lightPunch','fast orthodox jab and immediate recover to guard',0.8),
clip('heavyStrike','powerful rear hand heavy strike with full body commitment and recover',1.3),
clip('win','fighting victory celebration, raised fists, confident but restrained',2.5),
clip('lose','fighting defeat reaction, shoulders drop, one hand on knee',2.5)
]},
{slug:'skyline-runner',dir:'apps/showcase-skyline-runner',onto:'assets/idol/skylineRunnerA.glb',key:'skylineRunnerA',clips:[
clip('idle','athletic rooftop runner idle, light breathing, ready to move',2.5,true),
clip('walk','athletic runner walking forward with relaxed arms',2,true),
clip('sprint','fast rooftop sprint, powerful arm swing, forward lean',1.4,true),
clip('jump','explosive running jump upward and forward',1.1),
clip('fall','controlled airborne falling pose, arms balancing, knees bent',1.6,true),
clip('crouch','low athletic crouch and ready stance',1.7,true),
clip('die','stumble and collapse to the ground',2.2),
clip('roll','parkour landing roll forward and recover to run',1.3),
clip('land','absorbed two foot landing with bent knees and recover',0.9),
clip('stumble','trip stumble forward while recovering balance',1.4),
clip('celebrate','runner victory celebration, fist pump and smile',2.4)
]},
{slug:'neon-corridor-strike',dir:'examples/neon-corridor-strike',onto:'assets/idol/corridorWardenAA.glb',key:'corridorWardenAA',clips:[
clip('patrol','armored security guard patrol walk, scanning left and right',2.4,true),
clip('alert','security guard alert reaction, weapon raised, body tense',1.2),
clip('attack','security guard fires rifle in controlled bursts while standing',1.2,true),
clip('hit','armored guard hit reaction, stagger backward',1.1),
clip('death','armored guard collapse to the floor',2.2),
clip('reload','security guard reloads rifle and returns to ready',1.8),
clip('interact','security guard reaches forward to operate a wall panel',1.6)
]},
{slug:'gallery-shift-thief',dir:'apps/showcase-gallery-shift',onto:'assets/idol/galleryThiefA.glb',key:'galleryThiefA',clips:[
clip('idle','museum thief idle in low ready posture, quiet breathing',2.4,true),
clip('sneak','careful stealthy sneaking walk, bent knees, silent footsteps',2.2,true),
clip('walk','casual walking while pretending to be a museum visitor',2,true),
clip('run','fast quiet run through a museum gallery',1.4,true),
clip('crouch','low crouched hiding pose behind cover',2,true),
clip('steal','careful two hand reach to lift a small artifact from a display case',1.8),
clip('crawl','low cautious crawl forward',2,true),
clip('celebrate','silent triumphant celebration with raised fist',2),
clip('captured','hands raised in surrender then shoulders slump',2.2)
]},
{slug:'gallery-shift-guard',dir:'apps/showcase-gallery-shift',onto:'assets/idol/galleryGuardA.glb',key:'galleryGuardA',clips:[
clip('idle','museum security guard idle, alert but relaxed',2.4,true),
clip('patrol','museum security guard patrol walk with flashlight scan',2.4,true),
clip('walk','security guard purposeful walk',2,true),
clip('alert','security guard sudden alert reaction, flashlight and head snap toward noise',1.2),
clip('search','security guard searching side to side with flashlight while walking slowly',2.4,true),
clip('chase','security guard fast chase run',1.4,true),
clip('capture','security guard reaches forward to restrain a suspect',1.5),
clip('radio','security guard raises radio to mouth and reports',1.8)
]},
{slug:'deep-recovery',dir:'apps/showcase-deep-recovery',onto:'assets/idol/deepDiverA.glb',key:'deepDiverA',clips:[
clip('idle','scuba diver neutral underwater floating idle, slow fins and arms',2.6,true),
clip('swim','scuba diver steady underwater swimming with fin kicks',2,true),
clip('swimFast','scuba diver fast urgent underwater swimming',1.4,true),
clip('tether','scuba diver pulling a heavy tow tether hand over hand',2,true),
clip('salvage','scuba diver carefully lifting and securing a salvage crate',2.2),
clip('celebrate','scuba diver underwater success celebration',2.2)
]},
{slug:'rooftop-buckets-shooter',dir:'apps/showcase-rooftop-buckets',onto:'assets/idol/rooftopShooterA.glb',key:'rooftopShooterA',clips:[
clip('idle','basketball shooter athletic idle with ball ready',2.2,true),
clip('dribble','basketball player dribbling in place, alternating hands',1.8,true),
clip('jumpShot','basketball jump shot, rise, release, and landing',1.4),
clip('release','basketball shooting release follow through',0.9),
clip('rebound','basketball player jumps to catch a rebound and lands',1.5),
clip('celebrate','basketball swish celebration, fist pump and bounce',2.3),
clip('disappointment','basketball miss disappointment, brief head drop then recover',2)
]},
{slug:'rooftop-buckets-defender',dir:'apps/showcase-rooftop-buckets',onto:'assets/idol/rooftopDefenderA.glb',key:'rooftopDefenderA',clips:[
clip('idle','basketball defender low athletic stance idle',2.2,true),
clip('defensiveSlide','basketball defensive lateral slide, low and wide',1.6,true),
clip('jumpBlock','basketball defender jumps vertically for a block attempt',1.2),
clip('rebound','basketball defender jumps to secure a rebound',1.5),
clip('contest','basketball defender closeout with one hand high',1.5),
clip('celebrate','defender celebration after a stop',2)
]},
{slug:'aurora-lander',dir:'apps/showcase-aurora-lander',onto:'assets/idol/auroraAstronautA.glb',key:'auroraAstronautA',clips:[
clip('idle','polar astronaut standing idle in a heavy suit, slow breathing',2.6,true),
clip('walk','polar astronaut careful walk over icy ground in a heavy suit',2.2,true),
clip('float','astronaut floating while tethered, gentle limbs drifting',2.6,true),
clip('plantBeacon','astronaut kneels and plants a landing beacon into ice',2.2),
clip('celebrate','astronaut mission success celebration in a bulky suit',2.3)
]},
{slug:'courier-rush',dir:'apps/showcase-courier-rush',onto:'assets/idol/courierRunnerA.glb',key:'courierRunnerA',clips:[
clip('idle','courier runner idle with messenger bag, ready at the curb',2.3,true),
clip('run','urban courier fast run through wet city streets',1.4,true),
clip('carry','courier running while carrying a parcel securely',1.6,true),
clip('pickup','courier bends down and picks up a parcel quickly',1.5),
clip('dropoff','courier hands over a parcel at a doorway',1.8)
]},
{slug:'mech-hangar',dir:'apps/showcase-mech-hangar',onto:'assets/idol/mechPilotA.glb',key:'mechPilotA',clips:[
clip('idle','mech pilot technician idle in a hangar suit, alert breathing',2.4,true),
clip('sit','mech pilot seated in cockpit, hands on controls',2.4,true),
clip('operate','mech pilot manipulating cockpit control sticks and switches',2,true),
clip('celebrate','mech pilot success celebration in hangar',2.2)
]}
];
for(const spec of specs){
 const dir=path.join(root,spec.dir);
 if(!existsSync(path.join(dir,spec.onto))) { console.error('missing rig',spec.slug,spec.onto); process.exitCode=1; continue; }
 const body={game:spec.slug,onto:spec.onto,outGlb:`assets/motion/${spec.key}.animated.glb`,clips:spec.clips};
 const file=path.join(dir,'assets','motion-spec.json');
 mkdirSync(path.dirname(file),{recursive:true});
 writeFileSync(file,JSON.stringify(body,null,2)+'\n');
 spec.file=file;
}
writeFileSync(path.join(outRoot,'motion-plan.json'),JSON.stringify(specs.map(({slug,dir,onto,key,clips,file})=>({slug,dir,onto,key,file,clips:clips.length,estUsd:clips.length*0.08})),null,2)+'\n');
console.log('wrote specs',specs.length,'clips',specs.reduce((a,s)=>a+s.clips.length,0),'est',specs.reduce((a,s)=>a+s.clips.length*0.08,0).toFixed(2));
if(process.argv.includes('--dry-only')) process.exit(0);
async function runOne(spec){
 const log=path.join(outRoot,`${spec.slug}.log`);
 const args=[cli,'animation','generate','--spec','assets/motion-spec.json','--onto',spec.onto,'--out',`assets/motion/${spec.key}.animated.glb`,'--concurrency','3','--json'];
 await new Promise((resolve)=>{
  const child=spawn(process.execPath,args,{cwd:path.join(root,spec.dir),stdio:['ignore','pipe','pipe']});
  const fs=import('node:fs').then(m=>m.createWriteStream(log));
  fs.then(stream=>{child.stdout.pipe(stream);child.stderr.pipe(stream);});
  child.on('exit',(code)=>{writeFileSync(path.join(outRoot,`${spec.slug}.exit`),String(code??1));resolve();});
 });
 console.log(spec.slug,'exit',await import('node:fs').then(m=>m.readFileSync(path.join(outRoot,`${spec.slug}.exit`),'utf8')));
}
(async()=>{
 const queue=[...specs]; const workers=Array.from({length:4},async()=>{while(queue.length) await runOne(queue.shift());});
 await Promise.all(workers);
})();
