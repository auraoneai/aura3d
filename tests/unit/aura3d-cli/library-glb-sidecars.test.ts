// Library GLBs keep their textures as files beside them. Every referenced file must be in the library, and resolving a
// library asset must bring those files along, or the model is added without its texture (or not at all).
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createAuraLibraryAdapter } from "../../../packages/asset-index/src/adapters/aura-library";
import { captureGlbSource } from "../../../packages/aura3d-cli/src/glb-dependency-validation";
import { readAuraLibrary } from "../../../packages/aura3d-cli/src/library-manifest";
import { runResolve } from "../../../packages/aura3d-cli/src/pull-bridge";

const repo = resolve(__dirname, "../../..");
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Textures from the CC0 kits on kenney.nl; the GLBs in the same archives match the library's byte for byte. */
const KENNEY: Readonly<Record<string, string>> = {
  "kenney-mini-forest-archer": "319f1087d8ed50a8794f9a8179f64671d5595f2365fdf3e47ec2d4eb74dba20f",
  "kenney-mini-forest-tree": "319f1087d8ed50a8794f9a8179f64671d5595f2365fdf3e47ec2d4eb74dba20f",
  "kenney-mini-forest-rocks-high": "319f1087d8ed50a8794f9a8179f64671d5595f2365fdf3e47ec2d4eb74dba20f",
  "kenney-modular-dungeon-room": "fc9e729b10296cccc9466ecbb4dac7ea0575e2a0798a72ed94d41b0b8a73d824",
  "kenney-pirate-ship-medium": "451e1d7a53b8e76f4b2ee58742e241509fee5f82cf2cee6e3f7aca86ba718abe"
};

describe("library GLB sidecar textures", () => {
  it("has every external file a library GLB references", () => {
    const seen: Record<string, string> = {};
    for (const entry of readAuraLibrary(repo)!.entries.filter((item) => item.format === "glb")) {
      const source = join(repo, entry.libraryPath);
      if (!existsSync(source) || readFileSync(source).subarray(0, 4).toString("latin1") !== "glTF") continue; // LFS pointer
      for (const dependency of captureGlbSource(repo, source).dependencies) seen[entry.id] = sha256(dependency.bytes);
    }
    expect(seen).toEqual(KENNEY);
  });

  it("resolves a library GLB together with its texture", async () => {
    const dir = mkdtempSync(join(tmpdir(), "a3d-library-sidecar-"));
    try {
      const entry = readAuraLibrary(repo)!.entries.find((item) => item.id === "kenney-mini-forest-tree")!;
      const adapter = createAuraLibraryAdapter({ manifest: { schema: "aura-library", entries: [entry] } as never });
      const candidates = (await adapter.search({ text: "tree" } as never, {} as never) as readonly unknown[])
        .map((asset) => ({ asset, score: 1, reasons: [] }));
      let added: string | undefined;
      await runResolve({
        query: "tree", name: "tree", projectDir: repo, tmpRoot: dir,
        makeResolver: () => ({ resolve: async () => ({ query: { text: "" }, candidates, warnings: [] }) }) as never,
        inspectAssetFn: (() => ({ materials: [], textures: [], animations: [], warnings: [], nodeNames: [] })) as never,
        addAssetFn: ((input: { file: string }) => {
          added = sha256(captureGlbSource(dirname(input.file), input.file).dependencies[0]!.bytes);
          return { ok: true, messages: [] };
        }) as never
      });
      expect(added).toBe(KENNEY["kenney-mini-forest-tree"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
