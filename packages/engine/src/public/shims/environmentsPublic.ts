// Tree-shakeable ESM public `environments` namespace for `@aura3d/engine`.
//
// The image-based light builders are light node factories. `outdoor`, `room`, `space`, `underwater` and `pmrem` need
// the world builders and the PMREM generator: they come from their real leaf modules here, so every bundle has them
// exactly when it uses them. The lookup in `environments.composite.ts` only finds them once `fullSurface.ts` has run,
// which a bundler leaves out; until 6.5.2 the four biomes then lit the scene as `studio`, and `pmrem` threw.

import type { environments as Composite } from "../../agent-api/nodes/environments.composite.js";
import { noEnvironment } from "../../agent-api/nodes/environmentFixed.js";
import { envSourceBuilders as sources } from "../../agent-api/nodes/environments.js";
import { prefilteredEnvBuilders } from "../../agent-api/environmentsPrefiltered.js";
import { worldEnvBuilders } from "../../agent-api/nodes/environments.world.js";

type E = typeof Composite;

export const color: E["color"] = /* @__PURE__ */ (() => sources.color)();
export const debug: E["debug"] = /* @__PURE__ */ (() => sources.debug)();
export const grounded: E["grounded"] = /* @__PURE__ */ (() => sources.grounded)();
export const preset: E["preset"] = /* @__PURE__ */ (() => sources.preset)();
export const neutral: E["neutral"] = /* @__PURE__ */ (() => sources.neutral)();
export const none: E["none"] = noEnvironment;
export const capture: E["capture"] = /* @__PURE__ */ (() => sources.capture)();
export const hdri: E["hdri"] = /* @__PURE__ */ (() => sources.hdri)();
export const studio: E["studio"] = /* @__PURE__ */ (() => sources.studio)();
export const materialLab: E["materialLab"] = /* @__PURE__ */ (() => sources.materialLab)();
export const productHero: E["productHero"] = /* @__PURE__ */ (() => sources.productHero)();
export const nightCinematic: E["nightCinematic"] = /* @__PURE__ */ (() => sources.nightCinematic)();
export const metalStudio: E["metalStudio"] = /* @__PURE__ */ (() => sources.metalStudio)();
export const glassStudio: E["glassStudio"] = /* @__PURE__ */ (() => sources.glassStudio)();
export const presets: E["presets"] = /* @__PURE__ */ (() => sources.presets)();
export const forMaterial: E["forMaterial"] = /* @__PURE__ */ (() => sources.forMaterial)();
export const prefiltered: E["prefiltered"] = (...args) => prefilteredEnvBuilders.prefiltered(...args);

export const outdoor: E["outdoor"] = (...args) => worldEnvBuilders.outdoor(...args);
export const room: E["room"] = (...args) => worldEnvBuilders.room(...args);
export const space: E["space"] = (...args) => worldEnvBuilders.space(...args);
export const underwater: E["underwater"] = (...args) => worldEnvBuilders.underwater(...args);
export const pmrem: E["pmrem"] = (...args) => prefilteredEnvBuilders.pmrem(...args);
