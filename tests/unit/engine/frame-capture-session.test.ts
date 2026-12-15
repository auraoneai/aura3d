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
    expect(() => session.request(frame, new Map())).toThrow(/object IDs/);
    expect(session.begin()).toBeUndefined();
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
