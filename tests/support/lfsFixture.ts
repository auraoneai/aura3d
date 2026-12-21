/**
 * Git LFS fixture guard for vitest suites that read committed binaries
 * (fixtures/asset-corpus/*.glb, public/aura-assets/*.glb, tests/fixtures/gltf/*.glb).
 *
 * A checkout without `git lfs pull` (fresh worktrees, shallow CI clones) holds
 * the LFS pointer text instead of the binary. Tests that parse those bytes then
 * fail with misleading decode errors. These helpers skip such a test with a
 * reason that names the pointer files, and run it normally when the real
 * binary is present.
 *
 *   itNeedsLfs(FIXTURE)("decodes the fixture", async () => { ... });
 *   describeNeedsLfs(A, B)("suite", () => { ... });
 */
import { closeSync, openSync, readSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, type TestFunction } from "vitest";

const LFS_POINTER_HEADER = "version https://git-lfs.github.com/spec/v1";
const repoRoot = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");

export type FixturePath = string | URL;

function absolutePath(path: FixturePath): string {
  if (path instanceof URL) return fileURLToPath(path);
  return isAbsolute(path) ? path : resolve(repoRoot, path);
}

/** True when `path` exists and starts with the Git LFS pointer header. Missing files return false. */
export function isLfsPointer(path: FixturePath): boolean {
  let fd: number | undefined;
  try {
    fd = openSync(absolutePath(path), "r");
    const head = Buffer.alloc(LFS_POINTER_HEADER.length);
    const read = readSync(fd, head, 0, head.length, 0);
    return head.subarray(0, read).toString("utf8") === LFS_POINTER_HEADER;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** Skip reason naming every pointer among `paths`, or undefined when all are real binaries. */
export function lfsSkipReason(...paths: FixturePath[]): string | undefined {
  const pointers = paths.filter(isLfsPointer).map((path) => relative(repoRoot, absolutePath(path)));
  if (pointers.length === 0) return undefined;
  return `skipped: ${pointers.join(", ")} ${pointers.length === 1 ? "is a Git LFS pointer" : "are Git LFS pointers"}; run \`git lfs pull\``;
}

/** `it`, skipped (with the reason in the title) when any of `paths` is an LFS pointer. */
export function itNeedsLfs(...paths: FixturePath[]) {
  const reason = lfsSkipReason(...paths);
  return (name: string, fn: TestFunction, timeout?: number): void => {
    if (reason) it.skip(`${name} [${reason}]`, fn, timeout);
    else it(name, fn, timeout);
  };
}

/** `describe`, skipped (with the reason in the title) when any of `paths` is an LFS pointer. */
export function describeNeedsLfs(...paths: FixturePath[]) {
  const reason = lfsSkipReason(...paths);
  return (name: string, fn: () => void): void => {
    if (reason) describe.skip(`${name} [${reason}]`, fn);
    else describe(name, fn);
  };
}
