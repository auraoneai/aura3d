/** Pure caption timing helpers (no React) shared by CaptionLayer presets. */

export interface TimedWord {
  readonly word: string;
  readonly startTime: number;
  readonly endTime: number;
}

/** Active word index (clamped to the last started word, no flicker gaps) and its page start. */
export function captionPageFor(
  words: readonly TimedWord[],
  currentSec: number,
  wordsPerPage: number
): { readonly activeIdx: number; readonly pageStart: number } {
  if (words.length === 0) return { activeIdx: 0, pageStart: 0 };
  let activeIdx = words.findIndex((w) => currentSec >= w.startTime && currentSec <= w.endTime);
  if (activeIdx < 0) {
    activeIdx = 0;
    for (let i = words.length - 1; i >= 0; i -= 1) {
      if (currentSec >= words[i].startTime) {
        activeIdx = i;
        break;
      }
    }
  }
  const per = Math.max(1, Math.floor(wordsPerPage));
  return { activeIdx, pageStart: Math.floor(activeIdx / per) * per };
}

/**
 * Visible characters of the joined page text (words separated by one space) at `currentSec`,
 * revealing each word's characters linearly across its own [startTime, endTime] window.
 */
export function typewriterCharsAt(words: readonly TimedWord[], currentSec: number): number {
  let chars = 0;
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    const sep = i > 0 ? 1 : 0;
    if (currentSec < w.startTime) break;
    const span = Math.max(1e-3, w.endTime - w.startTime);
    const f = Math.min(1, (currentSec - w.startTime) / span);
    chars += sep + Math.ceil(w.word.length * f);
    if (f < 1) break;
  }
  return chars;
}

/**
 * Half the extra width a word gains from a `scale(1 + extraScale)` pop, using a 0.62 em average
 * advance for heavy display faces. Used as side margin so popped words keep their spacing.
 */
export function popGrowthPx(word: string, fontPx: number, extraScale: number): number {
  if (!(extraScale > 0)) return 0;
  return (word.length * fontPx * 0.62 * extraScale) / 2;
}
