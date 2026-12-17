// Lean Symbol bridge for Aura3D 6.4.0 NPR, PixelArt3D, and Edinburgh/Sunfall look presets.
// Keeps `looks.ts` free of 130+ KB of GLSL/WGSL NPR/optics shader strings for game templates
// that only use core look presets, while `public/fullSurface.ts` installs the full handlers.

import type {
  AuraNprLookBuilder,
  AuraNprPresetOptions,
  AuraPixelArt3DOptions,
  AuraPixelArt3DPass,
  NprLookPresetId
} from "../nodes/vfxNprTextPack.js";
import type {
  AuraEdinburghLookBuilder,
  AuraEdinburghLookOptions,
  EdinburghOpticsPresetId
} from "../nodes/frontierSystems.js";

export interface AuraLooksV64Extensions {
  readonly npr: (presetId: NprLookPresetId, overrides?: AuraNprPresetOptions) => AuraNprLookBuilder;
  readonly edinburgh: (preset: EdinburghOpticsPresetId, options?: AuraEdinburghLookOptions) => AuraEdinburghLookBuilder;
  readonly pixelArt3D: (options?: AuraPixelArt3DOptions) => AuraPixelArt3DPass;
}

const LOOKS_V64_EXTENSIONS_KEY = Symbol.for("aura3d.looks.v64Extensions");

export function installLooksV64Extensions(extensions: AuraLooksV64Extensions): void {
  (globalThis as Record<symbol, AuraLooksV64Extensions | undefined>)[LOOKS_V64_EXTENSIONS_KEY] = extensions;
}

export function requireLooksV64Extension<K extends keyof AuraLooksV64Extensions>(key: K): AuraLooksV64Extensions[K] {
  const ext = (globalThis as Record<symbol, AuraLooksV64Extensions | undefined>)[LOOKS_V64_EXTENSIONS_KEY];
  const fn = ext?.[key];
  if (!fn) {
    throw new Error(`looks.${String(key)} requires the full @aura3d/engine look preset surface.`);
  }
  return fn;
}
