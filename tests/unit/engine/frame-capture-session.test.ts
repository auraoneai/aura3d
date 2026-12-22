import { describe, expect, it, vi } from "vitest";
import { FrameCaptureSession } from "../../../packages/engine/src/agent-api/compiler/frameCapture";

function fixture() {
  const frame = { index: 3 };
  const targets = { frame, gpu: {}, radiance: {}, ids: {} };
  const renderer = {
    requestFrameCapture: vi.fn(),
    cancelFrameCapture: vi.fn(),
    getFrameCapture: vi.fn(() => targets)
  };
  const session = new FrameCaptureSession(renderer as unknown as ConstructorParameters<typeof FrameCaptureSession>[0]);
  return { frame, targets, renderer, session };
}

describe("mounted frame capture", () => {
  it("snapshots the requested normal guide before asynchronous submission", () => {
    const { frame, renderer, session } = fixture();
    const options = { includeNormals: true };
    const ids = new Map([["body", 1]]);
    session.request(frame, ids, options);
    options.includeNormals = false;
    session.begin()!();
    expect(renderer.requestFrameCapture).toHaveBeenCalledExactlyOnceWith(frame, ids, { includeNormals: true });
  });

  it("arms the main submission only and keeps native targets tied to the exact frame", () => {
    const { frame, targets, renderer, session } = fixture();
    expect(session.begin()).toBeUndefined();
    expect(session.status()).toBeUndefined();
    const ids = new Map([["car", 0], ["car#material:Paint", 0xffffffff], ["$background", 6]]);
    session.request(frame, ids);
    expect(session.status()).toBe("pending");
    expect(() => session.request({}, ids)).toThrow(/pending/);
    const arm = session.begin();
    expect(renderer.requestFrameCapture).not.toHaveBeenCalled();
    ids.clear();
    arm!();
    expect(renderer.requestFrameCapture).toHaveBeenCalledExactlyOnceWith(frame,
      new Map([["car", 0], ["car#material:Paint", 0xffffffff], ["$background", 6]]));
    expect(session.status()).toBe("available");
    expect(() => session.read({ ...frame })).toThrow(/current capture/);
    expect(session.read(frame)).toBe(targets);
    session.invalidate();
    expect(renderer.cancelFrameCapture).not.toHaveBeenCalled();
    expect(() => session.read(frame)).toThrow(/current capture/);
    expect(session.begin()).toBeUndefined();
  });

  it("does not replay failed preparation or expose lost targets", () => {
    const { frame, renderer, session } = fixture();
    const ids = new Map([["box", 1]]);
    session.request(frame, ids);
    session.begin();
    expect(session.begin()).toBeUndefined();
    session.request(frame, ids);
    session.begin()!();
    renderer.getFrameCapture.mockImplementation(() => { throw new Error("lost"); });
    expect(session.status()).toBe("unavailable");
    expect(() => session.read(frame)).toThrow("lost");
    session.fail();
    session.fail();
    expect(renderer.cancelFrameCapture).toHaveBeenCalledTimes(1);
  });

  it("rejects invalid IDs before scheduling work", () => {
    const { frame, session } = fixture();
    for (const id of [NaN, Infinity, -1, 0.1, 0x100000000]) {
      expect(() => session.request(frame, new Map([["box", id]]))).toThrow(/uint32/);
    }
    expect(() => session.request(frame, new Map([["", 2]]))).toThrow(/uint32/);
    expect(session.begin()).toBeUndefined();
  });

  it("arms a radiance-only capture without object ids", () => {
    for (const ids of [undefined, new Map<string, number>()]) {
      const { frame, targets, renderer, session } = fixture();
      session.request(frame, ids);
      session.begin()!();
      expect(renderer.requestFrameCapture).toHaveBeenCalledExactlyOnceWith(frame, new Map());
      expect(session.read(frame)).toBe(targets);
    }
  });
});

vi.mock("@aura3d/rendering", () => ({ inspectForwardResources: () => Object.freeze({}) }));

it("reports capture availability without publishing native handles or reading pixels", async () => {
  const { inspectFrame } = await import("../../../packages/engine/src/agent-api/inspectFrame");
  const { frame, session } = fixture();
  session.request(frame, new Map([["box", 1]]));
  session.begin()!();
  const renderer = {
    device: { generation: 1 },
    isDeviceLost: () => false,
    getFrameInspection: () => ({
      submitted: true, complete: true, frameNumber: 1, passes: [],
      resourceViews: [{ view: "main", width: 10, height: 10, generation: 1 }]
    }),
    copyInspectedOutput: vi.fn()
  };
  const inspected = await inspectFrame(renderer as unknown as Parameters<typeof inspectFrame>[0], {}, session.status());
  expect(inspected.frameCapture).toBe("available");
  expect(Object.isFrozen(inspected)).toBe(true);
  expect(inspected.outputs).toEqual({});
  expect(inspected).not.toHaveProperty("gpu");
  expect(renderer.copyInspectedOutput).not.toHaveBeenCalled();
});

