import type { AuraSceneSnapshot } from "./types.js";
import { AuraSceneBuilder } from "./scene.js";

export function normalizeSceneSnapshot(value: AuraSceneBuilder | AuraSceneSnapshot): AuraSceneSnapshot {
  return value instanceof AuraSceneBuilder ? value.toJSON() : value;
}
