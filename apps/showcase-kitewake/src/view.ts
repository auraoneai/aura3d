import { camera, createAuraApp, game, group, instances, looks, material, model, scene, sky, type AuraTransformSpec } from "@aura3d/engine";
import { cloudSea, courier, danger, hoop, ice, island, lemon, millSites, orb, sentinel } from "./art";
import { assets } from "./aura-assets";
import type { State } from "./sim";

const skies = [
  { zenith: "#1560ab", horizon: "#c0f4fc", ground: "#8ecded" },
  { zenith: "#273879", horizon: "#8ccadd", ground: "#6387ac" },
  { zenith: "#362464", horizon: "#ffac87", ground: "#8e759e" }
];
const skyProfile = { horizonHeight: -0.13, zenithBlend: [0.01, 0.36], haze: { intensity: 0.12 } } as const;
const dropSeeds = Array.from({ length: 180 }, (_, i) => i);
function rain(x: number, t: number): AuraTransformSpec[] {
  return dropSeeds.map(i => {
    const phase = (i * 0.61803 + t * 0.91) % 1;
    return { position: [x + ((i * 7.27) % 26) - 13 - phase * 3, 12 - phase * 19, (i * 4.29) % 16 - 8],
      rotation: [0, 0, -0.157], scale: [0.011, 0.24 + 0.065 * (i % 4), 0.011] };
  });
}

const maxShots = 6;
export function buildWorld(initial: State) {
  const world = scene()
    .add(looks.preset("outdoor-day", { exposureEv: -0.55, hdri: assets.autumnFieldPuresky1k }))
    .add(sky.gradient({ ...skies[0]!, ...skyProfile, captureEnvironment: false }))
    .camera(camera.perspective({ position: [2.65, 5.2, 9.6], target: [2.65, 1.2, 0], fov: 50 }))
    .add(courier())
    .add(orb([0, 0, 0], [1.16, 0.024, 0.53], material.pbr({ color: "#173344", opacity: 0.48 })).runtime(game.runtimeNode("contact")))
    .add(cloudSea())
    .add(sentinel())
    .add(group("beacon", [
      hoop([0, 0, 0], 0.63, 0.045, lemon),
      hoop([0, 0, 0], 0.5, 0.025, lemon).rotate(0, 1.1, 0),
      orb([0, 0, 0], [0.6, 0.89, 0.6], lemon).runtime(game.runtimeNode("bulb"))
    ]).runtime(game.runtimeNode("beacon")))
    .add(instances.box({ name: "squall", transforms: rain(0, 0), castShadow: false,
      material: material.pbr({ color: "#d6f4ff", opacity: 0.44 }) }).runtime(game.runtimeNode("squall")));
  initial.platforms.forEach((platform, i) => world.add(island(platform, i)));
  initial.shards.forEach((_, i) => {
    const id = "spark-" + i;
    world.add(group(id, [
      model(assets.kitewakeShard, { targetMaxDimension: 0.64 }),
      hoop([0, 0, 0], 0.386, 0.024, lemon).rotate(0.34, 0, 0)
    ]).runtime(game.runtimeNode(id)));
  });
  for (let i = 0; i < maxShots; i++) {
    world.add(orb([0, 0, 0], [0.42, 0.42, 0.42], lemon).runtime(game.runtimeNode("flare-" + i)));
  }

  return world;
}

