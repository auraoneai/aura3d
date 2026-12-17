import { labAppOptions, readLabFlags } from "../../showcase-port-shared/lab-flags";
import { createAnimationController, createFixedStepLoop, world, type AuraVec3 } from "@aura3d/engine";
import { createGame } from "@aura3d/engine/game";
import marketing from "../../../marketing/package.json";
import { assets } from "./aura-assets";
import { buildRelayAnamorphicFlare, buildStage, portraitAim, portraitEye, relays } from "./stage";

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

async function openDeck() {
  const game = createGame({
    id: "ember-courier", target: viewport, scene: buildStage, renderer: labAppOptions(readLabFlags()).renderer ?? { backend: "auto" },
    pixelRatio: { max: 1.5 }, output: { toneMapping: "aces", exposure: 1.12, dither: true },
    input: { actions: { forward:["KeyW","ArrowUp"], back:["KeyS","ArrowDown"], left:["KeyA","ArrowLeft"],
      right:["KeyD","ArrowRight"], dash:["Space","ShiftLeft"], restart:["KeyR"] }, bufferMs: 150 },
    touch: { preset: "dpad-2btn", bindings: { "stick.up":"forward", "stick.down":"back", "stick.left":"left", "stick.right":"right", jump:"dash" } }
  });
  const app = game.app;
  const releaseAnamorphicFlare = app.post?.addPostPass?.(buildRelayAnamorphicFlare());
  const courier = app.nodes.require("courier");
  const rim = app.nodes.require("courier-rim");
  rim.setLight?.({ direction: [0.613, -0.672, -0.417] });
  const signals = relays.map((_,i) => app.nodes.require("confirmed-"+i));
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
  launch.addEventListener("click", start, { signal });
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
      state.relays++;
      updateProgress();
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
    app.camera?.setPose({position:[x+mix(introEye[0],0.64),mix(introEye[1],2.28),z+mix(introEye[2],4.18)],
      target:[x+mix(introAim[0],0),mix(introAim[1],1.08),z-mix(0,1.75)], fov:mix(40,51) });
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
    releaseAnamorphicFlare?.();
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
