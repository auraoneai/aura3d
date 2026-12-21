import { AuraCustomShaderMaterial as CustomProbeShader } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { ShaderLibrary as CustomProbeLibrary } from "../../../packages/rendering/src/ShaderLibraryCore";
import { compilePrimitiveControl } from "../../../packages/engine/src/agent-api/nodes/primitiveGraph";
import { surfaceOutputs } from "../../../packages/engine/src/agent-api/nodes/depthPreviewTarget";
import { applyMaterialStandardSlots } from "../../../packages/engine/src/agent-api/compiler/materialStandardSlots";
// Option probes exercise named downstream consumers. These are source-level
// observations; they do not imply rendered-pixel or device evidence.
import { describe, expect, it } from "vitest";
import { materialDrawsWireframe } from "../../../packages/rendering/src/forward/WireframeDraw";
import { readFileSync } from "node:fs";
import { auditOptionProbes, codeBlocks, documentedOptionReferences, optionCoverageRule, readOptionProbeSummaries, typedOptionGaps, typedOptionInventory } from "../../../tools/arch-gates/rules/option-coverage";
import { OPTION_COVERAGE_ROWS } from "../../../packages/engine/src/agent-api/compiler/optionCoverage";
import type { OptionCoverageRow } from "../../../packages/engine/src/contracts/compiler";
import { primitives } from "../../../packages/engine/src/agent-api/nodes/primitives";
import { instances } from "../../../packages/engine/src/agent-api/nodes/instances";
// Registers the factory behind `instances.mesh` (the engine entry does this on import).
import "../../../packages/engine/src/agent-api/nodes/instancedMesh";
import { interactions } from "../../../packages/engine/src/agent-api/nodes/interactions";
import { geometry } from "../../../packages/engine/src/agent-api/nodes/geometry";
import { lights } from "../../../packages/engine/src/agent-api/nodes/lights";
import { effects } from "../../../packages/engine/src/agent-api/nodes/effects.composite";
import { material } from "../../../packages/engine/src/agent-api/nodes/material";
import { model, unsafeModelUrl } from "../../../packages/engine/src/agent-api/nodes/model";
import { qrPrimitiveGeometryOptions } from "../../../packages/engine/src/agent-api/compiler/geometry";
import { createProductionModelInstanceTransforms, createProductionPrimitiveGeometry, createProductionRuntimePrimitiveEntries, qrPrimitiveMeshFor } from "../../../packages/engine/src/agent-api/compiler/primitives";
import { createProductionRuntimeRendererInput } from "../../../packages/engine/src/agent-api/compiler/renderInput";
import { lowerEffectNode } from "../../../packages/engine/src/production-runtime/effects/EffectNodeLowering";
import { createProductionRuntimeEnvironmentFog } from "../../../packages/engine/src/agent-api/compiler/fog";
import { createAuraRuntimeNodeRegistry } from "../../../packages/engine/src/agent-api/app/runtimeNodes";
import { createProductionRuntimeCollectedLights } from "../../../packages/engine/src/agent-api/compiler/observations";
import { quantizeAuraGeometry, dequantizeAuraGeometry } from "../../../packages/engine/src/agent-api/geometry/MeshCompression";
import { collectPrd02Lights, physicalLightDescriptor, updateRuntimePhotometricLights } from "../../../packages/engine/src/agent-api/compiler/lights";
import { applyModelTintBridge } from "../../../packages/engine/src/agent-api/compiler/modelMaterials";
import { Prd03PostSurface, mapBloomOptionsV2 } from "../../../packages/engine/src/agent-api/postBridge";
import { registeredPostPasses } from "../../../packages/rendering/src/contracts/post";
import { resolvePostAntiAlias } from "../../../packages/rendering/src/post/PostAntiAlias";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import { collectAuraSceneEvidence } from "../../../packages/engine/src/agent-api/sceneEvidence";
import { camera } from "../../../packages/engine/src/agent-api/nodes/camera";
import { resolveCameraFrame } from "../../../packages/engine/src/agent-api/compiler/camera";
import { createFromSpecRig } from "../../../packages/engine/src/agent-api/camera/rigs/fromSpec";
import type { AuraPrimitiveNode, AuraModelNode } from "../../../packages/engine/src/agent-api/nodes/types";

const modelAsset = unsafeModelUrl("/fixtures/probe.glb");
const triangle = { kind: "aura-custom-geometry" as const, positions: [[0, 0, 0], [1, 0, 0], [0, 1, 0]] as const, indices: [0, 1, 2] };
const baseTransforms = [{ position: [0, 0, 0] as const }];
const qr = qrPrimitiveGeometryOptions(resolveQrFlags({}), undefined, {});

