import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { missingPackageEntryPoints, resolveRequest } from "../browser/example-dev-server";

// GU47 phase 2: the 4.1.2 release bump rewrote the @probe.gl entry points to `@probe.gl+*@4.1.2` while the lockfile
// installs 4.1.1. Every capture page whose module graph reached @loaders.gl then failed to load and timed out
// waiting for readiness (pips-big-leap, ninja-runner-port). The server only logs missing mappings at startup.
describe("example dev server package entry points", () => {
  it("maps Cloud Runner’s animation import to the public entry", () => {
    expect(missingPackageEntryPoints("/nonexistent-aura3d-root")).toContainEqual([
      "@aura3d/engine/animation", "/packages/animation/src/index.ts"
    ]);
  });
  it("every mapped package entry point exists in the installed node_modules", () => {
    expect(missingPackageEntryPoints()).toEqual([]);
  });
});

describe("showcase resources shared with the marketing site", () => {
  const root = resolve(__dirname, "../..");
  it("keeps relative font requests scoped to the route that owns them", () => {
    expect(resolveRequest(root, "/apps/showcase-aura-links-3d/fonts/whitney-regular.woff2"))
      .toBe(resolve(root, "apps/showcase-aura-links-3d/public/fonts/whitney-regular.woff2"));
  });
  it.each(["fonts/aura-fonts.css", "models/ember-courier/character.glb", "previews/showcase-index/relay-workcell.webp"])(
    "resolves /%s through the site public directory", path => {
      expect(resolveRequest(root, "/" + path)).toBe(resolve(root, "marketing/public", path));
    }
  );
});
