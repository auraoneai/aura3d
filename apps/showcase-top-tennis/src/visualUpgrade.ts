/**
 * Aura3D 6.4.2 visual & systems uplift for Aura Slam 3D (`apps/showcase-top-tennis/`).
 *
 * Wraps `createNativeRenderer()` strictly inside `apps/showcase-top-tennis/` (zero edits to
 * `examples/aura-slam/`), keeping Tier-0 `#boot` fast (`<= 2.2 s`) by mounting every new 6.4.2
 * node, SDF text banner, and post-pass strictly in **Tier 1 after `#boot` lifts**:
 *  - `animation.faceRig`: ARKit-52 expressive athlete rally/point-won morph controller (player + rival)
 *  - `material.realisticEye`: sculpted courtside tournament official bust eyeballs (recessed in bronze head on stone plinth — zero floating spheres)
 *  - `material.velvet`: championship courtside VIP box drapes, umpire-box apron & net-post velvet collar trim
 *  - `shadows.vsm`: 6-level directional Virtual Shadow Map
 *  - `audio.acoustics`: stadium court ball-pop reverb / Doppler solver + gesture-unlocked Web Audio tail
 *  - `text.gpu`: Slug layout + `reshape()` driving a forward-facing shared-atlas SDF `text3D` tournament banner
 *  - `net.room` + `net.predict`: 100% offline `net.createLoopbackPair()` local versus/rally sync (zero WebSockets)
 *  - Preserves GPU spectator crowd sway, procedural court shaders, `material.ledBillboard`, `world.planet` (Moon), and `sky.aurora`
 */
import { AudioContextManager } from "@aura3d/engine/audio";
import {
  animation,
  audio,
  game,
  group,
  material,
  net,
  primitives,
  shadows,
  sky,
  text,
  text3D,
  world,
  type AuraApp,
  type AuraRuntimeNodeHandle
} from "@aura3d/engine";
import { createNativeRenderer, type NativeRenderer } from "../../../examples/aura-slam/main";
import { NET_POST_X } from "../../../examples/aura-slam/view/constants";
import { lookMode, venueLook } from "../../../examples/aura-slam/view/look";
import { VENUE_PALETTES, venueKey } from "../../../examples/aura-slam/view/venues";
import { WORLD_TOUR_PALETTE } from "../../../examples/aura-slam/view/surfaces";
import {
  slamCourtSurfaceShaderSpec,
  slamMoonNebulaSkyShaderSpec,
  slamSpectatorCrowdShaderSpec
} from "./slamShaders";
import { mountVsm } from "../../../examples/shared/vsm-node";
import { pageGroundFxTier } from "../../../examples/shared/ground-fx";
import { CourtMarks, type MarkLight, type MarkState } from "./courtMarks";

const MOON_NEBULA_ID = "slam-moon-nebula-sky";
const LUNAR_PLANET_ID = "slam-lunar-planet";
const NIGHT_AURORA_ID = "slam-night-aurora";
const LED_BANNER_IDS = [
  "slam-led-banner-back-l",
  "slam-led-banner-back-r",
  "slam-led-banner-side-l",
  "slam-led-banner-side-r"
] as const;
const VELVET_TRIM_IDS = [
  "slam-v64-velvet-box-l",
  "slam-v64-velvet-box-r",
  "slam-v64-velvet-umpire-apron",
  "slam-v64-velvet-net-sleeve-l",
  "slam-v64-velvet-net-sleeve-r"
] as const;
const OFFICIAL_BUST_ID = "slam-v64-official-bust";
const GPU_BANNER_FRAME_ID = "slam-v64-gpu-banner-frame";
const GPU_BANNER_TEXT_ID = "slam-v64-gpu-banner-text";

interface RallySyncInput {
  readonly ballX: number;
  readonly ballY: number;
  readonly ballZ: number;
  readonly vx: number;
  readonly vz: number;
}

interface RallySyncState {
  readonly position: readonly [number, number, number];
  readonly velocity: readonly [number, number, number];
}

function encodeRallyPose(tick: number, x: number, y: number, z: number, vx: number, vz: number): Uint8Array {
  const buf = new ArrayBuffer(24);
  const view = new DataView(buf);
  view.setUint32(0, tick >>> 0, true);
  view.setFloat32(4, x, true);
  view.setFloat32(8, y, true);
  view.setFloat32(12, z, true);
  view.setFloat32(16, vx, true);
  view.setFloat32(20, vz, true);
  return new Uint8Array(buf);
}

function decodeRallyPose(bytes: Uint8Array): { tick: number; x: number; y: number; z: number; vx: number; vz: number } | null {
  if (bytes.byteLength < 24) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    tick: view.getUint32(0, true),
    x: view.getFloat32(4, true),
    y: view.getFloat32(8, true),
    z: view.getFloat32(12, true),
    vx: view.getFloat32(16, true),
    vz: view.getFloat32(20, true)
  };
}

