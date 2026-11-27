import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SAMPLE_EVENTS as CUMULUS, TONE_EVENTS as CUMULUS_TONES, MUSIC_BED as CUMULUS_BED, WIND_BED } from "../../../examples/kid-goku-beyond-the-clouds-port/audio";
import { SAMPLE_EVENTS as ORBIT, TONE_EVENTS as ORBIT_TONES, MUSIC_BED as ORBIT_BED, AMBIENCE_BED } from "../../../examples/strange-orbit-port/audio";
import { SFX_CUES, SFX_SAMPLES, MUSIC_BED as SKY_BED } from "../../../examples/saiyan-snake-way-port/sfx";
import { SAMPLES as SPLAT } from "../../../examples/splat-rush-port/audio";
import { SAMPLES as SURGE, CUES as SURGE_CUES } from "../../../apps/showcase-number-surge/src/audio";
import { SAMPLES as ORBS, CUES as ORBS_CUES } from "../../../apps/showcase-polarity-orbs/src/audio";
import { SAMPLE_CUES as HOPPER, CUES as HOPPER_CUES, TITLE_BED } from "../../../apps/showcase-beat-hopper/src/audio";
import { allSampleIds, type SampleCue } from "../../../examples/shared/runner-kit/audio-kit";

const specIds = (route: string): Set<string> => {
  const spec = JSON.parse(readFileSync(`apps/${route}/audio/elevenlabs.spec.json`, "utf8")) as { music?: { id: string }[]; sfx?: { id: string }[] };
  return new Set([...(spec.music ?? []), ...(spec.sfx ?? [])].map((e) => e.id));
};
const idsOf = (cue: SampleCue): readonly string[] => allSampleIds(cue);

describe("ElevenLabs sample wiring (audio-d games): every played cue has a generated sample", () => {
  it("number-surge, polarity-orbs, beat-hopper: one sample per synth cue, ids exist in the spec", () => {
    for (const [route, samples, cues, beds] of [
      ["showcase-number-surge", SURGE.cues, SURGE_CUES, [SURGE.music?.id]],
      ["showcase-polarity-orbs", ORBS.cues, ORBS_CUES, [ORBS.music?.id]],
      ["showcase-beat-hopper", HOPPER, HOPPER_CUES, [TITLE_BED]]
    ] as const) {
      const ids = specIds(route);
      expect(Object.keys(samples).sort(), route).toEqual(Object.keys(cues).sort());
      for (const cue of Object.values(samples) as SampleCue[]) for (const id of idsOf(cue)) expect(ids.has(id), `${route}:${id}`).toBe(true);
      for (const bed of beds) expect(ids.has(bed as string), `${route}:${bed}`).toBe(true);
    }
  });

  it("chroma-roll: every Splat cue has a sample in the spec", () => {
    const ids = specIds("showcase-splat-rush-port");
    expect(Object.keys(SPLAT.cues).sort()).toEqual(["block", "burst", "gameover", "hit", "match", "milestone", "perfect", "pickup", "start", "switch"]);
    for (const cue of Object.values(SPLAT.cues)) for (const id of idsOf(cue!)) expect(ids.has(id), id).toBe(true);
    expect(ids.has(SPLAT.music!.id)).toBe(true);
  });

  it("craterline-gp: every race event the audio handled before (tone + noise cues) has a sample", () => {
    const ids = specIds("showcase-strange-orbit-port");
    for (const name of [...Object.keys(ORBIT_TONES), "land", "launch", "hit", "lost"]) {
      expect(ORBIT[name], name).toBeDefined();
      expect(ids.has(ORBIT[name]!.id), name).toBe(true);
    }
    expect(ids.has(ORBIT_BED) && ids.has(AMBIENCE_BED)).toBe(true);
  });

  it("serpentine-sky-run: every sfx cue has a sample", () => {
    const ids = specIds("showcase-serpentine-sky-run-port");
    expect(Object.keys(SFX_SAMPLES).sort()).toEqual(Object.keys(SFX_CUES).sort());
    for (const s of Object.values(SFX_SAMPLES)) expect(ids.has(s.id), s.id).toBe(true);
    expect(ids.has(SKY_BED)).toBe(true);
  });

  it("cumulus-dash: every event GameAudio.event handled before has a sample", () => {
    const ids = specIds("showcase-cloud-runner-port");
    const noise = ["footstep", "land", "dismount", "splash", "meat", "extend", "launch", "power-launch", "vault", "air-step", "wall-kick", "pole-kick", "strike",
      "strike-hit", "duel-won", "hit", "boulder-hit", "trex-bite", "trex-swipe", "ptera-grab", "rumble", "boulder", "glider-call", "glider-mount", "glider-knocked", "ui"];
    for (const name of [...Object.keys(CUMULUS_TONES), ...noise]) {
      expect(CUMULUS[name], name).toBeDefined();
      for (const id of CUMULUS[name]!.ids) expect(ids.has(id), `${name}:${id}`).toBe(true);
    }
    expect(CUMULUS.footstep!.ids.length).toBe(3);
    expect(ids.has(CUMULUS_BED) && ids.has(WIND_BED)).toBe(true);
  });
});
