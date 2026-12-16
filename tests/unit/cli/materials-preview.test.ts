import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import "../../../packages/aura3d-cli/src/commands/registry";
import { cliCommandFor } from "../../../packages/aura3d-cli/src/contracts/commands";
import { cliCatalog, mainHelp } from "../../../packages/aura3d-cli/src/cli-help";
import {
  analyzeMaterialPng,
  evaluateMaterialCritic,
  materialsPreviewCommand,
  parseMaterialTarget,
  resolveMcpLauncher,
  SUPPORTED_MATERIAL_PRESETS,
  THREE_LIGHTS_RIGS
} from "../../../packages/aura3d-cli/src/commands/materials/index";

describe("CLI registration: materials preview & mcp", () => {
  it("registers `materials preview` and `mcp` in the C-39 registry and help catalog", () => {
    const preview = cliCommandFor("materials preview");
    const mcp = cliCommandFor("mcp");
    expect(preview).toBeDefined();
    expect(mcp).toBeDefined();
    expect(preview?.usage).toContain("aura3d materials preview");
    expect(mcp?.usage).toContain("aura3d mcp");

    const catalog = cliCatalog("general");
    const names = catalog.commands.map((c) => c.name);
    expect(names).toContain("materials preview");
    expect(names).toContain("mcp");

    const helpText = mainHelp("general");
    expect(helpText).toContain("aura3d materials preview");
    expect(helpText).toContain("aura3d mcp");
  });
});

describe("materials preview helpers & argument validation", () => {
  it("parses preset names, JSON strings, and custom material objects", () => {
    expect(parseMaterialTarget("carPaint")).toEqual({ label: "carPaint", slug: "carpaint", preset: "carPaint" });
    expect(parseMaterialTarget('{"color":"#1e3a8a","roughness":0.25,"clearcoat":0.9}')).toMatchObject({
      label: "custom-material",
      slug: "custom-material",
      props: { color: "#1e3a8a", roughness: 0.25, clearcoat: 0.9 }
    });
    expect(parseMaterialTarget({ preset: "damascusSteel", roughness: 0.35 })).toMatchObject({
      label: "damascusSteel",
      slug: "damascussteel",
      preset: "damascusSteel"
    });
    expect(SUPPORTED_MATERIAL_PRESETS).toContain("carPaint");
    expect(SUPPORTED_MATERIAL_PRESETS).toContain("damascusSteel");
    expect(SUPPORTED_MATERIAL_PRESETS).toContain("anodizedTitanium");
    expect(THREE_LIGHTS_RIGS).toEqual(["afternoon-sun", "backlight", "dusk"]);
  });

  it("validates CLI usage errors cleanly (exit 2)", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const io = { cwd: process.cwd(), stdout: (s: string) => out.push(s), stderr: (s: string) => err.push(s) };

    expect(await materialsPreviewCommand([], io)).toBe(2);
    expect(err.join("\n")).toContain("pass a material preset");

    err.length = 0;
    expect(await materialsPreviewCommand(["{not-valid-json}"], io)).toBe(2);
    expect(err.join("\n")).toContain("Invalid JSON material spec");

    err.length = 0;
    expect(await materialsPreviewCommand(["carPaint", "--width", "-10"], io)).toBe(2);
    expect(err.join("\n")).toContain("positive numbers");
  });

  it("evaluates PNG luminance/clipping metrics and Three Lights critic flags accurately", () => {
    const makeRgb = (r: number, g: number, b: number, w = 16, h = 16) => {
      const rgb = new Uint8Array(w * h * 3);
      for (let i = 0; i < w * h; i++) {
        rgb[i * 3] = r;
        rgb[i * 3 + 1] = g;
        rgb[i * 3 + 2] = b;
      }
      return { width: w, height: h, rgb };
    };

    const blown = analyzeMaterialPng(makeRgb(255, 255, 255));
    expect(blown.clippedWhitePct).toBe(100);
    const backlightCodes = evaluateMaterialCritic("backlight", blown).map((i) => i.code);
    expect(backlightCodes).toContain("BLOWOUT_WHITE_GLARE");
    expect(backlightCodes).toContain("BACKLIGHT_CLEARCOAT_CLIP");

    const dark = analyzeMaterialPng(makeRgb(3, 3, 4));
    expect(dark.crushedBlackPct).toBe(100);
    expect(evaluateMaterialCritic("dusk", dark).map((i) => i.code)).toContain("DUSK_BLACKOUT");

    const flat = analyzeMaterialPng(makeRgb(120, 120, 120));
    expect(evaluateMaterialCritic("afternoon-sun", flat).map((i) => i.code)).toContain("FLAT_LOW_CONTRAST");
  });

  it("resolves the monorepo @aura3d/mcp dist binary launcher", () => {
    const repoRoot = resolve(__dirname, "../../..");
    const launcher = resolveMcpLauncher(repoRoot);
    expect(launcher.args.some((a) => a.includes("aura3d-mcp") && existsSync(a)) || launcher.command.includes("aura3d-mcp")).toBe(true);
  });
});
