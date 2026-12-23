// Tree-shakeable ESM public `environments` namespace for `@aura3d/engine`.
//
// The image-based light builders are light node factories. `outdoor`, `room`, `space`, `underwater` and `pmrem` need
// the world builders and the PMREM generator: they come from their real leaf modules here, so every bundle has them
// exactly when it uses them. The lookup in `environments.composite.ts` only finds them once `fullSurface.ts` has run,
// which a bundler leaves out; until 6.5.2 the four biomes then lit the scene as `studio`, and `pmrem` threw.

import { environments as core } from "../../agent-api/nodes/environments.composite.js";
import { prefilteredEnvBuilders } from "../../agent-api/environmentsPrefiltered.js";
import { worldEnvBuilders } from "../../agent-api/nodes/environments.world.js";

type E = typeof core;

export const color: E["color"] = ((...args: Parameters<E["color"]>) => core.color(...args)) as E["color"];
export const debug: E["debug"] = ((...args: Parameters<E["debug"]>) => core.debug(...args)) as E["debug"];
export const grounded: E["grounded"] = ((...args: Parameters<E["grounded"]>) => core.grounded(...args)) as E["grounded"];
export const preset: E["preset"] = ((...args: Parameters<E["preset"]>) => core.preset(...args)) as E["preset"];
export const neutral: E["neutral"] = ((...args: Parameters<E["neutral"]>) => core.neutral(...args)) as E["neutral"];
export const none: E["none"] = ((...args: Parameters<E["none"]>) => core.none(...args)) as E["none"];
export const capture: E["capture"] = ((...args: Parameters<E["capture"]>) => core.capture(...args)) as E["capture"];
export const hdri: E["hdri"] = ((...args: Parameters<E["hdri"]>) => core.hdri(...args)) as E["hdri"];
export const studio: E["studio"] = ((...args: Parameters<E["studio"]>) => core.studio(...args)) as E["studio"];
export const materialLab: E["materialLab"] = ((...args: Parameters<E["materialLab"]>) => core.materialLab(...args)) as E["materialLab"];
export const productHero: E["productHero"] = ((...args: Parameters<E["productHero"]>) => core.productHero(...args)) as E["productHero"];
export const nightCinematic: E["nightCinematic"] = ((...args: Parameters<E["nightCinematic"]>) => core.nightCinematic(...args)) as E["nightCinematic"];
export const metalStudio: E["metalStudio"] = ((...args: Parameters<E["metalStudio"]>) => core.metalStudio(...args)) as E["metalStudio"];
export const glassStudio: E["glassStudio"] = ((...args: Parameters<E["glassStudio"]>) => core.glassStudio(...args)) as E["glassStudio"];
export const presets: E["presets"] = ((...args: Parameters<E["presets"]>) => core.presets(...args)) as E["presets"];
export const forMaterial: E["forMaterial"] = ((...args: Parameters<E["forMaterial"]>) => core.forMaterial(...args)) as E["forMaterial"];
export const prefiltered: E["prefiltered"] = ((...args: Parameters<E["prefiltered"]>) => core.prefiltered(...args)) as E["prefiltered"];

export const outdoor: E["outdoor"] = (...args) => worldEnvBuilders.outdoor(...args);
export const room: E["room"] = (...args) => worldEnvBuilders.room(...args);
export const space: E["space"] = (...args) => worldEnvBuilders.space(...args);
export const underwater: E["underwater"] = (...args) => worldEnvBuilders.underwater(...args);
export const pmrem: E["pmrem"] = (...args) => prefilteredEnvBuilders.pmrem(...args);
