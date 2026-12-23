import { labAppOptions, readLabFlags } from "../../showcase-port-shared/lab-flags";
import { createWorkerRendererWorker } from "@aura3d/engine/worker";
import { createAnimationController, createFixedStepLoop, world, type AuraVec3 } from "@aura3d/engine";
import { AudioContextManager } from "@aura3d/engine/audio";
import { createGame } from "@aura3d/engine/game";
import marketing from "../../../marketing/package.json";
import { assets } from "./aura-assets";
import {
  buildRelayAnamorphicFlare, buildStage, createFreightDeckNavMesh, createHarborAcoustics, createHarborVsm, portraitAim, portraitEye, relays
} from "./stage";

const LAB = labAppOptions(readLabFlags(), { createWorker: createWorkerRendererWorker });

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const viewport = element("viewport");
const launch = element<HTMLButtonElement>("launch");
const status = element("status");
const params = new URLSearchParams(location.search);
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const version = marketing.dependencies["@aura3d/engine"];
if (params.get("chrome") === "hidden") document.documentElement.dataset.chrome = "hidden";

type Phase = "portrait" | "running" | "complete";
const state = {
  appId: "ember-courier", enginePackage: "@aura3d/engine", engineVersion: version, version,
  status: "loading", error: "", renderer: "", frames: 0, frameCount: 0, drawCalls: 0, triangles: 0,
  renderWidth: 0, renderHeight: 0, fps: 0, assetUrl: assets.courier.url, assetHash: assets.courier.hash,
  gameState: "portrait" as Phase, player: { x: 0, y: 0, z: 0 }, animation: "idle", relays: 0, elapsed: 0,
  dashRemaining: 0, dashCooldown: 0, reducedMotion: reduced.matches
};
Object.assign(window, { __auraShowcase: state, __a3dWowRuntime: state });

