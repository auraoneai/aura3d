import { afterEach, describe, expect, it, vi } from "vitest";
import { modelLoaded } from "../../../apps/showcase-roadster-rush/src/render/instancePool";

/**
 * Six seconds after the start, three traffic vehicles stood on the road as wheels and shadows only: their body models stream in
 * later than the wheels, and the frame loop drew every part it had. This boots the page's own main.ts against a stand-in app
 * whose body models arrive late.
 */
type Call = { readonly count: number; readonly visible: boolean };
const engine = vi.hoisted(() => ({ app: undefined as unknown }));
vi.mock("@aura3d/engine", async (original) => ({ ...(await original<Record<string, unknown>>()), createAuraApp: () => engine.app }));

const anything = (): any => new Proxy(function () { /* no-op */ }, { get: (_t, key) => (key === "then" ? undefined : key === Symbol.toPrimitive ? () => 0 : key === Symbol.iterator ? function* () { /* empty */ } : anything()), apply: () => anything() });

async function boot() {
  const pools = new Map<string, Call>(), loaded = new Set<string>(), handles = new Map<string, unknown>(), frames: (() => void)[] = [];
  let closed = false;
  const handle = (id: string): unknown => {
    let h = handles.get(id);
    if (!h) {
      const own: Record<string, unknown> = {
        id,
        setInstances: (list: readonly unknown[]) => { pools.set(id, { count: list.length, visible: pools.get(id)?.visible ?? true }); return h; },
        setVisible: (visible: boolean) => { pools.set(id, { count: pools.get(id)?.count ?? 0, visible }); return h; },
        materials: { inspectMaterials: () => (loaded.has(id) ? [{}] : []) }
      };
      handles.set(id, h = new Proxy(own, { get: (t, key) => (key === "then" ? undefined : key in t ? t[key as string] : () => h) }));
    }
    return h;
  };
  const app: Record<string, unknown> = {
    nodes: { get: handle, require: handle, add: () => undefined },
    ready: async () => undefined, precompile: async () => undefined, readiness: async () => undefined, diagnostics: () => ({}), renderTermination: () => (closed ? { state: "disposed" } : undefined), onRenderTermination: () => () => undefined,
    onFrame: (run: () => void) => { frames.push(run); return () => undefined; }, pause() {}, resume() {}, step() {}
  };
  engine.app = new Proxy(app, { get: (t, key) => (key === "then" ? undefined : key in t ? t[key as string] : anything()) });
  const listeners = { addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true };
  const canvas = { ...listeners, clientWidth: 1280, clientHeight: 720, width: 1280, height: 720, dataset: {}, style: {}, getBoundingClientRect: () => ({ width: 1280, height: 720, left: 0, top: 0 }) };
  vi.stubGlobal("document", { ...listeners, hidden: false, getElementById: (id: string) => (id === "game" ? canvas : null), querySelector: () => null, querySelectorAll: () => [], body: anything(), documentElement: anything(), createElement: () => anything() });
  vi.stubGlobal("location", { search: "?seed=42&capture=1", href: "http://localhost/", pathname: "/", origin: "http://localhost" });
  vi.stubGlobal("window", { ...listeners, location, innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, matchMedia: () => ({ matches: false, ...listeners }) });
  vi.stubGlobal("requestAnimationFrame", (run: (t: number) => void) => setTimeout(() => run(performance.now()), 1));
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  let now = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  await import("../../../apps/showcase-roadster-rush/src/main");
  await vi.waitFor(() => { expect(errors.mock.calls.map((c) => String(c[1] ?? c[0]))).toEqual([]); expect(frames.length).toBeGreaterThan(0); }, { timeout: 20_000 });
  const ids = [...handles.keys()], pool = (name: string): string => ids.find((id) => id.endsWith(name)) ?? name;
  const drive = (count: number): void => { for (let i = 0; i < count; i++) { now += 1000 / 60; frames[0]!(); } };
  const drawn = (name: string): number => { const p = pools.get(pool(name)); return p?.visible ? p.count : 0; };
  return { drive, drawn, load: (match: RegExp): void => { for (const id of handles.keys()) if (match.test(id)) loaded.add(id); }, close: async (): Promise<void> => { closed = true; await new Promise((done) => setTimeout(done, 300)); } };
}
/** Parts that only make sense on a vehicle. */
const PARTS = ["wheels-car", "wheels-truck", "traffic-contact", "brake-lights", "blinkers", "carrier-ramps", "carrier-ramp-rails", "carrier-ramp-chevrons"];

describe("Apex Overdrive traffic while its body models are loading", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.resetModules(); });

  it("draws no wheels, shadows, ramps or lights before the bodies, and all of them once the bodies are there", async () => {
    const page = await boot(); const before = new Set<string>(), after = new Set<string>();
    try {
      for (let i = 0; i < 90; i++) { page.drive(4); for (const part of PARTS) if (page.drawn(part) > 0) before.add(part); }
      expect([...before]).toEqual([]);
      page.load(/traffic-.*-(near|far)$/);
      for (let i = 0; i < 300; i++) { page.drive(4); for (const part of PARTS) if (page.drawn(part) > 0) after.add(part); }
      for (const part of ["wheels-car", "wheels-truck", "traffic-contact", "brake-lights"]) expect([...after], part).toContain(part);
    } finally { await page.close(); } // lets the page's node stream end
  }, 120_000);

  it("knows a loaded model from a missing or loading one, and never hides parts for a handle that cannot tell", () => {
    const handle = (materials: number) => ({ materials: { inspectMaterials: () => Array(materials).fill({}) } }) as never;
    expect([undefined, handle(0), handle(1), {} as never].map(modelLoaded)).toEqual([false, false, true, true]);
  });
});
