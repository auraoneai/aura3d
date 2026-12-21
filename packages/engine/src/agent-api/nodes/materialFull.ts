// Aura3D 6.4.2 full `material` extension installer for all 22 new shader-study, neural-PBR,
// character-realism, optical, VFX, urban, and frontier material builders.
// Keeps `nodes/material.ts` lean for internal engine callers (`prefabs/`, `character.ts`,
// `city.ts`, `solar.ts`, `promptRecipes.ts`) so game templates do not retain unused shaders.

import {
  installFullMaterialBridge as installBaseMaterialBridge,
  installMaterialV64Extensions,
  material
} from "./material.js";
import { installMaterialExtensions } from "./materialTslBridge.js";
import { materialNeuralPbr } from "../packs/neuralPbr.js";
import {
  materialFurShells,
  materialHairKajiyaKay,
  materialRealisticEye,
  materialSubsurface,
  materialVelvet
} from "../packs/characterRealism.js";
import {
  materialBioluminescent,
  materialGemstone,
  materialHexTile,
  materialIceCrystal,
  materialLavaCrust,
  materialSilhouetteRelief,
  materialSlimeGel,
  materialSoapBubble,
  materialStudy,
  materialWearLayer
} from "../packs/proceduralStudiesWave2.js";
import {
  materialBlueprintWireframe,
  materialDissolve,
  materialForceField
} from "../packs/vfxNprTextPack.js";
import { materialLedBillboard, materialParallaxRoom } from "../world/urbanSystems.js";
import { materialChippedPaint } from "../packs/frontierSystems.js";

const MATERIAL_V64_EXTENSIONS = {
  neuralPBR: materialNeuralPbr,
  furShells: materialFurShells,
  hairKajiyaKay: materialHairKajiyaKay,
  realisticEye: materialRealisticEye,
  subsurface: materialSubsurface,
  velvet: materialVelvet,
  hexTile: materialHexTile,
  silhouetteRelief: materialSilhouetteRelief,
  wearLayer: materialWearLayer,
  study: materialStudy,
  gemstone: materialGemstone,
  soapBubble: materialSoapBubble,
  iceCrystal: materialIceCrystal,
  lavaCrust: materialLavaCrust,
  bioluminescent: materialBioluminescent,
  slimeGel: materialSlimeGel,
  forceField: materialForceField,
  dissolve: materialDissolve,
  blueprintWireframe: materialBlueprintWireframe,
  parallaxRoom: materialParallaxRoom,
  ledBillboard: materialLedBillboard,
  chippedPaint: materialChippedPaint
} as const;

export function installFullMaterialBridge(): void {
  installMaterialV64Extensions(MATERIAL_V64_EXTENSIONS);
  installBaseMaterialBridge();
  installMaterialExtensions({ ...material, ...MATERIAL_V64_EXTENSIONS });
}

installFullMaterialBridge();

export { material };