function createHarborSpatialAudio(acoustics: ReturnType<typeof createHarborAcoustics>) {
  let ctx: AudioContext | null = null;
  // Output tap on the page-wide shared context; dispose detaches it instead of closing the shared context.
  let out: GainNode | null = null;
  const loops: AudioScheduledSourceNode[] = [];
  let bus: GainNode | null = null;
  let rainGain: GainNode | null = null;

  function unlock(listenerPos: AuraVec3) {
    if (ctx || typeof window === "undefined") return;
    if (typeof window.AudioContext !== "function") return;
    try {
      const manager = AudioContextManager.shared();
      ctx = manager.context as unknown as AudioContext;
      void manager.unlock().catch(() => {});
      out = ctx.createGain();
      out.connect(ctx.destination);
      const ir = acoustics.traceImpulseResponse([0, 2.2, -15], listenerPos, { rayCount: 24, maxBounces: 3, seed: 811 });
      const rt60 = acoustics.computeEyringRt60({
        volumeM3: 17 * 8 * 44,
        surfaces: [
          { areaM2: 1050, material: "metal" },
          { areaM2: 240, material: "concrete" }
        ]
      });
      const decay = Math.max(0.45, Math.min(1.9, rt60.rt60MidSeconds));
      const irLen = Math.max(2048, Math.floor(ctx.sampleRate * decay));
      const irBuf = ctx.createBuffer(2, irLen, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch += 1) {
        const d = irBuf.getChannelData(ch);
        for (const tap of ir.earlyReflections) {
          const idx = Math.min(irLen - 1, Math.max(0, Math.floor(tap.delaySeconds * ctx.sampleRate)));
          d[idx] += (tap.energyBands[1] ?? 0.08) * (ch === 0 ? 0.34 : 0.30);
        }
        let s = (ch + 1) * 5107;
        for (let i = 0; i < irLen; i += 1) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          d[i] += ((s / 4294967295) * 2 - 1) * Math.exp((-6.8 * i) / irLen) * 0.14;
        }
      }
      const convolver = ctx.createConvolver();
      convolver.buffer = irBuf;
      const wet = ctx.createGain();
      wet.gain.value = 0.34;
      const dry = ctx.createGain();
      dry.gain.value = 0.66;
      bus = ctx.createGain();
      bus.gain.value = 0.52;
      bus.connect(dry);
      bus.connect(convolver);
      convolver.connect(wet);
      dry.connect(out);
      wet.connect(out);

      // Subtle night coastal rain bed on wet steel deck
      const nLen = ctx.sampleRate * 2;
      const nBuf = ctx.createBuffer(1, nLen, ctx.sampleRate);
      const nd = nBuf.getChannelData(0);
      let ns = 31337;
      for (let i = 0; i < nLen; i += 1) {
        ns = (Math.imul(ns, 1664525) + 1013904223) >>> 0;
        nd[i] = (ns / 4294967295) * 2 - 1;
      }
      const src = ctx.createBufferSource();
      src.buffer = nBuf;
      src.loop = true;
      const hp = ctx.createBiquadFilter();
      hp.type = "bandpass";
      hp.frequency.value = 1450;
      hp.Q.value = 0.7;
      rainGain = ctx.createGain();
      rainGain.gain.value = 0.016;
      src.connect(hp);
      hp.connect(rainGain);
      rainGain.connect(bus);
      src.start();
      loops.push(src);
    } catch {
      ctx = null;
    }
  }

  function playDash(sourcePos: AuraVec3, listenerPos: AuraVec3) {
    unlock(listenerPos);
    if (!ctx || !bus || ctx.state === "suspended") return;
    const direct = acoustics.traceDirectPath(sourcePos, listenerPos);
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(68, now + 0.16);
    g.gain.setValueAtTime(0.055 * Math.max(0.3, direct.combinedBands[1]), now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = Math.min(900, direct.cutoffHz);
    osc.connect(lp);
    lp.connect(g);
    g.connect(bus);
    osc.start(now);
    osc.stop(now + 0.20);
  }

  function playRelayLink(gateZ: number, listenerPos: AuraVec3, dronePos: AuraVec3, droneVel: AuraVec3) {
    unlock(listenerPos);
    if (!ctx || !bus || ctx.state === "suspended") return;
    const doppler = acoustics.evaluateDoppler({
      sourcePosition: dronePos,
      sourceVelocity: droneVel,
      listenerPosition: listenerPos,
      listenerVelocity: [0, 0, 0]
    });
    const pitch = Math.max(0.85, Math.min(1.18, doppler.pitchRatio));
    const now = ctx.currentTime;
    for (const [offset, freq] of [[0, 520], [0.075, 780]] as const) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq * pitch, now + offset);
      g.gain.setValueAtTime(0.05, now + offset);
      g.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.28);
      osc.connect(g);
      g.connect(bus);
      osc.start(now + offset);
      osc.stop(now + offset + 0.30);
    }
    void gateZ;
  }

  function dispose() {
    for (const loop of loops.splice(0)) {
      try { loop.stop(); } catch { /* already stopped */ }
    }
    out?.disconnect();
    out = null;
    ctx = null;
    bus = null;
    rainGain = null;
  }

  return { unlock, playDash, playRelayLink, dispose };
}

