import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { hudThemeFontFaces } from "../../../packages/game/src/hud/themes";

const routes = [
  ["heatsink", "td-fonts", "sci-fi-telemetry"],
  ["teleoperator", "gd-fonts", "sci-fi-telemetry"],
  ["roadster-rush", "rr-fonts", "motorsport"],
  ["pips-big-leap", "pbl-fonts", "storybook"]
] as const;

for (const [app, directory, theme] of routes) {
  it(`serves the complete ${theme} HUD font set for ${app}`, () => {
    const root = join("apps", "showcase-" + app, "public", directory);
    const faces = hudThemeFontFaces(theme);
    expect(faces.length).toBeGreaterThan(0);
    for (const { file } of faces) {
      expect(readFileSync(join(root, file)).equals(readFileSync(join("packages/game/src/fonts", file)))).toBe(true);
    }
  });
}
