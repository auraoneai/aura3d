/**
 * §7.6 `EaseName` — re-exports `@aura3d/math` Easing keyed by the contract
 * names so routes/tweens resolve `Easing[easeName]` directly.
 */
import { Easing } from "@aura3d/math";

/**
 * The name of a built-in easing curve: `"linear"`, or one of ten families (`quad`, `cubic`, `quart`, `quint`,
 * `sine`, `expo`, `circ`, `back`, `elastic`, `bounce`) followed by `In`, `Out` or `InOut`.
 */
export type EaseName =
  | "linear"
  | `${"quad" | "cubic" | "quart" | "quint" | "sine" | "expo" | "circ" | "back" | "elastic" | "bounce"}${"In" | "Out" | "InOut"}`;

/**
 * The built-in easing curves keyed by {@link EaseName}. Each maps progress 0..1 to an eased 0..1 (the `back` and
 * `elastic` families overshoot). Frozen. Tweens accept the name; call the function for your own animation.
 * @example
 * ```ts
 * import { ease } from "@aura3d/engine/game";
 *
 * const progress = 0.5;
 * const eased = ease.quadOut(progress); // 0.75
 * const doorAngle = eased * (Math.PI / 2);
 * console.log(doorAngle);
 * ```
 */
export const ease: Readonly<Record<EaseName, (t: number) => number>> = Object.freeze({
  linear: Easing.linear,
  quadIn: Easing.quadIn,
  quadOut: Easing.quadOut,
  quadInOut: Easing.quadInOut,
  cubicIn: Easing.cubicIn,
  cubicOut: Easing.cubicOut,
  cubicInOut: Easing.cubicInOut,
  quartIn: Easing.quartIn,
  quartOut: Easing.quartOut,
  quartInOut: Easing.quartInOut,
  quintIn: Easing.quintIn,
  quintOut: Easing.quintOut,
  quintInOut: Easing.quintInOut,
  sineIn: Easing.sineIn,
  sineOut: Easing.sineOut,
  sineInOut: Easing.sineInOut,
  expoIn: Easing.expoIn,
  expoOut: Easing.expoOut,
  expoInOut: Easing.expoInOut,
  circIn: Easing.circIn,
  circOut: Easing.circOut,
  circInOut: Easing.circInOut,
  backIn: Easing.backIn,
  backOut: Easing.backOut,
  backInOut: Easing.backInOut,
  elasticIn: Easing.elasticIn,
  elasticOut: Easing.elasticOut,
  elasticInOut: Easing.elasticInOut,
  bounceIn: Easing.bounceIn,
  bounceOut: Easing.bounceOut,
  bounceInOut: Easing.bounceInOut
});

export { Easing };
