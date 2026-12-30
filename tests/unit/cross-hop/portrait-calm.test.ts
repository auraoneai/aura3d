import { afterEach, describe, expect, it, vi } from "vitest";
import { bindApp, buildScene, lane, setLookMode, startRun, st, syncVisuals } from "../../../apps/showcase-cross-hop/src/game/core";
import { luminance, moverTint } from "../../../apps/showcase-cross-hop/src/game/laneContrast";
import { CRITTER_ALBEDO, CRITTER_CALM, CritterCalm, FAR_GLOW, FAR_PAINT, SPLASH_SHARE, critterCalm, farGlow, farMoverTint, farPaint, isPortrait } from "../../../apps/showcase-cross-hop/src/game/portraitCalm";
import { LANE_D, THEMES } from "../../../apps/showcase-cross-hop/src/game/themes";

/**
 * WCAG 2.3.1 on a phone: at 390 x 844 the critter fills most of a viewing window and hops through it. Film qa flagged 7 to 19 of
 * 15 s, almost all of it on the frog (bright skin, dark spots, saturated orange scarf).
 */
type Pool = { specs: { position: number[] }[]; cols: string[] };
function mount(width: number, height: number) {
  vi.stubGlobal("window", { innerWidth: width, innerHeight: height, location: { search: "" }, matchMedia: () => ({ matches: false }), addEventListener() {} });
  const pools = new Map<string, Pool>(), materials: string[] = [], uniforms: [string, string, number][] = [], overrides: (readonly { color?: unknown }[])[] = [], handles = new Map<string, Record<string, unknown>>();
  const get = (id: string) => {
    let h = handles.get(id);
    if (!h) handles.set(id, h = {
      setPosition() {}, setScale() {}, setRotation() {}, setAnimation() {}, setVisible() {}, setInstanceMatrices() {}, updateAttribute() {},
      setMaterial() { materials.push(id); }, setUniform(name: string, value: number) { uniforms.push([id, name, value]); },
      setInstances(specs: { position: number[] }[], cols: string[]) { pools.set(id, { specs: specs.map((s) => ({ position: [...s.position] })), cols: [...cols] }); },
      ...(id === "player-body" ? { materials: { inspectMaterials: () => [{}], setMaterialOverrides: (o: readonly { color?: unknown }[]) => { overrides.push(o); } } } : {})
    });
    return h;
  };
  bindApp({ nodes: { add() {}, remove() {}, require: get, get }, camera: { setPose() {} }, output: { setOutputOverlay() {} }, effects: { burst() {} } } as never);
  const turn = (w: number, h: number): void => { Object.assign(globalThis.window, { innerWidth: w, innerHeight: h }); };
  return { pools, materials, uniforms, overrides, turn };
}
afterEach(() => { vi.unstubAllGlobals(); });

