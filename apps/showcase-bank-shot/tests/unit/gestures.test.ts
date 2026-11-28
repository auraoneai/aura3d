// Pure gesture state machine (src/gestures.ts): drag vs hold, pinch zoom, two-finger look,
// one-finger touch never strikes, cancel paths, and the touch power slider.
import { describe, expect, it } from "vitest";
import { HOLD_MS, STRIKE_CANCEL_PX, createGestureMachine, offControl, type GesturePhase, type PointerSample } from "../../src/gestures";

function rig(opts: { phase?: GesturePhase; canCharge?: boolean; look?: boolean } = {}) {
  const log: string[] = [];
  const totals = { aimX: 0, aimY: 0, lookX: 0, lookY: 0, zoom: 1, fine: false };
  const state = { phase: opts.phase ?? "aim" as GesturePhase, canCharge: opts.canCharge ?? true, look: opts.look ?? false };
  const g = createGestureMachine(
    { phase: () => state.phase, canCharge: () => state.canCharge, lookMode: () => state.look },
    {
      aim: (dx, dy, fine) => { totals.aimX += dx; totals.aimY += dy; totals.fine ||= fine; log.push("aim"); },
      look: (dx, dy) => { totals.lookX += dx; totals.lookY += dy; log.push("look"); },
      zoom: (f) => { totals.zoom *= f; log.push("zoom"); },
      place: () => log.push("place"),
      tap: () => log.push("tap"),
      chargeStart: () => log.push("chargeStart"),
      chargeRelease: () => log.push("strike"),
      chargeCancel: () => log.push("cancel")
    }
  );
  return { g, log, totals, state };
}
const mouse = (id: number, x: number, y: number, t: number, extra: Partial<PointerSample> = {}): PointerSample => ({ id, x, y, t, pointerType: "mouse", button: 0, ...extra });
const touch = (id: number, x: number, y: number, t: number): PointerSample => ({ id, x, y, t, pointerType: "touch" });

describe("mouse: drag vs hold", () => {
  it("a quick click while aiming is a tap, never a shot", () => {
    const { g, log } = rig();
    g.down(mouse(1, 100, 100, 0));
    g.tick(HOLD_MS - 20);
    g.up(mouse(1, 101, 100, HOLD_MS - 10));
    expect(log).toEqual(["tap"]);
  });

  it("a still press for HOLD_MS charges and release strikes", () => {
    const { g, log } = rig();
    g.down(mouse(1, 100, 100, 0));
    g.move(mouse(1, 103, 102, 50)); // inside the 6 px slop
    g.tick(HOLD_MS - 1);
    expect(log).not.toContain("chargeStart");
    g.tick(HOLD_MS);
    expect(g.charging).toBe(true);
    g.move(mouse(1, 140, 100, 300)); // moving while charging does not aim
    g.up(mouse(1, 140, 100, 600));
    expect(log.filter((e) => e === "aim")).toHaveLength(0);
    expect(log).toEqual(["chargeStart", "strike"]);
  });

  it("moving past the slop before HOLD_MS is a drag: it aims (with the full delta) and never charges", () => {
    const { g, log, totals } = rig();
    g.down(mouse(1, 100, 100, 0));
    g.move(mouse(1, 110, 104, 40));
    g.move(mouse(1, 130, 110, 80));
    g.tick(1000);
    g.up(mouse(1, 130, 110, 1000));
    expect(totals.aimX).toBe(30);
    expect(totals.aimY).toBe(10);
    expect(log).not.toContain("chargeStart");
    expect(log).not.toContain("strike");
  });

  it("Alt while dragging is fine aim", () => {
    const { g, totals } = rig();
    g.down(mouse(1, 0, 0, 0));
    g.move(mouse(1, 20, 0, 10, { alt: true }));
    expect(totals.fine).toBe(true);
  });

  it("does not charge while the table is still moving", () => {
    const { g, log } = rig({ canCharge: false });
    g.down(mouse(1, 0, 0, 0));
    g.tick(500);
    expect(log).not.toContain("chargeStart");
  });

  it("Shift-drag and right-drag look round without aiming", () => {
    for (const extra of [{ shift: true }, { button: 2 }] as const) {
      const { g, log, totals } = rig();
      g.down(mouse(1, 0, 0, 0, extra));
      g.move(mouse(1, 50, -10, 20, extra));
      g.tick(1000);
      g.up(mouse(1, 50, -10, 1000, extra));
      expect(totals.lookX).toBe(50);
      expect(totals.lookY).toBe(-10);
      expect(log).not.toContain("aim");
      expect(log).not.toContain("chargeStart");
      expect(log).not.toContain("tap");
    }
  });

  it("Esc (cancelCharge) and a right-click cancel a charge; the release then does not strike", () => {
    for (const how of ["esc", "right"] as const) {
      const { g, log } = rig();
      g.down(mouse(1, 0, 0, 0));
      g.tick(HOLD_MS);
      if (how === "esc") expect(g.cancelCharge()).toBe(true);
      else g.down(mouse(2, 0, 0, 300, { button: 2 }));
      g.up(mouse(1, 0, 0, 400));
      expect(log).toContain("cancel");
      expect(log).not.toContain("strike");
    }
  });

  it("pointercancel during a charge cancels it", () => {
    const { g, log } = rig();
    g.down(mouse(1, 0, 0, 0));
    g.tick(HOLD_MS);
    g.cancel();
    expect(log.slice(-1)).toEqual(["cancel"]);
    expect(g.mode).toBe("idle");
  });
});

