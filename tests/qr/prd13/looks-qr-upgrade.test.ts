// PRD-13 — A3D_QR_LOOKS look behaviour.
// 1. Flag off expands to the frozen §7.1.1 v0 HDRI (13-S9 flag-off identity).
//    Five looks with no HDRI carry the procedural fill environment added by the
//    exposure-parity retune (PRD-beat-threejs-performance-parity-and-proof, "Exposure
//    change"), which supersedes the byte-identical contract for those five looks.
//    Portrait, cinematic and illustrated also ship with authored neutral fills.
//    The night-2k HDRI upgrade was withdrawn after
//    it measured worse on gpu-l4 (looks.ts LOOK_QR_UPGRADES comment), so flag
//    on expands identically too.
// 2. Flag on, an unset scene background takes the authored look's
//    horizon-matched backdrop instead of the default near-black void
//    (look/solid-void); an explicit `.background()` always wins.

import { afterEach, describe, expect, it } from "vitest";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { expandLookChildren, looks } from "../../../packages/engine/src/agent-api/looks/looks";
import { lookPresets } from "../../../packages/engine/src/agent-api/looks/lookPresets";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import type { AuraLookId } from "../../../packages/engine/src/contracts/looks";

// A3D_QR_LOOKS is default-on since 2026-12-21, so "off" is an explicit kill switch.
const OFF = resolveQrFlags({ options: { A3D_QR_LOOKS: false } });
const ON = resolveQrFlags({ options: { A3D_QR_LOOKS: true } });
const ids = Object.keys(lookPresets) as AuraLookId[];

type EnvChild = {
  kind: string;
  name?: string;
  environment?: string;
  intensity?: number;
  texture?: { url?: string };
};
const env = (children: readonly unknown[]): EnvChild | undefined =>
  (children as EnvChild[]).find((child) => child.kind === "environment");

const savedQr = process.env.A3D_QR;
afterEach(() => {
  if (savedQr === undefined) delete process.env.A3D_QR;
  else process.env.A3D_QR = savedQr;
});

describe("A3D_QR_LOOKS look expansion", () => {
  it("flag off: every look expands to its frozen v0 HDRI, or to its procedural fill (or none)", () => {
    for (const id of ids) {
      const { hdri, fill } = lookPresets[id].v0;
      const child = env(expandLookChildren(id, undefined, OFF));
      if (hdri !== null) {
        expect(child?.texture?.url, id).toBe(`/hdri/${hdri}.hdr`);
      } else if (fill === undefined) {
        expect(child, id).toBeUndefined();
      } else {
        expect(child?.kind, id).toBe("environment");
        // The neutral room, not a baked night/studio probe: those are 0.03x to 0.8x of the room the looks were lit by on 4.3.7.
        expect(child?.environment, id).toBe(fill.preset === "neutral" ? "neutral" : "preset");
        expect(child?.name, id).toBe(`look fill ${fill.preset}`);
        expect(child?.intensity, id).toBe(fill.intensity);
        expect(child?.texture, id).toBeUndefined();
      }
    }
  });

  it("flag off: only the five retuned looks and three studio looks carry neutral fills", () => {
    const filled = ids.filter((id) => lookPresets[id].v0.hdri === null && lookPresets[id].v0.fill !== undefined);
    expect(Object.fromEntries(filled.map((id) => [id, lookPresets[id].v0.fill]))).toEqual({
      "neon-arcade": { preset: "neutral", intensity: 0.85 },
      "night-city": { preset: "neutral", intensity: 0.85 },
      "polar-night": { preset: "neutral", intensity: 0.85 },
      space: { preset: "neutral", intensity: 1 },
      underwater: { preset: "neutral", intensity: 0.65 },
      portrait: { preset: "neutral", intensity: 0.55 },
      cinematic: { preset: "neutral", intensity: 0.32 },
      illustrated: { preset: "neutral", intensity: 0.75 },
    });
  });

  it("flag on expands identically while no upgrade beats flag-off", () => {
    for (const id of ids) {
      expect(expandLookChildren(id, undefined, ON), id).toEqual(expandLookChildren(id, undefined, OFF));
    }
  });
});

describe("A3D_QR_LOOKS scene backdrop", () => {
  it("flag off keeps the default background (byte-identical)", () => {
    // The lean scene builder reads the flag without the full list parser, so use the per-flag kill switch.
    process.env.A3D_QR_LOOKS = "0";
    try {
      expect(scene().add(looks.preset("outdoor-day")).toJSON().background).toBe("#070b12");
    } finally {
      delete process.env.A3D_QR_LOOKS;
    }
  });

  it("by default (LOOKS default-on) an unset background takes the look's backdrop", () => {
    delete process.env.A3D_QR;
    expect(scene().add(looks.preset("outdoor-day")).toJSON().background).toBe(looks.describe("outdoor-day").v0.background);
  });

  it("flag on: an unset background takes the look's backdrop", () => {
    process.env.A3D_QR = "looks";
    const snapshot = scene().add(looks.preset("outdoor-day")).toJSON();
    expect(snapshot.background).toBe(looks.describe("outdoor-day").v0.background);
  });

  it("flag on: an explicit background still wins", () => {
    process.env.A3D_QR = "looks";
    const snapshot = scene().background("#123456").add(looks.preset("outdoor-day")).toJSON();
    expect(snapshot.background).toBe("#123456");
  });

  it("flag on: no look leaves the default background", () => {
    process.env.A3D_QR = "looks";
    expect(scene().toJSON().background).toBe("#070b12");
  });
});
