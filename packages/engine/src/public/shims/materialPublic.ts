// Tree-shakeable ESM public `material` namespace for `@aura3d/engine`.
//
// Lean core builders (`basic`, `pbr`, `standard`, `custom`, `metal`, `glass`, ...)
// re-export directly from `materialTslBridge.ts` so minimal WebGL2 cube bundles
// retain 0 B of `@aura3d/rendering` or v6.4 shaders (`<= 34.87 KB gz`).
// All 22 v6.4 materials, 7 wet-urban materials, 43 pure presets, TSL nodes, and
// classic/full material builders resolve directly from their leaf modules in every
// external Rollup/Vite/esbuild production bundle without requiring `fullSurface.ts`.

import { material as fullMaterial } from "../../agent-api/nodes/material.js";
import { pureMaterialPresets } from "../../agent-api/nodes/materialPurePresets.js";

type M = typeof fullMaterial;

// ── Lean core builders (0 B rendering/assets cost) ──────────────────────────
export {
  basic,
  chrome,
  clearcoat,
  custom,
  emissive,
  fabric,
  glass,
  metal,
  neon,
  pbr,
  proceduralTexture,
  rubber,
  standard,
  studioGlass,
  studioMetal
} from "../../agent-api/nodes/materialTslBridge.js";

// ── Pure presets & procedural texture catalogue (0 B rendering/assets cost) ─
export { proceduralTextures } from "../../agent-api/nodes/materialPurePresets.js";

