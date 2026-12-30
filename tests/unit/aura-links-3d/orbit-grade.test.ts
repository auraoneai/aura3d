import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { ORBIT_CONTRAST, createOrbitGrade, orbitContrast } from "../../../apps/showcase-aura-links-3d/src/game/orbitGrade";
import type { CamMode } from "../../../apps/showcase-aura-links-3d/src/game/flow";
import type { CourseId } from "../../../apps/showcase-aura-links-3d/src/game/types";
import { checkRuntimePostEffect } from "../../../packages/engine/src/agent-api/postBridge";

const PHONE = 390 / 844, WIDE = 16 / 9;
const view = (mode: CamMode, aspect: number, course: CourseId = "stAuroras", reducedMotion = false) => ({ mode, aspect, course, reducedMotion });

describe("hole-out orbit contrast on a phone (flash safety)", () => {
  it("softens only the orbit, only in portrait, only where trees sweep past in daylight", () => {
    expect(orbitContrast(1.14, view("celebrate", PHONE))).toBeCloseTo(1.14 * ORBIT_CONTRAST, 9);
    // on the recorded clip x0.7 measured 0.176 of the window and x0.8 still failed
    expect(ORBIT_CONTRAST).toBeLessThan(0.7);
    for (const mode of ["menu", "address", "aim", "flight", "green", "card"] as const) expect(orbitContrast(1.14, view(mode, PHONE))).toBe(1.14);
    expect(orbitContrast(1.14, view("celebrate", WIDE))).toBe(1.14);
    for (const course of ["neonBay", "mareCourse", "cinderRim"] as const) expect(orbitContrast(1.14, view("celebrate", PHONE, course))).toBe(1.14);
    expect(orbitContrast(1.14, view("celebrate", PHONE, "stAuroras", true))).toBe(1.14); // the camera stands still
  });

  it("writes once per change, restores the course grade, and follows a change of course", () => {
    const setEffect = vi.fn((name: string, patch: Record<string, number>) => checkRuntimePostEffect(name, patch, undefined)), grade = createOrbitGrade();
    for (let i = 0; i < 3; i++) grade({ setEffect } as never, 1.14, view("green", PHONE));
    expect(setEffect).not.toHaveBeenCalled();
    for (let i = 0; i < 3; i++) grade({ setEffect } as never, 1.14, view("celebrate", PHONE));
    for (let i = 0; i < 3; i++) grade({ setEffect } as never, 1.14, view("aim", PHONE));
    grade({ setEffect } as never, 1.16, view("aim", PHONE, "mapleHollow"));
    expect(setEffect.mock.calls).toEqual([["colorGrade", { contrast: 1.14 * ORBIT_CONTRAST }], ["colorGrade", { contrast: 1.14 }], ["colorGrade", { contrast: 1.16 }]]);
  });

  it("never touches the grade in a 16:9 frame", () => {
    const setEffect = vi.fn(), grade = createOrbitGrade();
    for (const mode of ["green", "flight", "celebrate", "aim"] as const) grade({ setEffect }, 1.14, view(mode, WIDE));
    expect(setEffect).not.toHaveBeenCalled();
  });

  it("runs every frame, also in the flyover, and not for the original look", () => {
    const main = readFileSync(new URL("../../../apps/showcase-aura-links-3d/src/main.ts", import.meta.url), "utf8");
    const update = main.slice(main.indexOf("function updateCamera("), main.indexOf("if (flyover) return;", main.indexOf("function updateCamera(")));
    expect(update).toMatch(/if \(lookMode !== "original"\) \{\s+orbitGrade\(auraApp\?\.post, COURSE_LOOKS\[state\.courseId\]\.grade\.contrast/);
  });
});
