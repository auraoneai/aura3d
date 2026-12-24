import { AnimationClip, AnimationMixer, AnimationTrack } from "@aura3d/animation";
import { InputSystem } from "@aura3d/input";
import { PhysicsWorld, Shape } from "@aura3d/physics";
import { Geometry, PBRMaterial, Renderer, UnlitMaterial, type RenderItem } from "@aura3d/rendering";

type GameDemoMetricValue = number | string | boolean;
type GameDemoWindow = Window & {
  __AURA3D_GAME_DEMO__?: {
    readonly status: "booting" | "ready";
    readonly metrics: Record<string, GameDemoMetricValue>;
  };
  __AURA3D_TEST_GAMEPADS__?: readonly {
    readonly axes?: readonly number[];
    readonly buttons?: readonly { readonly pressed?: boolean; readonly value?: number }[];
  }[];
};

const root = document.querySelector<HTMLElement>("#app");
if (!root) throw new Error("Missing app root.");

root.innerHTML = `
  <main class="shell">
    <canvas data-testid="game-slice-canvas" width="960" height="540" tabindex="0"></canvas>
    <section>
      <h1>Game Slice</h1>
      <p>Click or press Space to jump. Steer with the left and right arrow keys. Touch the gold pickup to collect it.</p>
      <pre data-status>booting</pre>
    </section>
  </main>
`;

installStyles();

const canvas = root.querySelector<HTMLCanvasElement>("canvas");
const status = root.querySelector<HTMLElement>("[data-status]");
if (!canvas || !status) throw new Error("Template shell failed to initialize.");

let renderer: Renderer;
let frameCount = 0;
const input = new InputSystem(canvas);
const physics = new PhysicsWorld({ gravity: [0, -9.81, 0], fixedDelta: 1 / 60, solverIterations: 3 });
const FLOOR_Y = -0.74;
const PLAYER_HALF = 0.12;
const PICKUP_Y = FLOOR_Y + 0.42; // within a jump
const EDGE_X = 0.86 - PLAYER_HALF; // the floor line runs from -0.9 to 0.9
const floor = physics.createRigidBody({ type: "static", position: [0, FLOOR_Y - 0.1, 0] });
physics.createCollider(floor, { shape: Shape.box(2, 0.1, 1) });
const player = physics.createRigidBody({ position: [-0.6, FLOOR_Y + 0.4, 0], restitution: 0.08, friction: 0 });
physics.createCollider(player, { shape: Shape.box(PLAYER_HALF, PLAYER_HALF, PLAYER_HALF) });

const mixer = new AnimationMixer();
mixer.play(
  new AnimationClip({
    name: "pickup-pulse",
    duration: 1,
    tracks: [
      new AnimationTrack({
        target: "pickup.scale",
        valueType: "scalar",
        keyframes: [
          { time: 0, value: 0.72 },
          { time: 0.5, value: 1.1 },
          { time: 1, value: 0.72 },
        ],
      }),
    ],
  }),
);

const playerItem: { -readonly [K in keyof RenderItem]: RenderItem[K] } = {
  geometry: Geometry.litCube(PLAYER_HALF * 2),
  material: new PBRMaterial({
    name: "player",
    baseColor: [0.2, 0.76, 1, 1],
    roughness: 0.34,
    metallic: 0.18,
    emissiveColor: [0.02, 0.18, 0.36],
    emissiveStrength: 1,
    renderState: { cullMode: "none" },
  }),
  label: "player",
};
const pickupItem: { -readonly [K in keyof RenderItem]: RenderItem[K] } = {
  geometry: Geometry.uvSphere(0.07, 16, 8),
  material: new PBRMaterial({
    name: "pickup",
    baseColor: [1, 0.76, 0.22, 1],
    roughness: 0.26,
    metallic: 0.2,
    emissiveColor: [0.9, 0.5, 0.08],
    emissiveStrength: 1.4,
    renderState: { cullMode: "none" },
  }),
  label: "animated-pickup",
};
// Geometry and materials are created once; each frame only moves the player and the pickup.
const items: readonly RenderItem[] = [
  playerItem,
  pickupItem,
  {
    geometry: Geometry.lineSegments([
      [-0.9, FLOOR_Y, 0],
      [0.9, FLOOR_Y, 0],
    ]),
    material: new UnlitMaterial({ name: "floor", color: [0.65, 0.78, 0.88, 1] }),
    label: "floor",
  },
  ...Array.from({ length: 13 }, (_, index): RenderItem => {
    const column = index % 7;
    const row = Math.floor(index / 7);
    const x = -0.78 + column * 0.26;
    const y = 0.2 + row * 0.22;
    const pulse = 0.018 + ((index % 3) * 0.006);
    return {
      geometry: Geometry.lineSegments([
        [x - pulse, y, 0],
        [x + pulse, y, 0],
        [x, y - pulse, 0],
        [x, y + pulse, 0],
      ]),
      material: new UnlitMaterial({
        name: `arena-spark-${index}`,
        color: index % 2 === 0 ? [0.22, 1, 0.78, 1] : [1, 0.82, 0.32, 1],
      }),
      label: `arena-spark-${index}`,
    };
  }),
];

let interactions = 0;
let heading = 1; // the player patrols the floor and turns at its ends
let pickupX = 0.3;
let collected = 0;
let lastFrame: number | undefined;
const gameWindow = window as GameDemoWindow;

gameWindow.__AURA3D_GAME_DEMO__ = {
  status: "booting",
  metrics: {
    playerX: player.position[0],
  },
};

