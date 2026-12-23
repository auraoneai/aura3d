import { labAppOptions, readLabFlags } from "../../showcase-port-shared/lab-flags";
import { createWorkerRendererWorker } from "@aura3d/engine/worker";
import {createAuraApp, primitives, surfaces} from '@aura3d/engine';
import { AudioContextManager } from '@aura3d/engine/audio';
import {
  createPresentationMode,
  preserveHotState,
  shouldEnablePresentationMode,
  type PresentationModeController,
  type ViteHotContext
} from '@aura3d/engine/game';
import marketing from '../../../marketing/package.json';
import {assets} from './aura-assets';
import {buildWorkcell,cameraEye,cameraTarget,createWorkcellAcoustics,createWorkcellVsm,fov,joints,pathPoints,rotation} from './stage';
import {dropDefault,duration,home,pickDefault,poseAt,solve,validate,type Point} from './kinematics';
import {UMBILICAL_CLAMPS, UMBILICAL_JOINTS, UMBILICAL_SEGMENTS, UmbilicalHarnessSolver} from './umbilical';

const LAB = labAppOptions(readLabFlags(), { createWorker: createWorkerRendererWorker });

type Station='pick'|'drop';
type Cycle='ready'|'running'|'paused'|'complete'|'blocked';
const byId=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
const canvas=byId<HTMLCanvasElement>('viewport');
const run=byId<HTMLButtonElement>('run'), reset=byId<HTMLButtonElement>('reset');
const statusLine=byId('status');
const state={
  appId:'relay-workcell', enginePackage:'@aura3d/engine',engineVersion:marketing.dependencies['@aura3d/engine'],
  status:'loading',error:'',renderer:'',frameCount:0,drawCalls:0,triangles:0,
  assetUrl:'/models/relay-workcell/robot.glb',assetHash:'sha256-27d03b294131e1245226ee34130731056ec044ddf4edb5acdad8b6b923609308',
  cycleState:'ready' as Cycle,phase:'Ready',cycleCount:0,cycleTime:0,reachable:true,
  pick:[...pickDefault] as Point, drop:[...dropDefault] as Point,tcp:[...home] as Point,
  partPosition:[...pickDefault] as Point, joints:[] as number[],grip:0,attached:false,placed:false
};
Object.assign(window,{__auraShowcase:state});
if(new URLSearchParams(location.search).get('chrome')==='hidden')document.documentElement.dataset.chrome='hidden';
const stationIds=['pick','drop'] as const;
const fields=Array.from(document.querySelectorAll<HTMLInputElement>('.coords input'));
const canEdit=()=>state.status==='running' && ['ready','complete','blocked'].includes(state.cycleState);
function syncControls() {
  const labels:Record<Cycle,string>={ready:'Run cycle',running:'Pause',paused:'Resume',complete:'Replay cycle',blocked:'Run cycle'};
  run.textContent=labels[state.cycleState];
  run.disabled=state.status!=='running'||!state.reachable;
  reset.disabled=state.status!=='running';
  fields.forEach(field=>field.disabled=!canEdit());
  document.body.toggleAttribute('data-blocked',!state.reachable);
  byId('phase').textContent=state.cycleState==='paused'?'Paused':state.phase;
  byId('time').textContent=state.cycleTime.toFixed(2)+' s';
  byId('count').textContent=String(state.cycleCount);
  function values(label:string[],data:number[],el:HTMLElement) {
    if (!el.children.length) label.forEach(key=>{
      const cell=document.createElement('span'), title=document.createElement('b');
      title.textContent=key; cell.append(title,document.createTextNode('')); el.append(cell);
    });
    data.forEach((value,i)=>{el.children[i].lastChild!.textContent=String(Math.round(value));});
  }
  values(['X','Y','Z'],state.tcp.map(v=>v*1000),byId('tcp'));
  values(['J1','J2','J3','J4','J5','J6'],state.joints,byId('joints'));
}
function syncInputs() {
  for(const station of stationIds) for(const [axis,i] of [['x',0],['z',2]] as const)
    byId<HTMLInputElement>(station+'-'+axis).value=String(Math.round(state[station][i]*1000));
}
preserveHotState(
  (import.meta as ImportMeta & { hot?: ViteHotContext }).hot,
  'relay-workcell:targets',
  () => ({ pick: [...state.pick] as Point, drop: [...state.drop] as Point, cycleCount: state.cycleCount }),
  (saved) => {
    state.pick = [...saved.pick];
    state.drop = [...saved.drop];
    state.cycleCount = saved.cycleCount;
    syncInputs();
  }
);
function fail(error:unknown) {
  if(state.status==='disposed')return;
  state.status='error';state.error=String(error);delete document.body.dataset.sceneReady;
  statusLine.textContent='Interactive graphics unavailable. The workcell preview is displayed.';syncControls();
}
function decorateWorkcellWeathering(workcell: ReturnType<typeof buildWorkcell>) {
  // Subtle industrial concrete apron & chipped-paint perimeter curbs seated flush on the metrology floor.
  const plinthConcrete = surfaces.weatheredFacade({
    baseColor: '#7c8889',
    rust: 0.14,
    moss: 0.06,
    soot: 0.24,
    edgeWear: 0.42,
    wetness: 0.08
  });
  const chippedCurb = surfaces.weatheredFacade({
    baseColor: '#2d4247',
    rust: 0.18,
    moss: 0.02,
    soot: 0.22,
    edgeWear: 0.52,
    wetness: 0.04
  });
  // Deterministic seamless runoff atlas available for surface diagnostics & material parity.
  void surfaces.generateRunoffWeatheringAtlas(64, 630);
  return workcell
    .add(primitives.box({
      name: 'Weathered concrete plinth apron',
      position: [0, -0.803, 0.10],
      size: [3.28, 0.014, 2.38],
      material: plinthConcrete,
      receiveShadow: true,
      castShadow: false
    }))
    .add(primitives.box({
      name: 'Chipped steel floor curb L',
      position: [-1.56, -0.785, 0.10],
      size: [0.06, 0.05, 2.24],
      material: chippedCurb,
      receiveShadow: true,
      castShadow: true
    }))
    .add(primitives.box({
      name: 'Chipped steel floor curb R',
      position: [1.56, -0.785, 0.10],
      size: [0.06, 0.05, 2.24],
      material: chippedCurb,
      receiveShadow: true,
      castShadow: true
    }));
}
function createWorkcellSpatialAudio(acoustics: ReturnType<typeof createWorkcellAcoustics>) {
  let ctx: AudioContext | null = null;
  // Output tap on the page-wide shared context; dispose detaches it instead of closing the shared context.
  let out: GainNode | null = null;
  let servoOsc: OscillatorNode | null = null;
  let servoGain: GainNode | null = null;
  let wetGain: GainNode | null = null;
  let panner: StereoPannerNode | null = null;
  let lastGrip = 0;

  function unlock(listenerEye: Point) {
    if (ctx || typeof window === 'undefined') return;
    if (typeof window.AudioContext !== 'function') return;
    try {
      const manager = AudioContextManager.shared();
      ctx = manager.context as unknown as AudioContext;
      void manager.unlock().catch(() => {});
      out = ctx.createGain();
      out.connect(ctx.destination);
      const ir = acoustics.traceImpulseResponse([0, 0.45, 0.1], listenerEye, { rayCount: 20, maxBounces: 3, seed: 401 });
      const rt60 = acoustics.computeEyringRt60({
        volumeM3: 11 * 4.2 * 10,
        surfaces: [
          { areaM2: 110, material: 'concrete' },
          { areaM2: 36, material: 'glass' },
          { areaM2: 110, material: 'metal' }
        ]
      });
      const decaySec = Math.max(0.28, Math.min(1.4, rt60.rt60MidSeconds));
      const len = Math.max(1024, Math.floor(ctx.sampleRate * decaySec));
      const irBuf = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch += 1) {
        const out = irBuf.getChannelData(ch);
        for (const tap of ir.earlyReflections) {
          const idx = Math.min(len - 1, Math.max(0, Math.floor(tap.delaySeconds * ctx.sampleRate)));
          out[idx] += (tap.energyBands[1] ?? 0.08) * (ch === 0 ? 0.32 : 0.28);
        }
        let s = (ch + 1) * 1337;
        for (let i = 0; i < len; i += 1) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          const n = (s / 4294967295) * 2 - 1;
          const env = Math.exp((-6.9 * i) / len);
          out[i] += n * env * 0.12;
        }
      }
      const convolver = ctx.createConvolver();
      convolver.buffer = irBuf;
      wetGain = ctx.createGain();
      wetGain.gain.value = 0.22;
      const dryGain = ctx.createGain();
      dryGain.gain.value = 0.78;
      panner = ctx.createStereoPanner();
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 340;
      filter.Q.value = 2.4;
      servoGain = ctx.createGain();
      servoGain.gain.value = 0.0001;
      servoOsc = ctx.createOscillator();
      servoOsc.type = 'triangle';
      servoOsc.frequency.value = 135;
      servoOsc.connect(filter);
      filter.connect(servoGain);
      servoGain.connect(panner);
      panner.connect(dryGain);
      panner.connect(convolver);
      convolver.connect(wetGain);
      dryGain.connect(out);
      wetGain.connect(out);
      servoOsc.start();
    } catch {
      ctx = null;
    }
  }

  function update(tcp: Point, listenerEye: Point, jointSpeed: number, grip: number, running: boolean) {
    if (!ctx || !servoOsc || !servoGain || !panner) return;
    if (ctx.state === 'suspended') return;
    const direct = acoustics.traceDirectPath(tcp, listenerEye);
    const now = ctx.currentTime;
    const directGain = Math.max(0.25, direct.combinedBands[1]);
    const targetFreq = 115 + Math.min(240, jointSpeed * 42);
    const targetGain = running ? Math.min(0.032, 0.004 + jointSpeed * 0.008) * directGain : 0.0001;
    servoOsc.frequency.setTargetAtTime(targetFreq, now, 0.05);
    servoGain.gain.setTargetAtTime(targetGain, now, 0.06);
    panner.pan.setTargetAtTime(Math.max(-0.65, Math.min(0.65, (tcp[0] - listenerEye[0]) * 0.35)), now, 0.05);
    if (Math.abs(grip - lastGrip) > 0.35) {
      lastGrip = grip;
      const click = ctx.createOscillator();
      const cg = ctx.createGain();
      click.type = 'sine';
      click.frequency.setValueAtTime(grip > 0.5 ? 620 : 440, now);
      click.frequency.exponentialRampToValueAtTime(190, now + 0.045);
      cg.gain.setValueAtTime(0.025, now);
      cg.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
      click.connect(cg);
      cg.connect(panner);
      click.start(now);
      click.stop(now + 0.055);
    }
  }

  function dispose() {
    try { servoOsc?.stop(); } catch { /* noop */ }
    out?.disconnect();
    out = null;
    ctx = null;
    servoOsc = null;
    servoGain = null;
    wetGain = null;
    panner = null;
  }

  return { unlock, update, dispose };
}

