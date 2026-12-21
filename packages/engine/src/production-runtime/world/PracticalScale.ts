/**
 * PRD 10 C-10: the practical-light scale `practical: true` materials follow (compiler/practicalEmission.ts).
 *
 * scale = time-of-day sun factor × rig practical scale. The sun factor is `practicalScaleFor(sun)` of the first
 * compiled `world.timeOfDay` node (its latest advanced frame, else its authored hour): 0.25 at full daylight up to
 * 1.4 at night. The rig factor is the first compiled `world.biome` node's `practicalScale` (rig default 1, set with
 * `overrides: { practicalScale }`), else the time-of-day rig's. With neither node the scale is 1.
 */
import { biomeRecords, timeOfDayRecords } from "../../agent-api/compiler/world.js";
import { practicalScaleFor, rigAtHour, sunPositionFor } from "../../agent-api/world/timeOfDay.js";
import { timeOfDayLastFrame } from "./TimeOfDayRuntime.js";

export function worldPracticalScale(): number {
  const biome = biomeRecords.values().next().value;
  const tod = timeOfDayRecords.values().next().value;
  let sunFactor = 1;
  let rigFactor = biome?.rig.practicalScale ?? 1;
  if (tod) {
    const frame = timeOfDayLastFrame(tod.id);
    sunFactor = frame?.practicalScale ?? practicalScaleFor(sunPositionFor(tod.options, tod.options.hour));
    if (!biome) rigFactor = (frame?.rig ?? rigAtHour(tod.options, tod.options.hour)).practicalScale;
  }
  return sunFactor * rigFactor;
}
