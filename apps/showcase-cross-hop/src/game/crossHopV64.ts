/**
 * Aura3D 6.4.1 Enhancements for Cross Hop.
 *
 * Preserves Cross Hop's working audio & vibrant colors while genuinely mounting
 * and updating Aura3D 6.4.1 systems & materials:
 *   - `world.grass` (roadside meadow verge grass tufts grounded to lane height)
 *   - `material.furShells` (multi-shell plush roadside moss bushes & critter accents)
 *   - `material.soapBubble` (iridescent floating river bubbles over live river lanes)
 *   - `material.study` (curated procedural "roman-paving" stepping-stone lane threshold markers)
 *   - `audio.graph` (cycle-safe MetaSounds DSP pluck/splash audio graph node)
 *   - `net.room` + `net.predict` (100% local in-memory loopback ghost-hopper sync via `net.createLoopbackPair()` — zero external servers!)
 */
import {
  audio,
  game,
  material,
  net,
  primitives,
  scene,
  world
} from "@aura3d/engine";
import { laneZ, type Lane } from "./world";

export type CrossHopSceneAddNode = Parameters<ReturnType<typeof scene>["add"]>[0];

interface GhostHopInput {
  readonly targetX: number;
  readonly targetZ: number;
  readonly hopArc: number;
}

interface GhostHopState {
  readonly position: readonly [number, number, number];
  readonly velocity: readonly [number, number, number];
  readonly yaw: number;
}

export interface CrossHopV64Runtime {
  readonly nodes: readonly CrossHopSceneAddNode[];
  triggerAudioGraph(kind: "hop" | "splash"): number;
  step(
    dt: number,
    timeSec: number,
    px: number,
    pz: number,
    playerRow: number,
    loRow: number,
    hiRow: number,
    laneAt: (row: number) => Lane,
    surfaceTopAt: (lane: Lane) => number,
    nodes: { get(id: string): any },
    reducedMotion: boolean
  ): void;
  dispose(): void;
}

const BUBBLE_COUNT = 6;
const FUR_BUSH_COUNT = 4;
const FUR_LAYERS = 4;
const PAVER_COUNT = 4;
const GHOST_ID = "ch-v64-ghost-hopper";