function build(row: OptionCoverageRow, value: unknown): any {
  const option = { [row.field]: value };
  switch (row.builder) {
    case "effects.fog": return effects.fog(option);
    case "effects.bloom": return effects.bloom(option);
    case "effects.toon": return effects.toon(option);
    case "lights.directional": return lights.directional(option);
    case "lights.key": return lights.key(option);
    case "lights.studio": return lights.studio(option);
    case "lights.hemisphere": return lights.hemisphere(option);
    case "geometry.define": return geometry.define({ positions: triangle.positions, indices: triangle.indices, ...option });
    case "geometry.custom": return geometry.custom(triangle, option);
    case "instances.cylinder": return instances.cylinder({ transforms: baseTransforms, ...option });
    case "instances.cone": return instances.cone({ transforms: baseTransforms, ...option });
    case "instances.model": return instances.model(modelAsset, { transforms: baseTransforms, ...option });
    case "interactions.orbit": return interactions.orbit(option);
    case "model": return model(modelAsset, option);
    case "material.pbr": return material.pbr(option);
    case "material.metal": return material.metal(option);
    case "interactions.hover": return interactions.hover(option);
    case "material.custom": return material.custom({
      glsl: { fragment: "out vec4 outColor; void main(){outColor=vec4(strength * float(TINT));}" },
      uniforms: { strength: { type: "f32", value: 0.5 } }, defines: { TINT: 1 }, ...option
    });
    case "primitives.box": return primitives.box(option);
    case "primitives.capsule": return primitives.capsule(option);
    case "primitives.cylinder": return primitives.cylinder(option);
    case "primitives.cone": return primitives.cone(option);
    // A shape needs an outline to build at all; the probed option overrides it when it is `params`.
    case "primitives.shape": return primitives.shape({ params: { shape: [[0, 0], [1, 0], [1, 1], [0, 1]] }, ...option });
    case "primitives.extrude": return primitives.extrude({ params: { shape: [[0, 0], [1, 0], [1, 1], [0, 1]], depth: 1, bevelEnabled: false }, ...option });
    case "primitives.plane": return primitives.plane(option);
    case "primitives.sphere": return primitives.sphere(option);
    case "primitives.torusKnot": return primitives.torusKnot(option);
    case "instances.box": return instances.box({ transforms: baseTransforms, ...option });
    case "instances.sphere": return instances.sphere({ transforms: baseTransforms, ...option });
    case "lights.point": return lights.point(option);
    case "lights.spot": return lights.spot(option);
    case "material.lambert": return material.lambert(option);
    case "material.physical": return material.physical(option);
    case "material.emissive": return material.emissive(option);
    case "material.ceramic": return material.ceramic(option);
    case "effects.particles": return effects.particles(option);
    case "effects.flipbook": return effects.flipbook(option);
    case "material.shadow": return material.shadow(option);
    // s10-post: the pass source is supplied unless the probed field is the source itself.
    case "effects.shaderPass": return effects.shaderPass({
      ...(["viewport", "loadOp"].includes(row.field) ? { destination: () => { throw new Error("Destination resolved before draw"); } } : {}),
      ...(row.field === "glsl" || row.field === "fragment" ? {} : { glsl: "void main() { outColor = texture(u_color, v_uv); }" }), ...option });
    case "effects.antiAlias": return effects.antiAlias(option);
    case "effects.chain": return effects.chain({ passes: [effects.shaderPass({ name: "probe-default", glsl: "void main() { outColor = texture(u_color, v_uv); }" })], ...option });
    default: throw new Error(`No consumer fixture for ${row.builder}`);
  }
}

