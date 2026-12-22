import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { beforeAll, describe, expect, it } from "vitest";
import type { CompatReport, Problem } from "../../support/api-compat-6.4.2";

/**
 * A 6.4.2 app keeps compiling. The same code is checked against the published 6.4.2 types and against this source tree:
 * a hand-written app, every example 6.4.2 documented (its declarations' `@example`s and its docs), and every builder
 * 6.4.2 let a scene or a group take. Only code that is valid on 6.4.2 counts.
 */
const consumer = "consumer-6.4.2.ts";

describe("an app written for @aura3d/engine 6.4.2", () => {
  let sources: CompatReport["sources"], labels: CompatReport["labels"], before: CompatReport["before"], after: CompatReport["after"];

  beforeAll(async () => {
    const installed = JSON.parse(readFileSync(resolve("node_modules/@aura3d/showcase-engine/package.json"), "utf8")) as { readonly version: string };
    expect(installed.version, "the published package, npm:@aura3d/engine@6.4.2").toBe("6.4.2");
    const { stdout } = await promisify(execFile)(process.execPath, ["--experimental-strip-types", "--no-warnings", resolve("tests/support/api-compat-6.4.2.ts")], { maxBuffer: 256 * 1024 * 1024 });
    ({ sources, labels, before, after } = JSON.parse(stdout) as CompatReport);
  }, 600_000);

  it("typechecks against the published 6.4.2 package and against this source tree", () => {
    expect(before[consumer]).toEqual([]);
    expect(after[consumer]).toEqual([]);
  });

  it("still compiles every documented 6.4.2 example", () => {
    const valid = Object.keys(labels).filter((name) => name !== consumer && before[name]!.length === 0);
    expect(valid.length).toBeGreaterThan(800);
    expect(valid.flatMap((name) => after[name]!.map((problem) => `${labels[name]}:${problem.line} ${problem.message}`))).toEqual([]);
  });

  it("still adds every builder 6.4.2 let a scene or a group take, and the world builders it did not", () => {
    const lines = sources["builders.ts"]!.split("\n");
    const rejected = (side: Record<string, readonly Problem[]>) => new Set(side["builders.ts"]!.map((problem) => problem.line));
    const old = rejected(before), now = rejected(after);
    const accepted = lines.flatMap((_, index) => index > 0 && !old.has(index + 1) ? [index + 1] : []);
    expect(accepted.length).toBeGreaterThan(200);
    expect(accepted.filter((line) => now.has(line)).map((line) => lines[line - 1])).toEqual([]);
    const builders = ["world.tree", "world.forest", "world.waterfall", "world.waterfallVolumetric", "world.underwater", "world.city", "world.osmCity", "world.roadSpline", "lod.octahedralImpostor"];
    expect(lines.filter((text, index) => now.has(index + 1) && builders.some((name) => text.includes(`typeof engine.${name}>`)))).toEqual([]);
  });
});