describe("presented-frame record for getFrameCapture({ tonemapped })", () => {
  /** Minimal 2D canvas over an RGBA buffer: drawImage copies a source's `buffer`. */
  const fakeCanvas = (width: number, height: number) => {
    const target = { width, height, buffer: new Uint8ClampedArray(width * height * 4),
      getContext: () => ({
        drawImage(source: { buffer: Uint8ClampedArray }) { target.buffer = new Uint8ClampedArray(source.buffer); },
        getImageData: () => ({ data: target.buffer.slice() })
      }) };
    return target;
  };

  it("records the presented canvas only for the submission that resolved a capture", async () => {
    const { frame, renderer } = fixture();
    const { FrameCaptureSession: Session, frameCaptureDisplayPixels } = await import("../../../packages/engine/src/agent-api/compiler/frameCapture");
    const session = new Session(renderer as never, fakeCanvas as never);
    const canvas = Object.assign(fakeCanvas(2, 1), {});
    canvas.buffer.set([10, 20, 30, 255, 40, 50, 60, 255]);
    session.recordDisplay(canvas as never); // no capture armed: nothing recorded
    session.request(frame, new Map([["box", 1]]));
    session.begin()!();
    expect(() => session.readDisplay(frame)).toThrow(/FRAME_CAPTURE_DISPLAY_UNAVAILABLE/);
    session.recordDisplay(canvas as never);
    const display = session.readDisplay(frame);
    expect([display.width, display.height]).toEqual([2, 1]);
    // A later canvas change does not alter the recorded copy.
    canvas.buffer.fill(0);
    expect(Array.from(frameCaptureDisplayPixels(display, undefined, fakeCanvas as never))).toEqual([10, 20, 30, 255, 40, 50, 60, 255]);
    expect(() => session.readDisplay({})).toThrow(/current capture/);
    session.invalidate();
    expect(() => session.readDisplay(frame)).toThrow(/current capture/);
  });

  it("remembers a failed copy as FRAME_CAPTURE_DISPLAY_UNAVAILABLE without throwing from the frame", async () => {
    const { frame, renderer } = fixture();
    const { FrameCaptureSession: Session } = await import("../../../packages/engine/src/agent-api/compiler/frameCapture");
    const session = new Session(renderer as never, () => ({ width: 1, height: 1, getContext: () => null }));
    session.request(frame, new Map([["box", 1]]));
    session.begin()!();
    expect(() => session.recordDisplay({ width: 1, height: 1 } as never)).not.toThrow();
    expect(() => session.readDisplay(frame)).toThrow(/FRAME_CAPTURE_DISPLAY_UNAVAILABLE: no 2D context/);
  });

  it("returns the presented display encoding exactly: an ACES-mapped, sRGB-encoded frame round-trips byte for byte", async () => {
    const { applyToneOperator } = await import("../../../packages/rendering/src/post/ToneOperators");
    const { FrameCaptureSession: Session, frameCaptureDisplayPixels } = await import("../../../packages/engine/src/agent-api/compiler/frameCapture");
    const encode = (v: number) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055));
    // What the OutputPass presents for these linear radiances at exposure 1.2 (the canvas the session copies).
    const radiance: [number, number, number][] = [[0.18, 0.18, 0.18], [4, 1, 0.25], [0, 0, 0], [12, 12, 12]];
    const canvas = fakeCanvas(4, 1);
    radiance.forEach((rgb, i) => canvas.buffer.set([...applyToneOperator("aces", rgb, 1.2).map(encode), 255], i * 4));
    const { frame, renderer } = fixture();
    const session = new Session(renderer as never, fakeCanvas as never);
    session.request(frame, new Map([["box", 1]]));
    session.begin()!();
    session.recordDisplay(canvas as never);
    const pixels = frameCaptureDisplayPixels(session.readDisplay(frame), undefined, fakeCanvas as never);
    radiance.forEach((rgb, i) => {
      expect(Array.from(pixels.slice(i * 4, i * 4 + 3))).toEqual(applyToneOperator("aces", rgb, 1.2).map(encode));
    });
    // Mid grey 0.18 at exposure 1.2 is not the linear value (the frame is display-referred, not radiance).
    expect(pixels[0]).not.toBe(Math.round(0.18 * 255));
  });
});
