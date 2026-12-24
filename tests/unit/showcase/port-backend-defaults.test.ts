// invariant: both start files of a ported game must choose the same backend, or the website keeps the old one.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** `true` when the file's `labAppOptions(...)` call makes WebGPU the default. */
function defaultsToWebGPU(file: string): boolean {
  const call = readFileSync(file, "utf8").split("\n").find((line) => /= labAppOptions\(/.test(line));
  expect(call, `${file} calls labAppOptions`).toBeDefined();
  return call!.includes('backend: "auto"');
}

// A ported game keeps its own `boot.ts` for the website beside the example it came from. Changing the default in only one
// of them leaves the website on the other backend.
const ports = readdirSync("apps")
  .filter((name) => /^showcase-.*-port$/.test(name))
  .map((name) => ({ app: `apps/${name}/src/boot.ts`, example: `examples/${name.replace("showcase-", "")}/main.ts` }))
  .filter(({ app, example }) => existsSync(app) && existsSync(example));

describe("ported games: one backend default", () => {
  it("finds the games with two start files", () => expect(ports.length).toBeGreaterThanOrEqual(5));
  it.each(ports)("$app and $example agree", ({ app, example }) => {
    expect(defaultsToWebGPU(app)).toBe(defaultsToWebGPU(example));
  });
});
