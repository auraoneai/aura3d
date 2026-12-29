import { describe, expect, it } from "vitest";
import { SPARK_PLUME } from "../../../examples/roadster-hours-port/materials";
import { PLUME_NEAR, PLUME_VERTEX } from "../../../examples/roadster-hours-port/shaders";
import { PLUME_VERTEX_WGSL } from "../../../examples/roadster-hours-port/shaders-wgsl";
import { sparkFilm } from "./sparkFilm";

describe("Saltwind boost sparks on WebGL2 (flash safety)", () => {
  it("no longer flicker down the road, and still show behind the car", () => {
    const before = sparkFilm({ ...SPARK_PLUME, size: [0.2, 0.06] }, [-2, -1]), now = sparkFilm(SPARK_PLUME, PLUME_NEAR);
    console.log("SPARKS before", before.area.toFixed(3), before.peak, "now", now.area.toFixed(3), now.peak, "glow kept", (now.glow / before.glow).toFixed(2));
    // the control: the sprites as they were when the real-GPU clip failed
    expect(before.area).toBeGreaterThan(0.08);
    expect(now.area).toBeLessThan(0.03);
    expect(now.glow).toBeGreaterThan(before.glow * 0.08);
  }, 60_000);

  it("fade near the lens on both backends, but not at the car's tail, 6 m from the camera", () => {
    expect(PLUME_NEAR[1]).toBeLessThan(6);
    const fade = `smoothstep(${PLUME_NEAR[0].toFixed(1)}, ${PLUME_NEAR[1].toFixed(1)}, clip.w)`;
    for (const source of [PLUME_VERTEX, PLUME_VERTEX_WGSL]) expect(source).toContain(fade);
  });
});