function observe(row: OptionCoverageRow, value: unknown): unknown {
  if (row.observation === "instancedMesh.geometryBounds") {
    // The geometry input of instances.mesh is its first argument, not an options object.
    const input = row.field === "primitive" ? { primitive: value } : { primitive: "cone", params: value };
    const mesh = instances.mesh(input as never, undefined, 1);
    try {
      const bounds = mesh.state.boundingBox();
      return JSON.stringify({ vertices: mesh.state.geometries[0]!.vertexBuffer.vertexCount, width: Math.round((bounds.max[0] - bounds.min[0]) * 1e5) / 1e5 });
    } finally { mesh.state.dispose(); }
  }
  // "store" is the sole allowed store operation and is also the default on side targets.
  // Its explicit presence changes validation when a pass has no destination.
  if (row.observation === "shaderPass.destinationRequired") {
    if (value === undefined) return build(row, value).storeOp;
    expect(() => build(row, value)).toThrow(/storeOp require a destination/);
    return "destination-required";
  }
  if (row.observation?.startsWith("surfaceProbe.")) {
    const factory = row.builder === "material.metal" ? material.metal : material.pbr;
    const spec = factory({
      ...(row.field === "emissiveProfile" ? { emissive: "#ffee00" } : {}),
      [row.field]: value
    });
    if (row.field === "primitiveGraph") return compilePrimitiveControl(spec.primitiveGraph!, "points")(0).sizeOrAngle;
    if (row.field === "shadowLightIds") return surfaceOutputs(spec).shadowLightIds;
    const box = primitives.box({ material: spec });
    if (row.field === "allowOverride" || row.field === "userData") {
      const authored = scene().add(box);
      if (row.field === "allowOverride") authored.overrideMaterial(material.pbr({ color: "#abc123" }));
      const snapshot = authored.toJSON().nodes[0] as AuraPrimitiveNode;
      return row.field === "allowOverride" ? snapshot.material?.color : snapshot.material?.userData?.tag;
    }
    const output = createProductionRuntimePrimitiveEntries([box.toJSON()])[0]!.resources[0]!.material;
    try {
      if (row.field === "envMapRotation") applyMaterialStandardSlots(output, spec);
      const key = row.observation.slice("surfaceProbe.".length);
      if (key.startsWith("u_")) return output.getParameter(key);
      return output.renderState[key as keyof typeof output.renderState];
    } finally { output.dispose(); }
  }
  if (row.builder === "material.custom" && [
    "depthStages", "dithering", "forceSinglePass", "lightVisibility", "precision", "programRevision",
    "rawAttributes", "rawTransforms", "requiredFeatures", "shadowDepth", "shadowDistance", "skinningStages",
    "toneMapped", "uniformGroups", "wgslPatch"
  ].includes(row.field)) {
    const paired = {
      glsl: { vertex: "void main(){gl_Position=modelViewProjectionMatrix*vec4(position,1.0);}", fragment: "out vec4 color; void main(){color=vec4(1.0);}" },
      wgsl: { vertex: "@vertex fn vs_main(@location(0) p:vec3f)->@builtin(position) vec4f{return aura.u_modelViewProjection*vec4f(p,1.0);}", fragment: "@fragment fn fs_main()->@location(0) vec4f{return vec4f(1.0);}" }
    };
    const raw = {
      rawAttributes: { a_position: 0 },
      glsl: {
        vertex: "#version 300 es\nlayout(location=0) in vec3 a_position;\nuniform mat4 u_modelViewProjection;\nvoid main(){gl_Position=u_modelViewProjection*vec4(a_position,1.);}",
        fragment: "#version 300 es\nprecision highp float;\nout vec4 color;\nvoid main(){color=vec4(1.0);}"
      },
      wgsl: {
        vertex: "struct Data {u_modelViewProjection:mat4x4<f32>,}\n@group(0) @binding(0) var<uniform> data:Data;\n@vertex fn vs(@location(0) p:vec3<f32>)->@builtin(position) vec4<f32>{return data.u_modelViewProjection*vec4<f32>(p,1.);}",
        fragment: "@fragment fn fs()->@location(0) vec4<f32>{return vec4<f32>(1.0);}"
      },
      rawTransforms: ["u_modelViewProjection"] as const
    };
    const base = row.field.startsWith("raw") ? raw
      : row.field === "wgslPatch" ? { ...paired, wgsl: { ...paired.wgsl, fragment: "#include <gain>\n@fragment fn fs_main()->@location(0) vec4f{return vec4f(gain());}" } }
      : row.field === "lightVisibility" ? {
        glsl: { fragment: "out vec4 color; void main(){color=vec4(a3dLightVisibility(0, vec3(0.0), vec3(0.0,1.0,0.0), gl_FragCoord.xyz));}" },
        wgsl: { fragment: "@fragment fn fs_main(@builtin(position) p:vec4f)->@location(0) vec4f{return vec4f(a3dLightVisibility(0, vec3f(0.0), vec3f(0.0,1.0,0.0), p.xyz));}" }
      }
      : row.field === "skinningStages" ? { ...paired, castShadow: true, depthStages: paired }
      : { ...paired, castShadow: true };
    const create = () => new CustomProbeShader(material.custom({ ...base, [row.field]: value }).custom!);
    // Incompatible declarations must fail against the same unchanged source pair.
    const diagnostic = { rawAttributes: /missing input a_position at location 1/, rawTransforms: /invalid engine transform u_modelMatrix/, requiredFeatures: /missing required feature skinning/ };
    if (Object.hasOwn(diagnostic, row.field) && value === row.probeValueB) {
      expect(create).toThrow(diagnostic[row.field as keyof typeof diagnostic]);
      return "rejected";
    }
    const compiled = create();
    try {
      const library = new CustomProbeLibrary();
      switch (row.field) {
        case "dithering": case "toneMapped": case "forceSinglePass": return compiled.renderState[row.field];
        case "precision": case "lightVisibility": return compiled.sources.glsl.fragment;
        case "wgslPatch": return compiled.sources.wgsl!.fragment;
        case "programRevision": return compiled.shaderKey;
        case "uniformGroups": return compiled.uniformGroups.map(group => group.name);
        case "shadowDepth": case "depthStages": return library.compileSource(compiled.customDepthShaderKey!).fragment;
        case "shadowDistance": return library.compileSource(compiled.customDistanceShaderKey!).fragment;
        case "skinningStages": return library.compileSource(compiled.graphSkinningShaderKeys!.eight).fragment;
        case "rawAttributes": case "rawTransforms": case "requiredFeatures": return "accepted";
      }
    } finally { compiled.dispose(); }
  }
  const built = build(row, value);
  if (row.observation === "light.trackedDirection") {
    const lamp = built.runtime({ id: "lamp" }).toJSON();
    const snapshot = scene().add(lamp).add(primitives.box().runtime({ id: "left" })).add(primitives.box().runtime({ id: "right" })).toJSON();
    const runtime = createAuraRuntimeNodeRegistry(snapshot);
    runtime.require("left").setPosition(-2, 0, 0);
    runtime.require("right").setPosition(2, 0, 0);
    const collected = createProductionRuntimeCollectedLights(snapshot, resolveQrFlags({ options: { A3D_QR_COMPILER: true, A3D_QR_LIGHTING: true } }));
    updateRuntimePhotometricLights([lamp], runtime, collected, 0);
    return collected[0]!.direction;
  }
  if (row.builder === "effects.toon") {
    const surface = new Prd03PostSurface(resolveQrFlags({ options: { A3D_QR_POST: true } }));
    surface.addPostPass(built);
    try {
      const descriptor = registeredPostPasses().find((pass) => pass.id === `prd03.custom.${built.name}`);
      if (!descriptor) throw new Error("toon pass was not registered");
      if (row.field === "name") return descriptor.id;
      return descriptor.uniforms?.({} as never)[row.field === "bands" ? "u_bands" : row.field === "outline" ? "u_outline" : "u_texel"];
    } finally { surface.dispose(); }
  }
  if (row.builder === "effects.shaderPass") {
    // The consumer is the post-pass descriptor the renderer runs (the custom pass registry).
    const surface = new Prd03PostSurface(resolveQrFlags({ options: { A3D_QR_POST: true } }));
    surface.addPostPass(built);
    try {
      const descriptor = registeredPostPasses().find((pass) => pass.id === `prd03.custom.${built.name}`);
      if (!descriptor) throw new Error("shader pass was not registered");
      switch (row.observation) {
        case "shaderPass.descriptor.vertex": return descriptor.vertex;
        case "shaderPass.descriptor.destination": return [descriptor.destination, descriptor.swap];
        case "shaderPass.descriptor.viewport": return descriptor.viewport;
        case "shaderPass.descriptor.loadOp": return descriptor.loadOp;
        case "shaderPass.descriptor.id": return descriptor.id;
        case "shaderPass.descriptor.fragment.glsl": return descriptor.fragment.glsl;
        case "shaderPass.descriptor.fragment.wgsl": return descriptor.fragment.wgsl;
        case "shaderPass.descriptor.uniforms": return descriptor.uniforms?.({} as never);
        case "shaderPass.descriptor.textures": return Object.keys(descriptor.textures?.({} as never) ?? {});
        case "shaderPass.descriptor.inputs": return descriptor.inputs;
        case "shaderPass.descriptor.insertAt": return [descriptor.insertAt, descriptor.space];
        case "shaderPass.descriptor.order": return descriptor.order;
        case "shaderPass.descriptor.enabled": return descriptor.enabled?.({} as never);
        case "shaderPass.descriptor.saveAs": return descriptor.saveAs;
        case "shaderPass.descriptor.source": return descriptor.source;
        case "shaderPass.descriptor.reads": return descriptor.reads;
        case "shaderPass.descriptor.swap": return descriptor.swap;
        case "shaderPass.descriptor.scale": return descriptor.scale;
        case "shaderPass.descriptor.outputs": return descriptor.outputs;
        // A mask is lowered into the pass: its buffer becomes a read and its invert/opacity a uniform.
        case "shaderPass.descriptor.mask": return [descriptor.reads, descriptor.uniforms?.({} as never), descriptor.fragment.glsl.includes("a3d_maskedMain")];
        default: throw new Error(`No shader pass consumer for ${row.observation}`);
      }
    } finally { surface.dispose(); }
  }
  if (row.builder === "effects.antiAlias") {
    // The consumer is the resolver the compiler calls with the authored mode (high tier, 1 megapixel, static scene).
    const node = built.toJSON() as { readonly mode?: string };
    return resolvePostAntiAlias({ settings: QUALITY_TIERS.high, tier: "high", authored: node.mode as never, renderPixels: 1_000_000, velocity: { moving: 0, movingWithHistory: 0 } });
  }
  if (row.builder === "effects.chain") {
    const surface = new Prd03PostSurface(resolveQrFlags({ options: { A3D_QR_POST: true } }));
    const before = new Set(registeredPostPasses());
    const chain = surface.addChain(built);
    try {
      const descriptors = registeredPostPasses().filter((pass) => !before.has(pass));
      if (descriptors.length === 0) throw new Error("chain registered no pass");
      switch (row.observation) {
        case "postChain.descriptors.id": return descriptors.map((pass) => pass.id);
        case "postChain.descriptors.insertAt": return descriptors.map((pass) => [pass.insertAt, pass.space]);
        case "postChain.descriptors.order": return descriptors.map((pass) => pass.order);
        case "postChain.descriptors.enabled": return descriptors.map((pass) => pass.enabled?.({} as never));
        default: throw new Error(`No chain consumer for ${row.observation}`);
      }
    } finally { chain.dispose(); surface.dispose(); }
  }
  if (row.builder === "geometry.define") {
    if (row.field === "sourceParts") return dequantizeAuraGeometry(quantizeAuraGeometry(built)).sourceParts;
    const mesh = createProductionPrimitiveGeometry(geometry.custom(built).toJSON());
    try {
      if (row.field === "bounds") return mesh.bounds;
      if (row.field === "indices") return Array.from(mesh.indexBuffer!.data);
      const semantic = row.field === "positions" ? "position" : "normal";
      return [0, 1, 2].flatMap((index) => [...mesh.vertexBuffer.getAttribute(index, semantic)]);
    } finally { mesh.dispose(); }
  }
  if (row.builder === "material.custom") {
    const entry = createProductionRuntimePrimitiveEntries([primitives.box({ material: built }).toJSON()])[0]!;
    const output = entry.resources[0]!.material as import("../../../packages/engine/src/agent-api/compiler/customMaterial").AuraCustomShaderMaterial;
    try {
      switch (row.field) {
        case "glsl": case "defines": case "fog": case "receiveShadow": case "sceneDepth": return output.sources.glsl.fragment;
        case "wgsl": return output.sources.wgsl?.fragment;
        case "uniforms": return output.getParameter("u_strength");
        case "side": return output.renderState.cullMode;
        case "transparent": return output.renderState.blend;
        case "blending": return output.renderState.blendMode;
        case "depthWrite": return output.renderState.depthWrite;
        case "depthTest": return output.renderState.depthTest;
        case "depthFunc": return output.renderState.depthCompareV2;
        case "polygonOffset": return output.renderState.polygonOffset;
        case "colorWrite": return output.renderState.colorWrite;
        case "stencil": return output.renderState.stencil;
        case "blendEquation": return output.renderState.blendMode;
        case "shadowSide": return output.renderState.shadowCullMode;
        case "wireframe": return materialDrawsWireframe(output);
        default: throw new Error(`No custom material consumer for ${row.field}`);
      }
    } finally { output.dispose(); }
  }
  if (row.observation?.startsWith("classic.")) {
    // A classic material compiles to a custom-shader material: read the uniform or the render state it lowers to.
    const entry = createProductionRuntimePrimitiveEntries([primitives.box({ material: built }).toJSON()])[0]!;
    const output = entry.resources[0]!.material;
    try {
      const key = row.observation.slice("classic.".length);
      if (key === "shadowCullMode") return output.renderState.shadowCullMode;
      const value = [...output.getParameters()].find(([name]) => name === key || name.endsWith(key.replace(/^u_/, "")))?.[1];
      if (value === undefined) throw new Error(`No classic material parameter for ${key}`);
      return Array.from(value as ArrayLike<number>);
    } finally { output.dispose(); }
  }
  if (row.builder === "material.pbr" || row.builder === "material.metal") {
    const entry = createProductionRuntimePrimitiveEntries([primitives.box({ material: built }).toJSON()])[0]!;
    const param = row.observation === "pbr.color" ? "u_baseColor" : `u_${row.field}`;
    return entry.resources[0]!.material.getParameter(param);
  }
  if (row.observation?.startsWith("material.u_")) {
    const entry = createProductionRuntimePrimitiveEntries([primitives.box({ material: built }).toJSON()])[0]!;
    return entry.resources[0]!.material.getParameter(row.observation.slice("material.".length));
  }
  const node = built.toJSON();
  if (row.observation === "effect.lowered") {
    // The scene-node particle emitter is lowered by the production effect system; only the options it reads can change this.
    return JSON.stringify(lowerEffectNode(node), (_key, value) => value instanceof Float32Array ? Array.from(value) : value);
  }
  if (row.observation === "interaction.hoverTargets") return collectAuraSceneEvidence(scene().add(built).toJSON()).interactions.hoverTargets;
  if (row.observation?.startsWith("fog.")) {
    const fog = createProductionRuntimeEnvironmentFog(scene().add(node).toJSON());
    if (!fog) throw new Error("fog consumer did not produce a fog input");
    return fog[row.field as "color" | "density"];
  }
  if (row.observation?.startsWith("bloom.")) {
    const result = mapBloomOptionsV2(node, 5).options;
    return result[row.field === "radius" ? "scatter" : row.field as "threshold" | "intensity"];
  }
  if (row.observation?.startsWith("hemisphere.")) {
    const resolved = collectPrd02Lights(scene().add(node).toJSON()).hemisphere[0]!;
    return resolved[row.observation.slice("hemisphere.".length) as "skyColor" | "groundColor" | "intensity" | "name" | "direction"];
  }
  if (row.observation?.startsWith("light.")) {
    const descriptor = physicalLightDescriptor(node, node.name ?? "studio");
    if (!descriptor) throw new Error("light consumer did not produce a descriptor");
    const key = row.observation.slice("light.".length);
    return descriptor[key === "shadow" ? "shadowRequested" : key === "range" ? "range" : key as "name" | "intensity" | "color" | "position" | "direction" | "decay" | "spotAngle"];
  }
  if (row.observation?.startsWith("orbit.")) {
    const snapshot = scene().camera(camera.orbit({ target: [0, 0, 0], position: [3, 2, 3] })).add(built).toJSON();
    const frame = resolveCameraFrame(snapshot, snapshot.camera, 1000);
    return row.field === "target" ? frame.target : frame.eye;
  }
  if (row.observation === "model.material") return applyModelTintBridge(node);
  if (row.observation === "model.instances") {
    const modelNode = node as AuraModelNode;
    return Array.from(createProductionModelInstanceTransforms(modelNode.instances!, modelNode, { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] }, 0));
  }
  const primitiveNode = node as AuraPrimitiveNode;
  if (row.observation === "primitive.segments") return qrPrimitiveMeshFor(primitiveNode, qr)!.positions.length;
  if (row.observation === "primitive.coneBaseWidth") {
    // Width of the compiled cone mesh along X: twice `params.radius`.
    const positions = qrPrimitiveMeshFor(primitiveNode, qr)!.positions;
    let min = Infinity, max = -Infinity;
    for (let i = 0; i < positions.length; i += 3) { min = Math.min(min, positions[i]!); max = Math.max(max, positions[i]!); }
    return Math.round((max - min) * 1e5) / 1e5;
  }
  if (row.observation === "primitive.geometryBounds") {
    // Bounds of the geometry the node builds: the outline's extent, and the extrusion depth along Z.
    const geometry = createProductionPrimitiveGeometry(primitiveNode);
    try {
      return [...geometry.bounds.min, ...geometry.bounds.max].map((value) => Math.round(value * 1e5) / 1e5);
    } finally {
      geometry.dispose();
    }
  }
  const snapshot = scene().add(primitiveNode).toJSON();
  const entries = createProductionRuntimePrimitiveEntries([primitiveNode], qr);
  const input = createProductionRuntimeRendererInput(snapshot, { width: 640, height: 360 } as HTMLCanvasElement, [], entries, 0, undefined, new Set(), { color: [0, 0, 0], intensity: 0 }, []);
  const item = [...(input.source.collectRenderItems?.() ?? [])][0]!;
  switch (row.observation) {
    case "primitive.name": return item.label;
    case "primitive.material.color": return item.material?.getParameter("u_baseColor");
    case "primitive.size": return Array.from(item.modelMatrix as ArrayLike<number>);
    case "primitive.castShadow": return item.castShadow;
    case "instances.transforms": return Array.from(item.instanceTransforms!);
    case "instances.attributes": return Array.from(item.instanceAttributes![0]!.data);
    case "instances.colors": return Array.from(item.instanceColors!);
    default: throw new Error(`No consumer observation for ${row.observation}`);
  }
}

