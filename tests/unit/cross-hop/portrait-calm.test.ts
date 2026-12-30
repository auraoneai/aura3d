import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import type { AuraCustomMaterialSpec } from "../../../packages/engine/src/agent-api/nodes/types";
import { globalShaderSource } from "../../../packages/rendering/src/index";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { lavaMagmaMaterial, neonBuildingParallaxMaterial } from "../../../apps/showcase-cross-hop/src/game/surfaceShaders";
import { bindApp, buildScene, lane, setLookMode, startRun, st, syncVisuals } from "../../../apps/showcase-cross-hop/src/game/core";
import { luminance, moverTint } from "../../../apps/showcase-cross-hop/src/game/laneContrast";
import { CONTACT_SHADE, CRITTER_ALBEDO, CRITTER_CALM, CritterCalm, FAR_GLOW, FAR_PAINT, SPLASH_SHARE, critterCalm, farGlow, farMoverTint, farPaint, isPortrait, towerCalm } from "../../../apps/showcase-cross-hop/src/game/portraitCalm";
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

  it("keeps the frog solid: his own texture, only scaled, with no glow over it", () => {
    // An even glow with a third of the texture passed the flash check, but on a real phone the frog looked pale and see-through.
    const channel = (color: string, i: number): number => { const v = parseInt(color.slice(1 + i * 2, 3 + i * 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    for (const theme of THEMES) for (const asset of Object.keys(CRITTER_ALBEDO)) {
      const [o] = critterCalm(asset, luminance(theme.palette.meadow));
      expect(Object.keys(o!), asset).toEqual(["color"]); // no emissive, rim or replaced colour
    }
    for (const theme of THEMES) {
      const color = critterCalm("hop", luminance(theme.palette.meadow))[0]!.color as string;
      expect(channel(color, 1), theme.id).toBeGreaterThanOrEqual(0.49);
      expect(channel(color, 1), theme.id).toBeLessThan(0.76);
      expect(channel(color, 0) / channel(color, 1), theme.id).toBeCloseTo(CRITTER_CALM.frogTint[0], 1);
    }
  });

  it("limits the frog's texture share and his brightness step against the dark lava ground", () => {
    const lin = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), srgb = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
    const rgb = (color: string): number[] => [1, 3, 5].map((i) => lin(parseInt(color.slice(i, i + 2), 16) / 255));
    // Measured on GPU clips: scene light of the frog's bright skin with his full texture, light that ignores the material, and the lava theme's ground on screen.
    const SKIN = [0.194, 0.28, 0.076], STRAY = [0.042, 0.023, 0.028], LAVA_GROUND = 0.032, LIMIT = 0.055;
    /** The lava theme's neutral tone curve (below its shoulder), contrast and saturation; its light colour table is left out. */
    const onScreen = (scene: number[]): number => {
      const low = Math.min(...scene), offset = low < 0.08 ? low - 6.25 * low * low : 0.04;
      const graded = scene.map((v) => Math.max(0, srgb(Math.max(0, v - offset)) * 1.18 - 0.09)), grey = 0.2126 * graded[0]! + 0.7152 * graded[1]! + 0.0722 * graded[2]!;
      const [r, g, b] = graded.map((v) => lin(Math.max(0, Math.min(1, grey + (v - grey) * 1.14))));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const step = (o: { color?: unknown; emissive?: unknown }): number => {
      const color = rgb(o.color as string), glow = o.emissive ? rgb(o.emissive as string) : [0, 0, 0];
      return onScreen(SKIN.map((v, i) => (v - STRAY[i]!) * color[i]! + glow[i]! + STRAY[i]!)) - LAVA_GROUND;
    };
    const frog = (id: string) => critterCalm("hop", luminance(THEMES.find((t) => t.id === id)!.palette.meadow))[0]!;
    for (const theme of THEMES) expect(Math.max(...rgb(frog(theme.id).color as string)), theme.id).toBeLessThanOrEqual(0.76);
    expect(Math.max(...rgb(frog("emberline").color as string))).toBeLessThanOrEqual(0.51);
    const now = step(frog("emberline"));
    const night = frog("emberline").color, more = "#" + rgb(night as string).map((v) => Math.round(255 * srgb(v * 1.2)).toString(16).padStart(2, "0")).join("");
    expect(now).toBeLessThan(LIMIT);
    // The limit is tight: a fifth more texture, or a faint green glow, is already over it.
    expect(step({ color: more })).toBeGreaterThan(LIMIT);
    expect(step({ color: night, emissive: "#001d00" })).toBeGreaterThan(LIMIT);
  });

  it("darkens every critter to about the frog's brightness, more on the dark themes, and leaves the others their hue", () => {
    const share = (asset: string, meadow: number): number => luminance(critterCalm(asset, meadow)[0]!.color as string);
    for (const [asset, albedo] of Object.entries(CRITTER_ALBEDO)) {
      expect(share(asset, 0.33) * albedo, asset).toBeLessThan(CRITTER_CALM.dayKeep * CRITTER_ALBEDO.hop! * 1.02);
      expect(share(asset, 0.09) * albedo, asset).toBeLessThan(CRITTER_CALM.nightKeep * CRITTER_ALBEDO.hop! * 1.02);
      if (asset !== "hop") expect(critterCalm(asset, 0.33)[0]!.color, asset).toMatch(/^#(..)\1\1$/);
    }
    expect(share("hop", 0.09)).toBeLessThan(share("hop", 0.33) * 0.75);
  });

  it("puts one more contact shadow under the critter on an upright screen only", () => {
    setLookMode("vivid");
    const app = mount(1280, 720);
    startRun("quick", null, 7, 0);
    const shades = (): number => app.pools.get("pool-shade")!.specs.filter((s) => s.position[1]! > -900).length;
    syncVisuals(1);
    const wide = shades();
    app.turn(390, 844);
    syncVisuals(1);
    expect(shades()).toBe(wide + 1);
    expect(Math.min(...CONTACT_SHADE)).toBeGreaterThan(0.6);
    app.turn(1280, 720);
    syncVisuals(1);
    expect(shades()).toBe(wide);
  });

  it("calms the city towers on upright screens only, once per theme", () => {
    expect(towerCalm(false, THEMES[1]!.palette.meadow)).toEqual({ share: 1, mid: 0 });
    expect(towerCalm(true, THEMES[1]!.palette.meadow).mid).toBeGreaterThan(towerCalm(true, THEMES[4]!.palette.meadow).mid * 2);
    setLookMode("vivid");
    const app = mount(1280, 720), towers = () => app.uniforms.filter(([id]) => id === "pool-dressb").map(([, name, value]) => [name, value]);
    startRun("quick", null, 7, 1);
    for (let i = 0; i < 3; i++) syncVisuals(1);
    expect(towers()).toEqual([]);
    app.turn(390, 844);
    for (let i = 0; i < 3; i++) syncVisuals(1);
    const calm = towerCalm(true, THEMES[1]!.palette.meadow);
    expect(towers()).toEqual([["towerShare", calm.share], ["towerMid", calm.mid]]);
    app.turn(1280, 720);
    for (let i = 0; i < 3; i++) syncVisuals(1);
    expect(towers().slice(2)).toEqual([["towerShare", 1], ["towerMid", 0]]);
  });

  const tools = ["glslangValidator", "naga"].every((tool) => spawnSync(tool, ["--version"]).status === 0);
  it.skipIf(!tools)("the dimmable tower and lava shaders compile as GLSL and WGSL", () => {
    for (const [name, spec] of [["towers", neonBuildingParallaxMaterial(towerCalm(true, "#7ba05b"))], ["lava", lavaMagmaMaterial(FAR_GLOW)]] as const) {
      const compiled = createCustomShaderMaterial((spec as unknown as { custom: AuraCustomMaterialSpec }).custom, name), dir = mkdtempSync(join(tmpdir(), "cross-hop-"));
      try {
        const pair = globalShaderSource(compiled.shaderKey)!, wgsl = compiled.sources.wgsl!, bind = (code: string) => injectPortableBindings(code, pair.portableBindings ?? []);
        const files = { "a.vert": pair.vertex, "a.frag": pair.fragment, "v.wgsl": bind(wgsl.vertex), "f.wgsl": bind(wgsl.fragment) };
        for (const [file, code] of Object.entries(files)) {
          writeFileSync(join(dir, file), code);
          const r = spawnSync(file.endsWith("wgsl") ? "naga" : "glslangValidator", [join(dir, file)], { encoding: "utf8" });
          expect(r.status, `${name} ${file}: ${r.stdout}${r.stderr}`).toBe(0);
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
        compiled.dispose();
      }
    }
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