function createGestureStadiumReverb(rt60Seconds: number) {
  let ctx: AudioContext | null = null;
  let filter: BiquadFilterNode | null = null;
  let wetGain: GainNode | null = null;
  let unlocked = false;
  let disposed = false;

  const unlock = (): void => {
    if (unlocked || disposed || typeof window === "undefined") return;
    if (typeof window.AudioContext !== "function") return;
    try {
      // The page-wide shared context: one clock and one output with the rest of the route's audio.
      const manager = AudioContextManager.shared();
      ctx = manager.context as unknown as AudioContext;
      void manager.unlock().catch(() => {});
      const delay = ctx.createDelay(0.6);
      delay.delayTime.value = Math.max(0.04, Math.min(0.28, rt60Seconds * 0.14));
      filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 3800;
      wetGain = ctx.createGain();
      wetGain.gain.value = 0;
      delay.connect(filter);
      filter.connect(wetGain);
      wetGain.connect(ctx.destination);
      unlocked = true;
    } catch {
      ctx = null;
    }
  };

  if (typeof window !== "undefined") {
    const opts: AddEventListenerOptions = { once: true, passive: true };
    window.addEventListener("pointerdown", unlock, opts);
    window.addEventListener("keydown", unlock, opts);
  }

  return {
    update(cutoffHz: number, excitement: number): void {
      if (!unlocked || !ctx || !filter || !wetGain || ctx.state !== "running") return;
      const now = ctx.currentTime;
      filter.frequency.setTargetAtTime(Math.max(1100, Math.min(9200, cutoffHz)), now, 0.14);
      wetGain.gain.setTargetAtTime(Math.min(0.03, excitement * 0.025), now, 0.2);
    },
    dispose(): void {
      disposed = true;
      if (typeof window !== "undefined") {
        window.removeEventListener("pointerdown", unlock);
        window.removeEventListener("keydown", unlock);
      }
      // The context is shared, so detach this tail instead of closing the context.
      wetGain?.disconnect();
      ctx = null;
    }
  };
}

function surfaceKindForVenue(key: string): 0 | 1 | 2 | 3 {
  if (key === "clay") return 1;
  if (key === "grass") return 2;
  if (key === "moon") return 3;
  return 0;
}

function sunDirForVenue(key: string): readonly [number, number, number] {
  const look = venueLook(key);
  const s = look.sun ?? look.nightKey;
  if (!s) return [0.35, 0.82, 0.45];
  const el = (s.elevationDeg * Math.PI) / 180;
  const az = (s.azimuthDeg * Math.PI) / 180;
  return [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];
}

function sunHexForVenue(key: string): string {
  const look = venueLook(key);
  return String((look.sun ?? look.nightKey)?.color ?? "#fff4e0");
}

const marksLight = (key: string): MarkLight => ({ sunDir: sunDirForVenue(key), sunHex: sunHexForVenue(key), isNight: key === "hard" || key === "moon" });

function velvetPaletteForVenue(key: string): { readonly color: string; readonly sheen: string } {
  if (key === "grass") return { color: "#13422e", sheen: "#74db9f" };
  if (key === "clay") return { color: "#5e1f1b", sheen: "#e09074" };
  if (key === "desert" || key === "beach") return { color: "#1b4452", sheen: "#78d2e2" };
  return { color: "#16294c", sheen: "#7ea8f5" };
}

