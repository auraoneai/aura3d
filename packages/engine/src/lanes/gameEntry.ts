/**
 * Minimal lanes entry for `@aura3d/game` showcase routes built via
 * `marketing/scripts/build-showcase-routes.mjs`. Registers PRD-09 game sound
 * (`gameSoundSlot.provide(createGameSoundEngine)`) and instance-transform node
 * extensions without pulling unrelated optional lanes into every route's startup.
 */
import "./prd09.js";
export { bindFeelSound } from "../agent-api/feel/bindFeelSound.js";
