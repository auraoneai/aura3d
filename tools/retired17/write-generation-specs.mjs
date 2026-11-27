#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const dirs = {
  'turbo-drift-circuit': 'apps/showcase-turbo-drift-circuit',
  'aura-clash-arena': 'apps/aura-clash-showcase',
  'neon-corridor-strike': 'examples/neon-corridor-strike',
  'blockfall-reactor': 'apps/showcase-blockfall-reactor',
  'skyline-runner': 'apps/showcase-skyline-runner',
  'neon-swarm': 'apps/showcase-neon-swarm',
  'aurora-lander': 'apps/showcase-aurora-lander',
  'gravity-post': 'apps/showcase-gravity-post',
  'courier-rush': 'apps/showcase-courier-rush',
  'pulse-tunnel': 'apps/showcase-pulse-tunnel',
  'mech-hangar': 'apps/showcase-mech-hangar',
  'vault-breakers': 'apps/showcase-vault-breakers',
  'bank-shot': 'apps/showcase-bank-shot',
  'patrol-wing': 'apps/showcase-patrol-wing',
  'gallery-shift': 'apps/showcase-gallery-shift',
  'deep-recovery': 'apps/showcase-deep-recovery',
  'rooftop-buckets': 'apps/showcase-rooftop-buckets'
};
const looks = {
  'turbo-drift-circuit': ['golden-hour dusk club circuit','vermilion player, cobalt rival, blue-grey road, amber sun','speed-scaled chase; rival one length ahead through a dusty bend'],
  'aura-clash-arena': ['arena-fight rooftop poster duel','jade player, magenta rival, amber ceremony danger','stable side frame; KO contact silhouette with in-world K O'],
  'neon-corridor-strike': ['interior-industrial service deck','charcoal steel, sodium pools, cyan friendly, red alarm','first-person alarm corridor with enemy silhouette'],
  'blockfall-reactor': ['neon-arcade reactor cabinet','obsidian, ion blue cells, orange heat, gold quad clear','near-orthographic well as a four-line discharge fires'],
  'skyline-runner': ['golden-hour moving to sunrise','cool steel, warm mist, crown gold','runner mid-leap across longest gap against sunrise'],
  'neon-swarm': ['neon-arcade top-down swarm arena','near-black, white/cyan hero, magenta enemies, gold pickups','burst cascade clearing hundreds of drones'],
  'aurora-lander': ['polar-night frontier','indigo sky, green-violet aurora, warm pad beacons','soft touchdown under aurora'],
  'gravity-post': ['space orbital postal chart','navy void, warm windows, cyan prediction, gold assists','capsule chained through an assist toward lit station'],
  'courier-rush': ['rain-night dispatch city','warm storefronts, wet cool streets, cream van, teal navigation','van in rain at busy junction, parcel visible'],
  'pulse-tunnel': ['neon-arcade musical tunnel','cyan intro, violet build, magenta drop, gold finale','graze through gate on the drop'],
  'mech-hangar': ['industrial hangar and brutalist pit','cold shell, warm inspection lamps, high value separation','assembled mech on turntable under inspection lamps'],
  'vault-breakers': ['warm premium pinball vault','black lacquer, brushed brass, burgundy lanes, gold multiball','vault door swings open as multiball releases'],
  'bank-shot': ['warm night billiards hall','green cloth, walnut rail, brass lamp, ivory cue ball','cue contact with table and all pockets readable'],
  'patrol-wing': ['golden-hour canyon patrol','ochre ridges, cream/red plane, black/orange drones, cyan rings','plane banking through canyon ring'],
  'gallery-shift': ['night museum stealth','limestone galleries, warm exhibits, cold security light, red alarm','thief behind plinth as guard light passes'],
  'deep-recovery': ['deep underwater salvage','near-black blue, warm sub lamps, green-cyan biolume, amber salvage','sonar pulse reveals wreck in returns'],
  'rooftop-buckets': ['summer night rooftop court','warm sodium court, deep skyline, orange ball, gold bonus','gold-ball swish at buzzer']
};
function item(key, subject, kind, role, size, extra={}) { return { key, subject: `${subject}, original design, no real person, no brand, no logo, no trademark`, kind, role, size, ...extra }; }
function candidates(base, subject, kind, role, size, n=3, extra={}) { return Array.from({length:n},(_,i)=>item(`${base}${String.fromCharCode(65+i)}`,subject,kind,role,size,{...extra,seed:4100+i*137})); }
const specs = {
  'turbo-drift-circuit': [
    ...candidates('turboHeroCar','open-wheel club racing car, vermilion paint, exposed suspension, low nose, separate halo and rear wing','vehicle','vehicle',{length:4.2},3,{maxVerts:38000}),
    ...candidates('turboRivalCar','open-wheel club racing car, cobalt paint, same class but different silhouette and livery shapes','vehicle','vehicle',{length:4.2},2,{maxVerts:38000,seed:5200}),
    item('turboWheel','single open-wheel racing tyre with measured center hub, black rubber and compact alloy rim','object','prop',{maxDim:.72}),
    item('turboPitGantry','compact club-race pit gantry with empty sign panels and amber start lights','object','set-dressing',{length:7}),
    item('turboCornerMarker','low aerodynamic red white corner marker cone for racing circuit','object','prop',{height:.55})
  ],
  'aura-clash-arena': [
    ...candidates('clashJadeFighter','athletic rooftop duel fighter in jade technical cloth armor, T pose, full body humanoid','character','character',{height:1.82},3,{rig:true,maxVerts:30000}),
    ...candidates('clashMagentaFighter','athletic rooftop duel fighter in magenta technical cloth armor, T pose, full body humanoid','character','character',{height:1.86},3,{rig:true,maxVerts:30000,seed:6200}),
    item('clashBrazierPylon','rooftop ceremony brazier pylon, dark metal, amber fire bowl, angular silhouette','object','prop',{height:2.4}),
    item('clashSpeakerTower','stacked rooftop arena speaker tower with abstract amber light strips','object','prop',{height:3.2}),
    item('clashCeremonySign','large blank rooftop duel ceremony sign frame, no text, jade magenta accent lamps','object','prop',{height:2.5})
  ],
  'neon-corridor-strike': [
    ...candidates('corridorWardenA','armored industrial corridor warden, red visor, heavy utility exosuit, T pose humanoid','character','enemy',{height:1.95},3,{rig:true,maxVerts:30000}),
    ...candidates('corridorWardenB','lean industrial corridor warden scout, cyan-black armor, T pose humanoid','character','enemy',{height:1.82},2,{rig:true,maxVerts:30000,seed:7300}),
    item('corridorPulseRifle','compact sci-fi pulse rifle, charcoal metal, cyan energy channel, no text','object','weapon',{length:1.05}),
    item('corridorBlastDoor','heavy industrial service-corridor blast door with hydraulic side pistons','object','set-dressing',{height:2.7}),
    item('corridorAlarmBeacon','industrial red rotating alarm beacon with cage and wall mount','object','prop',{height:.45}),
    item('corridorCrate','reinforced industrial equipment crate with metal ribs and latch','object','prop',{maxDim:1.1})
  ],
  'blockfall-reactor': [
    item('reactorCabinet','premium arcade reactor cabinet shell, obsidian metal, ion-blue vents, no text','object','set-dressing',{height:3.3}),
    item('reactorCoreVessel','transparent reactor core vessel with nested coils and amber plasma chamber','object','prop',{height:1.7}),
    item('reactorCoil','heavy copper-blue reactor induction coil module','object','prop',{height:.8}),
    item('reactorConsole','low reactor control console with blank glowing indicator tiles','object','prop',{height:1.15}),
    item('reactorWarningPylon','small orange reactor warning pylon with cage lamp','object','prop',{height:.7})
  ],
  'skyline-runner': [
    ...candidates('skylineRunner','agile rooftop relay runner in layered dawn jacket and light running shoes, T pose humanoid','character','character',{height:1.76},3,{rig:true,maxVerts:30000}),
    item('skylineHvac','large rooftop HVAC unit with bevelled metal panels and fan grille','object','prop',{maxDim:2.2}),
    item('skylineRelayGate','rooftop relay timing gate, slim carbon poles, amber light strip, no text','object','prop',{height:2.6}),
    item('skylineDrone','small camera drone with four exposed rotors and cyan navigation light','object','vehicle',{maxDim:.75}),
    item('skylineLandmark','stylized sunrise skyline landmark tower cluster, crisp architectural silhouette','object','set-dressing',{height:18})
  ],
  'neon-swarm': [
    ...candidates('swarmHeroDrone','compact white cyan defender drone, faceted shell, glowing core, no text','object','vehicle',{maxDim:1.05},3,{maxVerts:18000}),
    item('swarmEnemyNeedle','needle-like magenta swarm drone with sharp nose and small wings','object','enemy',{maxDim:.72}),
    item('swarmEnemyBulwark','heavy magenta swarm drone with thick shell plates and orange core','object','enemy',{maxDim:1.0}),
    item('swarmEnemySplitter','tri-lobed violet swarm drone that visually reads as splitting enemy','object','enemy',{maxDim:.82}),
    item('swarmBurstPickup','gold faceted energy pickup orb in open cage','object','prop',{maxDim:.45}),
    item('swarmArenaPylon','black cyan arena boundary pylon with emissive cap','object','prop',{height:1.6})
  ],
  'aurora-lander': [
    ...candidates('auroraLander','compact polar research lander, white probe hull, amber thrusters, four landing legs','vehicle','vehicle',{height:1.8},3,{maxVerts:32000}),
    ...candidates('auroraAstronaut','polar expedition astronaut in white indigo suit with warm amber visor, T pose humanoid','character','character',{height:1.82},2,{rig:true,maxVerts:30000,seed:8400}),
    item('auroraBeacon','tripod polar landing beacon with warm lamp and small solar fins','object','prop',{height:1.4}),
    item('auroraResearchModule','small modular polar research habitat with round hatch and snow skids','object','set-dressing',{length:4.5}),
    item('auroraCargoCrate','rugged white orange polar cargo crate with metal corners','object','prop',{maxDim:1.0})
  ],
  'gravity-post': [
    ...candidates('gravityPostalShip','retro-future orbital postal capsule, cream hull, cyan thruster ring, gold mail fins','vehicle','vehicle',{length:3.2},3,{maxVerts:30000}),
    item('gravityStationModule','compact orbital station module with warm windows and docking collar','object','set-dressing',{length:5}),
    item('gravityMailBuoy','small floating postal route buoy with gold lamp and cream fins','object','prop',{height:1.2}),
    item('gravityServiceDrone','tiny orbital service drone with twin thrusters and cyan scan eye','object','vehicle',{maxDim:.8}),
    item('gravityPlanetProp','stylized original ringed planet miniature with soft bands, no earth continents','object','prop',{maxDim:4})
  ],
  'courier-rush': [
    ...candidates('courierVan','compact rain-night delivery van, cream body, teal navigation strip, open visible rear parcel bed','vehicle','vehicle',{length:4.1},3,{maxVerts:38000}),
    item('trafficHatch','small city hatchback traffic car, rain slick simple shape','vehicle','vehicle',{length:3.7}),
    item('trafficSedan','medium city sedan traffic car, rain slick simple shape','vehicle','vehicle',{length:4.5}),
    item('trafficTaxi','compact city cab-like traffic vehicle without branding or text','vehicle','vehicle',{length:4.2}),
    ...candidates('courierRunner','urban delivery courier in teal rain jacket and reflective cream satchel, T pose humanoid','character','character',{height:1.76},2,{rig:true,maxVerts:30000,seed:9100}),
    item('courierParcel','weatherproof delivery parcel with teal strap and reinforced corners, no text','object','prop',{maxDim:.55}),
    item('courierDepotShelf','small street depot parcel shelf with roller door and warm lamp','object','set-dressing',{height:2.2})
  ],
  'pulse-tunnel': [
    ...candidates('pulseRiderCraft','low neon tunnel rider craft, black violet hull, cyan leading edge, gold rear fins','vehicle','vehicle',{length:2.2},3,{maxVerts:26000}),
    item('pulseGate','thin luminous musical tunnel gate ring segment, cyan violet gradient materials','object','prop',{maxDim:2.4}),
    item('pulseObstacle','angular dark tunnel obstacle block with magenta edge lights','object','prop',{maxDim:1.4}),
    item('pulseSpeakerPylon','towering cylindrical speaker pylon with visible driver cones and cyan rim','object','set-dressing',{height:3.2}),
    item('pulseTunnelRib','curved modular tunnel rib segment with magenta light channel','object','set-dressing',{maxDim:4}),
    item('pulseBeatPickup','small white gold beat pickup prism','object','prop',{maxDim:.45})
  ],
  'mech-hangar': [
    item('mechTorso','modular heavy mech torso core with empty socket hardpoints and inspection panels','object','vehicle',{height:1.8}),
    item('mechArmLeft','modular heavy mech left arm with measured shoulder hub and gripping claw','object','vehicle',{length:1.7}),
    item('mechArmRight','modular heavy mech right arm with measured shoulder hub and tool mount','object','vehicle',{length:1.7}),
    item('mechLegs','modular heavy mech leg assembly with measured hip hubs and broad feet','object','vehicle',{height:2.2}),
    item('mechWeapon','heavy modular mech cannon with amber coils and no text','object','weapon',{length:2.1}),
    item('enemyMech','complete asymmetric enemy industrial mech, dark red black armor, separate limbs','vehicle','enemy',{height:4.2}),
    ...candidates('mechPilot','mech hangar pilot in orange grey utility flight suit, T pose humanoid','character','character',{height:1.78},2,{rig:true,maxVerts:30000,seed:9600}),
    item('hangarToolCart','industrial mech maintenance tool cart with robotic arm and drawers','object','prop',{height:1.3})
  ],
  'vault-breakers': [
    item('vaultPremiumTable','premium pinball table cabinet shell, black lacquer brass trim, empty playfield surface','object','set-dressing',{length:2.8}),
    item('vaultDoorMassive','massive round bank vault door with brass spokes and hinged frame','object','prop',{maxDim:2.2}),
    item('vaultFlipperTrim','decorative brass pinball flipper trim piece','object','prop',{length:.8}),
    item('vaultTargetBank','pinball target bank module with five blank brass target plates','object','prop',{length:1.3}),
    item('vaultGoldBars','small pile of original gold-colored vault bars','object','prop',{maxDim:.7}),
    item('vaultMechanism','exposed brass and steel pinball vault mechanism cluster','object','prop',{maxDim:1.2})
  ],
  'bank-shot': [
    item('bankBrassLamp','long brass billiards table lamp with three green shades','object','prop',{length:1.8}),
    item('bankLoungeChair','walnut leather billiards hall lounge chair','object','prop',{height:1.1}),
    item('bankWallClock','classic round billiards hall wall clock with blank face and brass rim','object','prop',{maxDim:.75}),
    item('bankCueRack','walnut wall cue rack with brass clips','object','prop',{height:1.8}),
    item('bankChalkSet','small billiards chalk and rack accessory set','object','prop',{maxDim:.35})
  ],
  'patrol-wing': [
    ...candidates('patrolPlane','cream red dieselpunk patrol aircraft, single propeller, rugged canyon patrol silhouette','vehicle','vehicle',{length:7.2},3,{maxVerts:36000}),
    item('patrolDroneA','black orange patrol interceptor drone with swept wings','vehicle','enemy',{length:2.4}),
    item('patrolDroneB','small black orange patrol scout drone with compact rotor pods','vehicle','enemy',{maxDim:1.2}),
    item('patrolLandingPad','rugged canyon landing pad with amber edge lamps and metal deck','object','set-dressing',{maxDim:8}),
    item('patrolRadarTower','compact desert radar tower with rotating dish and ladder','object','set-dressing',{height:7}),
    item('patrolFuelProp','red cream aircraft fuel cart and drum cluster','object','prop',{maxDim:1.2})
  ],
  'gallery-shift': [
    ...candidates('galleryThief','agile museum thief in dark blue soft clothing with pale trim, T pose humanoid','character','character',{height:1.74},2,{rig:true,maxVerts:30000}),
    ...candidates('galleryGuard','museum security guard in charcoal uniform with cold white flashlight, T pose humanoid','character','enemy',{height:1.86},2,{rig:true,maxVerts:30000,seed:10100}),
    item('galleryExhibitVase','original ornate ceramic museum vase exhibit with abstract pattern','object','prop',{height:.8}),
    item('galleryExhibitMask','original carved ceremonial mask exhibit, no real culture reference','object','prop',{height:.65}),
    item('galleryExhibitStatue','small abstract bronze museum statue exhibit','object','prop',{height:1.1}),
    item('galleryExhibitGem','faceted green museum gem exhibit in open display mount','object','prop',{height:.35}),
    item('galleryDisplayCase','museum glass display case with stone base','object','prop',{height:1.7}),
    item('gallerySecurityCamera','compact white museum security camera with cold lens light','object','prop',{maxDim:.45}),
    item('galleryLaserPost','slim museum laser tripwire post with red lens','object','prop',{height:.9})
  ],
  'deep-recovery': [
    ...candidates('deepSubmersible','compact deep-sea salvage submersible, warm lamps, amber hull accents, manipulator arms','vehicle','vehicle',{length:4.3},3,{maxVerts:34000}),
    ...candidates('deepDiver','deep-sea salvage diver in armored amber teal diving suit, T pose humanoid','character','character',{height:1.86},2,{rig:true,maxVerts:30000,seed:11100}),
    item('deepWreckSection','large broken shipwreck hull section with riveted plates and torn ribs','object','set-dressing',{length:9}),
    item('deepSalvageCrate','heavy yellow salvage crate with lifting eyes and ballast feet','object','prop',{maxDim:1.2}),
    item('deepSonarBuoy','green cyan sonar buoy with ring antenna and glowing pulse core','object','prop',{height:1.5}),
    item('deepSeaCreature','small original bioluminescent deep sea creature with fins, no real species copy','creature','character',{length:.8})
  ],
  'rooftop-buckets': [
    ...candidates('rooftopShooter','athletic street basketball shooter in warm white orange summer night kit, T pose humanoid','character','character',{height:1.88},2,{rig:true,maxVerts:30000}),
    ...candidates('rooftopDefender','athletic street basketball defender in deep blue violet kit, T pose humanoid','character','enemy',{height:1.94},2,{rig:true,maxVerts:30000,seed:12100}),
    item('rooftopHoop','heavy rooftop basketball hoop backboard rim and white net assembly','object','prop',{height:3.8}),
    item('rooftopBall','orange basketball with dark seams and subtle wear','object','prop',{maxDim:.24}),
    item('rooftopCourtProp','rooftop court bench water cooler and training cone cluster','object','prop',{maxDim:1.4}),
    item('rooftopSkylineProp','deep blue nighttime rooftop skyline parapet and distant tower cluster','object','set-dressing',{height:10})
  ]
};
for(const [game,items] of Object.entries(specs)){
  const dir=dirs[game]; mkdirSync(path.join(dir,'assets'),{recursive:true});
  writeFileSync(path.join(dir,'assets','idol-spec.json'),JSON.stringify({game,outDir:'assets/idol',items},null,2)+'\n');
  const [brief,palette,frame]=looks[game];
  writeFileSync(path.join(dir,'assets','look-brief.json'),JSON.stringify({game,lookBrief:brief,palette,signatureFrame:frame},null,2)+'\n');
}
writeFileSync('tests/reports/retired-17-rebuild/generation-plan-summary.json',JSON.stringify({schema:'retired-17-generation-plan/1.0',generatedAt:new Date().toISOString(),games:Object.keys(specs).length,items:Object.values(specs).reduce((n,a)=>n+a.length,0),rigged:Object.values(specs).flat().filter(i=>i.rig).length,byGame:Object.fromEntries(Object.entries(specs).map(([g,a])=>[g,{items:a.length,rigged:a.filter(i=>i.rig).length}]))},null,2)+'\n');
console.log('wrote specs',Object.keys(specs).length,'items',Object.values(specs).reduce((n,a)=>n+a.length,0));