/**
 * Observations exercised by the dedicated S5-WP19-04 probe suite
 * (tests/qr/prd15/compiler/optionProbes.test.ts: compiled render items, the
 * v2 bloom pipeline, toon pass uniforms, actor/instance model matrices and the
 * live fog), by optionProbes.misc.test.ts (`consumer.*`), by
 * optionProbes.textures.test.ts (`texturedMaterial.*`, `materialDiagnostics.*`), by
 * optionProbes.models.test.ts (`actor.*`, loaded-GLB actors) or by
 * tests/unit/agent-api/pointer-interaction-target.test.ts.
 */
const DEDICATED_OBSERVATION = /^(renderItem\.|actor\.|consumer\.|texturedMaterial\.|materialDiagnostics\.|bloom\.v2\.|toon\.(uniform\.|fragment$|order$)|model\.(matrix|instanceMatrices)$|fog\.live\.|interaction\.pointerTarget$)/;

describe("typed option probes and real consumers", () => {
  const rows = OPTION_COVERAGE_ROWS.filter((row) => row.disposition === "runtime" && !DEDICATED_OBSERVATION.test(row.observation ?? ""));
  it("copies source ranges and rejects invalid draw and vertex spans before quantization", () => {
    const part = { sourceId: 7, start: 0, count: 3, vertexStart: 0, vertexCount: 3 };
    const spec = geometry.define({ ...triangle, sourceParts: [part] });
    part.sourceId = 9;
    expect(spec.sourceParts?.[0]?.sourceId).toBe(7);
    for (const invalid of [{ start: 1 }, { vertexCount: 4 }, { count: -1 }, { vertexStart: 0.5 }]) {
      expect(() => geometry.define({ ...triangle, sourceParts: [{ ...part, ...invalid }] })).toThrow(/source part/);
    }
  });
  it("registers a useful set of consumer probes", () => { expect(rows.length).toBeGreaterThan(30); });
  it.each(rows.map((row) => [`${row.builder}.${row.field}`, row] as const))("%s reaches its named consumer", (_name, row) => {
    expect(row.observation).toBeTruthy();
    expect(observe(row, row.probeValueA), `${row.builder}.${row.field} -> ${row.observation}`).not.toEqual(observe(row, row.probeValueB));
  });

  it("pins independent numerical outcomes instead of accepting any changed input", () => {
    const row = (builder: string, field: string) => OPTION_COVERAGE_ROWS.find((r) => r.builder === builder && r.field === field)!;
    expect(observe(row("effects.fog", "density"), 0.05)).toBeCloseTo(0.05);
    expect(observe(row("effects.fog", "density"), 0.25)).toBeCloseTo(0.25);
    expect(observe(row("effects.bloom", "radius"), 0.2)).toBeCloseTo(0.2);
    expect(observe(row("lights.directional", "shadow"), false)).toBe(false);
    expect(observe(row("lights.directional", "shadow"), true)).toBe(true);
    // s10-post: a pass's options arrive on the descriptor with their values, and a chain keeps list order.
    expect(observe(row("effects.shaderPass", "uniforms"), { u_amount: 0.75 })).toEqual({ u_amount: 0.75 });
    expect(observe(row("effects.shaderPass", "scale"), 0.25)).toBe(0.25);
    expect(observe(row("effects.shaderPass", "insertAt"), "after-tonemap")).toEqual(["after-tonemap", "display"]);
    expect(observe(row("effects.shaderPass", "enabled"), false)).toBe(false);
    expect(observe(row("effects.chain", "order"), 500)).toEqual([500]);
    expect(observe(row("effects.antiAlias", "mode"), "smaa")).toEqual({ mode: "smaa", sampleCount: 1 });
    expect(observe(row("effects.antiAlias", "mode"), "off")).toEqual({ mode: "off", sampleCount: 1 });
    expect(observe(row("effects.chain", "passes"), [effects.shaderPass({ name: "b", glsl: "void main() { outColor = vec4(1.0); }" }), effects.shaderPass({ name: "a", glsl: "void main() { outColor = vec4(0.5); }" })]))
      .toEqual([expect.stringMatching(/\.b$/), expect.stringMatching(/\.a$/)]);
    const instanceMatrix = observe(row("instances.cylinder", "transforms"), [{ position: [2, 1, -1] }]) as number[];
    expect(instanceMatrix.slice(12, 15)).toEqual([2, 1, -1]);
    // The cone is unit-sized by default (base 1 across); params.radius sets the base radius of the mesh.
    expect(observe(row("primitives.cone", "params"), undefined)).toBe(1);
    expect(observe(row("primitives.cone", "params"), { radius: 1 })).toBe(2);
    expect((observe(row("primitives.cone", "position"), [2, 1, -1]) as number[]).slice(12, 15)).toEqual([2, 1, -1]);
    expect(JSON.parse(observe(row("instances.mesh", "params"), { radius: 1 }) as string).width).toBe(2);
    expect(JSON.parse(observe(row("instances.mesh", "primitive"), "box") as string)).toEqual({ vertices: 24, width: 1 });
  });

  it("rejects unsupported shape parameters with actionable options", () => {
    const row = OPTION_COVERAGE_ROWS.find((r) => r.disposition === "unsupported" && r.builder === "primitives.plane")!;
    // interactions.pointer({ target }) gained a runtime consumer (pointer-interaction-target.test.ts).
    const pointer = OPTION_COVERAGE_ROWS.find((r) => r.builder === "interactions.pointer" && r.field === "target")!;
    expect(pointer.disposition).toBe("runtime");
    expect(row.reason).toContain("size");
    expect(() => primitives.plane({ params: row.probeValueB as never })).toThrow(/Supported params: widthSegments, heightSegments/);
  });
});

