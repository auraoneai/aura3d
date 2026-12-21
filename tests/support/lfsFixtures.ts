/**
 * Git LFS fixture guard for vitest suites that parse committed binary assets.
 *
 * A checkout made without `git lfs` smudging (a fresh `git worktree add`, a
 * shallow CI clone without `lfs: true`) holds ~130-byte text pointers
 * ("version https://git-lfs.github.com/spec/v1 ...") in place of the GLB/HDR
 * bytes. Parsing those fails with an unrelated error ("Invalid GLB magic",
 * "Unexpected token 'l'"), which reads like an engine regression. Suites call
 * `lfsPointerFixtures([...])` and skip with `lfsSkipReason(...)` instead; with
 * smudged files every assertion runs unchanged.
 */
import { closeSync, openSync, readSync, statSync } from "node:fs";

const POINTER_PREFIX = "version https://git-lfs.github.com/spec/";
/** LFS pointer files are small text files; anything larger is real content. */
const MAX_POINTER_BYTES = 1024;

/** True when `path` is an unsmudged Git LFS pointer file rather than the asset itself. */
export function isLfsPointer(path: string): boolean {
  let size: number;
  try {
    size = statSync(path).size;
  } catch {
    return false;
  }
  if (size > MAX_POINTER_BYTES) return false;
  const fd = openSync(path, "r");
  try {
    const head = Buffer.alloc(POINTER_PREFIX.length);
    const read = readSync(fd, head, 0, head.length, 0);
    return head.subarray(0, read).toString("utf8") === POINTER_PREFIX;
  } finally {
    closeSync(fd);
  }
}

/** The subset of `paths` that are unsmudged LFS pointers. */
export function lfsPointerFixtures(paths: readonly string[]): string[] {
  return paths.filter(isLfsPointer);
}

/** Skip message naming the pointer files and the command that fetches them. */
export function lfsSkipReason(pointers: readonly string[]): string {
  return `Git LFS fixtures are unsmudged pointer files (${pointers.join(", ")}); run \`git lfs pull\` to fetch the real bytes`;
}
