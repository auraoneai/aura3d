import type { InputRecord, SimInput } from "./contract";
import { EMPTY_INPUT } from "./contract";

/** Every tick records one frame. Retained key states make the replay compact without timing-based actions. */
export function replayInputs(sim: { state(): { frame: number }; step(input: SimInput): unknown }, records: readonly InputRecord[], startFrame: number, endFrame: number): void {
  let index = 0;
  let held: SimInput = EMPTY_INPUT;
  for (let frame = startFrame + 1; frame <= endFrame; frame++) {
    while (records[index]?.frame === frame) { held = records[index].input; index++; }
    sim.step(held);
  }
}
export function compactInputRecords(records: readonly InputRecord[]): InputRecord[] {
  const compact: InputRecord[] = [];
  for (const record of records) {
    const previous = compact.at(-1);
    if (previous && JSON.stringify(previous.input) === JSON.stringify(record.input)) continue;
    if (record.frame === compact.at(-1)?.frame) compact[compact.length - 1] = record;
    else compact.push(record);
  }
  return compact;
}
