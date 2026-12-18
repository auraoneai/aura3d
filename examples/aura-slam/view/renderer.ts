import { createAuraApp, material, type AuraApp, type AuraRuntimeNodeHandle, type AuraSceneNode } from "@aura3d/engine";
import { installSafetyNet, type SafetyNet, type SafetySettings } from "@aura3d/debug";
import type { AthletePose, SceneRenderer } from "../contract/modules";
import type { ActorState, BallState, MatchState } from "../contract/sim";
import type { Vec3 } from "../contract/units";
import { venueHdriAssets } from "./assets";
import { createBallSpin, resolveBallHandles, updateBall, type BallHandles } from "./ball";
import { CORNER_PANEL_TRIM_IDS, createDrawnBallTracker } from "./courtSolids";
import { slamQaCrops, type QaCrop } from "./qaCrops";
import { createBroadcastDirector, createLetterbox, introParam, type BroadcastDirector, type DirectorFrame, type Letterbox } from "./intro";
import { BROADCAST_DOF, CAMERA_FAR, broadcastDofFor, CAMERA_NEAR, CUT_DOF_FSTOP, acePunchOffset, nextPunchT, cameraFovForAspect, cameraRigFor, dampPan, panGoal, panLimitFor, panPose, projectWorldPoint, type CameraPose } from "./camera";
import { COURT_X, COURT_Y, COURT_Z, HIDDEN_SCALE, SERVICE_Z, SINGLES_X, SPECTATOR_COUNT, clamp } from "./constants";
import { POST_EFFECT, QUALITY_REBUILD } from "./lighting";
import { resolveAppearance } from "./appearance";
import { createPoseRig } from "./poseRig";
import type { RigNodeResolver } from "./athleteRig";
import type { AthleteRigPort } from "./rigPort";
import { cachedMediaQuery } from "../ui/dom";
import { createParticleUpdater } from "./particles";
import { GANTRY_POSITION, STATIC_RUNTIME_IDS, buildTennisScene } from "./scene";
import { createSpectatorUpdater } from "./spectators";
import { VENUE_PALETTES, isMoonVenue, venueKey } from "./venues";
import { lookMode, venueLook } from "./look";
import { applyVenueRuntime, optionalNode, venueRuntimePlan, type VenueRuntimeApp, type VenueRuntimePlan } from "./venueRuntime";
import { createSlamVfx, registerSlamVfx, type SlamVfxController } from "./vfx";
import { CROWD_SEAT_COUNT, createWorldTourCrowd, type WorldTourCrowd } from "./crowd";
import { GRASS_STRIPE_NODE_IDS, isRigOrganicPart, racketStringsMaterial, rigMaterialRole, surfaceMaterial, upgradeRigMaterial, upgradeRigOrganicMaterial, type RigMaterialRole } from "./surfaces";
import { BOARD_IDS, createBoardsController, standLineText, type BoardsController } from "./boards";
import { createNetCordMotion, NET_MESH_ID, NET_TAPE_ID } from "./net";
import { createImpactRig, warmPrograms } from "@aura3d/engine/game";
import { IDOL_GANTRY_Y, idolEnabled } from "./idolVenue";
import { createUmpireIdol, UMPIRE_CHAIR_X, UMPIRE_IDOL_ID } from "./idolUmpire";
import { createTvCameraPans, TV_CAMERAS } from "./idolVenueMotion";

/** TT-M2: forwards every write to the real handle, upgrading the materials the rig sets (kit fabric, racket clearcoat, matte-satin skin/shoes). */
function materialUpgradeHandle(real: AuraRuntimeNodeHandle, role: RigMaterialRole, nodeId: string): AuraRuntimeNodeHandle {
  const wrapped = new Map<PropertyKey, unknown>();
  const self: AuraRuntimeNodeHandle = new Proxy(real, {
    get(target, prop) {
      const cached = wrapped.get(prop);
      if (cached !== undefined) return cached;
      const value = Reflect.get(target, prop) as unknown;
      if (typeof value !== "function") return value;
      const fn = prop === "setMaterial"
        ? (spec: unknown) => {
            const upgraded = role
              ? upgradeRigMaterial(role, spec as never)
              : upgradeRigOrganicMaterial(nodeId, spec as never);
            target.setMaterial(upgraded as never);
            return self;
          }
        : (...args: unknown[]) => { const out = (value as (...a: unknown[]) => unknown).apply(target, args); return out === target ? self : out; };
      wrapped.set(prop, fn);
      return fn;
    }
  });
  return self;
}

/** Rig parts the World Tour look removes from the frame (TT-L2: contact shadows and the key's shadow replace the discs). */
export const SHADOW_DISC_IDS = ["player-shadow", "rival-shadow"] as const;

/** A handle that ignores every write: the rig keeps driving its disc, which stays hidden (rig code and parity unchanged). */
function inertHandle(real: AuraRuntimeNodeHandle): AuraRuntimeNodeHandle {
  const inert: Record<string, unknown> = {};
  const noop = (): unknown => self;
  const self = new Proxy(inert, {
    get(_target, prop) {
      if (prop === "visible") return false;
      if (prop === "id") return real.id;
      const value = (real as unknown as Record<string | symbol, unknown>)[prop];
      return typeof value === "function" ? noop : value;
    }
  });
  return self as unknown as AuraRuntimeNodeHandle;
}

/** Active post tier for the venue plan (volumetric fog at High+ only); "high" when the build reports none. */
function activeTier(app: AuraApp): string {
  try {
    const tier = (app.diagnostics() as { post?: { tier?: string } }).post?.tier;
    return typeof tier === "string" ? tier : "high";
  } catch {
    return "high";
  }
}

/** Serve cue the HUD publishes (the renderer only needs the fault flash). */
export interface ServeCue { visible?: boolean; kind?: string }

