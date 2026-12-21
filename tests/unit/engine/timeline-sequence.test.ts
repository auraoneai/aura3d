import { describe, expect, it } from "vitest";
import { ease, isEaseName, NAMED_EASES, sequence, type EaseName } from "../../../packages/engine/src/agent-api/nodes/timelineSequence";
import { timeline } from "../../../packages/engine/src/agent-api/nodes/timeline";

describe("timeline.sequence position parser", () => {
  it("places items sequentially by default and with absolute numbers", () => {
    const tl = sequence([
      { id: "a", duration: 1 },
      { id: "b", duration: 2 },
      { id: "c", at: 0.5, duration: 1 }
    ]);
    expect(tl.resolve("a")).toEqual({ start: 0, end: 1 });
    expect(tl.resolve("b")).toEqual({ start: 1, end: 3 });
    expect(tl.resolve("c")).toEqual({ start: 0.5, end: 1.5 });
    expect(tl.duration).toBe(3);
  });

  it("supports <, >, +=, -=, <+= and >-=", () => {
    const tl = sequence([
      { id: "a", at: 1, duration: 2 },
      { id: "with", at: "<", duration: 1 },
      { id: "after", at: ">", duration: 1 },
      { id: "gap", at: "+=0.5", duration: 1 },
      { id: "overlap", at: "-=0.2", duration: 1 },
      { id: "lead", at: "<+=0.25", duration: 0.5 },
      { id: "tuck", at: ">-=0.1", duration: 0.5 }
    ]);
    expect(tl.resolve("with").start).toBe(1);
    expect(tl.resolve("after").start).toBe(2); // end of "with"
    expect(tl.resolve("gap").start).toBe(3.5);
    expect(tl.resolve("overlap").start).toBeCloseTo(4.3);
    expect(tl.resolve("lead").start).toBeCloseTo(4.55);
    expect(tl.resolve("tuck").start).toBeCloseTo(4.95);
  });

  it("resolves labels and label offsets", () => {
    const tl = sequence(
      [
        { id: "intro", duration: 2, label: "reveal" },
        { id: "x", at: "reveal+=1", duration: 1 },
        { id: "y", at: "reveal-=0", duration: 1 },
        { id: "z", at: "cue", duration: 1 },
        { id: "w", at: "x", duration: 1 }
      ],
      { labels: { cue: 5 } }
    );
    expect(tl.labels).toEqual({ cue: 5, reveal: 0 });
    expect(tl.resolve("x").start).toBe(1);
    expect(tl.resolve("y").start).toBe(0);
    expect(tl.resolve("z")).toEqual({ start: 5, end: 6 });
    expect(tl.resolve("w").start).toBe(1);
  });

  it("rejects unknown labels, duplicate ids, bad offsets and negative times", () => {
    expect(() => sequence([{ at: "nope", duration: 1 }])).toThrow(/unknown label "nope"/);
    expect(() => sequence([{ id: "a", duration: 1 }, { id: "a", duration: 1 }])).toThrow(/duplicate id/);
    expect(() => sequence([{ at: "+=x", duration: 1 }])).toThrow(/invalid offset/);
    expect(() => sequence([{ at: "-=1", duration: 1 }])).toThrow(/negative time/);
    expect(() => sequence([{ duration: -1 }])).toThrow(/duration/);
    expect(() => sequence([{ duration: 1, ease: "bogus" as EaseName }])).toThrow(/unknown ease/);
    expect(() => sequence([{ id: "a", duration: 1 }]).resolve("b")).toThrow(/unknown id/);
  });
});

describe("timeline.sequence nesting", () => {
  it("positions children relative to the parent start and extends the parent", () => {
    const tl = sequence([
      { id: "lead", duration: 1 },
      {
        id: "group",
        duration: 0.5,
        children: [
          { id: "g1", duration: 1 },
          { id: "g2", at: "<+=0.5", duration: 2 },
          { id: "g3", at: 0.25, duration: 0.1 }
        ]
      },
      { id: "tail", duration: 1 }
    ]);
    expect(tl.resolve("g1")).toEqual({ start: 1, end: 2 });
    expect(tl.resolve("g2")).toEqual({ start: 1.5, end: 3.5 });
    expect(tl.resolve("g3").start).toBe(1.25);
    expect(tl.resolve("group")).toEqual({ start: 1, end: 3.5 });
    expect(tl.resolve("tail").start).toBe(3.5);
    expect(tl.duration).toBe(4.5);
  });
});

describe("timeline.sequence stagger", () => {
  const each = 0.1;
  it("staggers from start", () => {
    const tl = sequence([{ id: "s", duration: 1, stagger: { each, count: 5 } }]);
    expect(tl.resolve("s")).toEqual({ start: 0, end: 1.4 });
    expect(tl.progress("s", 0.5, 0)).toBeCloseTo(0.5);
    expect(tl.progress("s", 0.5, 4)).toBeCloseTo(0.1);
  });
  it("staggers from center", () => {
    const tl = sequence([{ id: "s", duration: 1, stagger: { each, count: 5, from: "center" } }]);
    expect(tl.progress("s", 0, 2)).toBe(0);
    expect(tl.progress("s", 0.5, 2)).toBeCloseTo(0.5);
    expect(tl.progress("s", 0.5, 1)).toBeCloseTo(0.4);
    expect(tl.progress("s", 0.5, 3)).toBeCloseTo(0.4);
    expect(tl.progress("s", 0.5, 0)).toBeCloseTo(0.3);
    expect(tl.resolve("s").end).toBeCloseTo(1.2);
  });
  it("staggers from end and from an index", () => {
    const fromEnd = sequence([{ id: "s", duration: 1, stagger: { each, count: 4, from: "end" } }]);
    expect(fromEnd.progress("s", 0.5, 3)).toBeCloseTo(0.5);
    expect(fromEnd.progress("s", 0.5, 0)).toBeCloseTo(0.2);
    const fromIndex = sequence([{ id: "s", duration: 1, stagger: { each, count: 4, from: 1 } }]);
    expect(fromIndex.progress("s", 0.5, 1)).toBeCloseTo(0.5);
    expect(fromIndex.progress("s", 0.5, 3)).toBeCloseTo(0.3);
    expect(() => fromIndex.progress("s", 0.5, 4)).toThrow(/out of range/);
  });
  it("applies the item ease to progress and clamps outside the window", () => {
    const tl = sequence([{ id: "e", at: 1, duration: 2, ease: "power2.in" }]);
    expect(tl.progress("e", 0)).toBe(0);
    expect(tl.progress("e", 2)).toBeCloseTo(0.125);
    expect(tl.progress("e", 9)).toBe(1);
  });
});