canvas.addEventListener("pointerdown", jump);

function jump(): void {
  if (player.position[1] > FLOOR_Y + PLAYER_HALF + 0.03) return; // only from the floor
  interactions += 1;
  player.setVelocity([player.velocity[0], 2.6, 0]);
}

function frame(time: number): void {
  const elapsedMs = lastFrame === undefined ? 16.67 : Math.max(1, time - lastFrame);
  const dt = Math.min(1 / 30, elapsedMs / 1000);
  lastFrame = time;

  const snapshot = input.update();
  const testPadAxis = Number(gameWindow.__AURA3D_TEST_GAMEPADS__?.[0]?.axes?.[0] ?? 0);
  const testPadJump = gameWindow.__AURA3D_TEST_GAMEPADS__?.[0]?.buttons?.some((button) => button.pressed === true) === true;
  if (snapshot.keys.has("Space")) jump();
  if (testPadJump) jump();
  const steer = (snapshot.keys.has("ArrowRight") ? 1 : 0) - (snapshot.keys.has("ArrowLeft") ? 1 : 0) + testPadAxis;
  if (Math.abs(steer) > 0.2) heading = Math.sign(steer);
  if (player.position[0] > EDGE_X) heading = -1;
  if (player.position[0] < -EDGE_X) heading = 1;
  player.setVelocity([heading * (0.3 + Math.min(1, Math.abs(steer)) * 0.5), player.velocity[1], 0]);
  input.endFrame();
  physics.step(dt);
  mixer.update(dt);

  const pickupScale = Number(mixer.getValue("pickup.scale") ?? 1);
  if (Math.hypot(player.position[0] - pickupX, player.position[1] - PICKUP_Y) < PLAYER_HALF + 0.07) {
    collected += 1;
    pickupX = pickupX > 0 ? -0.55 + (collected % 3) * 0.12 : 0.3 + (collected % 3) * 0.12;
  }
  playerItem.modelMatrix = place(player.position[0], player.position[1]);
  pickupItem.modelMatrix = place(pickupX, PICKUP_Y, pickupScale);
  const diagnostics = renderer.render(items);
  frameCount += 1;
  const metrics: Record<string, GameDemoMetricValue> = {
    playerX: player.position[0],
    playerY: player.position[1],
    collected,
    frames: frameCount,
    drawCalls: diagnostics.drawCalls,
    physicsBodies: physics.snapshot().stats.bodies,
  };
  gameWindow.__AURA3D_GAME_DEMO__ = { status: "ready", metrics };
  status.textContent = JSON.stringify(
    {
      template: "game-slice",
      interactions,
      ...metrics,
      publicRuntime: ["@aura3d/rendering", "@aura3d/input", "@aura3d/physics", "@aura3d/animation"],
    },
    null,
    2,
  );

  requestAnimationFrame(frame);
}

void boot();
window.addEventListener("beforeunload", () => {
  input.dispose();
  renderer?.dispose();
});

async function boot(): Promise<void> {
  renderer = await Renderer.create({
    backend: "webgl2",
    canvas,
    width: canvas.width,
    height: canvas.height,
    clearColor: [0.014, 0.02, 0.028, 1],
    preserveDrawingBuffer: true,
  });
  canvas.focus();
  requestAnimationFrame(frame);
}

/** Column-major transform: uniform scale, then a move in the view, which spans -1 to 1 on both axes. */
function place(x: number, y: number, scale = 1): Float32Array {
  return new Float32Array([scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, scale, 0, x, y, 0, 1]);
}
function installStyles(): void {
  const style = document.createElement("style");
  style.textContent = `
    /* Licensed UI face, committed with the template (public/fonts/graphik). */
    @font-face { font-family: "Graphik"; src: url("/fonts/graphik/Graphik-Regular-Web.woff2") format("woff2"); font-weight: 400; font-style: normal; font-display: swap; }
    @font-face { font-family: "Graphik"; src: url("/fonts/graphik/Graphik-RegularItalic-Web.woff2") format("woff2"); font-weight: 400; font-style: italic; font-display: swap; }
    @font-face { font-family: "Graphik"; src: url("/fonts/graphik/Graphik-Medium-Web.woff2") format("woff2"); font-weight: 500; font-style: normal; font-display: swap; }
    :root { color-scheme: light; }
    html, body, #app { margin: 0; min-height: 100%; background: #f4f6f9; color: #1c2530; font-family: "Graphik", system-ui, -apple-system, sans-serif; font-synthesis: none; font-size: 13px; line-height: 1.45; }
    .shell { min-height: 100vh; display: grid; grid-template-columns: minmax(0, 1fr) 22rem; }
    /* Dark canvas backdrop is scene content; the side panel is light chrome. */
    canvas { width: 100%; height: 100vh; display: block; background: #0d131a; outline: none; }
    section { border-left: 1px solid #d8dde5; background: #ffffff; padding: 1.25rem; display: grid; align-content: start; gap: 1rem; }
    h1, p { margin: 0; }
    h1 { font-size: 1.375rem; font-weight: 500; }
    p { color: #566272; }
    pre { margin: 0; white-space: pre-wrap; color: #0d5c3f; font-size: 12px; line-height: 1.4; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    @media (max-width: 780px) { .shell { grid-template-columns: 1fr; } canvas { height: 64vh; } section { border-left: 0; border-top: 1px solid #d8dde5; } }
  `;
  document.head.append(style);
}
