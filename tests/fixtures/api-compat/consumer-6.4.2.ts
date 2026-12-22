/**
 * Code written against `@aura3d/engine` 6.4.2. `tests/unit/tools/consumer-6.4.2-compat.test.ts` typechecks it against
 * the published 6.4.2 package and against this repository: a public type that changes shape so that this file stops
 * compiling is a break for apps already in use. Every statement here must be valid on both, so add to it, never edit it
 * to follow an API change.
 */
import {
  createAuraApp,
  effects,
  instances,
  lights,
  lod,
  physics,
  primitives,
  renderer,
  scene,
  shadows,
  tsl,
  world,
  type AuraActorAnimationApi,
  type AuraApp,
  type AuraCreateAppOptions,
  type AuraInstancedModelOptions,
  type AuraVolumetricFogSpec
} from "@aura3d/engine";

declare const unknownValue: unknown;
declare const canvas: HTMLCanvasElement;
declare const handle: ReturnType<NonNullable<AuraApp["nodes"]["add"]>>;

/* `world.*` and `lod.*` builders: `toJSON()` is the descriptor, with its kind, options and transform. */
export function descriptors(): readonly unknown[] {
  const tree = world.tree({ species: "oak", seed: 7 }).position(1, 0, 2);
  const treeKind: "procedural-tree" = tree.toJSON().kind;
  const treeOptions: { readonly species?: string } = tree.toJSON().options;
  const forest = world.forest({ species: ["oak"], count: 10, bounds: { min: [-5, -5], max: [5, 5] } });
  const forestKind: "procedural-forest" = forest.toJSON().kind;
  const placed: number = forest.handle.placement.count + forest.placement.count;
  const lodCounts: number = forest.handle.classifyLod([0, 0]).counts.lod0;
  const falls: "waterfall" = world.waterfall({ width: 4, height: 6 }).toJSON().kind;
  const road = world.roadSpline({ points: [[0, 0, 0], [10, 0, 0]] }).toJSON();
  const city = world.city({ seed: 2, size: 60 }).toJSON();
  const underwater = world.underwater({}).toJSON();
  const impostor = lod.octahedralImpostor("oak", { views: 64 });
  const atlasSize: number | undefined = impostor.atlas?.atlasWidth;
  const impostorKind: string = impostor.toJSON().kind;
  return [treeKind, treeOptions, forestKind, placed, lodCounts, falls, road.kind, road.id, city.kind, city.id, underwater.kind, atlasSize, impostorKind];
}

/* Particle solvers: `toJSON()` is an effect node, and the solver steps by hand. */
export function solvers(): readonly unknown[] {
  const water = physics.particleFluids({ mode: "liquid", maxParticles: 64 });
  const waterEffect: "effect" = water.toJSON().kind;
  const waterCount: number | undefined = water.toJSON().particleCount;
  water.emitBlock([0, 1, 0], [2, 2, 2]);
  const active: number = water.step(1 / 60).activeParticles + water.solver.count;
  const snow = physics.mpm({ material: "snow", particles: 64 });
  const snowEffect: "effect" = snow.toJSON().kind;
  const cloth = effects.cloth({ preset: "flag" });
  const rope = physics.rope({ from: [0, 1, 0], to: [1, 1, 0] });
  return [waterEffect, waterCount, active, snowEffect, snow.wgsl.length, cloth.simulation, rope.rope, scene().add(water).add(snow).add(cloth).add(rope)];
}

/* The advanced shadow builders expose the pass, the shaders and the uniforms they were made of. */
export function shadowBuilders(app: AuraApp): readonly unknown[] {
  const vsm = shadows.vsm({ levels: 4, order: "before-tonemap" });
  const atlas = shadows.atlas({ atlasSize: 2048 });
  const traced = shadows.rayTraced({ sunAngularRadius: 0.01 });
  const uniforms: Readonly<Record<string, number | readonly number[]>> = vsm.uniformPack.uniforms;
  const buffer: Float32Array = traced.uniformPack.buffer;
  const passNames: readonly string[] = [vsm.postPass.name, traced.postPass.name];
  const sources: readonly string[] = [
    vsm.shaders.markAllocWgsl, vsm.shaders.receiverWgsl, vsm.shaders.fallbackGlsl, vsm.shaders.postPassWgsl, vsm.shaders.postPassGlsl,
    atlas.shaders.failOpenWgsl, atlas.shaders.failOpenGlsl,
    traced.shaders.edgeDetectWgsl, traced.shaders.traceWgsl, traced.shaders.anyHitGlsl, traced.shaders.postPassWgsl, traced.shaders.postPassGlsl
  ];
  return [uniforms, buffer, atlas.uniformPack.buffer, passNames, sources, app.addPostPass?.(vsm.postPass), app.addPostPass?.(traced.postPass)];
}

/* Options that were typed `unknown`. */
export function untypedOptions(): AuraCreateAppOptions {
  const fog: AuraVolumetricFogSpec = { density: 0.02, noise: unknownValue };
  const asWritten: AuraCreateAppOptions = { scene: scene(), renderer: { resolution: "high", msaa: 8, compile: "eager", debug: 1 } };
  const forwarded: AuraCreateAppOptions = { ...asWritten, renderer: { resolution: unknownValue, msaa: unknownValue, compile: unknownValue, debug: unknownValue } };
  return fog.density ? forwarded : asWritten;
}
export function animationSpecs(animation: AuraActorAnimationApi): () => void {
  const removeIk = animation.ik.add(unknownValue);
  const removeSprings = animation.springBones.add({ chains: unknownValue });
  return () => { removeIk(); removeSprings(); animation.ik.clear(); };
}

/* App members, lights, instancing options and node-graph names. */
export async function appMembers(app: AuraApp): Promise<readonly unknown[]> {
  const width: number = app.screenshot().width;
  const capture = app.getFrameCapture?.({});
  const lightNode = lights.rect({ width: 2, height: 1, intensity: 3, twoSided: true });
  const area = lights.rectArea({ position: [0, 2, 0] });
  const softbox = lights.softbox({ name: "key" });
  const lodOptions: AuraInstancedModelOptions["lod"] = { levels: [{ maxDistance: 10 }], hysteresis: 1 };
  const shadowLod: AuraInstancedModelOptions["shadowLod"] = "lod1";
  const boxes = instances.box({ transforms: [{ position: [0, 0, 0] }] });
  const names: readonly string[] = tsl.supportedNames;
  const first: "positionLocal" = tsl.supportedNames[0];
  const graph = tsl.mix(tsl.vec3(1, 0, 0), tsl.vec3(0, 0, 1), tsl.uv().x);
  const traced = renderer.pathTrace({ maxBounces: 4 });
  const bounces: unknown = traced.descriptor;
  await app.ready();
  handle.setPosition(0, 1, 0);
  return [width, capture, scene().add(lightNode).add(area).add(softbox).add(boxes).add(primitives.box()), lodOptions, shadowLod, names, first, graph, bounces, traced.fallbackPostPass];
}

export function start(): AuraApp {
  return createAuraApp(canvas, untypedOptions());
}