export interface SceneRendererOptions {
  /** Pose provider (M-POSE `AthletePose`). */
  pose: AthletePose;
  /** Rig implementation; defaults to the M-POSE rig (pixel-identical to the live adapter's rig). */
  rig?: AthleteRigPort<unknown>;
  /** Predicted landing for the beginner landing ring (PhysicsKit.landing). */
  landing?: (ball: BallState) => { x: number; y: number } | null | undefined;
  /** Safety net settings; on by default so `?diag=1` and the black-frame self-heal work. */
  safety?: boolean | SafetySettings;
  /** Debug: wrap every runtime node handle (used by the harness to trace non-finite transforms). */
  wrapHandle?: (id: string, handle: AuraRuntimeNodeHandle) => AuraRuntimeNodeHandle;
  /** Page search string for the safety switches (defaults to `location.search`). */
  search?: string;
  /** A1: boot progress (0..1) reported as the mount advances; drives the splash loading bar. */
  onBootProgress?: (fraction: number, label?: string) => void;
  /** A3/A10 lab flags (`?backend=`, `?gamut=p3`), default off: extra `createAuraApp` options merged over the defaults. */
  appOptions?: { renderer?: { backend: "auto" | "webgpu"; allowFallback: true }; output?: { outputColorSpace: "display-p3" }; worker?: { fallback: "main-thread"; createWorker: () => Worker } };
  /** Reduced-motion probe for the hit shake (defaults to a cached `prefers-reduced-motion` media query). */
  reducedMotion?: () => boolean;
  /** Optional extra Tier-1 nodes (e.g. secondary athlete kit variants) streamed after Frame 1 lifts `#boot`. */
  extraTier1Nodes?: readonly AuraSceneNode[];
}

/** Camera shake per unit of sim `screenShake` (the sim sets 0.15 on a serve fault and 0.07 on a player hit). */
export const SHAKE_TRAUMA_PER_UNIT = 2.4;

export interface SceneRendererHandle extends SceneRenderer {
  readonly app: AuraApp | null;
  isReady(): boolean;
  framesRendered(): number;
  render(state: Readonly<MatchState>, dt?: number, serveCue?: ServeCue): void;
  debug(): Record<string, unknown>;
  safety(): SafetyNet | null;
  /** Starts progressive background streaming of Tier-1 venue set pieces, boards, alt variants & HDRI right after `#boot` lifts. */
  startTier1Streaming?(): void;
}

type LooseState = MatchState & { serveSide?: string; outFeedback: (Record<string, unknown> & { remaining?: number }) | null };