export function createCrossHopV64Enhancements(): CrossHopV64Runtime {
  const nodes: CrossHopSceneAddNode[] = [];

  // 1. world.grass — roadside meadow verge grass tufts strictly on outer verges & safe starting meadow
  const vergeGrassLeft = world.grass({
    id: "ch-roadside-verge-grass-left",
    name: "ch-roadside-verge-grass-left",
    heightAt: () => 0.14,
    bounds: { min: [-12.5, -36], max: [-7.6, 3.5] },
    resolution: 25,
    density: { low: 0, medium: 10, high: 16, ultra: 22 },
    radius: { low: 10, medium: 22, high: 34, ultra: 48 },
    bladeHeight: [0.14, 0.3],
    bladeWidth: 0.028,
    colorFromTerrain: false,
    tipColor: "#8de052"
  });
  const vergeGrassRight = world.grass({
    id: "ch-roadside-verge-grass-right",
    name: "ch-roadside-verge-grass-right",
    heightAt: () => 0.14,
    bounds: { min: [7.6, -36], max: [12.5, 3.5] },
    resolution: 25,
    density: { low: 0, medium: 10, high: 16, ultra: 22 },
    radius: { low: 10, medium: 22, high: 34, ultra: 48 },
    bladeHeight: [0.14, 0.3],
    bladeWidth: 0.028,
    colorFromTerrain: false,
    tipColor: "#8de052"
  });
  const startMeadowGrass = world.grass({
    id: "ch-start-meadow-grass",
    name: "ch-start-meadow-grass",
    heightAt: () => 0.14,
    bounds: { min: [-7.6, -1.55], max: [7.6, 1.85] },
    resolution: 25,
    density: { low: 0, medium: 10, high: 16, ultra: 22 },
    radius: { low: 10, medium: 20, high: 30, ultra: 40 },
    bladeHeight: [0.12, 0.26],
    bladeWidth: 0.026,
    colorFromTerrain: false,
    tipColor: "#95e858"
  });
  nodes.push(vergeGrassLeft, vergeGrassRight, startMeadowGrass);

  // 2. material.furShells — multi-shell plush mossy roadside verge bushes tracked onto live meadow lanes
  const furShellMats = Array.from({ length: FUR_LAYERS }, (_, layerIdx) =>
    material.furShells({
      layers: FUR_LAYERS,
      shellLayerOverride: layerIdx,
      length: 0.068,
      density: 68,
      taper: 1.5,
      droop: 0.24,
      rootColor: "#245724",
      tipColor: "#88e65a",
      windStrength: 0.14
    })
  );
  for (let i = 0; i < FUR_BUSH_COUNT; i += 1) {
    for (let s = 0; s < FUR_LAYERS; s += 1) {
      const id = `ch-v64-fur-bush-${i}-s${s}`;
      nodes.push(
        primitives.sphere({
          name: id,
          size: 0.34,
          params: { widthSegments: 10, heightSegments: 7 },
          material: furShellMats[s]!,
          castShadow: false,
          receiveShadow: true
        })
          .position(0, -100, 0)
          .scale([1.35, 0.72, 1.25])
          .runtime(game.runtimeNode(id))
      );
    }
  }

  // 3. material.soapBubble — iridescent river bubbles floating strictly over visible river lanes
  const bubbleMat = material.soapBubble({
    filmThicknessNm: [280, 720],
    swirlSpeed: 0.9,
    filmIor: 1.33,
    baseOpacity: 0.24
  });
  for (let i = 0; i < BUBBLE_COUNT; i += 1) {
    const id = `ch-v64-river-bubble-${i}`;
    nodes.push(
      primitives.sphere({
        name: id,
        size: 0.18 + (i % 3) * 0.045,
        params: { widthSegments: 12, heightSegments: 8 },
        material: bubbleMat,
        castShadow: false,
        receiveShadow: false
      })
        .position(0, -100, 0)
        .runtime(game.runtimeNode(id))
    );
  }

  // 4. material.study — curated procedural "roman-paving" stepping-stone crossing markers on meadow verges
  const steppingStoneMat = material.study("roman-paving", {
    scale: 2.8,
    // Mid-tone stone: pale slabs jumping a lane with every hop read as a flash.
    color: "#6b665a",
    accentColor: "#565145",
    roughness: 0.78,
    metallic: 0.04
  });
  for (let i = 0; i < PAVER_COUNT; i += 1) {
    const id = `ch-v64-study-paver-${i}`;
    nodes.push(
      primitives.box({
        name: id,
        size: [0.92, 0.12, 0.92],
        material: steppingStoneMat,
        castShadow: false,
        receiveShadow: true
      })
        .position(0, -100, 0)
        .runtime(game.runtimeNode(id))
    );
  }

  // 5. audio.graph — cycle-safe MetaSounds DSP graph rendering procedural hop/splash transients offline-safe
  const dspGraph = audio.graph({
    preset: "pluck",
    frequency: 340,
    rt60: 0.55,
    gain: 0.42
  });
  const dspScratch = new Float32Array(128);

  // 6. net.room + net.predict — 100% local in-memory loopback ghost-hopper rival (zero external network calls!)
  const loopback = net.createLoopbackPair("local-hopper", "ghost-rival", {
    oneWayLatencyMs: 6,
    jitterMs: 1.5,
    packetLossRate: 0,
    seed: 64801
  });
  const hostRoom = net.room({
    roomId: "cross-hop-local-versus",
    peerId: "local-hopper",
    transport: loopback.a,
    tickRate: 30,
    maxPeers: 4
  });
  const ghostRoom = net.room({
    roomId: "cross-hop-local-versus",
    peerId: "ghost-rival",
    transport: loopback.b,
    tickRate: 30,
    maxPeers: 4
  });
  const hostCert = hostRoom.issueHostCertificate("local-hopper", 0, 3_600_000, 1);
  ghostRoom.acceptRoleCertificate(hostCert, 0);

  const predictor = net.predict<GhostHopInput, GhostHopState>({
    mode: "client-server",
    initialState: { position: [2.4, 0.34, 0], velocity: [0, 0, 0], yaw: 0 },
    stepFn: (prev, input, dtSec) => {
      const k = 1 - Math.exp(-9.5 * Math.max(0.001, dtSec));
      const nx = prev.position[0] + (input.targetX - prev.position[0]) * k;
      const nz = prev.position[2] + (input.targetZ - prev.position[2]) * k;
      const ny = 0.34 + input.hopArc;
      const vx = (nx - prev.position[0]) / Math.max(0.001, dtSec);
      const vz = (nz - prev.position[2]) / Math.max(0.001, dtSec);
      return {
        position: [nx, ny, nz],
        velocity: [vx, 0, vz],
        yaw: Math.hypot(vx, vz) > 0.08 ? Math.atan2(vx, vz) : prev.yaw
      };
    },
    reconcileEpsilon: 0.02,
    correctionHalfLifeSeconds: 0.08
  });

  // Decode authoritative host position packets on the loopback ghost peer & reconcile predictor
  const payloadBuf = new ArrayBuffer(16);
  const payloadView = new DataView(payloadBuf);
  const payloadBytes = new Uint8Array(payloadBuf);
  let latestAuthTick = 0;
  let latestAuthState: GhostHopState | null = null;

  const unsubscribeDatagram = ghostRoom.onDatagram((_from, _header, body) => {
    if (body.byteLength < 16) return;
    const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
    latestAuthTick = dv.getUint32(0, true);
    const gx = dv.getFloat32(4, true);
    const gy = dv.getFloat32(8, true);
    const gz = dv.getFloat32(12, true);
    latestAuthState = { position: [gx, gy, gz], velocity: [0, 0, 0], yaw: 0 };
  });

  // Translucent sky-emerald ghost rival critter synced through the local loopback room & predictor
  const ghostMat = material.pbr({
    name: "cross-hop loopback ghost rival",
    color: "#6ce6ff",
    emissive: "#2bb8e6",
    emissiveIntensity: 0.45,
    // self-lit loopback hologram: a practical glow, not fill light smuggled into a material
    practical: true,
    roughness: 0.25,
    metalness: 0.05,
    opacity: 0.56
  });
  nodes.push(
    primitives.sphere({
      name: GHOST_ID,
      size: 0.28,
      params: { widthSegments: 12, heightSegments: 10 },
      material: ghostMat,
      castShadow: false,
      receiveShadow: false
    })
      .position(2.4, 0.34, 0)
      .scale([1.05, 1.18, 1.05])
      .runtime(game.runtimeNode(GHOST_ID))
  );

  let netTick = 0;
  let netAccum = 0;

  return {
    nodes,
    triggerAudioGraph(kind) {
      dspGraph.setParam("osc", "frequency", kind === "splash" ? 195 : 365);
      dspGraph.triggerGate("env", true);
      const rendered = dspGraph.renderBlock(dspScratch, 128);
      let peak = 0;
      for (let i = 0; i < rendered.length; i += 1) {
        const a = Math.abs(rendered[i]!);
        if (a > peak) peak = a;
      }
      return peak;
    },
    step(dt, timeSec, px, pz, playerRow, loRow, hiRow, laneAt, surfaceTopAt, nodeMap, reducedMotion) {
      const stepDt = Math.max(0.001, Math.min(0.05, dt));

      // Collect visible meadow and river rows around the player
      const meadowRows: Lane[] = [];
      const riverRows: Lane[] = [];
      for (let r = Math.max(0, loRow); r <= hiRow; r += 1) {
        const l = laneAt(r);
        if (l.type === "meadow") meadowRows.push(l);
        else if (l.type === "river") riverRows.push(l);
      }

      // Anchor plush fur-shell moss bushes onto live meadow verges (x = +/-5.2)
      for (let i = 0; i < FUR_BUSH_COUNT; i += 1) {
        const l = meadowRows[i * 2];
        const side = i % 2 === 0 ? -1 : 1;
        const bx = side * (5.2 + (i % 2) * 0.45);
        const by = l ? surfaceTopAt(l) + 0.08 : -100;
        const bz = l ? laneZ(l.row) : 0;
        for (let s = 0; s < FUR_LAYERS; s += 1) {
          const h = nodeMap.get(`ch-v64-fur-bush-${i}-s${s}`);
          if (h) {
            h.setVisible(Boolean(l));
            if (l) h.setPosition(bx, by, bz);
          }
        }
      }

      // Anchor curated procedural roman-paving stepping stones onto meadow thresholds (x = +/-4.1)
      for (let i = 0; i < PAVER_COUNT; i += 1) {
        const l = meadowRows[i];
        const h = nodeMap.get(`ch-v64-study-paver-${i}`);
        if (!h) continue;
        if (!l) {
          h.setVisible(false);
          continue;
        }
        const side = i % 2 === 0 ? -1 : 1;
        h.setVisible(true);
        h.setPosition(side * 4.15, surfaceTopAt(l) + 0.02, laneZ(l.row));
      }

      // Float iridescent soap bubbles strictly over live visible river lanes
      for (let i = 0; i < BUBBLE_COUNT; i += 1) {
        const h = nodeMap.get(`ch-v64-river-bubble-${i}`);
        if (!h) continue;
        const rLane = riverRows.length > 0 ? riverRows[i % riverRows.length] : undefined;
        if (!rLane) {
          h.setVisible(false);
          continue;
        }
        const phase = i * 1.37 + rLane.row * 0.5;
        const bx = -4.2 + ((i * 1.85 + timeSec * (reducedMotion ? 0.1 : 0.45) * rLane.dir) % 8.4 + 8.4) % 8.4;
        const by = 0.34 + Math.sin(timeSec * 2.1 + phase) * (reducedMotion ? 0.03 : 0.12);
        const bz = laneZ(rLane.row) + Math.cos(timeSec * 1.3 + phase) * 0.16;
        h.setVisible(true);
        h.setPosition(bx, by, bz);
      }

      // Step local loopback multiplayer room & client-side predicted ghost hopper rival
      netAccum += stepDt;
      const fixedTickSec = 1 / 30;
      const rivalTargetX = Math.max(-4.2, Math.min(4.2, px + (px > 0 ? -2.4 : 2.4)));
      const rivalRow = Math.max(0, playerRow + 1);
      const rivalTargetZ = laneZ(rivalRow);
      const hopArc = Math.abs(Math.sin(timeSec * 3.8)) * (reducedMotion ? 0.06 : 0.28);

      while (netAccum >= fixedTickSec) {
        netAccum -= fixedTickSec;
        netTick += 1;
        const predicted = predictor.predictTick(
          netTick,
          { targetX: rivalTargetX, targetZ: rivalTargetZ, hopArc },
          fixedTickSec
        );
        payloadView.setUint32(0, netTick, true);
        payloadView.setFloat32(4, predicted.position[0], true);
        payloadView.setFloat32(8, predicted.position[1], true);
        payloadView.setFloat32(12, predicted.position[2], true);
        hostRoom.sendDatagram("ghost-rival", payloadBytes, loopback.network.currentTimeMs);
        loopback.network.advance(fixedTickSec * 1000);
        if (latestAuthState) {
          predictor.reconcile(latestAuthTick, latestAuthState, fixedTickSec);
          latestAuthState = null;
        }
      }
      predictor.advanceVisualCorrection(stepDt);
      const ghostVis = predictor.getVisualPosition();
      const ghostNode = nodeMap.get(GHOST_ID);
      if (ghostNode) {
        ghostNode.setVisible(true);
        ghostNode.setPosition(ghostVis[0], ghostVis[1], ghostVis[2]);
      }
    },
    dispose() {
      unsubscribeDatagram();
      hostRoom.close();
      ghostRoom.close();
    }
  };
}
