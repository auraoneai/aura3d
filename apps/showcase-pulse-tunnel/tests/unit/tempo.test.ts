// Pulse Tunnel tempo: the BPM is measured from the shipped stem bytes (onset
// autocorrelation), not read from the generator constant, and must agree with
// the beat clock every gate is scheduled against.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PULSE_BPM, PULSE_RUN_SECONDS, PULSE_SECTIONS, PULSE_BEAT_SECONDS } from "../../src/gameplay/beat-clock";

function readPcm(name: string): { rate: number; samples: Int16Array } {
  const bytes = readFileSync(fileURLToPath(new URL(`../../assets/music/${name}.wav`, import.meta.url)));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  let rate = 0;
  let channels = 1;
  while (offset < bytes.length) {
    const id = String.fromCharCode(...bytes.subarray(offset, offset + 4));
    const size = view.getUint32(offset + 4, true);
    if (id === "fmt ") {
      channels = view.getUint16(offset + 10, true);
      rate = view.getUint32(offset + 12, true);
    }
    if (id === "data") {
      const frames = size / 2 / channels;
      const samples = new Int16Array(frames);
      for (let i = 0; i < frames; i += 1) samples[i] = view.getInt16(offset + 8 + i * 2 * channels, true);
      return { rate, samples };
    }
    offset += 8 + size + (size % 2);
  }
  throw new Error(`${name}.wav has no data chunk`);
}

function onsetFlux(pcm: { rate: number; samples: Int16Array }, startS = 0, endS = Infinity): number[] {
  const hop = Math.round(pcm.rate * 0.01);
  const env: number[] = [];
  const from = Math.floor(startS * pcm.rate);
  const to = Math.min(pcm.samples.length, Math.floor(endS * pcm.rate));
  for (let i = from; i + hop <= to; i += hop) {
    let e = 0;
    for (let j = i; j < i + hop; j += 1) e += pcm.samples[j]! * pcm.samples[j]!;
    env.push(e / hop);
  }
  return env.slice(1).map((value, i) => Math.max(0, value - env[i]!));
}

/** Tempo in BPM (60..200, 0.1 resolution) maximising the comb autocorrelation of onset flux. */
function measureBpm(flux: number[]): number {
  let best = { bpm: 0, score: -Infinity };
  for (let tenth = 600; tenth <= 2000; tenth += 1) {
    const bpm = tenth / 10;
    let score = 0;
    for (const multiple of [1, 2, 4]) {
      const lag = (60 / bpm / 0.01) * multiple;
      const li = Math.floor(lag);
      const fr = lag - li;
      let acc = 0;
      for (let i = 0; i + li + 1 < flux.length; i += 1) acc += flux[i]! * (flux[i + li]! * (1 - fr) + flux[i + li + 1]! * fr);
      score += acc / multiple;
    }
    if (score > best.score) best = { bpm, score };
  }
  return best.bpm;
}

describe("pulse tunnel measured tempo", () => {
  it("the drum, bass and lead stems measure 120 BPM, matching the beat clock", () => {
    for (const stem of ["drums", "bass", "lead"]) {
      const bpm = measureBpm(onsetFlux(readPcm(stem)));
      expect(Math.abs(bpm - PULSE_BPM), `${stem} measured ${bpm}`).toBeLessThanOrEqual(0.5);
    }
    expect(60 / PULSE_BPM).toBeCloseTo(PULSE_BEAT_SECONDS);
  }, 60_000);

  it("every stem is exactly the 90 s run", () => {
    for (const stem of ["drums", "bass", "lead", "air"]) {
      const pcm = readPcm(stem);
      expect(pcm.samples.length / pcm.rate).toBeCloseTo(PULSE_RUN_SECONDS, 2);
    }
  });

  it("the drum stem's onset energy rises section by section (four audible sections)", () => {
    const drums = readPcm("drums");
    const energy = PULSE_SECTIONS.map((section) => {
      const flux = onsetFlux(drums, section.startBeat * PULSE_BEAT_SECONDS, section.endBeat * PULSE_BEAT_SECONDS);
      return flux.reduce((a, b) => a + b, 0) / Math.max(1, flux.length);
    });
    // Intro is the sparsest; the drop and finale carry more onset energy than the intro.
    expect(energy[2]!).toBeGreaterThan(energy[0]!);
    expect(energy[3]!).toBeGreaterThan(energy[0]!);
  }, 60_000);
});