export function anodizedTitanium(...args: Parameters<M["anodizedTitanium"]>): ReturnType<M["anodizedTitanium"]> {
  return pureMaterialPresets.anodizedTitanium!(...args);
}
export function asphalt(...args: Parameters<M["asphalt"]>): ReturnType<M["asphalt"]> {
  return pureMaterialPresets.asphalt!(...args);
}
export function atmosphere(...args: Parameters<M["atmosphere"]>): ReturnType<M["atmosphere"]> {
  return pureMaterialPresets.atmosphere!(...args);
}
export function bark(...args: Parameters<M["bark"]>): ReturnType<M["bark"]> {
  return pureMaterialPresets.bark!(...args);
}
export function blackRubber(...args: Parameters<M["blackRubber"]>): ReturnType<M["blackRubber"]> {
  return pureMaterialPresets.blackRubber!(...args);
}
export function brick(...args: Parameters<M["brick"]>): ReturnType<M["brick"]> {
  return pureMaterialPresets.brick!(...args);
}
export function brushedMetal(...args: Parameters<M["brushedMetal"]>): ReturnType<M["brushedMetal"]> {
  return pureMaterialPresets.brushedMetal!(...args);
}
export function carPaint(...args: Parameters<M["carPaint"]>): ReturnType<M["carPaint"]> {
  return pureMaterialPresets.carPaint!(...args);
}
export function carbonFiber(...args: Parameters<M["carbonFiber"]>): ReturnType<M["carbonFiber"]> {
  return pureMaterialPresets.carbonFiber!(...args);
}
export function castIron(...args: Parameters<M["castIron"]>): ReturnType<M["castIron"]> {
  return pureMaterialPresets.castIron!(...args);
}
export function caustics(...args: Parameters<M["caustics"]>): ReturnType<M["caustics"]> {
  return pureMaterialPresets.caustics!(...args);
}
export function ceramic(...args: Parameters<M["ceramic"]>): ReturnType<M["ceramic"]> {
  return pureMaterialPresets.ceramic!(...args);
}
export function ceramicTile(...args: Parameters<M["ceramicTile"]>): ReturnType<M["ceramicTile"]> {
  return pureMaterialPresets.ceramicTile!(...args);
}
export function clearGlass(...args: Parameters<M["clearGlass"]>): ReturnType<M["clearGlass"]> {
  return pureMaterialPresets.clearGlass!(...args);
}
export function clearcoatPaint(...args: Parameters<M["clearcoatPaint"]>): ReturnType<M["clearcoatPaint"]> {
  return pureMaterialPresets.clearcoatPaint!(...args);
}
export function copy(...args: Parameters<M["copy"]>): ReturnType<M["copy"]> {
  return pureMaterialPresets.copy!(...args);
}
export function damascusSteel(...args: Parameters<M["damascusSteel"]>): ReturnType<M["damascusSteel"]> {
  return pureMaterialPresets.damascusSteel!(...args);
}
export function diamondPlate(...args: Parameters<M["diamondPlate"]>): ReturnType<M["diamondPlate"]> {
  return pureMaterialPresets.diamondPlate!(...args);
}
export function felt(...args: Parameters<M["felt"]>): ReturnType<M["felt"]> {
  return pureMaterialPresets.felt!(...args);
}
export function frostedGlass(...args: Parameters<M["frostedGlass"]>): ReturnType<M["frostedGlass"]> {
  return pureMaterialPresets.frostedGlass!(...args);
}
export function galvanizedZinc(...args: Parameters<M["galvanizedZinc"]>): ReturnType<M["galvanizedZinc"]> {
  return pureMaterialPresets.galvanizedZinc!(...args);
}
export function glowingEmissive(...args: Parameters<M["glowingEmissive"]>): ReturnType<M["glowingEmissive"]> {
  return pureMaterialPresets.glowingEmissive!(...args);
}
export function lacquer(...args: Parameters<M["lacquer"]>): ReturnType<M["lacquer"]> {
  return pureMaterialPresets.lacquer!(...args);
}
export function lightBeam(...args: Parameters<M["lightBeam"]>): ReturnType<M["lightBeam"]> {
  return pureMaterialPresets.lightBeam!(...args);
}
export function marble(...args: Parameters<M["marble"]>): ReturnType<M["marble"]> {
  return pureMaterialPresets.marble!(...args);
}
export function matteClay(...args: Parameters<M["matteClay"]>): ReturnType<M["matteClay"]> {
  return pureMaterialPresets.matteClay!(...args);
}
export function patina(...args: Parameters<M["patina"]>): ReturnType<M["patina"]> {
  return pureMaterialPresets.patina!(...args);
}
export function physical(...args: Parameters<M["physical"]>): ReturnType<M["physical"]> {
  return pureMaterialPresets.physical!(...args);
}
export function planet(...args: Parameters<M["planet"]>): ReturnType<M["planet"]> {
  return pureMaterialPresets.planet!(...args);
}
export function powderCoat(...args: Parameters<M["powderCoat"]>): ReturnType<M["powderCoat"]> {
  return pureMaterialPresets.powderCoat!(...args);
}
export function reflectiveFloor(...args: Parameters<M["reflectiveFloor"]>): ReturnType<M["reflectiveFloor"]> {
  return pureMaterialPresets.reflectiveFloor!(...args);
}
export function sandRipples(...args: Parameters<M["sandRipples"]>): ReturnType<M["sandRipples"]> {
  return pureMaterialPresets.sandRipples!(...args);
}
export function sneakerMesh(...args: Parameters<M["sneakerMesh"]>): ReturnType<M["sneakerMesh"]> {
  return pureMaterialPresets.sneakerMesh!(...args);
}
export function sneakerRubber(...args: Parameters<M["sneakerRubber"]>): ReturnType<M["sneakerRubber"]> {
  return pureMaterialPresets.sneakerRubber!(...args);
}
export function solarCorona(...args: Parameters<M["solarCorona"]>): ReturnType<M["solarCorona"]> {
  return pureMaterialPresets.solarCorona!(...args);
}
export function solarSun(...args: Parameters<M["solarSun"]>): ReturnType<M["solarSun"]> {
  return pureMaterialPresets.solarSun!(...args);
}
export function strata(...args: Parameters<M["strata"]>): ReturnType<M["strata"]> {
  return pureMaterialPresets.strata!(...args);
}
export function terrazzo(...args: Parameters<M["terrazzo"]>): ReturnType<M["terrazzo"]> {
  return pureMaterialPresets.terrazzo!(...args);
}
export function tooledLeather(...args: Parameters<M["tooledLeather"]>): ReturnType<M["tooledLeather"]> {
  return pureMaterialPresets.tooledLeather!(...args);
}
export function turnedMetal(...args: Parameters<M["turnedMetal"]>): ReturnType<M["turnedMetal"]> {
  return pureMaterialPresets.turnedMetal!(...args);
}
function materialWith(...args: Parameters<M["with"]>): ReturnType<M["with"]> {
  return pureMaterialPresets.with!(...args);
}
export { materialWith as with };
export function wovenFabric(...args: Parameters<M["wovenFabric"]>): ReturnType<M["wovenFabric"]> {
  return pureMaterialPresets.wovenFabric!(...args);
}

// ── All 22 Aura3D 6.4.x materials (direct leaf re-exports) ──────────────────
export { materialNeuralPbr as neuralPBR } from "../../agent-api/nodes/neuralPbr.js";
export {
  materialFurShells as furShells,
  materialHairKajiyaKay as hairKajiyaKay,
  materialRealisticEye as realisticEye,
  materialSubsurface as subsurface,
  materialVelvet as velvet
} from "../../agent-api/nodes/characterRealism.js";
export {
  materialBioluminescent as bioluminescent,
  materialGemstone as gemstone,
  materialHexTile as hexTile,
  materialIceCrystal as iceCrystal,
  materialLavaCrust as lavaCrust,
  materialSilhouetteRelief as silhouetteRelief,
  materialSlimeGel as slimeGel,
  materialSoapBubble as soapBubble,
  materialStudy as study,
  materialWearLayer as wearLayer
} from "../../agent-api/nodes/proceduralStudiesWave2.js";
export {
  materialBlueprintWireframe as blueprintWireframe,
  materialDissolve as dissolve,
  materialForceField as forceField
} from "../../agent-api/nodes/vfxNprTextPack.js";
export {
  materialLedBillboard as ledBillboard,
  materialParallaxRoom as parallaxRoom
} from "../../agent-api/world/urbanSystems.js";
export { materialChippedPaint as chippedPaint } from "../../agent-api/nodes/frontierSystems.js";