export function createView(container: HTMLElement, initial: State) {
  const world = buildWorld(initial);
  const app = createAuraApp(container, { ...looks.appOptions("outdoor-day"), scene: world, autoStart: true, resize: true });
  const node = (id: string) => app.nodes.require(id);
  let stage = -1;
  let fogStart = 0;
  let lastLit = false, lastOpen = false;
  let lastTime = 0, stride = 0;
  const shotIds = new Map<number, number>();
  function draw(s: State, wide: boolean) {
    const { player: fox, time: t, boss, lantern } = s;
    const dt = Math.max(0, Math.min(0.12, t - lastTime));
    const aspect = container.clientWidth / Math.max(1, container.clientHeight);
    const distance = Math.max(10.6, 12.6 / Math.max(0.32, aspect)) * (wide ? 1.35 : 1);
    const near = Math.ceil(distance) + 3;
    if (s.stage !== stage || near !== fogStart) {
      // Move the fog with the camera so the fox stays saturated on portrait screens.
      app.atmosphere?.setFog({ mode: "linear", color: skies[s.stage]!.horizon, near, far: near + (s.stage === 0 ? 60 : 39) }, { overrideSceneFog: true });
      fogStart = near;
    }
    if (s.stage !== stage || t < lastTime) {
      if (stage !== -1) app.atmosphere?.setSky({ model: "gradient", ...skies[s.stage]!, ...skyProfile });
      stage = s.stage;
      app.atmosphere?.setWetness(stage === 0 ? 0 : 0.64);
      node("squall").setVisible(stage > 0);
      stride = 0;
      shotIds.clear();
    }
    lastTime = t;
    if (stage > 0) node("squall").setInstances(rain(fox.x, t));
    for (let i = 0; i < millSites.length; ++i) node("mill-" + i).setRotation(0, 0, i + t * (0.34 + stage * 0.33));

    const pace = Math.hypot(fox.vx, fox.vz);
    if (fox.grounded) stride += pace * dt * 3.3;
    const running = Math.min(1, pace / 3.5);
    const pitch = fox.diving ? -0.92 : Math.min(0.4, Math.max(-0.5, fox.vy * 0.038));
    const yaw = fox.facing > 0 ? -0.29 : Math.PI + 0.29;
    node("courier").setTransform({ position: [fox.x, fox.y, fox.z],
      rotation: [0, yaw - fox.facing * fox.vz * 0.078, pitch * fox.facing] });
    node("brush").setRotation(0.13 * Math.sin(t * 4), 0, pitch - 0.16 + 0.15 * Math.cos(t * 6));
    for (const end of [-1, 1]) for (const side of [-1, 1]) {
      const swing = fox.grounded ? end * side * running * Math.sin(stride) * 0.77 : end * (fox.diving ? -0.85 : 0.65);
      node("paw-" + end + "-" + side).setRotation(0, 0, swing);
    }
    const below = s.platforms.find(d => d.active && d.y <= fox.y + 0.1 &&
      Math.abs(fox.x - d.x) <= d.width * 0.5 && Math.abs(fox.z - d.z) <= d.depth * 0.5);
    const shadow = node("contact").setVisible(Boolean(below));
    if (below) shadow.setPosition(fox.x, below.y + 0.017, fox.z).setScale(1 / (1 + Math.max(0, fox.y - below.y) * 0.23));

    s.platforms.forEach((d, i) => {
      const visible = d.active && Math.abs(d.x - fox.x) < 27;
      const deck = node("island-" + i).setVisible(visible);
      if (visible) deck.setPosition(d.x, d.y, d.z);
    });
    s.shards.forEach((q, i) => {
      const visible = !q.taken && Math.abs(q.x - fox.x) < 22;
      const spark = node("spark-" + i).setVisible(visible);
      if (visible) spark.setTransform({ position: [q.x, q.y + 0.09 * Math.sin(t * 3.1 + i), q.z], rotation: [0, t * 1.66, 0] });
    });
    node("beacon").setPosition(lantern.x, lantern.y, lantern.z).setRotation(0, Math.sin(t) * 0.55, 0);
    if (lantern.lit !== lastLit) node("bulb").setMaterial(lantern.lit ? ice : lemon);
    lastLit = lantern.lit;
    node("sentinel").setVisible(Boolean(boss?.hp));
    if (boss && boss.hp > 0) {
      node("sentinel").setPosition(boss.x, boss.y, boss.z).setRotation(0, -0.32, Math.sin(t * 4) * 0.1);
      if (lastOpen !== boss.open) node("eye").setMaterial(boss.open ? ice : danger);
      lastOpen = boss.open;
      for (const side of [-1, 1]) node("wing-" + side).setRotation(0, side < 0 ? Math.PI : 0, side * Math.sin(t * 5.4) * 0.42);
    }
    for (let i = 0; i < maxShots; ++i) {
      const q = s.shots[i], flare = node("flare-" + i).setVisible(Boolean(q));
      if (!q) continue;
      flare.setPosition(q.x, q.y, q.z);
      if (shotIds.get(i) !== q.id) {
        flare.setMaterial(q.enemy ? danger : lemon).setScale(q.enemy ? 1.6 : 0.82);
        shotIds.set(i, q.id);
      }
    }
    // Follow the track under the jump. Keep both the launch and landing surfaces in frame.
    const path = s.platforms;
    let next = 1;
    while (next < path.length - 1 && path[next]!.x < fox.x) next++;
    const a = path[next - 1]!, b = path[next]!;
    const progress = Math.max(0, Math.min(1, (fox.x - a.x) / (b.x - a.x)));
    const track = a.y + (b.y - a.y) * progress;
    const x = Math.min(fox.x + 2.8, path[path.length - 1]!.x);
    const y = track + 1.23 + Math.max(0, fox.y - track) * 0.26;
    const z = (a.z + (b.z - a.z) * progress) * 0.48 + fox.z * 0.52;
    app.camera?.setPose({ position: [x, y + 0.4 * distance, z + 0.9165 * distance], target: [x, y, z], fov: 50 });
  }
  return { app, draw };
}
