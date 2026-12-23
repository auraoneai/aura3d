import type { Scenario } from "./contract.js";

const line = (points: readonly [number, number][]) => points.map(([x, z]) => ({ x, z }));

export const SCENARIOS: readonly Scenario[] = [
  {
    name: "The Apricot Meadow",
    subtitle: "Gather the dew, then settle by the golden roost.",
    duration: 82,
    flockSize: 9,
    dewRequired: 7,
    capacity: 4,
    dew: line([[-5, -2.6], [-4.6, 2.8], [-1.5, 3.5], [1, 1.9], [2.9, -1.6], [5.7, 1.8], [7.1, -0.2]]),
    hazards: [{ x: 0, z: -1.7, radius: 1.4 }],
    blueprint: [
      { x: -5.4, z: 0, kind: "breeze", direction: 0 },
      { x: -2.1, z: -2.2, kind: "eddy", direction: 0 },
      { x: 1.3, z: 1.7, kind: "lift", direction: 0 },
      { x: 5.1, z: 0, kind: "breeze", direction: 0 }
    ]
  },
  {
    name: "Chamomile Crossing",
    subtitle: "Two thunder gardens. Lift gently or bend around them.",
    duration: 88,
    flockSize: 12,
    dewRequired: 9,
    capacity: 4,
    dew: line([[-6, -2.2], [-5, 3], [-2.4, 4], [-1.5, -3], [1, 2.9], [3, -3], [4.2, 2.2], [6, -1.3], [8, 0]]),
    hazards: [{ x: -1, z: 0, radius: 1.5 }, { x: 3.2, z: -0.8, radius: 1.6 }],
    blueprint: [
      { x: -4.5, z: 2.2, kind: "eddy", direction: 0 },
      { x: -1, z: -1.8, kind: "breeze", direction: 0 },
      { x: 3.2, z: 0, kind: "lift", direction: 0 },
      { x: 5.6, z: 0, kind: "breeze", direction: 0 }
    ]
  },
  {
    name: "The Lavender Front",
    subtitle: "A restless sky. Choose a flock that can hold together.",
    duration: 96,
    flockSize: 15,
    dewRequired: 11,
    capacity: 4,
    dew: line([[-6.8, -2], [-6, 2.9], [-3.5, 3.6], [-2.5, -3.6], [0, -2.8], [0.5, 3.2], [3.1, 2.4], [4, -3.2], [6.3, -1.2], [6.3, 2.4], [8, 0]]),
    hazards: [{ x: -2, z: 0.2, radius: 1.4 }, { x: 1.7, z: -0.9, radius: 1.6 }, { x: 5, z: 0, radius: 1.3 }],
    blueprint: [
      { x: -4.8, z: 2, kind: "eddy", direction: 0 },
      { x: -0.7, z: -1, kind: "breeze", direction: 0 },
      { x: 2.5, z: 1.8, kind: "eddy", direction: 0 },
      { x: 5, z: 0, kind: "lift", direction: 0 }
    ]
  }
];

export const ROOST = { x: 8.7, z: 0.2 } as const;
export const NURSERY = { x: -8.2, z: 0 } as const;