async function openDeck() {
  const harborVsm = createHarborVsm();
  const harborAcoustics = createHarborAcoustics();
  const harborAudio = createHarborSpatialAudio(harborAcoustics);
  const deckNavMesh = createFreightDeckNavMesh();
  const game = createGame({
    id: "ember-courier", target: viewport, scene: () => buildStage(harborVsm), renderer: LAB.renderer ?? { backend: "auto" }, ...(LAB.worker ? { worker: LAB.worker } : {}),
    pixelRatio: { max: 1.5 }, output: { toneMapping: "aces", exposure: 1.12, dither: true },
    input: { actions: { forward:["KeyW","ArrowUp"], back:["KeyS","ArrowDown"], left:["KeyA","ArrowLeft"],
      right:["KeyD","ArrowRight"], dash:["Space","ShiftLeft"], restart:["KeyR"] }, bufferMs: 150 },
    touch: { preset: "dpad-2btn", bindings: { "stick.up":"forward", "stick.down":"back", "stick.left":"left", "stick.right":"right", jump:"dash" } }
  });
  const app = game.app;
  const releaseVsm = app.post?.addPostPass?.(harborVsm.postPass);
  const releaseAnamorphicFlare = app.post?.addPostPass?.(buildRelayAnamorphicFlare());
  harborVsm.snapOrigin(portraitEye, 0);
  const courier = app.nodes.require("courier");
  const rim = app.nodes.require("courier-rim");
  rim.setLight?.({ direction: [0.613, -0.672, -0.417] });
  const signals = relays.map((_,i) => app.nodes.require("confirmed-"+i));
  const patrolDroneNode = app.nodes.get("harbor-patrol-drone");
  // Dynamic ai.navMesh patrol circuit across the freight deck around the relay pylons.
  const patrolGoals: readonly AuraVec3[] = [
    [-1.4, 0, -5.5],
    [1.3, 0, -14.8],
    [-1.2, 0, -23.8],
    [1.5, 0, -18.5],
    [-1.3, 0, -9.8]
  ];
  let patrolGoalIdx = 1;
  const drone = { x: -1.4, y: 2.05, z: -5.5, vx: 0, vz: 0, yaw: Math.PI };
  let droneWaypoints: readonly (readonly [number, number, number])[] = deckNavMesh.findPath(
    [drone.x, 0, drone.z],
    patrolGoals[patrolGoalIdx]!
  ).path;
  let droneWpIdx = 0;
  const emberFirefliesNode = app.nodes.get("ember-warm-fireflies");
  const emberLeavesNode = app.nodes.get("ember-drifting-leaves");
  const EMBER_FIREFLY_COUNT = 56;
  const EMBER_LEAF_COUNT = 48;
  const emberFireflies = world.fireflies({
    count: EMBER_FIREFLY_COUNT,
    color: "#ff9b3d",
    syncPulse: 1.35,
    area: [13, 5.2, 32],
    baseFrequency: 1.75,
    frequencySpread: 0.45,
    pulseSharpness: 2.6,
    seed: 801
  });
  const emberLeaves = world.leaves({
    preset: "autumn",
    count: EMBER_LEAF_COUNT,
    windTurbulence: 1.25,
    swirlRadius: 11,
    height: 6.2,
    windDirection: [-0.85, -0.25, 0.45],
    seed: 802
  });
  const emberFireflyMatrices = new Float32Array(EMBER_FIREFLY_COUNT * 16);
  const emberLeafMatrices = new Float32Array(EMBER_LEAF_COUNT * 16);
  const controller = createAnimationController({
    id:"courier-locomotion", clipRegistry: assets.courier, requiredClips:["idle","walk","run"], suppressRootMotion:true
  });
  controller.bindRuntimeNode(courier,{ id:"courier-body", defaultClipId:"idle", applyPose:false });
  controller.play("idle",{loop:true});
  let facing = 0, burstX = 0, burstZ = -1;
  let cameraMix = 0;
  let nextRead = 0;
  let firstPresented = false;

  function phase(value: Phase) {
    state.gameState = value;
    document.body.dataset.phase = value;
    element("brief").hidden = value !== "portrait";
    element("hud").hidden = value !== "running";
    element("result").hidden = value !== "complete";
  }
  function pulseClip(name: "idle"|"walk"|"run") {
    if (name === state.animation) return;
    state.animation = name;
    controller.crossFade(name, reduced.matches ? 0.06 : 0.14, {loop:true});
  }
  function updateProgress() {
    element("score").textContent = state.relays+" / 3";
    signals.forEach((signal,index)=>signal.setVisible(index<state.relays));
    if (state.relays === relays.length) {
      phase("complete");
      element("time").textContent = "All three gates linked in "+state.elapsed.toFixed(1)+" seconds.";
    }
  }
  function reset() {
    Object.assign(state.player, {x:0,y:0,z:0});
    state.elapsed = state.relays = state.dashCooldown = state.dashRemaining = 0;
    facing = cameraMix = 0;
    pulseClip("idle");
    phase("portrait");
    updateProgress();
  }
  function start() {
    if (state.status !== "running" || state.gameState !== "portrait") return;
    phase("running");
    facing = Math.PI;
    launch.blur();
  }
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const unlockHarborAudio = () => harborAudio.unlock([state.player.x, 1.5, state.player.z + 3]);
  window.addEventListener("pointerdown", unlockHarborAudio, { once: true, signal });
  window.addEventListener("keydown", unlockHarborAudio, { once: true, signal });
  launch.addEventListener("click", () => { unlockHarborAudio(); start(); }, { signal });
  element("restart").addEventListener("click", () => { reset(); start(); }, { signal });
  function step(dt: number) {
    if (signal.aborted) return;
    const input = game.input;
    if (!input) return;
    if (input.consume("restart")) { reset(); return; }
    let x = Number(input.held("right"))-Number(input.held("left"));
    let z = Number(input.held("back"))-Number(input.held("forward"));
    const dash = input.consume("dash");
    if (state.gameState === "portrait" && (x || z || dash)) start();
    if (state.gameState !== "running") { pulseClip("idle"); controller.update(dt); return; }
    state.elapsed += dt;
    state.dashCooldown = Math.max(0,state.dashCooldown-dt);
    const length = Math.hypot(x,z);
    if (length) { x/=length; z/=length; }
    if (dash && !state.dashCooldown) {
      burstX = length ? x : Math.sin(facing);
      burstZ = length ? z : Math.cos(facing);
      state.dashRemaining = 0.36;
      state.dashCooldown = 0.75;
      harborAudio.playDash([state.player.x, 1.0, state.player.z], [state.player.x + 0.64, 2.28, state.player.z + 4.18]);
    }
    const bursting = state.dashRemaining>0;
    if(bursting) { x=burstX; z=burstZ; }
    if(x||z) facing = Math.atan2(x,z);
    const speed = bursting ? 10 : 3.3;
    state.player.x=Math.max(-3.6,Math.min(3.6,state.player.x+x*speed*dt));
    state.player.z=Math.max(-30,Math.min(5,state.player.z+z*speed*dt));
    pulseClip(bursting ? "run" : length ? "walk" : "idle");
    controller.update(dt);
    const goalZ=relays[state.relays];
    if(bursting && goalZ!==undefined && Math.abs(state.player.z-goalZ)<=1.5 && Math.abs(state.player.x)<1.65) {
      harborAudio.playRelayLink(
        goalZ,
        [state.player.x + 0.64, 2.28, state.player.z + 4.18],
        [drone.x, drone.y, drone.z],
        [drone.vx, 0, drone.vz]
      );
      state.relays++;
      updateProgress();
      // Re-plan patrol drone route dynamically via ai.navMesh toward the next active relay sector.
      const nextGateZ = relays[state.relays];
      if (nextGateZ !== undefined) {
        const replan = deckNavMesh.findPath([drone.x, 0, drone.z], [state.relays % 2 === 0 ? -1.3 : 1.3, 0, nextGateZ + 0.6]);
        if (replan.found && replan.path.length > 0) {
          droneWaypoints = replan.path;
          droneWpIdx = 0;
        }
      }
    }
    state.dashRemaining=Math.max(0,state.dashRemaining-dt);
  }

  function pose(dt: number) {
    const {x,y,z}=state.player;
    courier.setPosition(x,y,z).setRotation(0,facing,0);
    // Pose the wash in chase-camera space as the courier travels and changes facing.
    const chase = state.gameState !== "portrait" || params.get("shot") === "rear";
    rim.setPosition(x-1.25, chase ? 2.45 : 12, z+0.85);
    const targetMix = state.gameState === "portrait" ? 0 : 1;
    cameraMix += (targetMix-cameraMix)*(reduced.matches ? 1 : 1-Math.exp(-dt*4.8));
    const narrow = viewport.clientWidth<viewport.clientHeight*0.95;
    const rear = params.get("shot")==="rear" && !targetMix;
    if(rear) courier.setRotation(0,Math.PI,0);
    const introEye: AuraVec3 = narrow ? [1.68,1.48,3.85] : portraitEye;
    const introAim: AuraVec3 = narrow ? [0,0.94,0] : portraitAim;
    const mix = (a:number,b:number)=>a+(b-a)*cameraMix;
    const camPos: AuraVec3 = [x+mix(introEye[0],0.64),mix(introEye[1],2.28),z+mix(introEye[2],4.18)];
    app.camera?.setPose({position:camPos,
      target:[x+mix(introAim[0],0),mix(introAim[1],1.08),z-mix(0,1.75)], fov:mix(40,51) });
    harborVsm.snapOrigin(camPos, 0);
    const goal=relays[state.relays];
    if(state.gameState==="running" && goal!==undefined) {
      const delta=state.player.z-goal;
      const message=Math.abs(delta)<1.55 && Math.abs(x)<1.65 ? "Dash now." : delta < -1.5 ? "Turn back to the gate." : "Dash through the next gate.";
      const distance=Math.ceil(Math.hypot(x,delta))+" m";
      if(element("distance").textContent!==distance) element("distance").textContent=distance;
      if(element("prompt").textContent!==message) element("prompt").textContent=message;
    }
  }
  const loop=createFixedStepLoop({ stepSeconds:1/60, isActive:()=>state.status==="running"&&!game.session.paused,step });
  app.onFrame(({frame,dt,time})=>{
    if (signal.aborted) return;
    state.frames=state.frameCount=frame;
    const clampedDt = Math.min(dt, 0.05);
    pose(Math.min(dt,0.12));
    if (patrolDroneNode && !reduced.matches) {
      if (droneWaypoints.length === 0 || droneWpIdx >= droneWaypoints.length) {
        patrolGoalIdx = (patrolGoalIdx + 1) % patrolGoals.length;
        const planned = deckNavMesh.findPath([drone.x, 0, drone.z], patrolGoals[patrolGoalIdx]!);
        droneWaypoints = planned.found && planned.path.length > 0 ? planned.path : [patrolGoals[patrolGoalIdx]!];
        droneWpIdx = 0;
      }
      const wp = droneWaypoints[droneWpIdx]!;
      const dx = wp[0] - drone.x;
      const dz = wp[2] - drone.z;
      const dist = Math.hypot(dx, dz);
      const droneSpeed = 3.2;
      if (dist < 0.35) {
        droneWpIdx += 1;
      } else {
        drone.vx = (dx / dist) * droneSpeed;
        drone.vz = (dz / dist) * droneSpeed;
        drone.x += drone.vx * clampedDt;
        drone.z += drone.vz * clampedDt;
        const targetYaw = Math.atan2(dx, dz);
        let dYaw = (targetYaw - drone.yaw) % (Math.PI * 2);
        if (dYaw > Math.PI) dYaw -= Math.PI * 2;
        if (dYaw < -Math.PI) dYaw += Math.PI * 2;
        drone.yaw += dYaw * Math.min(1, clampedDt * 5.0);
      }
      drone.y = 2.08 + Math.sin(time * 2.4) * 0.14;
      patrolDroneNode.setPosition(drone.x, drone.y, drone.z).setRotation(0.06, drone.yaw, 0);
    }
    if (emberFirefliesNode) {
      if (!reduced.matches) emberFireflies.step(clampedDt);
      const pos = emberFireflies.field.positions;
      const intensities = emberFireflies.field.intensities;
      for (let i = 0; i < EMBER_FIREFLY_COUNT; i++) {
        const p3 = i * 3;
        const m = i * 16;
        const s = 0.4 + (intensities[i] ?? 0.5) * 1.1;
        emberFireflyMatrices[m + 0] = s; emberFireflyMatrices[m + 1] = 0; emberFireflyMatrices[m + 2] = 0; emberFireflyMatrices[m + 3] = 0;
        emberFireflyMatrices[m + 4] = 0; emberFireflyMatrices[m + 5] = s; emberFireflyMatrices[m + 6] = 0; emberFireflyMatrices[m + 7] = 0;
        emberFireflyMatrices[m + 8] = 0; emberFireflyMatrices[m + 9] = 0; emberFireflyMatrices[m + 10] = s; emberFireflyMatrices[m + 11] = 0;
        emberFireflyMatrices[m + 12] = pos[p3]!;
        emberFireflyMatrices[m + 13] = 0.35 + pos[p3 + 1]!;
        emberFireflyMatrices[m + 14] = -12 + pos[p3 + 2]!;
        emberFireflyMatrices[m + 15] = 1;
      }
      emberFirefliesNode.setInstanceMatrices(emberFireflyMatrices, EMBER_FIREFLY_COUNT);
    }
    if (emberLeavesNode) {
      if (!reduced.matches) emberLeaves.step(clampedDt);
      const pos = emberLeaves.field.positions;
      const rot = emberLeaves.field.rotations;
      const sizes = emberLeaves.field.sizes;
      for (let i = 0; i < EMBER_LEAF_COUNT; i++) {
        const p3 = i * 3;
        const m = i * 16;
        const s = Math.max(0.6, Math.min(1.45, (sizes[i] ?? 0.14) * 7.2));
        const rx = rot[p3]!, ry = rot[p3 + 1]!, rz = rot[p3 + 2]!;
        const cx = Math.cos(rx), sxr = Math.sin(rx);
        const cy = Math.cos(ry), syr = Math.sin(ry);
        const cz = Math.cos(rz), szr = Math.sin(rz);
        emberLeafMatrices[m + 0] = cy * cz * s;
        emberLeafMatrices[m + 1] = cy * szr * s;
        emberLeafMatrices[m + 2] = -syr * s;
        emberLeafMatrices[m + 3] = 0;
        emberLeafMatrices[m + 4] = (sxr * syr * cz - cx * szr) * s;
        emberLeafMatrices[m + 5] = (sxr * syr * szr + cx * cz) * s;
        emberLeafMatrices[m + 6] = sxr * cy * s;
        emberLeafMatrices[m + 7] = 0;
        emberLeafMatrices[m + 8] = (cx * syr * cz + sxr * szr) * s;
        emberLeafMatrices[m + 9] = (cx * syr * szr - sxr * cz) * s;
        emberLeafMatrices[m + 10] = cx * cy * s;
        emberLeafMatrices[m + 11] = 0;
        emberLeafMatrices[m + 12] = state.player.x * 0.4 + pos[p3]!;
        emberLeafMatrices[m + 13] = Math.max(0.15, pos[p3 + 1]!);
        emberLeafMatrices[m + 14] = state.player.z - 6 + pos[p3 + 2]!;
        emberLeafMatrices[m + 15] = 1;
      }
      emberLeavesNode.setInstanceMatrices(emberLeafMatrices, EMBER_LEAF_COUNT);
    }
    if(!firstPresented || time<nextRead) return;
    nextRead=time+0.16;
    const d=app.diagnostics();
    if(d.errors.length) { fail(d.errors.join(" · ")); return; }
    if(!d.drawCalls || !d.assets.some(asset=>asset.url===assets.courier.url&&asset.status==="ready")) return;
    state.drawCalls=d.drawCalls; state.triangles=d.triangles??0; state.fps=d.fps;
    [state.renderWidth,state.renderHeight]=d.renderSize;
    state.renderer="a3d-"+d.backend;
    if(state.status==="loading"){
      state.status="running"; document.body.dataset.sceneReady="true";
      launch.disabled=false; status.textContent=""; loop.start();
    }
  });
  reduced.addEventListener("change",()=>{state.reducedMotion=reduced.matches;}, { signal });
  app.onDeviceLost(()=>fail("Graphics device lost."));
  app.onDeviceRestored(()=>{if (!signal.aborted) {state.status="loading";state.error="";}});
  // A host can dispose the app directly without navigating away. The simulation
  // owns a separate frame callback. createGame handles shell disposal.
  app.onRenderTermination?.(event => {
    if (event.state !== "disposed") return;
    state.status = "disposed";
    delete document.body.dataset.sceneReady;
    lifetime.abort();
    releaseVsm?.();
    releaseAnamorphicFlare?.();
    harborAudio.dispose();
    loop.stop();
    controller.dispose();
  });
  window.addEventListener("pagehide", e => {
    if (!e.persisted) void game.dispose();
  }, { signal });
  reset();
  game.start();
  await game.ready();
  if (!signal.aborted) firstPresented=true;
}
function fail(error:unknown) {
  if (state.status === "disposed") return;
  state.status="error";state.error=error instanceof Error?error.message:String(error);
  delete document.body.dataset.sceneReady;
  status.textContent="The relay deck could not start. Reload to reconnect.";
  launch.disabled=true;
}
void openDeck().catch(fail);
