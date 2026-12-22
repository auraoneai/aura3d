/**
 * PRD-09 1734 pre-flight: every route cue map must already satisfy the C-25
 * rule — each cue carries `asset` (typed, with a `url`) or a `play` callback —
 * BEFORE `GameAudio`'s adapter throws on the default-synth path.
 *
 * The route manifests this file imported (aurora-lander, bank-shot,
 * blockfall-reactor, vault-breakers, aura-clash) were deleted with their apps;
 * the template guard below remains.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "../../..");

/**
 * The `animation-studio` template (a4a5514d38, 9cd5d9a154 ExplainerMotion) ships a broadcast audio pipeline —
 * procedural Foley, score beds, fit-to-slot, Prism voice/music — that renders episode soundtracks offline and never
 * reaches C-25 `GameAudio`. These paths are not cue maps; the test below proves they never touch the game sound API.
 */
const BROADCAST_AUDIO_PIPELINE = /^animation-studio\/(?:src\/audio(?:\/|$)|scripts\/audio-prism\.ts$|scripts\/lib\/audio-sync-args\.ts$)/;
const C25_GAME_AUDIO = /\b(?:createGameAudio|GameAudio|gameSoundSlot|GameSoundOptions|cueMap)\b/;

describe("route/template cue maps satisfy C-25 (PRD-09 1734)", () => {
  const templatesDir = join(ROOT, "packages/create-aura3d/templates");
  const audioPaths = readdirSync(templatesDir, { recursive: true })
    .map(String)
    .map((p) => p.split("\\").join("/"))
    // Installed dependencies and rendered output of a template used in place are not part of what it ships.
    .filter((p) => !/(?:^|\/)(?:node_modules|dist)(?:\/|$)/.test(p))
    .filter((p) => /audio|cue.?map/i.test(p));

  it("no create-aura3d template ships an audio cue map", () => {
    expect(audioPaths.filter((p) => !BROADCAST_AUDIO_PIPELINE.test(p))).toEqual([]);
  });

  it("the animation-studio broadcast audio pipeline never uses the C-25 game sound API", () => {
    const sources = audioPaths.filter((p) => BROADCAST_AUDIO_PIPELINE.test(p) && statSync(join(templatesDir, p)).isFile());
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.filter((p) => C25_GAME_AUDIO.test(readFileSync(join(templatesDir, p), "utf8")))).toEqual([]);
  });
});
