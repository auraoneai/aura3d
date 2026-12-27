/** `aura3d film qa`: flash-safety and picture checks on a finished film. */
import { registerCliCommand } from "../../contracts/commands.js";
import { FILM_QA_USAGE, filmQaCommand } from "../../film-qa/command.js";

registerCliCommand({
  name: "film qa",
  owner: "film-qa",
  summary: "Check a finished film for unsafe flashing (WCAG 2.3.1), black, dark or frozen spans, one-frame pops and bad loop seams.",
  usage: FILM_QA_USAGE,
  run: (argv, io) => filmQaCommand(argv, io)
});