describe("option discovery and ownership", () => {
  it("discovers nested calls without treating their inner keys as outer options", () => {
    const markdown = '```ts\nprimitives.box({ name: "box", material: material.pbr({ color: "#fff" }) })\n```';
    const found = documentedOptionReferences(markdown, "example.md");
    expect(found.map((r) => `${r.builder}.${r.field}`).sort()).toEqual(["material.pbr.color", "primitives.box.material", "primitives.box.name"]);
    const game = '```ts\nconst effects = game.effects({});\neffects.hitSpark([0, 0, 0], { ownerId: "p" });\neffects.fog({ density: 0.1 });\n```';
    expect(documentedOptionReferences(game, "game.md").map((r) => `${r.builder}.${r.field}`)).toEqual(["effects.fog.density"]);
    const positional = '```ts\ngeometry.custom({ positions: [0, 0, 0] }, { name: "mesh" });\n```';
    expect(documentedOptionReferences(positional, "mesh.md").map((r) => `${r.builder}.${r.field}`)).toEqual(["geometry.custom.name"]);
    const spread = documentedOptionReferences('```ts\nprimitives.box({ ...defaults });\n```', "dynamic.md");
    expect(auditOptionProbes(spread, [])[0]?.detail).toContain("primitives.box.*");
    const conditional = documentedOptionReferences('```ts\ninteractions.pointer(target ? { target } : {});\n```', "conditional.md");
    expect(conditional.map((r) => `${r.builder}.${r.field}`)).toEqual(["interactions.pointer.target"]);
    const signature = documentedOptionReferences('```ts\neffects.shaderPass({ name?, glsl? | fragment?: { glsl?, wgsl? } });\n```', "api.md");
    expect(signature).toEqual([]);
  });

  // The generated docs/api/public-api.md dumps each declaration inside one ```ts fence. A JSDoc `@example` inside it carries
  // its own fence, written ` * ```ts` in the comment. Those lines are comment text, not fences, so the declaration block stays
  // one block that parses as code, in which the examples are comments and name no option.
  const NESTED_REFERENCE = [
    "## @aura3d/engine",
    "",
    "```ts",
    "export declare const primitives: {",
    "    /**",
    "     * A sphere.",
    "     *",
    "     * @example",
    "     * ```ts",
    "     * import { primitives } from \"@aura3d/engine\";",
    "     * const ball = primitives.sphere({ name: \"ball\" });",
    "     * ```",
    "     */",
    "    readonly sphere: (options?: AuraPrimitiveOptions) => AuraNodeBuilder<AuraPrimitiveNode>;",
    "    /**",
    "     * A thin ring.",
    "     *",
    "     * @example",
    "     * ```ts",
    "     * import { primitives } from \"@aura3d/engine\";",
    "     * const hoop = primitives.torus({ name: \"hoop\", size: 3 });",
    "     * ```",
    "     */",
    "    readonly torus: (options?: AuraPrimitiveOptions) => AuraNodeBuilder<AuraPrimitiveNode>;",
    "};",
    "```",
    "",
    "Prose after the block.",
    ""
  ].join("\n");

  it("reads a declaration dump with fenced JSDoc examples as one block, not as documentation of options", () => {
    expect(codeBlocks(NESTED_REFERENCE)).toHaveLength(1);
    expect(codeBlocks(NESTED_REFERENCE)[0]).toContain("readonly torus");
    expect(documentedOptionReferences(NESTED_REFERENCE, "docs/api/public-api.md")).toEqual([]);
  });

  it("still reads authored fences: at the start of a line, indented in a list item, and several in one document", () => {
    const authored = [
      "Intro.",
      "",
      "```ts",
      "primitives.box({ name: \"box\" });",
      "```",
      "",
      "1. A list item:",
      "",
      "   ```typescript",
      "   lights.key({ intensity: 2 });",
      "   ```",
      "",
      "```sh",
      "pnpm build",
      "```",
      ""
    ].join("\n");
    expect(codeBlocks(authored)).toHaveLength(2);
    expect(documentedOptionReferences(authored, "guide.md").map((r) => `${r.builder}.${r.field}`).sort()).toEqual(["lights.key.intensity", "primitives.box.name"]);
  });

  it("fails missing, duplicate, unverified and reasonless unsupported probes", () => {
    const refs = documentedOptionReferences('```ts\nprimitives.box({ size: 2 })\n```', "example.md");
    expect(auditOptionProbes(refs, []).map((f) => f.detail)).toContain("primitives.box.size has no typed consumer probe");
    const rows = [
      { builder: "primitives.box", field: "size", disposition: "unverified" as const, observation: "pending" },
      { builder: "primitives.box", field: "size", disposition: "unsupported" as const, observation: "error" }
    ];
    const findings = auditOptionProbes(refs, rows).map((f) => f.detail).join("\n");
    expect(findings).toContain("duplicate probe");
    expect(findings).toContain("actionable reason");
    expect(auditOptionProbes(refs, [rows[0]!]).map((f) => f.detail).join("\n")).toContain("unverified evidence only");
    expect(readOptionProbeSummaries('const primitive = forOptions<T>(); const rows = [primitive("primitives.box", "size", 1, 2, "primitive.size")];')[0]).toMatchObject({ builder: "primitives.box", field: "size", observation: "primitive.size", disposition: "runtime" });
  });

  it("discovers options passed through a const-bound object, not only inline literals", () => {
    const markdown = '```ts\nconst options = { size: 2, castShadow: true };\nconst alias = options;\nprimitives.box(alias);\nlet mutable = { name: "x" };\nprimitives.plane(mutable);\n```';
    expect(documentedOptionReferences(markdown, "bound.md").map((r) => `${r.builder}.${r.field}`).sort()).toEqual(["primitives.box.castShadow", "primitives.box.size"]);
  });

  it("derives every typed option of each probed builder from its public option type", () => {
    const inventory = typedOptionInventory(process.cwd());
    const keys = new Set(inventory.map((r) => `${r.builder}.${r.field}`));
    // Fields that no documented example spells out are still discovered.
    for (const key of ["material.pbr.clearcoat", "material.pbr.roughness", "lights.directional.shadow", "effects.toon.inkColor", "geometry.define.uvs", "primitives.box.receiveShadow"]) expect(keys.has(key), key).toBe(true);
    const gaps = typedOptionGaps(inventory, readOptionProbeSummaries(readFileSync("packages/engine/src/agent-api/compiler/optionCoverage.ts", "utf8")));
    // S5-WP19-04 closed: every typed option of every probed builder has a runtime probe or an
    // actionable unsupported row, so the type-driven audit reports no gap at all.
    // invariant: source must keep a runtime probe or actionable unsupported row in `optionCoverage.ts` for every typed option — no public builder option is accepted and silently ignored
    expect(gaps.map((f) => f.detail)).toEqual([]);
  }, 120_000);

  it("all documented options have downstream evidence or an actionable unsupported diagnostic", () => {
    expect(optionCoverageRule([], process.cwd(), { typed: false }).filter((finding) => finding.enforced)).toEqual([]);
  }, 120_000);
});

