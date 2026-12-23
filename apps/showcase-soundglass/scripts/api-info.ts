// Local API inspection without the unbuilt monorepo CLI entry point.
import { infoCommand } from "../../../packages/aura3d-cli/src/agent-tools/info.js";

const io = {
  cwd: process.cwd(),
  stdout: (text: string): void => { process.stdout.write(`${text}\n`); },
  stderr: (text: string): void => { process.stderr.write(`${text}\n`); }
};

const names = process.argv.slice(2);
process.exitCode = await infoCommand(names.length > 0 ? names : [], io);
