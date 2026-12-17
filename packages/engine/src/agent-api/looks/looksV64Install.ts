import { looksNprPreset, looksPixelArt3D } from "../nodes/vfxNprTextPack.js";
import { looksEdinburghOrSunfall } from "../nodes/frontierSystems.js";
import { installLooksV64Extensions } from "./looksV64Bridge.js";

export function registerLooksV64Extensions(): void {
  installLooksV64Extensions({
    npr: looksNprPreset,
    edinburgh: looksEdinburghOrSunfall,
    pixelArt3D: looksPixelArt3D
  });
}

registerLooksV64Extensions();
