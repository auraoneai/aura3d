/**
 * Licence notices ship with every published package that contains adapted code, and every copy comes from
 * tools/third-party-notices/sources.json. After editing that file: node tools/third-party-notices/sync.mjs
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM tool without type declarations
import { LICENSE_COPIES, NOTICES_FILE, driftedFiles, groupsFor, loadSources, publishedPackages, renderNotices } from "../../../tools/third-party-notices/sync.mjs";

const repo = resolve(__dirname, "../../..");
interface Project { spdx: string; licenseText?: string; copyright: string[]; note?: string }
interface Group { title: string; files: string[]; projects: string[] }
const sources = loadSources() as { projects: Record<string, Project>; groups: { files: string[] }[] };
const packages = publishedPackages() as { dir: string; manifest: { name: string; files: string[] } }[];
const idsFor = (dir: string) => new Set((groupsFor(dir, sources) as Group[]).flatMap((group) => group.projects));

function sourceFiles(dir: string): string[] {
  return readdirSync(join(repo, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return ["node_modules", "dist"].includes(entry.name) ? [] : sourceFiles(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("third-party notices", () => {
  it("keeps every notices file and LICENSE copy in step with the one source", () => {
    expect(driftedFiles()).toEqual([]);
  });

  it("packs the notices file with each package that has one", () => {
    const withNotices = packages.filter(({ dir, manifest }) => renderNotices(dir, manifest.name, sources) !== null);
    expect(withNotices.map(({ manifest }) => manifest.name).sort()).toEqual([
      "@aura3d/animation", "@aura3d/assets", "@aura3d/cli", "@aura3d/engine", "@aura3d/physics", "@aura3d/rendering", "create-aura3d"
    ]);
    for (const { manifest } of withNotices) expect(manifest.files, manifest.name).toContain(NOTICES_FILE);
    expect(LICENSE_COPIES).toContain("packages/assets");
  });

  it("gives every MIT, BSD, Apache and OFL project its licence text and copyright line", () => {
    const withoutText = Object.entries(sources.projects).filter(([, project]) => !project.licenseText).map(([, project]) => project.spdx);
    expect(new Set(withoutText)).toEqual(new Set(["CC0-1.0", "Unlicense", "LicenseRef-public-domain"]));
    for (const [id, project] of Object.entries(sources.projects)) {
      if (!project.licenseText || project.spdx === "Apache-2.0") continue;
      if (project.copyright.length === 0) expect(project.note, id).toContain("names no copyright holder");
    }
    const rendering = renderNotices("packages/rendering", "@aura3d/rendering", sources) as string;
    expect(rendering).toContain("Copyright (c) 2026 Gökay Aydoğan");
    expect(rendering).toContain("Permission is hereby granted, free of charge");
    expect(rendering).toContain("Copyright (c) 2023, Qualcomm Innovation Center, Inc.");
    expect(rendering).not.toContain("packages/physics/");
  });

  it("names only files that exist", () => {
    for (const file of new Set(sources.groups.flatMap((group) => group.files))) expect(() => readFileSync(join(repo, file)), file).not.toThrow();
  });

  it("covers every upstream repository a published package says it adapted", () => {
    const missing: string[] = [];
    // packages/engine is private as a package; its code ships in the root tarball, which lists everything.
    const scanned = [...packages.map((item) => item.dir).filter((dir) => dir !== "."), "packages/engine"];
    for (const dir of scanned) {
      const covered = idsFor(dir === "packages/engine" ? "." : dir);
      for (const path of sourceFiles(dir)) {
        for (const line of readFileSync(join(repo, path), "utf8").split("\n")) {
          if (!/\b(?:adapted|ported|copied|translated|transcribed|derived) from\b/i.test(line)) continue;
          for (const [, id] of line.matchAll(/`([\w.-]+\/[\w.-]+)`/g)) {
            // Paths inside a repository (`src/lens.js`, `materials/10_opal.glsl`) are not repository names.
            if (/\.(?!js$)\w+$|^(?:src|core|tools|scripts|packages|apps|docs)\//.test(id!) || covered.has(id!)) continue;
            missing.push(`${path}: ${id}`);
          }
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
