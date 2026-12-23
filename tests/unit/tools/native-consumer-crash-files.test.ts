import { closeSync, existsSync, ftruncateSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { failOnUnexpectedFiles, findUnexpectedFiles } from "../../../tools/native-consumer-matrix/crash-files";
import { hashConsumerProject } from "../../../tools/native-consumer-matrix/index";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function project(): string {
  const dir = mkdtempSync(join(tmpdir(), "matrix-crash-"));
  dirs.push(dir);
  mkdirSync(join(dir, "dist"));
  writeFileSync(join(dir, "package.json"), "{}");
  writeFileSync(join(dir, "dist/index.js"), "export {};");
  return dir;
}
/** A file of `size` bytes that takes no disk space. */
function sparse(path: string, size: number): void { const handle = openSync(path, "w"); ftruncateSync(handle, size); closeSync(handle); }
/** The start of an ELF64 little-endian file: ET_CORE is 4, ET_DYN (a shared library) is 3. */
function elf(type: number): Buffer { const bytes = Buffer.alloc(64); bytes.write("\x7fELF", "latin1"); bytes[4] = 2; bytes[5] = 1; bytes.writeUInt16LE(type, 16); return bytes; }

const COMMAND = ["./node_modules/.bin/vite", "build"];
const CORE_BYTES = 3_982_786_560; // the 6.5.0 source pass

describe("files a crashed consumer command leaves in its project", () => {
  it("fails the command, naming it and the core file, and keeps the command's own output and exit code", () => {
    const dir = project();
    sparse(join(dir, "core"), CORE_BYTES);
    const result = failOnUnexpectedFiles(dir, COMMAND, { exitCode: 134, output: "JavaScript heap out of memory" });
    expect(result.exitCode).toBe(134);
    expect(result.output).toContain("JavaScript heap out of memory");
    expect(result.output).toContain("`./node_modules/.bin/vite build` left core (3982786560 bytes, core dump)");
    expect(existsSync(join(dir, "core"))).toBe(false);
  });

  it("fails a command that exited 0 while one of its child processes crashed", () => {
    const dir = project();
    writeFileSync(join(dir, "dist/core.4711"), "x");
    expect(failOnUnexpectedFiles(dir, COMMAND, { exitCode: 0, output: "" })).toMatchObject({ exitCode: 1, output: expect.stringContaining("dist/core.4711") });
  });

  it("recognises a core dump by its header and a file too large to belong, and nothing else", () => {
    const dir = project();
    writeFileSync(join(dir, "crash.bin"), elf(4));
    writeFileSync(join(dir, "library.so"), elf(3));
    writeFileSync(join(dir, "core.js"), "export {};");
    mkdirSync(join(dir, "core"));
    writeFileSync(join(dir, "core/index.js"), "export {};");
    mkdirSync(join(dir, "node_modules"));
    writeFileSync(join(dir, "node_modules/core"), "x");
    sparse(join(dir, "dist/heap.heapsnapshot"), 3 * 1024 ** 3);
    expect(findUnexpectedFiles(dir).sort((a, b) => a.path < b.path ? -1 : 1)).toEqual([
      { path: "crash.bin", size: 64, reason: "core dump" },
      { path: "dist/heap.heapsnapshot", size: 3 * 1024 ** 3, reason: "larger than any project file" }
    ]);
  });

  it("leaves a clean project and its result alone", () => {
    const result = { exitCode: 0, output: "built" };
    expect(failOnUnexpectedFiles(project(), COMMAND, result)).toBe(result);
  });

  it("names the file when a project with one is hashed", () => {
    const dir = project();
    sparse(join(dir, "dist/dump"), CORE_BYTES);
    expect(() => hashConsumerProject(dir)).toThrow(/Unexpected file in consumer project .*: dist\/dump \(3982786560 bytes, larger than any project file\)/);
  });
});

describe("remote test containers", () => {
  it.each(["source5-run.sh", "source-task-run.sh", "task-run.sh", "acceptance5-evidence.sh"])("%s turns core files off before it runs anything", (script) => {
    const lines = readFileSync(resolve("tools/remote-acr", script), "utf8").split("\n").filter(line => line.trim() && !line.startsWith("#"));
    expect(lines.slice(0, 2)[1]).toBe("ulimit -c 0");
  });
});