describe("cross-hop on an upright screen", () => {
  it("is upright only when taller than wide", () => {
    expect([390 / 844, 768 / 1024, 1, 4 / 3, 16 / 9].map(isPortrait)).toEqual([true, true, false, false, false]);
  });

  it("calms every critter to about the same: a third of the frog's texture, an even glow, brighter by day", () => {
    for (const theme of THEMES) for (const [asset, albedo] of Object.entries(CRITTER_ALBEDO)) {
      const [o] = critterCalm(asset, luminance(theme.palette.meadow)) as [{ color: string; emissive: string }];
      const texture = luminance(o.color) * albedo, glow = luminance(o.emissive);
      expect(texture, asset).toBeLessThan(CRITTER_CALM.keep * CRITTER_ALBEDO.hop! * 1.02);
      expect(glow, asset).toBeGreaterThan(texture); // so light and dark parts stay close together
      expect(glow, asset).toBeLessThan(0.16);
      // still its own colours: the texture is scaled, never replaced
      expect(texture, asset).toBeGreaterThan(0.05);
    }
    const night = critterCalm("hop", 0.09) as readonly { emissive: string }[], day = critterCalm("hop", 0.33) as readonly { emissive: string }[];
    expect(luminance(day[0]!.emissive)).toBeGreaterThan(luminance(night[0]!.emissive) * 1.3);
  });

  it("dresses the model once, again for a new theme, and gives the authored look back on a wide screen", () => {
    const set = vi.fn(), node = { materials: { inspectMaterials: () => [{}] as never, setMaterialOverrides: set } }, calm = new CritterCalm(), meadow = THEMES[0]!.palette.meadow;
    calm.sync(node, false, "hop", meadow);
    expect(set).not.toHaveBeenCalled();
    for (let i = 0; i < 5; i++) calm.sync(node, true, "hop", meadow);
    expect(set).toHaveBeenCalledTimes(1);
    calm.sync(node, true, "hop", THEMES[3]!.palette.meadow);
    calm.sync(node, false, "hop", meadow);
    expect(set).toHaveBeenLastCalledWith([]);
    expect(set).toHaveBeenCalledTimes(3);
    expect(calm.active).toBe(false);
  });

  it("waits for a model that is still loading", () => {
    const node: { materials?: never } = { materials: { inspectMaterials: () => [], setMaterialOverrides: () => { throw new Error("not loaded"); } } as never }, calm = new CritterCalm();
    calm.sync(node, true, "hop", THEMES[0]!.palette.meadow);
    expect(node.materials).toBeUndefined();
    expect(calm.active).toBe(false);
  });

  it("dims far white paint, lava and pale vehicles, and leaves coloured cars and quiet paint alone", () => {
    expect(luminance(farPaint("#edf2f8"))).toBeLessThan(FAR_PAINT + 0.13);
    expect(farPaint("#4a4f58")).toBe("#4a4f58");
    expect(luminance(farGlow("#ff6a2a"))).toBeCloseTo(luminance("#ff6a2a") * FAR_GLOW, 1);
    expect(luminance(farMoverTint("truck", "#ffffff"))).toBeLessThan(0.55);
    expect(farMoverTint("car", "#ffffff")).toBe("#ffffff");
    expect(farMoverTint("truck", moverTint(0))).toBe(moverTint(0));
    expect(SPLASH_SHARE).toBeLessThan(0.5);
  });

  it("switches with the screen, writes the materials once per turn, and paints like before when wide again", () => {
    setLookMode("vivid");
    const app = mount(1280, 720);
    startRun("quick", null, 7, 2);
    const roadAhead = (() => { for (let r = 9; r < 40; r++) if (lane(r).type === "road") return r; return 9; })();
    st.playerRow = roadAhead - 8;
    const brightest = (): number => Math.max(...app.pools.get("pool-detail")!.specs.map((s, i) => (s.position[1]! > -900 && Math.round(-s.position[2]! / LANE_D) === roadAhead ? luminance(app.pools.get("pool-detail")!.cols[i]!) : 0)));
    syncVisuals(1);
    const wide = brightest(), wideCols = [...app.pools.get("pool-detail")!.cols];
    const swapped = (): string[] => app.materials.filter((id) => id !== "world-floor").sort(); // the floor changes with the theme
    expect([swapped(), app.uniforms.filter(([, name]) => name === "glowShare"), app.overrides]).toEqual([[], [], []]);
    app.turn(390, 844);
    for (let i = 0; i < 4; i++) syncVisuals(1);
    expect(wide).toBeGreaterThan(0.6);
    expect(brightest()).toBeLessThan(0.45);
    expect(swapped()).toEqual(["ch-v64-ghost-hopper", "player-hop-ring"]);
    expect(app.uniforms.filter(([, name]) => name === "glowShare")).toEqual([["pool-lava", "glowShare", FAR_GLOW]]);
    expect(app.overrides).toHaveLength(1);
    app.turn(1280, 720);
    for (let i = 0; i < 4; i++) syncVisuals(1);
    expect(app.pools.get("pool-detail")!.cols).toEqual(wideCols);
    expect(app.overrides).toHaveLength(2);
    expect(app.overrides[1]).toEqual([]);
  });

  it("draws every lane type of every theme on an upright screen, with lava rims dimmed up the road", () => {
    setLookMode("vivid");
    const app = mount(390, 844), seen = new Set<string>();
    let rims = 0;
    for (let theme = 0; theme < THEMES.length; theme++) {
      startRun("quick", null, 7, theme);
      for (let row = 0; row < 40; row++) {
        st.playerRow = row;
        expect(() => syncVisuals(1), `${THEMES[theme]!.id} row ${row}`).not.toThrow();
        seen.add(lane(row).type);
        const glow = app.pools.get("pool-glow");
        glow?.specs.forEach((s, i) => {
          const at = Math.round(-s.position[2]! / LANE_D);
          if (s.position[1]! < -900 || at < row + 6 || lane(at).type !== "lava" || luminance(glow.cols[i]!) < 0.05) return;
          rims++;
          expect(luminance(glow.cols[i]!)).toBeLessThan(0.2); // #ff6a2a is 0.32
        });
      }
    }
    expect([...seen].sort()).toEqual(["lava", "meadow", "rail", "river", "road", "tram"]);
    expect(rims).toBeGreaterThan(10);
  });

  it("builds a scene in the screen's own materials, so a rebuild on a phone does not flash up bright", () => {
    setLookMode("vivid");
    const ring = (w: number, h: number): number => {
      mount(w, h);
      const flat = (nodes: readonly Record<string, unknown>[]): Record<string, unknown>[] => nodes.flatMap((n) => [n, ...flat((n.children as Record<string, unknown>[] | undefined) ?? [])]);
      const node = flat((buildScene() as { nodes: Record<string, unknown>[] }).nodes).find((n) => n.name === "player-hop-ring")!;
      return (node.material as { emissiveIntensity: number }).emissiveIntensity;
    };
    expect(ring(1280, 720)).toBe(1.05);
    expect(ring(390, 844)).toBeLessThan(0.45);
  });
});