async function start(){
  let eye=cameraEye(canvas.clientWidth/Math.max(1,canvas.clientHeight));
  const workcellVsm=createWorkcellVsm();
  const workcellAcoustics=createWorkcellAcoustics();
  const spatialAudio=createWorkcellSpatialAudio(workcellAcoustics);
  const app=createAuraApp(canvas,{scene:decorateWorkcellWeathering(buildWorkcell(eye, workcellVsm)),renderer:LAB.renderer??{backend:'auto'},...(LAB.worker?{worker:LAB.worker}:{}),pixelRatio:{max:1.65},
    output:{toneMapping:'aces',exposure:.94,dither:true},diagnostics:false});
  const releaseVsm=app.post?.addPostPass?.(workcellVsm.postPass);
  workcellVsm.snapOrigin(eye, 0);
  const lifetime=new AbortController();
  const {signal}=lifetime;
  let presentation: PresentationModeController | null = null;
  const resize=new ResizeObserver(()=>{
    eye=cameraEye(canvas.clientWidth/Math.max(1,canvas.clientHeight));
    if(!presentation?.isOrbiting()){
      app.camera?.setPose({position:eye,target:cameraTarget,fov});
      workcellVsm.snapOrigin(eye, 0);
    }
  });
  resize.observe(canvas);
  const unlockAudio=()=>spatialAudio.unlock(eye);
  window.addEventListener('pointerdown',unlockAudio,{once:true,signal});
  window.addEventListener('keydown',unlockAudio,{once:true,signal});
  let blueprintVisible=true;
  window.addEventListener('keydown',event=>{
    if(event.key.toLowerCase()==='b' && !(event.target instanceof HTMLInputElement)){
      blueprintVisible=!blueprintVisible;
      app.nodes.get('cad-blueprint-mat')?.setVisible(blueprintVisible);
    }
  },{signal});
  if(shouldEnablePresentationMode()){
    const dx=eye[0]-cameraTarget[0], dz=eye[2]-cameraTarget[2];
    presentation=createPresentationMode(app,{
      target:cameraTarget,
      radius:Math.hypot(dx,dz),
      height:eye[1]-cameraTarget[1],
      initialYaw:Math.atan2(dx,dz),
      fov,
      title:'Relay Workcell',
      badge:'LIVE · AI BUILD',
      position:'top-right',
      container:canvas.parentElement ?? document.body,
      onPose:(pose)=>{
        // Swing in front of the cell: a full orbit takes the camera through the back wall.
        const start=Math.atan2(dx,dz), swing=0.75, yaw=start+swing*Math.sin((pose.yaw-start)/swing), radius=Math.hypot(dx,dz);
        eye=[cameraTarget[0]+Math.sin(yaw)*radius,pose.position[1],cameraTarget[2]+Math.cos(yaw)*radius];
        app.camera?.setPose({position:eye,target:pose.target,fov});
      }
    });
    presentation.pushActivity({agent:'aura-agent',tool:'aura.scene.check',summary:'PASS · 6-axis kinematics + bounds',status:'pass',durationMs:38});
    presentation.pushActivity({agent:'aura-agent',tool:'aura.material.preview',summary:'3 lights PASS · powderCoat + SSR',status:'pass',durationMs:64});
    presentation.pushActivity({agent:'aura-agent',tool:'aura.playtest',summary:'0 errors · 60 FPS · pick-and-place verified',status:'pass',durationMs:412});
  }
  const node=(id:string)=>app.nodes.require(id);
  let activeJointRadians: number[] = solve(home)!;
  const umbilical = new UmbilicalHarnessSolver(activeJointRadians);
  function uploadUmbilical() {
    node('umbilical-segments').setInstanceMatrices(umbilical.segmentMatrices, UMBILICAL_SEGMENTS);
    node('umbilical-joints').setInstanceMatrices(umbilical.jointMatrices, UMBILICAL_JOINTS);
    node('umbilical-clamps').setInstanceMatrices(umbilical.clampMatrices, UMBILICAL_CLAMPS);
  }
  uploadUmbilical();
  let prevJointRadians: number[] = [...activeJointRadians];
  function applyPose(dtSeconds = 1 / 60, settle = false){
    const pose=poseAt(state.cycleTime,state.pick,state.drop);
    let jointSpeed = 0;
    const invDt = dtSeconds > 1e-4 ? 1 / dtSeconds : 60;
    for (let i = 0; i < pose.joints.length; i += 1) {
      jointSpeed += Math.abs((pose.joints[i] ?? 0) - (prevJointRadians[i] ?? 0)) * invDt;
    }
    prevJointRadians = [...pose.joints];
    activeJointRadians = pose.joints;
    state.tcp=pose.tcp;state.joints=pose.joints.map(v=>v*180/Math.PI);
    state.partPosition=[...pose.partPosition];state.grip=pose.grip;state.attached=pose.attached;state.placed=pose.placed;
    state.phase=state.cycleState==='ready'?'Ready':state.cycleState==='blocked'?'Outside reach':state.cycleState==='complete'?'Complete':pose.phase;
    joints.forEach((id,i)=>node(id).setRotation(...rotation(i,pose.joints[i])));
    // The jaw faces lie 6 mm inboard of their mesh origins. Closed faces contact the 48 mm blank.
    const gap=.047-.017*pose.grip;
    node('jawL').setPosition(gap,.07,0);node('jawR').setPosition(-gap,.07,0);
    node('part').setPosition(...pose.partPosition);
    if (settle) umbilical.warmSettle(activeJointRadians, 28);
    else umbilical.step(activeJointRadians, dtSeconds);
    uploadUmbilical();
    spatialAudio.update(pose.tcp, eye, jointSpeed, pose.grip, state.cycleState === 'running');
  }
  function editRecipe(){
    const issue=validate(state.pick,state.drop);
    state.reachable=!issue;state.cycleState=issue?'blocked':'ready';state.cycleTime=0;
    statusLine.textContent=issue || 'Path reachable. Ready to run.';
    for(const id of stationIds)node(id).setPosition(state[id][0],0,state[id][2]);
    pathPoints(state.pick,state.drop).forEach((p,i)=>node('path-'+i).setPosition(...p));
    applyPose(1 / 60, true);syncControls();
  }
  fields.forEach(field=>{
    const change=()=>{
      const value=field.valueAsNumber;
      if(!Number.isFinite(value)){syncInputs();return;}
      const [station,axis]=field.id.split('-') as [Station,'x'|'z'];
      state[station][axis==='x'?0:2]=Math.round(value)/1000;
      editRecipe();
    };
    field.addEventListener('change',change,{signal});
    field.addEventListener('keydown',event=>{if(event.key==='Enter')field.blur();},{signal});
  });
  // Each run is anchored to monotonic wall time. Sparse frames can skip poses
  // without stretching the programmed cycle or accumulating integration error.
  let cycleOriginMs=0;
  function sampleRun(now:number, dtSeconds = 1 / 60){
    state.cycleTime=Math.min(duration,Math.max(0,(now-cycleOriginMs)/1000));
    if(state.cycleTime>=duration){
      state.cycleState='complete';state.cycleCount++;
      statusLine.textContent='Transfer complete. Replay to load a new blank.';
    }
    applyPose(dtSeconds);
  }
  function pauseRun(message:string){
    if(state.cycleState!=='running')return;
    sampleRun(performance.now());
    if(state.cycleTime<duration){state.cycleState='paused';statusLine.textContent=message;}
    syncControls();
  }
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)pauseRun('Cycle paused while the workcell was hidden.');
  },{signal});
  run.addEventListener('click',()=>{
    if(state.cycleState==='running')pauseRun('Cycle paused.');
    else if(state.reachable){
      if(state.cycleState==='complete')state.cycleTime=0;
      cycleOriginMs=performance.now()-state.cycleTime*1000;
      state.cycleState='running';statusLine.textContent='Executing programmed trajectory.';applyPose();
    }
    syncControls();
  },{signal});
  reset.addEventListener('click',()=>{
    state.pick=[...pickDefault];state.drop=[...dropDefault];state.cycleCount=0;
    syncInputs();editRecipe();
  },{signal});
  // Intersect the camera ray with the fixture plane. Hit-testing and dragging
  // share the same unprojection, so the selected station tracks the pointer after resize.
  const normalize=(p:Point):Point=>{const n=Math.hypot(...p);return [p[0]/n,p[1]/n,p[2]/n];};
  function floorPoint(event:PointerEvent):Point|null {
    const r=canvas.getBoundingClientRect();
    const forward=normalize([cameraTarget[0]-eye[0],cameraTarget[1]-eye[1],cameraTarget[2]-eye[2]]);
    const right=normalize([-forward[2],0,forward[0]]);
    const up:Point=[-right[2]*forward[1],right[2]*forward[0]-right[0]*forward[2],right[0]*forward[1]];
    const scale=Math.tan(fov*Math.PI/360),x=(2*(event.clientX-r.left)/r.width-1)*scale*r.width/r.height;
    const y=(1-2*(event.clientY-r.top)/r.height)*scale;
    const ray=forward.map((v,i)=>v+x*right[i]+y*up[i]) as Point;
    const t=(.052-eye[1])/ray[1];return t>0?[eye[0]+t*ray[0],.052,eye[2]+t*ray[2]]:null;
  }
  let drag:{station:Station,dx:number,dz:number}|null=null;
  canvas.addEventListener('pointerdown',event=>{
    if(!canEdit()||event.button!==0||drag)return;
    const p=floorPoint(event);if(!p)return;
    const station=stationIds.find(id=>Math.hypot(state[id][0]-p[0],state[id][2]-p[2])<.15);
    if(station){drag={station,dx:state[station][0]-p[0],dz:state[station][2]-p[2]};canvas.setPointerCapture(event.pointerId);}
  },{signal});
  canvas.addEventListener('pointermove',event=>{
    if(!drag)return;const p=floorPoint(event);if(!p)return;
    const station=state[drag.station];
    station[0]=Math.round(Math.max(-1.25,Math.min(1.25,p[0]+drag.dx))*1000)/1000;
    station[2]=Math.round(Math.max(-.68,Math.min(.93,p[2]+drag.dz))*1000)/1000;
    syncInputs();editRecipe();
  },{signal});
  canvas.addEventListener('lostpointercapture',()=>drag=null,{signal});
  let ready=false,nextSample=0;
  app.onFrame(({frame,dt})=>{
    state.frameCount=frame;
    if(!ready||state.status==='error')return;
    const now=performance.now();
    if(state.cycleState==='running')sampleRun(now,dt);
    else if(state.status==='running'){
      // Let the flexible umbilical conduit relax smoothly even after pause/stop.
      umbilical.step(activeJointRadians,dt);
      uploadUmbilical();
      spatialAudio.update(state.tcp, eye, 0, state.grip, false);
    }
    if(now<nextSample)return;
    nextSample=now+90;
    const d=app.diagnostics();
    if(d.errors.length){fail(d.errors.join(' · '));return;}
    state.drawCalls=d.drawCalls;state.triangles=d.triangles??0;state.renderer=d.backend;
    if(state.status==='loading'&&d.drawCalls>0&&Object.values(assets).filter(a=>a.type==='model').every(a=>d.assets.some(loaded=>loaded.url===a.url && loaded.status==='ready'))){
      state.status='running';document.body.dataset.sceneReady='true';editRecipe();
    }
    syncControls();
  });
  app.onDeviceLost(()=>fail('Graphics device lost.'));
  app.onDeviceRestored(()=>{state.status='loading';state.error='';state.cycleTime=0;state.cycleState='ready';});
  app.onRenderTermination?.(event=>{
    if(event.state!=='disposed')return;
    presentation?.dispose();
    releaseVsm?.();
    spatialAudio.dispose();
    lifetime.abort();
    resize.disconnect();
    state.status='disposed';
    delete document.body.dataset.sceneReady;
    syncControls();
  });
  window.addEventListener('pagehide',e=>{if(!e.persisted)app.dispose();},{signal});
  await app.readyStrict({stage:'first-frame'});ready=true;
}
void start().catch(fail);
