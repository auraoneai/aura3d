/**
 * Thermal Drift look table (GU47 WP-13): one row per circuit with the WP's numbers, and the `?circuit=` variant param.
 */
import { describe, expect, it } from "vitest";
import { lookHdriIds } from "@aura3d/engine";
import { CIRCUIT_ORDER } from "../../../apps/showcase-heatsink/src/data";
import { CIRCUIT_LOOKS, PALETTE, circuitFromParam, rimPosition, sunDirection, sunPosition } from "../../../apps/showcase-heatsink/src/look";

describe("heatsink look table", () => {
  it("has exactly one row per circuit, each with a catalogue HDRI and a distinct time of day", () => {
    expect(Object.keys(CIRCUIT_LOOKS).sort()).toEqual([...CIRCUIT_ORDER].sort());
    const hdris = CIRCUIT_ORDER.map((id) => CIRCUIT_LOOKS[id].hdri);
    expect(hdris).toEqual(["kloppenheim_02", "industrial_sunset_puresky", "spruit_sunrise"]);
    for (const id of hdris) expect(lookHdriIds).toContain(id);
    expect(new Set(CIRCUIT_ORDER.map((id) => CIRCUIT_LOOKS[id].timeOfDay)).size).toBe(3);
  });

  it("carries the HS-01 key rows, the cyan counter-rim and the VESPER-only up-fill", () => {
    expect(CIRCUIT_LOOKS.grand.key).toEqual({ color: "#e4eeff", elevationDeg: 24, azimuthDeg: 150, intensity: 2.15 });
    expect(CIRCUIT_LOOKS.dustfall.key).toEqual({ color: "#ffbe82", elevationDeg: 14, azimuthDeg: 35, intensity: 2.15 });
    expect(CIRCUIT_LOOKS.vesper.key).toEqual({ color: "#c8b6ff", elevationDeg: 22, azimuthDeg: 300, intensity: 1.85 });
    // faef44a67b lighting lift: brighter neutral counter-rims (no harsh artificial cyan outline)
    expect(CIRCUIT_LOOKS.grand.rim).toEqual({ color: "#b8dcff", intensity: 0.68 });
    expect(CIRCUIT_LOOKS.dustfall.rim).toEqual({ color: "#e6d2bc", intensity: 0.48 });
    expect(CIRCUIT_LOOKS.vesper.rim).toEqual({ color: "#d2ccf2", intensity: 0.62 });
    expect(CIRCUIT_ORDER.filter((id) => CIRCUIT_LOOKS[id].upFill)).toEqual(["vesper"]);
  });

  it("carries the HS-03 environment intensities and the HS-05 fog rows; volumetric fog on DUSTFALL only", () => {
    expect(CIRCUIT_ORDER.map((id) => CIRCUIT_LOOKS[id].environmentIntensity)).toEqual([0.88, 1.08, 0.9]);
    expect(CIRCUIT_LOOKS.grand.fog).toEqual({ color: "#192338", density: 0.011 });
    expect(CIRCUIT_LOOKS.dustfall.fog).toEqual({ color: "#684836", density: 0.013 });
    expect(CIRCUIT_LOOKS.vesper.fog).toEqual({ color: "#2c284d", density: 0.01 });
    expect(CIRCUIT_ORDER.filter((id) => CIRCUIT_LOOKS[id].volumetricFog)).toEqual(["dustfall"]);
  });

  it("carries crisp balanced post rows: neutral high-threshold bloom 0.34/1.35, vignette 0.16, cruise and boost motion blur, grain on every circuit", () => {
    for (const id of CIRCUIT_ORDER) {
      const look = CIRCUIT_LOOKS[id];
      expect(look.bloom.intensity).toBe(0.34);
      expect(look.bloom.threshold).toBe(1.35);
      expect(look.vignette).toBe(0.16);
      expect(look.cruiseMotionBlur).toBeGreaterThan(0);
      expect(look.boostMotionBlur).toBeGreaterThan(look.cruiseMotionBlur);
    }
    expect(CIRCUIT_ORDER.filter((id) => CIRCUIT_LOOKS[id].grain > 0)).toEqual(["grand", "dustfall", "vesper"]);
  });

  it("gives each circuit one weather system and the HS-07 road roughness", () => {
    expect(CIRCUIT_ORDER.map((id) => CIRCUIT_LOOKS[id].weather)).toEqual(["rain", "dust", "embers"]);
    for (const id of ["grand", "vesper"] as const) {
      expect(CIRCUIT_LOOKS[id].road.roughness).toBeGreaterThanOrEqual(0.15);
      expect(CIRCUIT_LOOKS[id].road.roughness).toBeLessThanOrEqual(0.25);
    }
    expect(CIRCUIT_LOOKS.dustfall.road.roughness).toBe(0.7);
  });

  it("keeps coolant cyan off the warm accents (pickups, shields and the cooling HUD only)", () => {
    for (const id of CIRCUIT_ORDER) {
      const { primary, secondary, lanes } = CIRCUIT_LOOKS[id].accents;
      expect([primary, secondary, lanes].map((c) => c.toLowerCase())).not.toContain(PALETTE.coolantCyan);
    }
  });

  it("places the key from elevation/azimuth and the rim opposite it", () => {
    const [x, y, z] = sunPosition(28, 120, 1);
    expect(Math.hypot(x, y, z)).toBeCloseTo(1, 6);
    expect(Math.asin(y) * 180 / Math.PI).toBeCloseTo(28, 6);
    const d = sunDirection(28, 120);
    expect(d[1]).toBeLessThan(0);
    const rim = rimPosition(CIRCUIT_LOOKS.grand);
    const key = sunPosition(28, 120);
    expect(rim[0] * key[0] + rim[2] * key[2]).toBeLessThan(0);
  });

  it("parses the ?circuit= variant param and ignores unknown values", () => {
    expect(circuitFromParam("dustfall")).toBe("dustfall");
    expect(circuitFromParam("vesper")).toBe("vesper");
    expect(circuitFromParam("grand")).toBe("grand");
    expect(circuitFromParam("megacity")).toBeUndefined();
    expect(circuitFromParam(null)).toBeUndefined();
  });
});