/* -------------------- the two 4.1.2 silent no-ops (WP-S.2) ------------------- */

describe("WP-S.2 spot checks", () => {
  const options = qrPrimitiveGeometryOptions(resolveQrFlags({}), undefined, {});
  const planeVertices = (params?: Record<string, number>): number => {
    const node = primitives.plane(params ? { params } : {}).toJSON() as unknown as AuraPrimitiveNode;
    return qrPrimitiveMeshFor(node, options)!.positions.length / 3;
  };

  it("plane widthSegments / heightSegments subdivide the mesh", () => {
    expect(planeVertices()).toBe(4);
    expect(planeVertices({ widthSegments: 8, heightSegments: 4 })).toBe((8 + 1) * (4 + 1));
    expect(planeVertices({ widthSegments: 2 })).toBe((2 + 1) * (1 + 1));
  });

  it("plane rejects a shape key that has no effect, naming the supported params", () => {
    expect(() => primitives.plane({ params: { radius: 2 } as never })).toThrow(/Supported params: widthSegments, heightSegments/);
  });

  it("orbit takes a node name or a world point through typed overloads", () => {
    expect(interactions.orbit().toJSON()).toMatchObject({ kind: "interaction", mode: "orbit" });
    expect(interactions.orbit({ target: "cube" }).toJSON()).toMatchObject({ target: "cube" });
    expect(interactions.orbit("cube").toJSON()).toMatchObject({ target: "cube" });
    expect(interactions.orbit([0, 1, 0]).toJSON()).toMatchObject({ targetPoint: [0, 1, 0] });
    expect(interactions.orbit({ target: [0, 1, 0], position: [1, 2, 3], autoRotate: true }).toJSON()).toMatchObject({
      targetPoint: [0, 1, 0], orbitPosition: [1, 2, 3], autoRotate: 0.5
    });
    expect((interactions.orbit({ target: "cube" }).toJSON() as { ignoredOptions?: unknown }).ignoredOptions).toBeUndefined();
    // Unknown keys are reported, not dropped.
    expect((interactions.orbit({ speed: 2 } as never).toJSON() as { ignoredOptions?: string[] }).ignoredOptions?.[0]).toMatch(/"speed"[\s\S]*Valid options: target, position, autoRotate/);
  });

  describe("interactions.orbit configures the orbit camera", () => {
    const base = camera.orbit({ target: [0, 0.8, 0], position: [3, 2, 3], distance: 4 });
    const frameOf = (spec: ReturnType<typeof camera.orbit>, nodes: unknown[], timeMs = 0) => {
      const builder = scene().camera(spec);
      for (const node of nodes) builder.add(node as never);
      const snapshot = builder.toJSON();
      return { spec: snapshot.camera, frame: resolveCameraFrame(snapshot, snapshot.camera, timeMs) };
    };

    it("a world point becomes the pivot and the eye keeps its offset", () => {
      const { frame } = frameOf(base, [interactions.orbit([1, 0, 2])]);
      expect(frame.target).toEqual([1, 0, 2]);
      expect(frame.eye).toEqual([4, 1.2, 5]);
    });

    it("position pins the eye", () => {
      const { frame } = frameOf(base, [interactions.orbit({ target: [1, 0, 2], position: [9, 9, 9] })]);
      expect(frame.target).toEqual([1, 0, 2]);
      expect(frame.eye).toEqual([9, 9, 9]);
    });

    it("autoRotate turns the eye around the pivot at radians per second, keeping its radius and height", () => {
      const rotating = [interactions.orbit({ autoRotate: Math.PI / 2 })];
      const start = frameOf(base, rotating, 0).frame;
      const quarter = frameOf(base, rotating, 1000).frame;
      const radius = (eye: readonly number[], target: readonly number[]) => Math.hypot(eye[0]! - target[0]!, eye[2]! - target[2]!);
      expect(start.eye).toEqual([3, 2, 3]);
      expect(quarter.eye[0]).toBeCloseTo(3, 6);
      expect(quarter.eye[2]).toBeCloseTo(-3, 6);
      expect(quarter.eye[1]).toBe(2);
      expect(radius(quarter.eye, quarter.target)).toBeCloseTo(radius(start.eye, start.target), 6);
    });

    it("the camera rig path produces the same pose as resolveCameraFrame", () => {
      const { spec, frame } = frameOf(base, [interactions.orbit({ target: [1, 0, 2], autoRotate: 1 })], 2500);
      const rig = createFromSpecRig(spec as never);
      expect(rig.continuous).toBe(true);
      const pose = rig.update({ time: 2500, subject: () => undefined } as never);
      for (let axis = 0; axis < 3; axis += 1) {
        expect(pose.position[axis]).toBeCloseTo(frame.eye[axis]!, 9);
        expect(pose.target[axis]).toBeCloseTo(frame.target[axis]!, 9);
      }
    });

    it("leaves non-orbit cameras and scenes without an orbit interaction untouched", () => {
      const perspective = camera.perspective({ position: [0, 1, 4], target: [0, 1, 0] });
      expect(frameOf(perspective as never, [interactions.orbit([5, 5, 5])]).spec).toBe(perspective);
      expect(frameOf(base, [interactions.orbit("cube")]).spec).toBe(base);
    });
  });
});