// ── Wet urban materials (direct leaf re-exports) ────────────────────────────
export {
  generateRunoffWeatheringAtlas,
  interiorWindow,
  prismLens,
  weatheredFacade,
  wetCarPaint,
  wetPavement,
  wiperGlass
} from "../../agent-api/nodes/wetUrbanMaterials.js";

// ── Direct leaf node/helper re-exports ──────────────────────────────────────
export { clippedCustom } from "../../agent-api/nodes/shaders/clippedCustom.js";
export { pbrHooks } from "../../agent-api/nodes/material.pbrHooks.js";
export { velocityMaterial as velocity } from "../../agent-api/nodes/material.velocity.js";
export { woodNode } from "../../agent-api/nodes/wood.js";
export {
  causticsNode,
  damascusNode,
  energyShieldNode,
  hologramNode,
  opalNode,
  patinaNode,
  rainRipplesNode,
  slopeCoverNode
} from "../../agent-api/nodes/proceduralStudies.js";
export {
  matcapNodeMaterial as matcapNode,
  normalNodeMaterial as normalNode
} from "../../agent-api/nodes/material.viewNodes.js";
export { graphRegistry } from "../../agent-api/nodes/graphRegistry.js";
export { importNodeObjects } from "../../agent-api/nodes/importNodeObjects.js";
export { nodeInstance } from "../../agent-api/nodes/shaderGraph.js";

// ── Full material.ts classic, TSL, optics & inspection builders ─────────────
export function capabilityDiagnostics(...args: Parameters<M["capabilityDiagnostics"]>): ReturnType<M["capabilityDiagnostics"]> {
  return fullMaterial.capabilityDiagnostics(...args);
}
export function depth(...args: Parameters<M["depth"]>): ReturnType<M["depth"]> {
  return fullMaterial.depth(...args);
}
export function distance(...args: Parameters<M["distance"]>): ReturnType<M["distance"]> {
  return fullMaterial.distance(...args);
}
export function eye(...args: Parameters<M["eye"]>): ReturnType<M["eye"]> {
  return fullMaterial.eye(...args);
}
export function fromParameters(...args: Parameters<M["fromParameters"]>): ReturnType<M["fromParameters"]> {
  return fullMaterial.fromParameters(...args);
}
export function hairCards(...args: Parameters<M["hairCards"]>): ReturnType<M["hairCards"]> {
  return fullMaterial.hairCards(...args);
}
export function inspector(...args: Parameters<M["inspector"]>): ReturnType<M["inspector"]> {
  return fullMaterial.inspector(...args);
}
export function labParameters(...args: Parameters<M["labParameters"]>): ReturnType<M["labParameters"]> {
  return fullMaterial.labParameters(...args);
}
export function lambert(...args: Parameters<M["lambert"]>): ReturnType<M["lambert"]> {
  return fullMaterial.lambert(...args);
}
export function matcap(...args: Parameters<M["matcap"]>): ReturnType<M["matcap"]> {
  return fullMaterial.matcap(...args);
}
export function node(...args: Parameters<M["node"]>): ReturnType<M["node"]> {
  return fullMaterial.node(...args);
}
export function normal(...args: Parameters<M["normal"]>): ReturnType<M["normal"]> {
  return fullMaterial.normal(...args);
}
export function opal(...args: Parameters<M["opal"]>): ReturnType<M["opal"]> {
  return fullMaterial.opal(...args);
}
export function parameters(...args: Parameters<M["parameters"]>): ReturnType<M["parameters"]> {
  return fullMaterial.parameters(...args);
}
export function phong(...args: Parameters<M["phong"]>): ReturnType<M["phong"]> {
  return fullMaterial.phong(...args);
}
export function presets(...args: Parameters<M["presets"]>): ReturnType<M["presets"]> {
  return fullMaterial.presets(...args);
}
export function raw(...args: Parameters<M["raw"]>): ReturnType<M["raw"]> {
  return fullMaterial.raw(...args);
}
export function shadow(...args: Parameters<M["shadow"]>): ReturnType<M["shadow"]> {
  return fullMaterial.shadow(...args);
}
export function skin(...args: Parameters<M["skin"]>): ReturnType<M["skin"]> {
  return fullMaterial.skin(...args);
}
export function textile(...args: Parameters<M["textile"]>): ReturnType<M["textile"]> {
  return fullMaterial.textile(...args);
}
export function toon(...args: Parameters<M["toon"]>): ReturnType<M["toon"]> {
  return fullMaterial.toon(...args);
}
export function visualQA(...args: Parameters<M["visualQA"]>): ReturnType<M["visualQA"]> {
  return fullMaterial.visualQA(...args);
}
export function wood(...args: Parameters<M["wood"]>): ReturnType<M["wood"]> {
  return fullMaterial.wood(...args);
}