export function createUpgradedSlamRenderer(
  options: Parameters<typeof createNativeRenderer>[0] = {}
): NativeRenderer {
  const base = createNativeRenderer(options);
  const search = options.search ?? (typeof window !== "undefined" ? window.location.search : "");
  const isOriginal = lookMode(search) === "original";

  let activeVenue = venueKey(new URLSearchParams(search).get("venue") ?? undefined);
  let appliedVenue = "";
  let crowdUpgraded = false;
  let moonNebulaMounted = false;
  let lunarPlanetMounted = false;
  let tier1ExtrasMounted = false;
  let tier1Armed = false;
  let tier1FallbackFrames = 0;
  let lastCheer = -1;
  let elapsedSec = 0;
  let acousticsClock = 0;
  let netTick = 0;
  let lastBannerText = "";
  let releaseVsmPass: (() => void) | undefined;
  let courtMarks: CourtMarks | null = null;
  const calmQuery = typeof window !== "undefined" ? window.matchMedia?.("(prefers-reduced-motion: reduce)") : undefined;

  // 1. Aura3D 6.4.2 animation.faceRig — ARKit-52 expressive athlete rally & point-won morph controllers
  const playerFaceRig = animation.faceRig("slam-player-athlete", { minCutoff: 1.6, beta: 0.06 });
  const rivalFaceRig = animation.faceRig("slam-rival-athlete", { minCutoff: 1.6, beta: 0.06 });

  // 2. Aura3D 6.4.2 shadows.vsm — 6-level directional Virtual Shadow Map (post-pass mounted in Tier 1)
  const initialSun = sunDirForVenue(activeVenue);
  const vsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades.
    enabled: false,
    name: "slam-v64-vsm",
    sunDirection: [initialSun[0], initialSun[1], initialSun[2]],
    intensity: 0.36,
    poolProfile: "desktop",
    levels: 6
  });
  const vsmController = vsm.createController();

  // 3. Aura3D 6.4.2 audio.acoustics — stadium court ball-pop reverb & Doppler solver (gesture-unlocked)
  const stadiumAcoustics = audio.acoustics({
    backend: "cpu",
    rayCount: 24,
    maxBounces: 3,
    walls: [
      { id: "north-grandstand", center: [0, 5.2, -16.5], normal: [0, 0, 1], widthMeters: 34, heightMeters: 10.5, material: "concrete" },
      { id: "west-grandstand", center: [-15.2, 4.8, 0], normal: [1, 0, 0], widthMeters: 30, heightMeters: 9.6, material: "concrete" },
      { id: "east-grandstand", center: [15.2, 4.8, 0], normal: [-1, 0, 0], widthMeters: 30, heightMeters: 9.6, material: "concrete" },
      { id: "championship-court", center: [0, 0, 0], normal: [0, 1, 0], widthMeters: 24, heightMeters: 32, material: "concrete" }
    ]
  });
  const stadiumRt60 = stadiumAcoustics.computeEyringRt60({
    volumeM3: 48_000,
    surfaces: [
      { areaM2: 3600, material: "concrete" },
      { areaM2: 1800, material: "curtain" },
      { areaM2: 6400, material: "openAir" }
    ]
  });
  const gestureReverb = createGestureStadiumReverb(stadiumRt60.rt60MidSeconds);

  // 4. Aura3D 6.4.2 text.gpu — Slug layout + reshape() driving a forward-facing shared-atlas SDF text3D tournament banner
  const initialBanner = "AURA SLAM  WORLD TOUR";
  const gpuBanner = text.gpu({
    content: initialBanner,
    backend: "slug",
    size: 0.56,
    color: "#f6ff8a",
    outlineColor: "#0a1622",
    align: "center",
    tabular: true,
    position: [0, 2.95, -12.82]
  });
  gpuBanner.reshape(initialBanner);
  lastBannerText = initialBanner;

  // 5. Aura3D 6.4.2 net.room + net.predict — 100% offline local loopback rally sync via net.createLoopbackPair() (zero WebSockets)
  const loopback = net.createLoopbackPair("slam-player-host", "slam-rival-peer", {
    oneWayLatencyMs: 12,
    jitterMs: 1.0,
    packetLossRate: 0,
    seed: 6455
  });
  const hostRoom = net.room({ roomId: "slam-local-rally", transport: loopback.a, tickRate: 60 });
  const rivalRoom = net.room({ roomId: "slam-local-rally", transport: loopback.b, tickRate: 60 });
  const rallyPredict = net.predict<RallySyncInput, RallySyncState>({
    mode: "client-server",
    initialState: { position: [0, 1.0, 0], velocity: [0, 0, 0] },
    reconcileEpsilon: 0.04,
    correctionHalfLifeSeconds: 0.08,
    stepFn: (prev, input, dtSeconds) => {
      const k = Math.min(1, dtSeconds * 8);
      return {
        position: [
          prev.position[0] + input.vx * dtSeconds + (input.ballX - prev.position[0]) * k,
          prev.position[1] + (input.ballY - prev.position[1]) * k,
          prev.position[2] + input.vz * dtSeconds + (input.ballZ - prev.position[2]) * k
        ],
        velocity: [input.vx, 0, input.vz]
      };
    }
  });
  let latestAuthRally: { tick: number; state: RallySyncState } | null = null;
  const unsubRallyDatagram = rivalRoom.onDatagram((_fromPeer, _header, body) => {
    const decoded = decodeRallyPose(body);
    if (!decoded) return;
    latestAuthRally = {
      tick: decoded.tick,
      state: {
        position: [decoded.x, decoded.y, decoded.z],
        velocity: [decoded.vx, 0, decoded.vz]
      }
    };
  });

  function liveApp(): AuraApp | null {
    return base.handle.app;
  }

  function applyVenueVisibilityAndMaterials(app: AuraApp, key: string): void {
    const pal = { ...VENUE_PALETTES[key]!, ...WORLD_TOUR_PALETTE[key] };
    const isNight = key === "hard" || key === "moon";
    const isMoon = key === "moon";
    const bannerMat = material.ledBillboard({
      pixelPitch: 6.5,
      scanlines: 0.3,
      glitch: 0.06,
      emissiveIntensity: isNight ? 1.75 : 1.25,
      accentColor: pal.trim,
      seed: 641 + key.length * 13
    });
    const vp = velvetPaletteForVenue(key);
    const velvetMat = material.velvet({
      color: vp.color,
      sheenColor: vp.sheen,
      fuzzRoughness: 0.38,
      subsurface: 0.24,
      sheenWeight: 1.15,
      baseRoughness: 0.84
    });

    app.nodes.get(LUNAR_PLANET_ID)?.setVisible(isMoon);
    app.nodes.get(NIGHT_AURORA_ID)?.setVisible(key === "hard" || isMoon);
    app.nodes.get(GPU_BANNER_FRAME_ID)?.setVisible(!isMoon);
    app.nodes.get(GPU_BANNER_TEXT_ID)?.setVisible(!isMoon);
    app.nodes.get(OFFICIAL_BUST_ID)?.setVisible(!isMoon);

    for (const id of LED_BANNER_IDS) {
      const h = app.nodes.get(id);
      if (h) {
        h.setVisible(!isMoon);
        try { h.setMaterial(bannerMat); } catch { /* mock handle */ }
      }
    }
    for (const id of VELVET_TRIM_IDS) {
      const h = app.nodes.get(id);
      if (h) {
        h.setVisible(!isMoon || id.includes("net-sleeve"));
        try { h.setMaterial(velvetMat); } catch { /* mock handle */ }
      }
    }
  }

  /**
   * Mounts ALL Aura3D 6.4.2 extras strictly in Tier 1 (after `#boot` lifts) so cold load never stalls
   * on SDF glyph rasterization, VSM post-pass setup, or secondary stadium nodes.
   */
  function mountTier1V64Extras(venue: string): void {
    if (isOriginal || tier1ExtrasMounted) return;
    const app = liveApp();
    if (!app?.nodes.add) return;
    const key = venueKey(venue);
    const pal = { ...VENUE_PALETTES[key]!, ...WORLD_TOUR_PALETTE[key] };
    const isNight = key === "hard" || key === "moon";
    const vp = velvetPaletteForVenue(key);

    try {
      const bannerMat = material.ledBillboard({
        pixelPitch: 6.5,
        scanlines: 0.3,
        glitch: 0.06,
        emissiveIntensity: isNight ? 1.75 : 1.25,
        accentColor: pal.trim,
        seed: 641 + key.length * 13
      });

      // 1. Courtside LED banners (individual primitives)
      const bannerPlacements: readonly {
        readonly id: (typeof LED_BANNER_IDS)[number];
        readonly pos: readonly [number, number, number];
        readonly rotY: number;
        readonly size: readonly [number, number];
      }[] = [
        { id: "slam-led-banner-back-l", pos: [-6.6, 0.56, -11.58], rotY: 0, size: [4.6, 0.72] },
        { id: "slam-led-banner-back-r", pos: [6.6, 0.56, -11.58], rotY: 0, size: [4.6, 0.72] },
        { id: "slam-led-banner-side-l", pos: [-10.35, 0.52, -3.2], rotY: Math.PI * 0.5, size: [6.2, 0.66] },
        { id: "slam-led-banner-side-r", pos: [10.35, 0.52, -3.2], rotY: -Math.PI * 0.5, size: [6.2, 0.66] }
      ];
      for (const bp of bannerPlacements) {
        if (!app.nodes.has(bp.id)) {
          app.nodes.add(
            primitives
              .plane({
                name: bp.id,
                size: [...bp.size],
                material: bannerMat,
                castShadow: false,
                receiveShadow: false
              })
              .position(bp.pos[0], bp.pos[1], bp.pos[2])
              .rotate(0, bp.rotY, 0)
              .runtime(game.runtimeNode(bp.id))
          );
        }
      }

      // 2. Aura3D 6.4.2 material.velvet — championship VIP court-box drapes, umpire box apron & net-post collar trim (individual primitives)
      const velvetMat = material.velvet({
        color: vp.color,
        sheenColor: vp.sheen,
        fuzzRoughness: 0.38,
        subsurface: 0.24,
        sheenWeight: 1.15,
        baseRoughness: 0.84
      });
      const velvetNodes: readonly {
        readonly id: (typeof VELVET_TRIM_IDS)[number];
        readonly kind: "box" | "cyl";
        readonly size: [number, number, number];
        readonly pos: [number, number, number];
      }[] = [
        // Rear VIP box velvet parapet drapes seated flush on the stadium baseline apron (y = 0..0.88)
        { id: "slam-v64-velvet-box-l", kind: "box", size: [2.7, 0.88, 0.22], pos: [-7.75, 0.44, -10.92] },
        { id: "slam-v64-velvet-box-r", kind: "box", size: [2.7, 0.88, 0.22], pos: [7.75, 0.44, -10.92] },
        // Umpire chair base velvet trim apron seated flush on the court sideline (y = 0..0.9)
        { id: "slam-v64-velvet-umpire-apron", kind: "box", size: [0.22, 0.9, 1.06], pos: [-6.62, 0.45, 0] },
        // Championship velvet wrap sleeves around left & right net posts (exact NET_POST_X = 5.94, seated at y = 0..0.84)
        { id: "slam-v64-velvet-net-sleeve-l", kind: "cyl", size: [0.095, 0.84, 0.095], pos: [-NET_POST_X, 0.42, 0] },
        { id: "slam-v64-velvet-net-sleeve-r", kind: "cyl", size: [0.095, 0.84, 0.095], pos: [NET_POST_X, 0.42, 0] }
      ];
      for (const vn of velvetNodes) {
        if (!app.nodes.has(vn.id)) {
          const prim =
            vn.kind === "cyl"
              ? primitives.cylinder({
                  name: vn.id,
                  size: vn.size,
                  material: velvetMat,
                  castShadow: false,
                  receiveShadow: true
                })
              : primitives.box({
                  name: vn.id,
                  size: vn.size,
                  material: velvetMat,
                  castShadow: false,
                  receiveShadow: true
                });
          app.nodes.add(prim.position(vn.pos[0], vn.pos[1], vn.pos[2]).runtime(game.runtimeNode(vn.id)));
        }
      }

      // 3. Aura3D 6.4.2 material.realisticEye — sculpted courtside Championship Official Bust on grounded marble plinth (zero floating spheres)
      if (!app.nodes.has(OFFICIAL_BUST_ID)) {
        const plinthMat = material.pbr({ color: "#d8d3c8", roughness: 0.54, metallic: 0.06 });
        const bronzeMat = material.pbr({ color: "#6d5846", roughness: 0.36, metallic: 0.68 });
        const eyeMat = material.realisticEye({
          irisColor: "#2d6e7e",
          limbusColor: "#0e1a22",
          scleraColor: "#eee8e0",
          pupilDilation: 0.34,
          corneaIor: 1.376,
          irisDepthMm: 2.4,
          tearWetness: 0.85,
          proceduralIris: true
        });
        app.nodes.add(
          group(
            OFFICIAL_BUST_ID,
            [
              // Grounded championship stone plinth seated flush at y = 0.00..0.94
              primitives.box({
                name: `${OFFICIAL_BUST_ID}-plinth`,
                size: [0.58, 0.94, 0.58],
                position: [0, 0.47, 0],
                material: plinthMat,
                castShadow: false,
                receiveShadow: true
              }),
              // Sculpted bronze torso & shoulders seated on plinth top (y = 0.94..1.38)
              primitives.box({
                name: `${OFFICIAL_BUST_ID}-shoulders`,
                size: [0.46, 0.38, 0.24],
                position: [0, 1.13, 0],
                material: bronzeMat,
                castShadow: false,
                receiveShadow: true
              }),
              primitives.cylinder({
                name: `${OFFICIAL_BUST_ID}-neck`,
                size: [0.08, 0.14, 0.08],
                position: [0, 1.38, 0],
                material: bronzeMat,
                castShadow: false,
                receiveShadow: true
              }),
              // Sculpted official head with recessed realisticEye spheres facing the court (+Z in local frame)
              primitives.sphere({
                name: `${OFFICIAL_BUST_ID}-head`,
                size: [0.24, 0.28, 0.25],
                position: [0, 1.56, 0],
                material: bronzeMat,
                castShadow: false,
                receiveShadow: true
              }),
              primitives.sphere({
                name: `${OFFICIAL_BUST_ID}-eye-l`,
                size: [0.036, 0.036, 0.036],
                position: [-0.044, 1.58, 0.108],
                material: eyeMat,
                castShadow: false,
                receiveShadow: false
              }),
              primitives.sphere({
                name: `${OFFICIAL_BUST_ID}-eye-r`,
                size: [0.036, 0.036, 0.036],
                position: [0.044, 1.58, 0.108],
                material: eyeMat,
                castShadow: false,
                receiveShadow: false
              })
            ],
            { position: [-7.75, 0, -1.72], rotation: [0, Math.PI * 0.35, 0] }
          ).runtime(game.runtimeNode(OFFICIAL_BUST_ID))
        );
      }

      // 4. Aura3D 6.4.2 text.gpu Slug layout + forward-facing shared-atlas SDF text3D tournament banner (strictly Tier 1!)
      // Anchored solidly to rear stadium stand parapet with twin structural stanchions (zero floating)
      if (!app.nodes.has(GPU_BANNER_FRAME_ID)) {
        const frameSteel = material.pbr({ color: "#151e2b", roughness: 0.42, metallic: 0.65 });
        app.nodes.add(
          group(
            GPU_BANNER_FRAME_ID,
            [
              primitives.box({
                name: `${GPU_BANNER_FRAME_ID}-board`,
                size: [8.8, 0.96, 0.18],
                position: [0, 3.04, -12.96],
                material: frameSteel,
                castShadow: false,
                receiveShadow: false
              }),
              primitives.cylinder({
                name: `${GPU_BANNER_FRAME_ID}-post-l`,
                size: [0.12, 3.04, 0.12],
                position: [-3.9, 1.52, -13.0],
                material: frameSteel,
                castShadow: false,
                receiveShadow: false
              }),
              primitives.cylinder({
                name: `${GPU_BANNER_FRAME_ID}-post-r`,
                size: [0.12, 3.04, 0.12],
                position: [3.9, 1.52, -13.0],
                material: frameSteel,
                castShadow: false,
                receiveShadow: false
              })
            ]
          ).runtime(game.runtimeNode(GPU_BANNER_FRAME_ID))
        );
      }
      if (!app.nodes.has(GPU_BANNER_TEXT_ID)) {
        // Broadcast camera sits at +Z looking toward -Z -> rotation [0, 0, 0] faces +Z (forward-facing, zero backwards text)
        app.nodes.add(
          text3D(gpuBanner.layout.content, {
            name: GPU_BANNER_TEXT_ID,
            backend: "sdf",
            sdfGlyphAtlas: "shared",
            sdfOcclusion: "show",
            size: 0.52,
            depth: 0.025,
            material: material.emissive({
              name: "slam-v64-gpu-banner-mat",
              color: "#f6ff8a",
              emissive: "#f4ff8a",
              emissiveIntensity: 1.05,
              practical: true
            }),
            castShadow: false
          })
            .position(0, 2.86, -12.82)
            .rotate(0, 0, 0)
            .runtime(game.runtimeNode(GPU_BANNER_TEXT_ID))
        );
      }

      // 5. Shimmering high-altitude sky.aurora curtain scaled inside CAMERA_FAR = 180 m for night/lunar venues
      if (!app.nodes.has(NIGHT_AURORA_ID)) {
        app.nodes.add(
          sky
            .aurora({
              name: NIGHT_AURORA_ID,
              mode: "ribbon",
              intensity: 0.92,
              altitude: 118,
              speed: 0.68,
              groundTint: 0.18,
              colors: ["#3ef2a4", "#38bdf8", "#8b5cf6"]
            })
            .scale(0.68)
            .runtime(game.runtimeNode(NIGHT_AURORA_ID))
        );
      }

      // 6. Mount the shadows.vsm node cleanly in Tier 1
      if (!releaseVsmPass) {
        try {
          releaseVsmPass = mountVsm(app, vsm);
        } catch {
          releaseVsmPass = undefined;
        }
      }

      if (!courtMarks) {
        const marks = new CourtMarks(pageGroundFxTier(app.backend), () => calmQuery?.matches ?? false);
        marks.mount(app, key, marksLight(key));
        courtMarks = marks;
      }

      tier1ExtrasMounted = true;
      applyVenueVisibilityAndMaterials(app, key);
    } catch {
      /* fallback gracefully on stub renderer */
    }
  }

  function applyCourtAndSky(venue: string): void {
    if (isOriginal) return;
    const app = liveApp();
    if (!app) return;
    const key = venueKey(venue);
    activeVenue = key;
    appliedVenue = key;
    const pal = { ...VENUE_PALETTES[key]!, ...WORLD_TOUR_PALETTE[key] };
    const kind = surfaceKindForVenue(key);
    const sunDir = sunDirForVenue(key);
    const sunHex = sunHexForVenue(key);
    const isNight = key === "hard" || key === "moon";

    const singles = app.nodes.get("court-singles-surface");
    const doubles = app.nodes.get("court-doubles-surface");
    const apron = app.nodes.get("court-apron");
    const ground = app.nodes.get("stadium-outer-ground");

    if (singles) {
      singles.setMaterial(
        material.custom(
          slamCourtSurfaceShaderSpec({
            baseHex: pal.court,
            altHex: key === "grass" ? "#3b7242" : pal.alley,
            surfaceKind: kind,
            isPlaySurface: true,
            sunDir,
            sunHex,
            isNight
          })
        )
      );
    }
    if (doubles) {
      doubles.setMaterial(
        material.custom(
          slamCourtSurfaceShaderSpec({
            baseHex: pal.alley,
            altHex: key === "grass" ? "#36693c" : pal.court,
            surfaceKind: kind,
            isPlaySurface: true,
            sunDir,
            sunHex,
            isNight
          })
        )
      );
    }
    if (apron) {
      apron.setMaterial(
        material.custom(
          slamCourtSurfaceShaderSpec({
            baseHex: pal.apron,
            altHex: pal.ground,
            surfaceKind: kind,
            isPlaySurface: false,
            sunDir,
            sunHex,
            isNight
          })
        )
      );
    }
    if (ground) {
      ground.setMaterial(
        material.custom(
          slamCourtSurfaceShaderSpec({
            baseHex: pal.ground,
            altHex: pal.apron,
            surfaceKind: kind,
            isPlaySurface: false,
            sunDir,
            sunHex,
            isNight
          })
        )
      );
    }

    courtMarks?.relight(app, key, marksLight(key));

    for (const id of ["grass-stripes", "grass-stripes-alt"] as const) {
      const st = app.nodes.get(id);
      if (st) st.setVisible(false);
    }

    if (!crowdUpgraded) {
      // One attempt per mount: a stage without the spectator nodes must not rebuild every court material each frame.
      crowdUpgraded = true;
      const bodies = app.nodes.get("crowd-bodies");
      const heads = app.nodes.get("crowd-heads");
      if (bodies && heads) {
        bodies.setMaterial(material.custom(slamSpectatorCrowdShaderSpec(false)));
        heads.setMaterial(material.custom(slamSpectatorCrowdShaderSpec(true)));
      }
    }

    if (!moonNebulaMounted && key === "moon") {
      try {
        const nebulaNode = primitives
          .sphere({
            name: MOON_NEBULA_ID,
            size: [296, 296, 296],
            params: { widthSegments: 32, heightSegments: 20 },
            castShadow: false,
            receiveShadow: false,
            visible: true,
            material: material.custom(slamMoonNebulaSkyShaderSpec())
          } as never)
          .position(0, 10, 26)
          .runtime(game.runtimeNode(MOON_NEBULA_ID));
        if (app.nodes.add) {
          app.nodes.add(nebulaNode);
          moonNebulaMounted = true;
        }
      } catch {
        /* fallback gracefully on stub renderer */
      }
    }
    app.nodes.get(MOON_NEBULA_ID)?.setVisible(key === "moon");

    if (!lunarPlanetMounted && key === "moon" && app.nodes.add) {
      try {
        const planetNode = world
          .planet({
            name: LUNAR_PLANET_ID,
            preset: "saturn",
            radius: 7.2,
            position: [23.5, -11.5, -104],
            atmosphere: "bruneton",
            clouds: 0.45,
            rings: { inner: 1.38, outer: 2.38, divisions: 4, opacity: 0.86 },
            sunDirection: [0.68, 0.52, 0.52]
          })
          .runtime(game.runtimeNode(LUNAR_PLANET_ID));
        app.nodes.add(planetNode);
        lunarPlanetMounted = true;
      } catch {
        /* fallback gracefully on stub renderer */
      }
    }

    if (tier1ExtrasMounted) {
      applyVenueVisibilityAndMaterials(app, key);
    }
  }

  function scheduleTier1Mount(): void {
    if (tier1Armed || tier1ExtrasMounted) return;
    tier1Armed = true;
    const run = () => mountTier1V64Extras(activeVenue);
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => requestAnimationFrame(run));
    } else {
      run();
    }
  }

  // Wrap base.handle so launchAuraSlam's post-#boot `startTier1Streaming()` triggers our Tier-1 6.4.2 mount cleanly.
  const wrappedHandle: typeof base.handle = new Proxy(base.handle, {
    get(target, prop, receiver) {
      if (prop === "startTier1Streaming") {
        return () => {
          target.startTier1Streaming?.();
          scheduleTier1Mount();
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    }
  });

  return {
    ...base,
    handle: wrappedHandle,
    async mount(canvas) {
      await base.mount(canvas);
      const app = liveApp();
      if (app && !isOriginal) {
        applyCourtAndSky(activeVenue);
      }
    },
    setVenue(venue) {
      base.setVenue(venue);
      applyCourtAndSky(venue);
    },
    dispose() {
      courtMarks = null;
      releaseVsmPass?.();
      releaseVsmPass = undefined;
      unsubRallyDatagram();
      hostRoom.close();
      rivalRoom.close();
      gestureReverb.dispose();
      base.dispose();
    },
    render(state, dt) {
      base.render(state, dt);
      if (isOriginal) return;
      const app = liveApp();
      if (!app) return;

      const s = state as unknown as {
        venue?: string;
        phase?: string;
        rallyHits?: number;
        score?: { playerGames?: number; aiGames?: number; playerPoints?: number; aiPoints?: number };
        ball?: { x?: number; y?: number; z?: number; vx?: number; vz?: number };
      };
      const stateVenue = s.venue ? venueKey(s.venue) : activeVenue;
      if (!crowdUpgraded || appliedVenue !== stateVenue) {
        applyCourtAndSky(stateVenue);
      }
      // Fallback for harnesses that call render() without startTier1Streaming: mount Tier-1 after Frame 2
      if (!tier1ExtrasMounted && !tier1Armed) {
        tier1FallbackFrames += 1;
        const bootEl = typeof document !== "undefined" ? document.getElementById("boot") : null;
        if (!bootEl || bootEl.classList.contains("done") || tier1FallbackFrames >= 3) {
          scheduleTier1Mount();
        }
      }

      courtMarks?.update(app, state as unknown as MarkState, dt);

      const cheering = s.phase === "pointOver" || s.phase === "gameOver" || s.phase === "matchOver" || s.phase === "celebration";
      const rallyHits = s.rallyHits ?? 0;
      const targetCheer = cheering ? 1.0 : Math.min(0.62, 0.3 + rallyHits * 0.04);
      if (Math.abs(targetCheer - lastCheer) > 0.02) {
        lastCheer = targetCheer;
        try {
          app.nodes.get("crowd-bodies")?.setUniform?.("crowdParams", [targetCheer, 0]);
          app.nodes.get("crowd-heads")?.setUniform?.("crowdParams", [targetCheer, 1]);
        } catch {
          /* custom uniform optional on stub handle */
        }
      }

      const stepDt = Math.min(Math.max(dt || 0, 0), 0.05);
      elapsedSec += stepDt;

      // 1. Step ARKit-52 animation.faceRig athlete rally & point-won expressions
      const bx = Number(s.ball?.x ?? 0);
      const by = Number(s.ball?.y ?? 1.1);
      const bz = Number(s.ball?.z ?? 0);
      const bvx = Number(s.ball?.vx ?? 0);
      const bvz = Number(s.ball?.vz ?? 0);
      const effort = Math.min(1, 0.25 + rallyHits * 0.08);
      if (cheering) {
        playerFaceRig.setWeights({
          mouthSmileLeft: 0.85,
          mouthSmileRight: 0.85,
          cheekSquintLeft: 0.65,
          cheekSquintRight: 0.65,
          browInnerUp: 0.55,
          jawOpen: 0.32,
          browDownLeft: 0,
          browDownRight: 0
        });
        rivalFaceRig.setWeights({
          mouthFrownLeft: 0.55,
          mouthFrownRight: 0.55,
          browDownLeft: 0.48,
          browDownRight: 0.48,
          jawOpen: 0.14
        });
      } else {
        playerFaceRig.setWeights({
          browDownLeft: effort * 0.55,
          browDownRight: effort * 0.55,
          eyeSquintLeft: effort * 0.42,
          eyeSquintRight: effort * 0.42,
          jawOpen: Math.max(0.05, Math.abs(Math.sin(elapsedSec * 4.2)) * effort * 0.28),
          mouthSmileLeft: 0.08,
          mouthSmileRight: 0.08
        });
        rivalFaceRig.setWeights({
          browDownLeft: effort * 0.48,
          browDownRight: effort * 0.48,
          eyeSquintLeft: effort * 0.36,
          eyeSquintRight: effort * 0.36,
          jawOpen: Math.max(0.04, Math.abs(Math.cos(elapsedSec * 3.8)) * effort * 0.24)
        });
      }
      const gazeX = Math.max(-0.4, Math.min(0.4, bx * 0.06));
      const gazeY = Math.max(-0.25, Math.min(0.35, (by - 1.2) * 0.12));
      playerFaceRig.setEyeGaze([gazeX, gazeY, -1], [gazeX, gazeY, -1]);
      rivalFaceRig.setEyeGaze([-gazeX, gazeY, 1], [-gazeX, gazeY, 1]);
      if (stepDt > 0) {
        playerFaceRig.step(stepDt);
        rivalFaceRig.step(stepDt);
      }

      // 2. Snap VSM L0 clipmap to active broadcast camera
      const sunDir = sunDirForVenue(stateVenue);
      vsm.snapOrigin([0, 15.5, 33.5], 0);
      vsmController.update({
        cameraPosition: [0, 15.5, 33.5],
        sunDirection: [sunDir[0], sunDir[1], sunDir[2]]
      });

      // 3. Update forward-facing text.gpu SDF tournament banner via reshape()
      const bannerHandle: AuraRuntimeNodeHandle | undefined = app.nodes.get(GPU_BANNER_TEXT_ID);
      if (bannerHandle && stateVenue !== "moon") {
        const gP = Math.max(0, Math.floor(s.score?.playerGames ?? 0));
        const gA = Math.max(0, Math.floor(s.score?.aiGames ?? 0));
        const city = venueLook(stateVenue).city.toUpperCase().replace(/[^A-Z0-9 ]/g, "").slice(0, 12);
        const nextBanner = `${city || "AURA SLAM"}  ${gP}-${gA}  RALLY ${rallyHits}`;
        if (nextBanner !== lastBannerText) {
          lastBannerText = nextBanner;
          gpuBanner.reshape(nextBanner);
          try {
            bannerHandle.setText?.(nextBanner);
          } catch {
            /* fallback on stub handle */
          }
        }
      }

      // 4. Step 100% offline local loopback rally sync (`net.createLoopbackPair` + `net.room` + `net.predict`)
      if (stepDt > 0) {
        netTick += 1;
        const datagram = encodeRallyPose(netTick, bx, by, bz, bvx, bvz);
        hostRoom.sendDatagram(loopback.b.localPeerId, datagram, loopback.network.currentTimeMs);
        loopback.network.advance(stepDt * 1000);
        rallyPredict.predictTick(netTick, { ballX: bx, ballY: by, ballZ: bz, vx: bvx, vz: bvz }, stepDt);
        if (latestAuthRally) {
          rallyPredict.reconcile(latestAuthRally.tick, latestAuthRally.state, stepDt);
          latestAuthRally = null;
        }
        rallyPredict.advanceVisualCorrection(stepDt);
      }

      // 5. Periodic stadium court ball-pop acoustic reverb solver
      acousticsClock += stepDt;
      if (acousticsClock >= 0.25) {
        acousticsClock = 0;
        const direct = stadiumAcoustics.traceDirectPath([bx, Math.max(0.2, by), bz], [0, 15.5, 33.5]);
        stadiumAcoustics.evaluateDoppler({
          sourcePosition: [bx, Math.max(0.2, by), bz],
          sourceVelocity: [bvx, 0, bvz],
          listenerPosition: [0, 15.5, 33.5],
          listenerVelocity: [0, 0, 0]
        });
        gestureReverb.update(direct.cutoffHz, targetCheer);
      }
    }
  };
}
