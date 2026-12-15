import { AudioContextManager } from "@aura3d/engine/audio";
import { afterEach, expect, it, vi } from "vitest";
import { TrainSound } from "../../../examples/last-train-port/audio";
import { RoadsterSound } from "../../../examples/roadster-hours-port/audio";
import { createSiltAudio } from "../../../examples/silt-and-signal-port/audio";

afterEach(() => { vi.restoreAllMocks(); });

it.each([
  ["Last Train", () => new TrainSound()],
  ["Roadster Hours", () => new RoadsterSound()],
  ["Silt & Signal", () => createSiltAudio(0)]
] as const)("%s releases its own audio manager once even before the first gesture", (_, create) => {
  const dispose = vi.spyOn(AudioContextManager.prototype, "dispose");
  const sound = create();
  sound.dispose();
  expect(dispose).toHaveBeenCalledTimes(1);
});