describe("timeline.ease", () => {
  const monotonic = NAMED_EASES.filter((n) => !n.startsWith("back") && !n.startsWith("elastic"));

  it("every named ease hits 0 and 1 at the endpoints", () => {
    for (const name of NAMED_EASES) {
      expect(ease(name, 0), name).toBeCloseTo(0, 9);
      expect(ease(name, 1), name).toBeCloseTo(1, 9);
    }
    expect(NAMED_EASES).toHaveLength(19);
  });

  it("non-overshooting eases are monotonic non-decreasing and stay within 0..1", () => {
    for (const name of [...monotonic, "cubic-bezier(0.25,0.1,0.25,1)" as EaseName, "steps(5)" as EaseName]) {
      let prev = -Infinity;
      for (let i = 0; i <= 200; i += 1) {
        const v = ease(name, i / 200);
        expect(v, `${name} @ ${i / 200}`).toBeGreaterThanOrEqual(prev - 1e-9);
        expect(v).toBeGreaterThanOrEqual(-1e-9);
        expect(v).toBeLessThanOrEqual(1 + 1e-9);
        prev = v;
      }
    }
  });

  it("back and elastic overshoot", () => {
    const samples = (n: EaseName) => Array.from({ length: 101 }, (_, i) => ease(n, i / 100));
    expect(Math.max(...samples("back.out"))).toBeGreaterThan(1);
    expect(Math.min(...samples("back.inOut"))).toBeLessThan(0);
    expect(Math.max(...samples("elastic.out"))).toBeGreaterThan(1);
  });

  it("matches reference values", () => {
    expect(ease("linear", 0.3)).toBeCloseTo(0.3);
    expect(ease("power1.in", 0.5)).toBeCloseTo(0.25);
    expect(ease("power2.out", 0.5)).toBeCloseTo(0.875);
    expect(ease("power2.inOut", 0.5)).toBeCloseTo(0.5);
    expect(ease("power4.in", 0.5)).toBeCloseTo(1 / 32);
    expect(ease("sine.inOut", 0.5)).toBeCloseTo(0.5);
    expect(ease("expo.out", 0.5)).toBeCloseTo(1 - 1 / 32);
    expect(ease("power3.inOut", 0.25)).toBeCloseTo(8 * 0.25 ** 4);
  });

  it("steps(n) quantizes", () => {
    expect(ease("steps(4)", 0.24)).toBe(0);
    expect(ease("steps(4)", 0.25)).toBe(0.25);
    expect(ease("steps(4)", 0.99)).toBe(0.75);
    expect(ease("steps(4)", 1)).toBe(1);
    expect(() => ease("steps(0)" as EaseName, 0.5)).toThrow(/unknown ease/);
    expect(() => ease("steps(2.5)" as EaseName, 0.5)).toThrow(/unknown ease/);
  });

  it("cubic-bezier solves x(t) accurately", () => {
    expect(ease("cubic-bezier(0,0,1,1)", 0.37)).toBeCloseTo(0.37, 5);
    // CSS `ease` = cubic-bezier(0.25,0.1,0.25,1) → ~0.8024 at x = 0.5.
    expect(ease("cubic-bezier(0.25,0.1,0.25,1)", 0.5)).toBeCloseTo(0.8024, 3);
    // A steep curve where Newton struggles still lands via bisection.
    expect(ease("cubic-bezier(1,0,0,1)", 0.5)).toBeCloseTo(0.5, 4);
    expect(ease("cubic-bezier(0.68,-0.55,0.265,1.55)", 0)).toBe(0);
    expect(() => ease("cubic-bezier(1.2,0,0,1)" as EaseName, 0.5)).toThrow(/unknown ease/);
  });

  it("clamps input and recognises names", () => {
    expect(ease("power2.out", -1)).toBe(0);
    expect(ease("power2.out", 2)).toBe(1);
    expect(isEaseName("expo.out")).toBe(true);
    expect(isEaseName("steps(3)")).toBe(true);
    expect(isEaseName("cubic-bezier(0.1, 0.2, 0.3, 0.4)")).toBe(true);
    expect(isEaseName("ease-in-out")).toBe(false);
    expect(isEaseName(3)).toBe(false);
  });
});

describe("timeline namespace", () => {
  it("exposes sequence and ease alongside loop/once", () => {
    expect(timeline.sequence).toBe(sequence);
    expect(timeline.ease).toBe(ease);
    expect(timeline.loop({ seconds: 3 }).mode).toBe("loop");
    expect(timeline.once().mode).toBe("once");
  });
});
