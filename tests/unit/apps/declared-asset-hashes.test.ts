import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * A declared hash with a digit missing makes the asset fail to load at run time ("Invalid asset SHA-256 digest"). Roadster
 * Hours shipped a wheel and Iron Crown an arena grade that way.
 */
const sources = execFileSync("git", ["ls-files", "apps/showcase-*/src/*.ts", "apps/showcase-*/src/**/*.ts", "examples/*-port/*.ts"], { encoding: "utf8" })
  .split("\n").filter(Boolean);

describe("asset hashes declared by the live games", () => {
  it("are 64 digits long and match the file they name", () => {
    const problems: string[] = [];
    let compared = 0;
    for (const file of new Set(sources)) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(/\bhash["']?\s*:\s*["'](?:sha256-)?([0-9a-fA-F]{40,80})["']/g)) {
        const digest = match[1]!.toLowerCase(), where = `${file}:${text.slice(0, match.index).split("\n").length}`;
        if (digest.length !== 64) { problems.push(`${where}: ${digest.length} digits`); continue; }
        const url = [...text.slice(Math.max(0, match.index - 400), match.index).matchAll(/url\s*:\s*["'](\/[^"'?]+)/g)].at(-1)?.[1];
        const path = url && [`${file.split("/").slice(0, 2).join("/")}/public`, "public", "marketing/public"].map((root) => root + url).find((candidate) => existsSync(candidate));
        if (!path) continue;
        const bytes = readFileSync(path);
        // A checkout without Git LFS content holds a pointer file instead of the asset; the pointer names the same digest.
        const pointer = bytes.length < 200 ? /oid sha256:([0-9a-f]{64})/.exec(bytes.toString("utf8"))?.[1] : undefined;
        compared += 1;
        if ((pointer ?? createHash("sha256").update(bytes).digest("hex")) !== digest) problems.push(`${where}: does not match ${path}`);
      }
    }
    expect(problems).toEqual([]);
    expect(compared).toBeGreaterThan(100);
  }, 120_000);
});
