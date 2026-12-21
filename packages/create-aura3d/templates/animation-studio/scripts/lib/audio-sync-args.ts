/** `animation-scene audio-sync` argument guard (kept separate so it is unit-testable). */

const AUDIO_SYNC_VALUE_FLAGS = new Set([
  "provider", "voice", "model", "music-stem", "music-prompt", "procedural-bed", "gap-sec", "format",
  "min-shot", "max-shot", "min-shot-sec", "max-shot-sec", "out-dir"
]);
const AUDIO_SYNC_BOOL_FLAGS = new Set(["repace", "no-repace", "allow-prototype-audio", "no-update-doc", "dry-run", "fit-slots", "allow-over-budget"]);

/**
 * Validate `audio-sync` arguments (everything after the verb) against the flags it forwards.
 * Returns `help` for `--help`/`-h`, or an `error` for an unknown flag, a stray positional or a
 * value flag with no value.
 */
export function checkAudioSyncArgs(args: readonly string[]): { readonly help?: boolean; readonly error?: string } {
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!;
    if (a === "--help" || a === "-h") return { help: true };
    if (!a.startsWith("--")) return { error: `unexpected argument "${a}"` };
    const eq = a.indexOf("=");
    const name = a.slice(2, eq === -1 ? undefined : eq);
    if (AUDIO_SYNC_VALUE_FLAGS.has(name)) {
      if (eq !== -1) continue;
      const v = args[i + 1];
      if (v === undefined || v.startsWith("--")) return { error: `missing value for --${name}` };
      i += 1;
    } else if (AUDIO_SYNC_BOOL_FLAGS.has(name) && eq === -1) {
      continue;
    } else {
      return { error: `unknown flag "${a}"` };
    }
  }
  return {};
}
