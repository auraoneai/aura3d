/** Agent-skill metadata and the pinned plugin bundle (ExplainerMotion P3-WP-12): `skills details`, `skills bundle`. */
import { registerCliCommand } from "../../contracts/commands.js";
import { SKILLS_BUNDLE_USAGE, SKILLS_DETAILS_USAGE, runSkillsBundleCommand, runSkillsDetailsCommand } from "../../skills-bundle.js";

registerCliCommand({
  name: "skills details",
  owner: "explainer-p3",
  summary: "Print every bundled Aura3D agent skill with its tier, when-to-use, compatibility, related skills and files; exits 1 on invalid skill metadata.",
  usage: SKILLS_DETAILS_USAGE,
  run: (argv, io) => runSkillsDetailsCommand(argv, io)
});

registerCliCommand({
  name: "skills bundle",
  owner: "explainer-p3",
  summary: "Copy the Aura3D agent skills into <dir>/skills and write a plugin.json marketplace manifest (version, license, per-file sha256, pinned @aura3d/mcp server, git SHA).",
  usage: SKILLS_BUNDLE_USAGE,
  run: (argv, io) => runSkillsBundleCommand(argv, io)
});

export {};
