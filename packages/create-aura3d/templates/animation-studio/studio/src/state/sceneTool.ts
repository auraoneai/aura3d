/**
 * Scene-Tool command metadata + parser (autocomplete only).
 *
 * The Director Console runs the REAL agent-native Scene-Tool CLI (`animation-scene.ts`)
 * via `POST /api/scene` (see `state/backend.ts`), and each committed/rejected card reflects
 * the actual validated result + resulting working-document revision.
 */

export interface VerbSpec {
  verb: string;
  tail: string;
  desc: string;
}

// The REAL CLI grammar (animation-scene.ts) — every entry matches the CLI's switch/flag parser.
export const VERBS: VerbSpec[] = [
  { verb: "new", tail: '--prompt "<scene>" [--full]', desc: "Start a new working scene from a prompt" },
  {
    verb: "set",
    tail: '<studio|garage|office|kitchen|moon-garden|space-station|meadow|cosmic-stage|history-diorama|broadcast-desk> | --query "<setting>"',
    desc: "Choose any of the 10 Aura3D 6.4.1 sets"
  },
  {
    verb: "set-look",
    tail: "--style <pbr|toon> [--post <kodak-2383|engraving-hatch|...>] [--render-host auto|aura-app|low-level]",
    desc: "Configure 6.4.1 render style, film/NPR post-pass & host"
  },
  { verb: "cast add", tail: '--id <id> --query "<look>" [--scale <s>]', desc: "Cast a character (catalog resolve)" },
  { verb: "prop add", tail: '--id <id> --query "<look>"', desc: "Register a prop from the catalog" },
  { verb: "shot add", tail: "--id <id> --preset <preset> --duration <s>", desc: "Block a new shot" },
  { verb: "shot remove", tail: "--id <id>", desc: "Remove a shot" },
  { verb: "shot retime", tail: "--id <id> --duration <s>", desc: "Change a shot's duration" },
  { verb: "camera", tail: "--shot <id> --preset <establishing|medium|two-shot|close-up>", desc: "Set a shot's camera" },
  { verb: "dialogue", tail: '--line <id> --speaker <id> --text "<line>" --start <s>', desc: "Write a dialogue line" },
  { verb: "block", tail: "--character <id> --shot <id> --to <x,z> [--clip <clip>]", desc: "Move a character in a shot" },
  { verb: "gesture", tail: "--character <id> --shot <id> --clip <clip>", desc: "Queue a gesture clip for a character" },
  { verb: "dress", tail: "--prop <id> --at <x,z> [--scale <s>]", desc: "Place a registered prop on the set" },
  { verb: "scale", tail: "--character <id> --to <s>", desc: "Rescale a character" },
  { verb: "audio-sync", tail: "[--provider elevenlabs|cartesia] [--dry-run]", desc: "Audio-First Kiro Prism TTS + word timestamps" },
  { verb: "repace", tail: "[--format short|long-form]", desc: "Auto-repace shots onto spoken word timestamps" },
  {
    verb: "editorial set",
    tail: "--composition <ShortsVertical|DocMaster16x9|EpisodeCut|...> [--ratios 16:9,9:16]",
    desc: "Configure Remotion 2D hybrid composition & ratios"
  },
  {
    verb: "editorial overlay",
    tail: '--id <id> --kind <title|chapter|callout|metric> --headline "..." --start <s> --end <s>',
    desc: "Add or update a kinetic editorial overlay card"
  },
  {
    verb: "editorial cutaway",
    tail: "--id <id> --image <path> --layout <pip|split|full-frame> --start <s> --end <s>",
    desc: "Add an archival or editorial cutaway card"
  },
  {
    verb: "editorial fetch-cutaway",
    tail: '--query "..." --id <id> --start <s> --end <s> [--source nasa|wikimedia]',
    desc: "Fetch public-domain NASA/Wikimedia archival cutaway"
  },
  { verb: "render", tail: "[--aspect 16:9|9:16|both] [--export-plates] [--parallel <N>]", desc: "Render 3D plates (real-GPU streaming pipe)" },
  { verb: "compose", tail: "[--composition <id>] [--ratio 16:9|9:16|both] [--render-plates]", desc: "Composite 3D plates in Remotion editorial" },
  { verb: "mix", tail: "[--video <mp4>] [--beat-sheet <json>]", desc: "Master -14 LUFS audio with look-ahead ducking" },
  { verb: "qc", tail: "[--allow-silent] [--allow-swiftshader]", desc: "Run 8-gate YouTube broadcast QC (dHash + GPU)" },
  { verb: "thumbnail", tail: '[--at <s>] [--title "..."] [--subtitle "..."]', desc: "Generate 1280×720 <2MB YouTube thumbnail" },
  { verb: "publish", tail: "[--privacy unlisted] [--dry-run]", desc: "Build YouTube Data API v3 upload manifest" },
  { verb: "show", tail: "", desc: "Print the scene summary" },
  { verb: "validate", tail: "", desc: "Check scene coherence" },
  { verb: "undo", tail: "", desc: "Undo the last committed edit" }
];

export interface ParsedCommand {
  verb: string;
  rest: string[];
  flags: Record<string, string>;
  raw: string;
  isCommand: boolean;
}

/** Naive command parser — extracts the (possibly two-word) verb + flags for routing. */
export function parse(raw: string): ParsedCommand {
  const t = raw.trim();
  const flags: Record<string, string> = {};
  const fre = /--([a-z-]+)\s+("[^"]*"|\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = fre.exec(t))) flags[m[1]!] = m[2]!.replace(/^"|"$/g, "");
  const head = t.replace(/--[a-z-]+\s+("[^"]*"|\S+)/g, "").trim();
  const toks = head.split(/\s+/).filter(Boolean);
  let verb = toks[0] || "";
  let rest = toks.slice(1);
  if (["cast", "shot", "prop", "editorial"].includes(verb) && rest[0]) {
    verb += " " + rest[0];
    rest = rest.slice(1);
  }
  return { verb, rest, flags, raw: t, isCommand: VERBS.some((v) => t.startsWith(v.verb.split(" ")[0]!)) };
}
