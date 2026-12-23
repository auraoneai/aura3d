/**
 * Files a consumer command must never leave in its project: a core dump of a crashed process, or anything too
 * large to be a project input or build output. Found files are a failure of the command that left them.
 *
 * Seen in the 6.5.0 source pass: `vite build` ran out of heap on the ACR agent, the kernel (`core_pattern` = `core`,
 * no size limit) wrote a 3.98 GB `core` into the project, and hashing the project then failed with
 * ERR_FS_FILE_TOO_LARGE, which hid the build's own error.
 */
import { closeSync, lstatSync, openSync, readSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

/** The largest legitimate file in a consumer project (a packed archive or the render worker) is under 50 MB. */
export const MAX_PROJECT_FILE_BYTES = 512 * 1024 * 1024;

export interface UnexpectedProjectFile { path: string; size: number; reason: "core dump" | "larger than any project file" }

/** `core`, `core.1234` and `vgcore.1234`, or an ELF header with `e_type` ET_CORE under any name. */
function isCoreDump(name: string, file: string): boolean {
  if (/^(?:vg)?core(?:\.\d+)?$/.test(name)) return true;
  const header = Buffer.alloc(18), handle = openSync(file, "r");
  try { if (readSync(handle, header, 0, 18, 0) < 18) return false; } finally { closeSync(handle); }
  if (header.readUInt32BE(0) !== 0x7f454c46) return false;
  return (header[5] === 2 ? header.readUInt16BE(16) : header.readUInt16LE(16)) === 4;
}

export function classifyProjectFile(path: string, file: string, size = lstatSync(file).size): UnexpectedProjectFile | undefined {
  if (isCoreDump(path.split("/").at(-1)!, file)) return { path, size, reason: "core dump" };
  return size > MAX_PROJECT_FILE_BYTES ? { path, size, reason: "larger than any project file" } : undefined;
}

export const describeUnexpectedFile = (file: UnexpectedProjectFile): string => `${file.path} (${file.size} bytes, ${file.reason})`;

/** Every unexpected file of a project, its root `node_modules` excluded (dependencies are not retained or hashed). */
export function findUnexpectedFiles(project: string): UnexpectedProjectFile[] {
  const found: UnexpectedProjectFile[] = [];
  const walk = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!prefix && entry.name === "node_modules") continue;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name, full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full, path);
      else if (entry.isFile()) { const file = classifyProjectFile(path, full); if (file) found.push(file); }
    }
  };
  walk(project, "");
  return found;
}

/**
 * Fail `result` when `command` left unexpected files in `project`, naming each file and the command. The files are
 * deleted once they are in the result: a multi-gigabyte dump must not be copied into the retained report.
 */
export function failOnUnexpectedFiles(project: string, command: readonly string[], result: { exitCode: number; output: string }): { exitCode: number; output: string } {
  const found = findUnexpectedFiles(project);
  if (!found.length) return result;
  for (const file of found) rmSync(join(project, ...file.path.split("/")), { force: true });
  return { exitCode: result.exitCode || 1,
    output: `${result.output}\nUNEXPECTED_PROJECT_FILE: \`${command.join(" ")}\` left ${found.map(describeUnexpectedFile).join(", ")}; removed after recording this failure` };
}
