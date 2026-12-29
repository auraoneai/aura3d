/**
 * Cross Hop — brightness of the lanes near the camera (presentation only, never read by the sim).
 *
 * The chase camera moves a whole lane in one 0.16 s hop, so near the camera black tarmac, white paint and bright meadow
 * swap places several times a second: a flashing hazard over a quarter of the view (WCAG 2.3.1). Lanes within a few rows
 * of the player therefore keep their hue but move to about the meadow's brightness; farther lanes keep full contrast.
 */

/** Rows ahead of the player that are fully settled, and the row where lanes are back at full contrast. */
export const NEAR_ROWS = 3, FAR_ROWS = 6;
/** Night themes: near lanes rise to this much, so black ground does not alternate with everything lit. */
export const nearMeadow = (meadow: number): number => Math.max(0.115, meadow);
/** Settled brightness against the theme's meadow: a share of it, but never a flash step (0.1) away on the bright themes. */
export const groundLevel = (meadow: number): number => meadow - Math.min(0.05, meadow * 0.1);
export const railLevel = (meadow: number): number => meadow - Math.min(0.07, meadow * 0.28);
export const paintLevel = (meadow: number): number => meadow + Math.min(0.07, meadow * 0.25);

/** 1 for lanes behind and just ahead of the player, easing to 0 at `FAR_ROWS`. */
export function nearWeight(rowsAhead: number): number {
  return Math.max(0, Math.min(1, (FAR_ROWS - rowsAhead) / (FAR_ROWS - NEAR_ROWS)));
}

const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toHex = (c: number): string => {
  const x = Math.max(0, Math.min(1, c));
  return Math.round(255 * (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055)).toString(16).padStart(2, "0");
};
const channels = (hex: string): [number, number, number] => {
  const v = parseInt(hex.slice(1), 16);
  return [toLinear(((v >> 16) & 255) / 255), toLinear(((v >> 8) & 255) / 255), toLinear((v & 255) / 255)];
};

/** Relative luminance of a `#rrggbb` colour. */
export function luminance(hex: string): number {
  const [r, g, b] = channels(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const cache = new Map<string, string>();
/** `hex` moved `amount` of the way to the brightness `target`, keeping its hue. Cached: themes use a handful of colours. */
export function settle(hex: string, target: number, amount: number): string {
  if (amount <= 0) return hex;
  const key = `${hex}|${target.toFixed(4)}|${amount.toFixed(3)}`;
  let out = cache.get(key);
  if (!out) {
    const from = channels(hex), lum = Math.max(1e-4, luminance(hex));
    // A saturated hue cannot reach every brightness: what clips is made up with grey.
    const scaled = from.map((c) => Math.min(1, c * (target / lum)));
    const missing = Math.max(0, target - (0.2126 * scaled[0]! + 0.7152 * scaled[1]! + 0.0722 * scaled[2]!));
    out = "#" + from.map((c, i) => toHex(c + (scaled[i]! + missing - c) * amount)).join("");
    cache.set(key, out);
  }
  return out;
}

/** `a` moved `t` of the way to `b`, in linear light. */
function blend(a: string, b: string, t: number): string {
  if (t <= 0) return a;
  const key = `${a}>${b}|${t.toFixed(3)}`;
  let out = cache.get(key);
  if (!out) {
    const from = channels(a), to = channels(b);
    out = "#" + from.map((c, i) => toHex(c + (to[i]! - c) * t)).join("");
    cache.set(key, out);
  }
  return out;
}

/** Cooled lava: warm, but well short of a saturated red, which has a flash limit of its own. */
const EMBER = "#8f7468";
/** A glowing colour (lava, its rims) far away; near the camera a cooled crust at the brightness of the lanes beside it. */
export function coolLava(glow: string, meadow: number, near: number): string {
  return blend(glow, settle(EMBER, groundLevel(nearMeadow(meadow)) * 1.15, 1), near);
}

/** Tint of a vehicle: white bodies and black windows sweep the bottom of the view, so near lanes sit in shade. */
export function moverTint(rowsAhead: number): string {
  return settle("#ffffff", rowsAhead < 0 ? 0.3 : 0.38, nearWeight(rowsAhead));
}

/** Tint of a log or raft: near the camera the red bark turns brown, below the saturated-red flash limit. */
export function barkTint(rowsAhead: number): string {
  return blend("#ffffff", "#b3ffff", nearWeight(rowsAhead));
}
