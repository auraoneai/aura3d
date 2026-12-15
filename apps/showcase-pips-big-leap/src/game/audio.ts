/**
 * A demo can cross an entire level before the first gesture. One-shots
 * belong to the instant they fire, so never queue them for a later unlock.
 * An explicit player action can itself be the gesture that unlocks audio.
 */
export function canPlayRunCue(autopilot: boolean, hasBeenActive: boolean | undefined, sound: { readonly evidence: { readonly unlocked: boolean } }): boolean {
  return !autopilot || (hasBeenActive ?? sound.evidence.unlocked);
}
