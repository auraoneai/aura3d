// Pip's Big Leap shell wiring (audit 2026-10-29 rows C5, C7, C8, C9, C10, C14, C15, C16, C19, C21, C23, C24).
// These rows live in DOM/main.ts glue that has no pure seam, so the contract is checked on the source.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildWorld, nodeName } from "../../../apps/showcase-pips-big-leap/src/game/world";
import { worldSpec } from "../../../apps/showcase-pips-big-leap/src/game/worlds";

const read = (p: string) => readFileSync(resolve(process.cwd(), "apps/showcase-pips-big-leap", p), "utf8");
const main = read("src/main.ts");
const html = read("index.html");
const css = read("src/styles.css");
const hud = read("src/game/hud.ts");

describe("pips-big-leap shell", () => {
  it("C8: a 44 px HUD pause button and KeyP pause", () => {
    expect(html).toMatch(/id="pbl-pause-btn"[^>]*aria-label="Pause"/);
    expect(css).toMatch(/\.pbl-pause-btn \{[^}]*width: 44px; height: 44px;[^}]*pointer-events: auto;/);
    expect(main).toContain('pause: ["Escape", "KeyP"]');
    expect(main).toContain('bind("pbl-pause-btn"');
  });

  it("C9: overlays opened from Pause keep the sim paused, and any open overlay stops the sim", () => {
    expect(main).not.toMatch(/bind\("pbl-pause-(atlas|studio)", \(\) => \{ setPaused\(false\)/);
    expect(main).toMatch(/isActive: \(\) => appReady && !run\.paused && !overlayOpen\(\)/);
  });

  it("C14: aria-live only on the objective and toast; timer written on change; reduced-motion CSS", () => {
    expect(html).toMatch(/<div id="pbl-hud" class="pbl-hud">/);
    expect(html).toMatch(/id="pbl-objective"[^>]*aria-live="polite"/);
    expect(html).toMatch(/id="pbl-toast"[^>]*aria-live="polite"/);
    expect(hud).toContain("if (text !== timerText)");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
  });

  it("C7: no cap row; the Studio cape is opt-in (hidden by default during gameplay)", () => {
    expect(html).not.toContain("pbl-cap-swatches");
    expect(Object.keys(nodeName)).not.toContain("heroCap");
    expect(main).toContain('cape?.setVisible(Boolean(save.studio.capeEnabled) && p.state !== "dead")');
    const nodes = (buildWorld(worldSpec("w1")).scene.toJSON() as unknown as { nodes: { name?: string; visible?: boolean }[] }).nodes;
    const cape = nodes.find((n) => n.name === nodeName.heroCape);
    expect(cape?.visible).toBe(false);
  });

  it("C10: a failed world swap restores the previous run and tells the player", () => {
    expect(main).not.toContain(".catch(() => undefined)");
    expect(main).toMatch(/mountedWorld = previousWorld;[\s\S]*run = previousRun;/);
    expect(main).toContain('console.error("[pips-big-leap] world swap failed"');
  });

  it("C15/C16/C23/C24: heart at full health stays, death respawns at the checkpoint, double jump from W2 on, distinct cues", () => {
    expect(main).toMatch(/if \(run\.player\.hearts >= 3\) return;\s*run\.heartsGot\.add\(id\)/);
    expect(main).not.toContain("run.player.checkpoint = fresh.checkpoint");
    expect(main).toContain("spec.order >= 2");
    expect(main).toContain('cue("heart")');
    expect(main).toContain('cue("respawn")');
    expect(main).toMatch(/"amb-open": \{.*loop: true, bus: "ambience"/);
  });

  it("C5: no hint promises a crown seed", () => {
    expect(read("src/game/worlds.ts")).not.toMatch(/claim the crown seed/);
  });

  it("C19: every NPC is a camera obstacle", () => {
    for (const id of ["academy", "w1", "w2"] as const) {
      const spec = worldSpec(id);
      const built = buildWorld(spec, { look: "original" });
      for (const n of spec.npcs) {
        expect(built.cameraObstacles.some((o) => o.x === n.x && o.z === n.z), `${id} ${n.id}`).toBe(true);
      }
    }
  });

  it("GU47 phase 4 + wave 2: the diorama draws no voxel NPCs; the generated villagers replace them (PBL-A3)", () => {
    for (const id of ["academy", "w1", "w2"] as const) {
      const spec = worldSpec(id);
      const nodes = (buildWorld(spec).scene.toJSON() as unknown as { nodes: { name?: string }[] }).nodes;
      expect(nodes.some((n) => /^npc:/.test(n.name ?? "")), id).toBe(false);
      for (const n of spec.npcs) expect(nodes.some((x) => x.name === `pbl-villager:${n.id}`), `${id} ${n.id}`).toBe(true);
      const original = (buildWorld(spec, { look: "original" }).scene.toJSON() as unknown as { nodes: { name?: string }[] }).nodes;
      expect(original.some((n) => /^npc:/.test(n.name ?? "")), id).toBe(true);
    }
  });

  it("C11: spinning pickups do not cast shadow-map shadows", () => {
    type N = { kind: string; name?: string; castShadow?: boolean; children?: N[] };
    const nodes = (buildWorld(worldSpec("w1")).scene.toJSON() as unknown as { nodes: N[] }).nodes;
    const pickups = nodes.filter((n) => /^(seed|acorn|heart):/.test(n.name ?? ""));
    expect(pickups.length).toBeGreaterThan(10);
    // Idol pickups are a spinning group around one model; the shadow flag lives on the model (procedural fallback: the node).
    const caster = (n: N): boolean => n.kind === "group" && n.children?.some((c) => c.kind === "model") ? n.children!.some((c) => c.castShadow !== false) : n.castShadow !== false;
    expect(pickups.some(caster)).toBe(false);
  });

  it("C21: node handles are cached and the evidence global is throttled", () => {
    expect(main).toContain("const nodeCache = new Map");
    expect(main).toContain("EVIDENCE_INTERVAL_MS = 250");
  });

  it("LIGHT-06 QA knob: ambientOcclusion:false drops only the diorama AO node (6.0: it replaces the look AO)", () => {
    const tree = (opts?: { ambientOcclusion?: boolean }) =>
      (buildWorld(worldSpec("w1"), opts).scene.toJSON() as unknown as { nodes: { name?: string; children?: { name?: string }[] }[] }).nodes;
    const lookChildren = (opts?: { ambientOcclusion?: boolean }) => (tree(opts).find((n) => (n.name ?? "").startsWith("aura-look:"))?.children ?? []).map((c) => c.name);
    const top = (opts?: { ambientOcclusion?: boolean }) => tree(opts).map((n) => n.name);
    expect(lookChildren()).not.toContain("look ambient occlusion");
    expect(top()).toContain("pip diorama ao");
    expect(top({ ambientOcclusion: false })).not.toContain("pip diorama ao");
    expect(top({ ambientOcclusion: false }).length).toBe(top().length - 1);
    expect(lookChildren({ ambientOcclusion: false })).toEqual(lookChildren());
  });
});