/** Mount the Aura Slam court on a canvas. Rendering is presentation only: it never mutates the sim state. */
export function createSceneRenderer(options: SceneRendererOptions): SceneRendererHandle {
  const rig = options.rig ?? (createPoseRig({ resolveAppearance }) as AthleteRigPort<unknown>);
  let app: AuraApp | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let net: SafetyNet | null = null;
  let ready = false;
  let rigs: { player: unknown; rival: unknown } | null = null;
  let ball: BallHandles | null = null;
  const h: Record<string, AuraRuntimeNodeHandle> = {};
  let grassStripes: AuraRuntimeNodeHandle[] = [];
  let spectators: AuraRuntimeNodeHandle | null = null;
  let particles: AuraRuntimeNodeHandle | null = null;
  const spectatorUpdater = createSpectatorUpdater();
  const particleUpdater = createParticleUpdater();
  const reducedMotionQuery = options.reducedMotion ? null : cachedMediaQuery("(prefers-reduced-motion: reduce)");
  const reducedMotion = options.reducedMotion ?? (() => reducedMotionQuery!.matches());
  let audienceVisible = true;
  // TT-C1: the broadcast camera (v2 in the World Tour look; `?cam=classic` / `?look=original` keep the 4.6.1 camera) and its
  // damped sideways pan (eye and aim move together, at most CAMERA_PAN_LIMIT; none under reduced motion).
  const cameraRig = cameraRigFor(options.search ?? (typeof location !== "undefined" ? location.search : ""));
  let cameraFov = cameraRig.fovDeg;
  let pan = 0;
  let posedPan = 0;
  let cameraPose: CameraPose = panPose(cameraRig, 0);
  // TT-V2 + WP-01: seconds since the last ace's lens punch + real-time `createImpactRig` hit-stop & FOV punch on heavy strikes.
  let punchT = Number.POSITIVE_INFINITY;
  let punchSent = 0;
  let acesPunched = 0;
  const impactRig = createImpactRig({ reducedMotion: false });
  let impactFovDelta = 0;
  let impactFovSent = 0;
  let lastImpactWallMs = Number.NaN;
  let lastImpactHits = 0;
  let lastImpactServeSeq = -1;
  let lastShake = 0;
  let particlesDrawn = 0;
  let resizeObserver: ResizeObserver | null = null;

  let viewportWidth = 1280;
  let viewportHeight = 800;
  let pixelRatio = 1;
  let currentVenueKey = "";
  let lastLandingTier: "" | "lob" | "drop" | "sweet" = "";
  let lastFaultActive = false;
  let lastBallWorld: Vec3 = [0, 0.8, 6.4];
  // owner pass-through audit: the drawn ball stops at the stands, chair and benches the sim lets a dead ball roll through
  const drawnBalls = createDrawnBallTracker();
  let cornerTrims: AuraRuntimeNodeHandle[] = [];
  let lastPlayerPose: ReturnType<AthletePose["pose"]> | null = null;
  let frames = 0;
  // GU47 WP-11: the World Tour look (default) or today's look (`?look=original`). The boot venue comes from `?venue=` so the
  // authored scene already carries its HDRI, fog, key and grade (only the active HDRI is fetched).
  const pageSearch = options.search ?? (typeof location !== "undefined" ? location.search : "");
  const look = lookMode(pageSearch);
  const worldTour = look === "world-tour";
  /** Idol wow pass: GLB set pieces and umpire in the World Tour look (`?idol=0` keeps the procedural ones). */
  const idol = worldTour && idolEnabled(pageSearch);
  let umpireIdol: ReturnType<typeof createUmpireIdol> | null = null;
  let tvPans: ReturnType<typeof createTvCameraPans> | null = null;
  let warmResult: Awaited<ReturnType<typeof warmPrograms>> | null = null;
  const ballSpin = createBallSpin();
  const bootVenue = venueKey(new URLSearchParams(pageSearch).get("venue"));
  let venuePlan: VenueRuntimePlan | null = null;
  let venueChanges = 0;
  let vfx: SlamVfxController | null = null;
  let netCord: ReturnType<typeof createNetCordMotion> | null = null;
  // TT-AN1: the World Tour crowd (heads follow the ball); `?look=original` keeps the 24 capsule spectators.
  const crowd: WorldTourCrowd | null = worldTour ? createWorldTourCrowd() : null;
  let spectatorHeads: AuraRuntimeNodeHandle | null = null;
  let crowdDraws = 0;
  // TT-H2 / TT-A2: the stand's live venue + score line and the LED ribbon pulse on aces.
  let boards: BoardsController | null = null;
  let standText: AuraRuntimeNodeHandle | null = null;
  let acesSeen = 0;
  // TT-C2: the director's cut-aways (match intro, changeover) with letterbox bars; `?intro=0` off, `?intro=1` at boot.
  const introMode = introParam(pageSearch);
  const director: BroadcastDirector | null = worldTour && introMode !== "off" ? createBroadcastDirector() : null;
  let cutFrame: DirectorFrame | null = null;
  let letterbox: Letterbox | null = null;
  let removeSkipListeners: (() => void) | null = null;
  let tier1Starter: (() => void) | null = null;
  /** The crowd kit's update target: the app's node store (`nodes.get`, else a guarded `nodes.require` on test doubles). */
  const crowdTarget = { nodes: { get: (id: string) => (app ? optionalNode(app as unknown as VenueRuntimeApp, id) : undefined) } };

  function applyVenue(venue: string): void {
    const key = venueKey(venue);
    if (currentVenueKey === key) return;
    const first = currentVenueKey === "";
    currentVenueKey = key;
    if (worldTour && app) {
      venuePlan = applyVenueRuntime(app as unknown as VenueRuntimeApp, venueRuntimePlan(venueLook(key), activeTier(app)), { initial: first && key === bootVenue });
      if (!first) venueChanges += 1;
      vfx?.clearMarks();
    }
    const pal = VENUE_PALETTES[key]!;
    if (worldTour) {
      // TT-M1: the venue's surface family (acrylic clearcoat, turf sheen, clay 0.95, regolith) in the palette colours.
      h.ground!.setMaterial(surfaceMaterial(key, "ground"));
      h.apron!.setMaterial(surfaceMaterial(key, "apron"));
      h.doubles!.setMaterial(surfaceMaterial(key, "alley"));
      h.singles!.setMaterial(surfaceMaterial(key, "court"));
    } else {
      h.ground!.setMaterial(material.pbr({ color: pal.ground, roughness: 0.94 }));
      h.apron!.setMaterial(material.pbr({ color: pal.apron, roughness: 0.88 }));
      h.doubles!.setMaterial(material.pbr({ color: pal.alley, roughness: 0.82 }));
      h.singles!.setMaterial(material.pbr({ color: pal.court, roughness: 0.78 }));
    }
    const isGrass = key === "grass";
    for (const stripe of grassStripes) stripe.setScale(isGrass ? [1, 1, 1] : HIDDEN_SCALE).setVisible(isGrass);
    // C7: the rest of the venue palette, and no crowd or grandstand on the Moon in `?look=original`. GU47 phase 3: the blind
    // panel found the World Tour Moon barren (no stands or crowd, an empty grey plain), so the World Tour seats a lunar crowd.
    h.backdrop?.setMaterial(material.pbr({ color: pal.background, roughness: 1, unlit: true }));
    h.bleachers?.setMaterial(material.pbr({ color: pal.seat, roughness: 0.85 }));
    h.sponsorTrim?.setMaterial(material.pbr({ color: pal.trim, roughness: 0.55 }));
    for (const trim of cornerTrims) trim.setMaterial(material.pbr({ color: pal.trim, roughness: 0.55 }));
    audienceVisible = worldTour || !isMoonVenue(key);
    // GU47 phase 3: the scoreboard gantry read as a tower floating in the black lunar sky; the Moon hides it (Earth stays clear).
    // setVisible alone left the loaded GLB drawing (round-2 capture), so the Moon also drops it 60 m below the plain.
    const gantryShown = !(worldTour && isMoonVenue(key));
    h.gantry?.setVisible(gantryShown).setPosition(GANTRY_POSITION[0], gantryShown ? (idol ? IDOL_GANTRY_Y : GANTRY_POSITION[1]) : -60, GANTRY_POSITION[2]);
    spectators?.setVisible(audienceVisible);
    spectatorHeads?.setVisible(audienceVisible);
    standText?.setVisible(audienceVisible);
    // Phase 2: the World Tour's lower broadcast eye frames the rear seats GLB (fitted to 24 m, each seat reads about 5 m tall)
    // as giant chairs floating over the far stand, so it shows only in `?look=original`, whose top-down eye never frames it.
    h.grandstand?.setVisible(audienceVisible && !worldTour);
    h.bleachers?.setVisible(audienceVisible);
  }

  const isCoarsePointer = (): boolean =>
    typeof window !== "undefined" && Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
  const effectivePixelRatio = (requested?: number): number => {
    const cap = isCoarsePointer() ? 1.35 : 2;
    const raw = requested ?? ((typeof window !== "undefined" ? window.devicePixelRatio : 1) || 1);
    return Math.min(cap, Math.max(1, raw));
  };

  /** Backing store = CSS box x device pixel ratio (capped at 1.35 on coarse mobile, 2 on desktop), never below the engine minimum. */
  function syncBacking(): void {
    if (!canvas) return;
    const w = Number(canvas.clientWidth) || 0, h = Number(canvas.clientHeight) || 0;
    if (w < 1 || h < 1) return;
    const ratio = effectivePixelRatio();
    pixelRatio = ratio;
    const bw = Math.max(320, Math.round(w * ratio)), bh = Math.max(220, Math.round(h * ratio));
    if (canvas.width !== bw) canvas.width = bw;
    if (canvas.height !== bh) canvas.height = bh;
    viewportWidth = w; viewportHeight = h;
    if (ready) applyCameraFov();
  }

  /** The FOV the frame uses: the aspect-aware rig FOV, narrowed while an ace or sweet-spot impact punch runs. */
  function drawnFov(): number {
    // A cut keeps the aspect compensation of the rig (portrait canvases widen it by the same ratio).
    if (cutFrame) return Math.min(90, cutFrame.fov * (cameraFov / cameraRig.fovDeg));
    return cameraFov - acePunchOffset(punchT) - (reducedMotion() ? 0 : impactFovDelta);
  }

  /** TT-C2: ends a running cut now and hands the frame back to the broadcast camera (key, pointer or touch). */
  function skipCut(): void {
    if (!director?.active && !cutFrame) return;
    director?.skip();
    cutFrame = null;
    letterbox?.show(false);
    pushCameraPose();
    syncCutDof();
  }

  let lastDirectorMs = Number.NaN;
  /** TT-C2: advances the director; the pose is re-sent every frame of a cut and once when it ends. */
  function stepDirector(state: Readonly<MatchState>, dt: number | undefined): void {
    if (!director) return;
    const was = cutFrame;
    const nowMs = typeof performance !== "undefined" ? performance.now() : Number.NaN;
    const wallSeconds = Number.isFinite(lastDirectorMs) && Number.isFinite(nowMs) ? (nowMs - lastDirectorMs) / 1000 : undefined;
    lastDirectorMs = nowMs;
    cutFrame = director.step(state as never, Number.isFinite(dt) ? dt! : 1 / 60, reducedMotion(), wallSeconds);
    letterbox?.show(cutFrame !== null);
    if (cutFrame || was) pushCameraPose();
    syncCutDof();
  }

  /** TT-P2: cut-aways focus at CUT_DOF_FSTOP on the shot's target; the broadcast DOF returns when the cut ends. */
  let dofShot: string | null = null;
  function syncCutDof(): void {
    const shot = cutFrame?.shot ?? null;
    if (shot === dofShot) return;
    dofShot = shot;
    const post = (app as unknown as VenueRuntimeApp | null)?.post;
    const patch = cutFrame
      ? { focusDistance: Math.hypot(cutFrame.pose.target[0] - cutFrame.pose.eye[0], cutFrame.pose.target[1] - cutFrame.pose.eye[1], cutFrame.pose.target[2] - cutFrame.pose.eye[2]), fStop: CUT_DOF_FSTOP, focalLength: BROADCAST_DOF.focalLength }
      : broadcastDofFor(cameraRig);
    try { post?.setEffect?.(POST_EFFECT.depthOfField, patch); } catch { /* post surface optional */ }
  }

  /** TT-V2: starts a punch on a new ace (World Tour only, never under reduced motion) and advances a running one. */
  function stepAcePunch(aces: number, dt: number | undefined): void {
    punchT = nextPunchT(punchT, aces, acesPunched, dt, worldTour, reducedMotion());
    acesPunched = aces;
    const offset = acePunchOffset(punchT);
    if (Math.abs(offset - punchSent) > 1e-4) { punchSent = offset; pushCameraPose(); }
  }

  let lastCrops: QaCrop[] = [];
  /** GU47 (E-I crop contract): projects the probe boxes through the live pose and publishes them. */
  function publishQaCrops(state: Readonly<MatchState>): void {
    const fov = drawnFov();
    lastCrops = slamQaCrops({
      width: viewportWidth, height: viewportHeight,
      project: (x, y, z) => projectWorldPoint(viewportWidth, viewportHeight, x, y, z, fov, cameraPose),
      player: { x: Number(state.player?.x ?? 0), y: Number(state.player?.y ?? 0) },
      rival: { x: Number(state.ai?.x ?? 0), y: Number(state.ai?.y ?? 0) },
      ball: lastBallWorld
    });
    const host = globalThis as { __AURA_QA__?: Record<string, unknown> };
    if (typeof window !== "undefined") host.__AURA_QA__ = { ...(host.__AURA_QA__ ?? {}), crops: lastCrops };
  }

  /** Pushes the live pose (rig + pan) and FOV to the camera controller. */
  function pushCameraPose(): void {
    cameraPose = cutFrame ? cutFrame.pose : panPose(cameraRig, pan);
    posedPan = pan;
    try {
      app?.camera?.setPose({ position: [...cameraPose.eye], target: [...cameraPose.target], fov: drawnFov() }, { cut: true });
    } catch { /* camera controller is optional */ }
  }

  /** C2: aspect-aware FOV, pushed to the live camera whenever the canvas aspect changes. */
  function applyCameraFov(): void {
    const fov = cameraFovForAspect(viewportWidth / Math.max(1, viewportHeight), cameraRig);
    if (Math.abs(fov - cameraFov) < 1e-6) return;
    cameraFov = fov;
    pushCameraPose();
  }

  /** TT-C1: the damped pan toward play; the pose is re-sent only when it moved by more than a millimetre. */
  function stepCameraPan(ballX: number, dt: number | undefined): void {
    if (cameraRig.id !== "v2") return;
    pan = dampPan(pan, panGoal(ballX, panLimitFor(viewportWidth / Math.max(1, viewportHeight), cameraRig)), Number.isFinite(dt) ? dt! : 1 / 60, reducedMotion());
    if (Math.abs(pan - posedPan) > 1e-3) pushCameraPose();
  }

  const self: SceneRendererHandle = {
    get app() {
      return app;
    },
    isReady: () => ready,
    framesRendered: () => frames,
    safety: () => net,
    startTier1Streaming: () => { tier1Starter?.(); },

    async mount(target: HTMLCanvasElement): Promise<void> {
      canvas = target;
      const progress = (fraction: number, label?: string): void => { try { options.onBootProgress?.(fraction, label); } catch { /* cosmetic */ } };
      progress(0.1, "scene");
      const rawGamut = new URLSearchParams(pageSearch).get("gamut")?.trim().toLowerCase();
      // Only opt into Display-P3 when explicitly requested via `?gamut=p3`: WebGPU post/RGBA8 presentation
      // contracts require sRGB output encoding unless a dedicated P3 float target is configured.
      const prefersP3 = rawGamut === "p3";
      const tier1Batches: AuraSceneNode[][] = [];
      app = createAuraApp(target, {
        scene: buildTennisScene(rig, { venue: bootVenue, look, camera: cameraRig, idol, ...(idol ? { deferTier1Out: tier1Batches } : {}), ...(crowd ? { crowd } : {}) }),
        // C11: a governed tier ("auto") instead of the old string, which resolveMountQuality ignored; coarse-pointer devices get "medium".
        renderer: { quality: { tier: "auto" }, ...(options.appOptions?.renderer ?? {}) },
        output: {
          toneMapping: "agx",
          dither: true,
          ...(prefersP3 ? { outputColorSpace: "display-p3" as const } : {}),
          ...(options.appOptions?.output ?? {})
        },
        ...(options.appOptions?.worker ? { worker: options.appOptions.worker } : {}),
        qualityRebuild: QUALITY_REBUILD,
        // C2: the page sizes the canvas (portrait phones put it between the score band and the control band). The engine's own
        // resize fits the canvas to its parent, which ignored that layout: on a 390 x 844 phone the canvas stayed 844 px tall,
        // pushed 196 px down, so its bottom (the near athlete) was below the screen. The renderer owns the backing size instead.
        resize: false
      });
      progress(0.3, "renderer");
      const mounted = app;
      const checkMounted = (): void => {
        if (mounted !== app || mounted.renderTermination?.()?.state === "disposed") {
          throw new DOMException("Top Tennis closed during startup", "AbortError");
        }
      };
      await app.ready();
      checkMounted();
      progress(0.65, "stadium");
      const req = (id: string): AuraRuntimeNodeHandle => (options.wrapHandle ? options.wrapHandle(id, app!.nodes.require(id)) : app!.nodes.require(id));
      // TT-L2: in the World Tour look the athletes' cylinder shadow discs leave the frame (hidden once; the rig writes to an inert
      // handle), so the PCSS key shadow and the contact-shadow pass ground the athletes instead. TT-M2: kit and racket parts
      // get their fabric / clearcoat materials where the rig sets them. The rig code (and its parity) is unchanged.
      const rigReq = worldTour
        ? (id: string): AuraRuntimeNodeHandle => {
            const handle = req(id);
            if ((SHADOW_DISC_IDS as readonly string[]).includes(id)) {
              handle.setScale(HIDDEN_SCALE).setVisible(false);
              return inertHandle(handle);
            }
            const role = rigMaterialRole(id);
            if (role === "strings") handle.setMaterial(racketStringsMaterial());
            return role || isRigOrganicPart(id) ? materialUpgradeHandle(handle, role, id) : handle;
          }
        : req;
      const resolver = options.wrapHandle || worldTour ? ({ nodes: { require: rigReq } } satisfies RigNodeResolver) : app;
      rigs = { player: rig.resolve(resolver, "player"), rival: rig.resolve(resolver, "rival") };
      ball = resolveBallHandles(req, { trail: !worldTour, marks: !worldTour });
      h.ground = req("stadium-outer-ground");
      h.apron = req("court-apron");
      h.doubles = req("court-doubles-surface");
      h.singles = req("court-singles-surface");
      h.serviceBox = req("service-box-highlight");
      h.aimRing = req("serve-aim-ring");
      h.tossRing = req("serve-toss-ring");
      h.landingRing = req("landing-indicator-ring");
      h.umpireHead = req("umpire-head");
      h.faultLeft = req("net-fault-left");
      h.faultRight = req("net-fault-right");
      grassStripes = worldTour ? GRASS_STRIPE_NODE_IDS.map((id) => req(id)) : Array.from({ length: 8 }, (_, i) => req(`grass-stripe-${i}`));
      spectators = req(crowd ? crowd.bodies.nodeIds[0]! : "spectators");
      if (crowd) spectatorHeads = req(crowd.heads.nodeIds[0]!);
      particles = req("hit-particles");
      particles.setVisible(false);
      // TT-E1: the backdrop wall exists in `?look=original` only (the venue HDRI shows there in the World Tour look).
      const backdrop = worldTour ? undefined : req("stadium-backdrop");
      if (backdrop) h.backdrop = backdrop;
      h.bleachers = req(STATIC_RUNTIME_IDS.bleachers);
      h.sponsorTrim = req(STATIC_RUNTIME_IDS.sponsorTrim);
      cornerTrims = CORNER_PANEL_TRIM_IDS.flatMap((id) => { try { return [req(id)]; } catch { return []; } });
      h.grandstand = req("stadium-grandstand-rear");
      try { h.gantry = req("stadium-scoreboard-gantry"); } catch { /* optional / deferred Tier-1 */ }
      if (idol) {
        try { umpireIdol = createUmpireIdol(req(UMPIRE_IDOL_ID)); } catch { /* deferred Tier-1 */ }
        // the courtside TV cameras exist off the Moon only (the bowl is not mounted there)
        tvPans = createTvCameraPans(TV_CAMERAS.map((c) => { try { return req(c.id); } catch { return undefined; } }));
      }
      try { app.camera?.shake.configure({ maxOffset: 0.18, maxAngleDeg: 0.35, frequency: 18, decayPerSecond: 2.6 }); } catch { /* optional */ }
      net = installSafetyNet({
        safety: options.safety ?? true,
        canvas: target,
        app: app as unknown as Parameters<typeof installSafetyNet>[0]["app"],
        ...(options.search !== undefined ? { search: options.search } : {})
      });
      ready = true;
      progress(0.8, "athletes");
      if (worldTour) {
        netCord = createNetCordMotion(req(NET_MESH_ID), req(NET_TAPE_ID));
        // GU47 TT-V1 / TT-V2 + 5.7.2: registered bounce bursts, live flipbook atlases, decal marks, and ball trail ribbon.
        const effects = (app as { effects?: Parameters<typeof createSlamVfx>[0] & Parameters<typeof registerSlamVfx>[0] }).effects;
        registerSlamVfx(effects);
        const bounceFlipbook = optionalNode(app as unknown as VenueRuntimeApp, "slam-bounce-flipbook") ?? null;
        const sparkFlipbook = optionalNode(app as unknown as VenueRuntimeApp, "slam-spark-flipbook") ?? null;
        vfx = createSlamVfx(effects, { reducedMotion, bounceFlipbook, sparkFlipbook });
        vfx.startTrail("tennis-ball");
        standText = optionalNode(app as unknown as VenueRuntimeApp, BOARD_IDS.stand) ?? null;
        boards = createBoardsController(() => {
          if (!standText && app) standText = optionalNode(app as unknown as VenueRuntimeApp, BOARD_IDS.stand) ?? null;
          return standText ?? undefined;
        }, h.sponsorTrim, standLineText(venueLook(bootVenue).city, null));
        // GU47: the boot venue's light visibility, grade and output apply before the first presented frame.
        applyVenue(bootVenue);
      }
      // Hand layout back to the stylesheet (the mount froze the CSS size in px) and track the CSS box from now on.
      if (target.style) { target.style.width = ""; target.style.height = ""; }
      syncBacking();
      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(() => syncBacking());
        resizeObserver.observe(target);
      }
      // Idol wow pass (lessons R2): every Idol GLB (athletes, umpire, set pieces: ~28 MB) is mounted with the boot scene, but their
      // texture upgrades, the venue HDRI and the new program variants would otherwise land in the first seconds of play (draws
      // whose program is still compiling are skipped: a frozen frame). Settle them before mount() resolves, i.e. before the
      // shell starts the loop and drops the loading screen. Venue switches mount no new models (every venue shares them).
      if (idol) {
        progress(0.88, "warming");
        // Settle Tier-0 hero/court shaders in one fast pass so `#boot` lifts cleanly; Tier-1 venue set pieces & HDRI stream right after `#boot` lifts.
        const t0 = typeof performance !== "undefined" ? performance.now() : 0;
        try {
          await app.precompile?.();
          app.step(0);
          warmResult = { passes: 1, frames: 1, settleFrames: 0, settled: true, environmentFrames: 0, environmentReady: true, textureFrames: 0, texturesReady: true, durationMs: (typeof performance !== "undefined" ? performance.now() : 0) - t0 };
        } catch (error) { console.warn("[aura-slam] precompile failed; continuing", error); }
      }
      checkMounted();
      progress(0.92, "court");
      cameraFov = cameraRig.fovDeg;
      applyCameraFov();
      if (idol && mounted.nodes.add) {
        const extra = options.extraTier1Nodes ?? [];
        if (extra.length > 0) tier1Batches.push([...extra]);
        const addNode = mounted.nodes.add.bind(mounted.nodes);
        const bootLook = venueLook(bootVenue);
        const needsDeferredHdri = Boolean(bootLook.skyGradient);
        let started = false;
        tier1Starter = () => {
          if (started) return;
          started = true;
          void (async () => {
            const yieldBatch = (delayMs = 45) => new Promise<void>((resolve) => {
              let done = false;
              const finish = () => { if (!done) { done = true; resolve(); } };
              const t = setTimeout(finish, Math.max(120, delayMs + 80));
              if (typeof requestAnimationFrame === "function") {
                requestAnimationFrame(() => setTimeout(() => { clearTimeout(t); finish(); }, delayMs));
              } else {
                clearTimeout(t);
                setTimeout(finish, delayMs);
              }
            });
            const waitForLoaded = async (id: string, maxMs: number): Promise<void> => {
              const deadline = (typeof performance !== "undefined" ? performance.now() : Date.now()) + maxMs;
              while ((typeof performance !== "undefined" ? performance.now() : Date.now()) < deadline) {
                if (mounted !== app || mounted.renderTermination?.()?.state === "disposed") return;
                const handle = optionalNode(mounted as unknown as VenueRuntimeApp, id) as { importedAssetEvidence?: () => { bounds?: unknown } | undefined } | undefined;
                if (handle?.importedAssetEvidence?.()?.bounds) return;
                await new Promise<void>((r) => setTimeout(r, 30));
              }
            };
            await yieldBatch(30);
            for (let bi = 0; bi < tier1Batches.length; bi++) {
              if (mounted !== app || mounted.renderTermination?.()?.state === "disposed") return;
              const batch = tier1Batches[bi]!;
              // Before mounting the umpire official, wait briefly for the umpire chair GLB so the official never floats in mid-air.
              if (batch.some((n) => (n as { name?: string }).name === UMPIRE_IDOL_ID)) {
                await waitForLoaded("wt-umpire-stand", 600);
                if (mounted !== app || mounted.renderTermination?.()?.state === "disposed") return;
              }
              for (const n of batch) {
                if (mounted !== app || mounted.renderTermination?.()?.state === "disposed") return;
                try { addNode(n as never); } catch { /* node optional */ }
              }
              if (!h.gantry) {
                try {
                  h.gantry = req("stadium-scoreboard-gantry");
                  const gantryShown = !(worldTour && isMoonVenue(currentVenueKey || bootVenue));
                  h.gantry.setVisible(gantryShown).setPosition(GANTRY_POSITION[0], gantryShown ? IDOL_GANTRY_Y : -60, GANTRY_POSITION[2]);
                  // Reveal the LED accent strips only once the scoreboard GLB has mounted & decoded.
                  void waitForLoaded("stadium-scoreboard-board", 800).then(() => {
                    if (mounted === app && mounted.renderTermination?.()?.state !== "disposed") {
                      try { optionalNode(mounted as unknown as VenueRuntimeApp, "stadium-scoreboard-leds")?.setScale([1, 1, 1]).setVisible(true); } catch { /* optional */ }
                    }
                  });
                } catch { /* not mounted yet */ }
              }
              if (!umpireIdol) {
                try { umpireIdol = createUmpireIdol(req(UMPIRE_IDOL_ID)); } catch { /* not mounted yet */ }
              }
              const camHandles = TV_CAMERAS.map((c) => { try { return req(c.id); } catch { return undefined; } });
              if (camHandles.some(Boolean)) tvPans = createTvCameraPans(camHandles);
              if (bi + 1 < tier1Batches.length) await yieldBatch();
            }
            if (needsDeferredHdri && mounted === app && mounted.renderTermination?.()?.state !== "disposed" && (currentVenueKey || bootVenue) === bootVenue) {
              await yieldBatch();
              if (mounted === app && mounted.renderTermination?.()?.state !== "disposed" && (currentVenueKey || bootVenue) === bootVenue) {
                try {
                  (mounted as unknown as VenueRuntimeApp).lighting?.setEnvironment?.(venueHdriAssets[bootLook.hdri], {
                    intensity: bootLook.environmentIntensity,
                    rotationDeg: bootLook.environmentRotationDeg,
                    background: bootLook.background === "hdri",
                    crossfadeSeconds: 0.4
                  });
                } catch { /* optional */ }
              }
            }
          })();
        };
      }
      if (director) {
        letterbox = createLetterbox(target.parentElement, reducedMotion);
        if (typeof window !== "undefined") {
          const onSkip = (): void => skipCut();
          for (const type of ["keydown", "pointerdown", "touchstart"]) window.addEventListener(type, onSkip, { passive: true });
          removeSkipListeners = () => { for (const type of ["keydown", "pointerdown", "touchstart"]) window.removeEventListener(type, onSkip); };
        }
        if (introMode === "boot") director.start("intro");
      }
    },

    setVenue(venueId: string): void {
      if (ready) applyVenue(venueId);
    },

    render(state: Readonly<MatchState>, dt?: number, serveCue?: ServeCue): void {
      if (!state || !app || !ready || !ball || !rigs) {
        if (canvas) delete canvas.dataset.ready;
        return;
      }
      frames += 1;
      const s = state as LooseState;
      const venue = s.venue || "hard";
      const isMoon = isMoonVenue(venue);
      applyVenue(venue);

      lastBallWorld = updateBall(ball, state, { shadowDisc: !worldTour, spin: ballSpin.step(state.ball, Number.isFinite(dt) ? dt! : 1 / 60), contain: drawnBalls, dt: Number.isFinite(dt) ? dt! : 1 / 60 });
      const [bx, by, bz] = lastBallWorld;
      const b = state.ball;
      netCord?.step(b, Number.isFinite(dt) ? dt! : 1 / 60, reducedMotion());
      stepCameraPan(bx, dt);
      stepDirector(state, dt);

      const isPlayerServing = state.mode === "playing" && state.server === "player" && (state.phase === "serve" || state.phase === "serveToss");
      const serveAim = state.serveAttempt?.lockedAim || state.serveAttempt?.aim;
      if (isPlayerServing && serveAim) {
        const boxSignX = (s.serveCourt ?? s.serveSide) === "deuce" ? -1 : 1;
        h.serviceBox!.setPosition(boxSignX * SINGLES_X * 0.5, 0.011, -SERVICE_Z * 0.5).setScale([1, 1, 1]).setVisible(true);
        h.aimRing!.setPosition(serveAim.x * COURT_X, 0.022, serveAim.y * COURT_Z).setScale([1, 1, 1]).setVisible(true);
      } else {
        h.serviceBox!.setScale(HIDDEN_SCALE).setVisible(false);
        h.aimRing!.setScale(HIDDEN_SCALE).setVisible(false);
      }

      if (state.mode === "playing" && state.server === "player" && state.phase === "serveToss" && b.z >= 0.75 && b.z <= 1.08) {
        h.tossRing!.setPosition(bx, by, bz).setRotation(0, (state.time ?? 0) * 4, 0).setScale([1.15, 1.15, 1.15]).setVisible(true);
      } else {
        h.tossRing!.setScale(HIDDEN_SCALE).setVisible(false);
      }

      const land = options.landing && state.mode === "playing" && state.phase === "rally" && b.active && b.vy > 0 && b.bounceCount === 0 ? options.landing(b) : null;
      if (land && Number.isFinite(land.x) && Number.isFinite(land.y)) {
        const tier: "lob" | "drop" | "sweet" =
          b.defensiveLob || (Number(b.z ?? 0) > 1.35) ? "lob" :
          land.y < 0.45 ? "drop" : "sweet";
        if (worldTour && tier !== lastLandingTier) {
          lastLandingTier = tier;
          const color = tier === "lob" ? "#ffb838" : tier === "drop" ? "#38e8ff" : "#d8ff3e";
          try { h.landingRing!.setMaterial(material.emissive({ color, emissive: color, emissiveIntensity: 0.85 })); } catch { /* optional */ }
        }
        h.landingRing!.setPosition(land.x * COURT_X, 0.02, land.y * COURT_Z).setScale([1, 1, 1]).setVisible(true);
      } else {
        h.landingRing!.setScale(HIDDEN_SCALE).setVisible(false);
      }

      const faultOn = Boolean((serveCue?.visible && serveCue?.kind === "fault") || (s.outFeedback && (s.outFeedback.remaining ?? 0) > 0));
      if (faultOn !== lastFaultActive) {
        lastFaultActive = faultOn;
        const mat = faultOn
          ? material.emissive({ color: "#ff3b30", emissive: "#ff3b30", emissiveIntensity: 1.45 })
          : material.emissive({ color: "#3d1c1a", emissive: "#3d1c1a", emissiveIntensity: 0.15 });
        h.faultLeft!.setMaterial(mat);
        h.faultRight!.setMaterial(mat);
      }

      const umpireYaw = clamp(-bx * 0.055, -0.42, 0.42);
      h.umpireHead!.setPosition(-6.68, 2.62, 0).setRotation(0, Math.PI * 0.5 + umpireYaw, 0);
      // the Idol umpire looks at the ball: yaw from facing the court (+X) toward the ball's depth, neck-limited
      tvPans?.update(bx, bz, Number.isFinite(dt) ? dt! : 1 / 60);
      umpireIdol?.update(clamp(Math.atan2(-bz, Math.max(0.5, bx - UMPIRE_CHAIR_X)), -0.85, 0.85), (typeof performance !== "undefined" ? performance.now() : 0) / 1000);

      const t = Number(state.time ?? 0);
      const cheering = (state.phase as string) === "pointOver" || state.mode === "gameover";
      if (crowd) {
        // TT-AN1: heads follow the ball with a per-seat lag; the crowd stands on a cheer (no rise under reduced motion).
        if (audienceVisible && app) {
          crowd.follow(bx, bz, Number.isFinite(dt) ? dt! : 1 / 60, cheering, reducedMotion());
          crowdDraws = crowd.update(crowdTarget, t);
        }
      } else if (spectators && audienceVisible) spectatorUpdater.update(spectators, t, cheering);
      if (particles) particlesDrawn = particleUpdater.update(particles, s.particles as never);
      vfx?.update(s as never, venueLook(currentVenueKey));
      stepAcePunch(vfx?.events.aces ?? 0, dt);
      const aceCount = vfx?.events.aces ?? 0;
      const newAce = aceCount > acesSeen;
      if (boards) {
        boards.setStandText(standLineText(venueLook(currentVenueKey).city, state.score));
        if (newAce) boards.pulse(reducedMotion());
        acesSeen = aceCount;
        boards.step(Number.isFinite(dt) ? dt! : 1 / 60, VENUE_PALETTES[currentVenueKey]?.trim ?? "#d8ff3e");
      }

      // C13 + WP-01: real-time hit-stop + micro-FOV punch via `createImpactRig` on REAL wall-clock frame dt (never frozen simDt).
      const nowWallMs = typeof performance !== "undefined" ? performance.now() : Number.NaN;
      const realFrameDt =
        Number.isFinite(lastImpactWallMs) && Number.isFinite(nowWallMs) && nowWallMs >= lastImpactWallMs
          ? Math.min(0.1, (nowWallMs - lastImpactWallMs) / 1000)
          : Number.isFinite(dt)
            ? Math.max(0, Math.min(0.1, dt!))
            : 1 / 60;
      lastImpactWallMs = nowWallMs;

      const rallyHits = Number(state.rallyHits ?? 0);
      const serveSeq = Number(state.serveSequence ?? -1);
      const newStrike = rallyHits > lastImpactHits && rallyHits > 0;
      const newServeContact = Boolean(b.isServe && b.active && serveSeq >= 0 && serveSeq !== lastImpactServeSeq);
      if (worldTour && !reducedMotion() && state.mode === "playing" && (newStrike || newServeContact || newAce)) {
        const shotKph = Math.max(Number(state.lastShotSpeed ?? 0), Number(b.speedKph ?? 0));
        if (newAce) {
          impactRig.trigger({ freezeSeconds: 0.045, trauma: 0.3, fovKickDeg: 1.5 });
          try { app.camera?.shake.add(0.28); } catch { /* optional */ }
        } else if (newServeContact) {
          lastImpactServeSeq = serveSeq;
          if ((state.serveNumber === 1 || state.serveAttempt?.number === 1) && shotKph > 195) {
            impactRig.trigger({ freezeSeconds: 0.032, trauma: 0.24, fovKickDeg: 1.5 });
            try { app.camera?.shake.add(0.22); } catch { /* optional */ }
          }
        } else if (state.lastStroke === "smash") {
          impactRig.trigger({ freezeSeconds: 0.045, trauma: 0.28, fovKickDeg: 1.35 });
          try { app.camera?.shake.add(0.28); } catch { /* optional */ }
        } else if (state.lastShotPower || shotKph >= 138) {
          impactRig.trigger({ freezeSeconds: 0.028, trauma: 0.16, fovKickDeg: 0.75 });
        }
      }
      lastImpactHits = rallyHits;
      const impactStep = impactRig.step(realFrameDt);
      impactFovDelta = reducedMotion() ? 0 : impactStep.fovDeltaDeg;
      if (Math.abs(impactFovDelta - impactFovSent) > 1e-4) {
        impactFovSent = impactFovDelta;
        pushCameraPose();
      }

      const shake = Number(s.screenShake ?? 0);
      if (shake > lastShake + 1e-4 && !reducedMotion()) {
        try { app.camera?.shake.add(Math.min(1, shake * SHAKE_TRAUMA_PER_UNIT)); } catch { /* optional */ }
      }
      lastShake = shake;

      // GU47: named QA crops for the remote luma capture (window.__AURA_QA__.crops), refreshed every 6 frames.
      if (worldTour && frames % 6 === 0) publishQaCrops(state);

      const pPose = options.pose.pose(state.player, state);
      const aiPose = options.pose.pose(state.ai, state);
      lastPlayerPose = pPose;
      rig.update(rigs.player, state.player as Readonly<ActorState>, pPose, { isPlayer: true, isMoon, state });
      rig.update(rigs.rival, state.ai as Readonly<ActorState>, aiPose, { isPlayer: false, isMoon, state });

      // C8: a lost context presents black frames by definition; sampling them made the safety net reload the page mid-match.
      if (!app.deviceLost?.()) net?.sample(frames);
    },

    project(world: Vec3): { x: number; y: number; visible: boolean } {
      const p = projectWorldPoint(viewportWidth, viewportHeight, world[0] * COURT_X, Math.max(0.04, world[2] * COURT_Y), world[1] * COURT_Z, drawnFov(), cameraPose);
      return { x: p.x, y: p.y, visible: p.visible };
    },

    resize(width: number, height: number, ratio: number): void {
      viewportWidth = Math.max(1, width);
      viewportHeight = Math.max(1, height);
      pixelRatio = effectivePixelRatio(ratio || 1);
      syncBacking();
      if (ready) applyCameraFov();
    },

    dispose(): void {
      removeSkipListeners?.();
      letterbox?.dispose();
      vfx?.dispose();
      vfx = null;
      netCord = null;
      net?.dispose();
      net = null;
      ready = false;
      reducedMotionQuery?.dispose();
      resizeObserver?.disconnect();
      resizeObserver = null;
      const mounted = app;
      app = null;
      canvas = null;
      if (mounted && mounted.renderTermination?.()?.state !== "disposed") mounted.dispose();
    },

    debug(): Record<string, unknown> {
      return {
        type: "aura3d-smooth-players",
        engine: "@aura3d/engine",
        playerStyle: "3d",
        displayBall: [...lastBallWorld],
        camera: { rig: cameraRig.id, position: [...cameraPose.eye], target: [...cameraPose.target], pan, fov: drawnFov(), baseFov: cameraFov, acePunch: acePunchOffset(punchT), cut: director ? { active: director.active, shot: cutFrame?.shot ?? null, time: director.time, ...director.played } : null, near: CAMERA_NEAR, far: CAMERA_FAR, aspect: viewportWidth / Math.max(1, viewportHeight) },
        viewport: { width: viewportWidth, height: viewportHeight, bottom: 0, pixelRatio },
        audience: {
          visible: spectators ? spectators.visible !== false : audienceVisible,
          count: crowd ? CROWD_SEAT_COUNT : SPECTATOR_COUNT,
          ...(crowd ? { draws: crowdDraws, meanHeadYawDeg: (crowd.meanHeadYaw() * 180) / Math.PI, standing: crowd.standing() } : {})
        },
        warm: warmResult,
        environment: { venue: currentVenueKey || "hard", background: VENUE_PALETTES[currentVenueKey || "hard"]?.background ?? null },
        look: {
          mode: look,
          bootVenue,
          venueChanges,
          hdri: venuePlan?.environment.hdri ?? null,
          preset: venuePlan?.output.preset ?? null,
          toneMapping: venuePlan?.output.toneMapping ?? null,
          exposure: venuePlan?.output.exposure ?? null,
          fog: venuePlan?.fog ?? null,
          volumetricFog: venuePlan?.volumetricFog ?? false,
          floodlights: venuePlan ? venuePlan.floods.filter((f) => f.visible).length : 0
        },
        particles: { drawn: particlesDrawn },
        vfx: vfx ? { ...vfx.events } : null,
        scoreboard: boards ? { text: boards.standText, ledPulse: boards.pulsing } : null,
        umpire: { visible: true },
        netPostLights: { active: lastFaultActive },
        outfits: { player: currentVenueKey === "moon" ? "apollo" : "tennis", rival: currentVenueKey === "moon" ? "apollo" : "tennis" },
        playerPose: lastPlayerPose ? { mode: lastPlayerPose.mode, legs: lastPlayerPose.legs, rightHand: lastPlayerPose.right, leftHand: lastPlayerPose.left } : null
      };
    }
  };
  return self;
}