describe("touch", () => {
  it("a one-finger drag rotates and never charges or strikes, however long it is held", () => {
    const { g, log, totals } = rig();
    g.down(touch(1, 100, 400, 0));
    g.tick(5000); // a long still hold
    g.move(touch(1, 160, 380, 5100));
    g.tick(9000);
    g.up(touch(1, 160, 380, 9000));
    expect(totals.aimX).toBe(60);
    expect(log).not.toContain("chargeStart");
    expect(log).not.toContain("strike");
  });

  it("a two-finger pinch zooms (fingers apart = closer) and a two-finger drag looks", () => {
    const { g, totals, log } = rig();
    g.down(touch(1, 100, 400, 0));
    g.down(touch(2, 200, 400, 5));
    g.move(touch(1, 50, 400, 20));
    g.move(touch(2, 250, 400, 25));
    expect(totals.zoom).toBeCloseTo(0.5, 6);
    const lookBefore = totals.lookX;
    g.move(touch(1, 90, 400, 40));
    g.move(touch(2, 290, 400, 45));
    expect(totals.lookX - lookBefore).toBeCloseTo(40, 6);
    expect(log).not.toContain("aim");
    // Lifting one finger ends the gesture; the remaining finger does not aim until all are up.
    g.up(touch(1, 90, 400, 60));
    g.move(touch(2, 330, 400, 70));
    expect(log).not.toContain("aim");
    g.up(touch(2, 330, 400, 80));
    g.down(touch(3, 100, 400, 100));
    g.move(touch(3, 120, 400, 110));
    expect(log).toContain("aim");
  });

  it("the LOOK toggle turns a one-finger drag into a look", () => {
    const { g, totals, log } = rig({ look: true });
    g.down(touch(1, 0, 0, 0));
    g.move(touch(1, 30, 0, 10));
    expect(totals.lookX).toBe(30);
    expect(log).not.toContain("aim");
  });

  it("ball in hand: drag places the ghost and a tap confirms", () => {
    const { g, log } = rig({ phase: "place" });
    g.down(touch(1, 10, 10, 0));
    g.move(touch(1, 60, 10, 10));
    g.up(touch(1, 60, 10, 20));
    expect(log.filter((e) => e === "place").length).toBeGreaterThanOrEqual(2);
    expect(log).not.toContain("tap"); // a drag is not a confirm
    g.down(touch(2, 60, 10, 100));
    g.up(touch(2, 61, 10, 120));
    expect(log.slice(-1)).toEqual(["tap"]);
  });
});

describe("touch STRIKE button", () => {
  it("dragging off the button (past the margin) cancels; small wobble does not", () => {
    const rect = { left: 282, top: 724, width: 96, height: 96 };
    expect(offControl(rect, 330, 770)).toBe(false);
    expect(offControl(rect, 282 - STRIKE_CANCEL_PX + 2, 770)).toBe(false);
    expect(offControl(rect, 282 - STRIKE_CANCEL_PX - 2, 770)).toBe(true);
    expect(offControl(rect, 330, 724 - STRIKE_CANCEL_PX - 1)).toBe(true);
  });
});
