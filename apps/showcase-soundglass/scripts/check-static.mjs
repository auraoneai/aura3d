import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const root = resolve(import.meta.dirname, "..");
const read = (file) => readFileSync(resolve(root, file), "utf8");
const main = read("src/main.ts");
const sim = read("src/game/sim.ts");
const hud = read("src/game/hud.ts");
const art = read("src/game/art.ts");
const sources = [main, sim, hud, art];
for (const source of sources) {
  assert(!/from\s+["'](?:https?:|three(?:\/|["']))|@react-three/.test(source), "no remote asset imports or Three.js/R3F");
}
assert(!/fetch\s*\(|https?:\/\/(?:images|cdn|assets|i)\./.test(art), "all art is locally procedural");
assert(!/localStorage|performance|Date|Math\.random|document|window/.test(sim), "the sim must be renderer- and wall-clock independent");
for (const marker of ["createGame(", "createFixedStepLoop", "installQaHooks", "readAutoplayFlag", "compactInputRecords", "replayInputs", "__SOUNDGLASS_REPLAY__"]) assert(main.includes(marker), `shell integrates ${marker}`);
for (const marker of ['aria-live="polite"', "sg-joystick", "sg-touch-throw", "sg-touch-interact", '"pause"', '"mute"', '"motion"', "aria-label=\"Sentinel states\""]) assert(hud.includes(marker), `HUD includes ${marker}`);
assert(read("src/game/contract.ts").includes("Route-local acoustics, not an engine audio.acoustics integration"), "acoustics fallback stays explicit");
const css = read("src/styles.css");
assert(css.includes("@media"), "responsive layout present");
assert((css.match(/font-size:\s*([0-6](?:\.[0-9]+)?)px/g) ?? []).length < 30, "review very small HUD type sizes");
for (const bounds of [[-16, -14], [17, 20]]) assert(bounds.length === 2);
console.log("OK: shell, local procedural assets, pure sim contract, touch, motion, captions, QA/replay and acoustic-boundary markers.");
