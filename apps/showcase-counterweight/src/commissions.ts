/** Authored puzzle data only. No renderer, DOM, clock or random source. */
export const PIECE_TYPES = ["lever", "pulley", "counterweight", "dominoes", "spring"] as const;
export type PieceType = (typeof PIECE_TYPES)[number];
export type StationId = "anvil" | "hoist" | "ballast" | "relay" | "release";

export interface StationRule {
  readonly id: StationId;
  readonly label: string;
  readonly short: string;
  readonly accepts: readonly PieceType[];
  readonly position: readonly [number, number, number];
  readonly detail: string;
}

export interface Commission {
  readonly id: number;
  readonly title: string;
  readonly client: string;
  readonly brief: string;
  readonly budget: number;
  readonly stock: Readonly<Record<PieceType, number>>;
  readonly stations: readonly StationRule[];
  readonly solution: Readonly<Record<StationId, { readonly piece: PieceType; readonly setting: number }>>;
  readonly thresholds: { readonly impact: number; readonly lift: number; readonly bell: number };
  readonly hints: readonly [string, string, string];
}

const positions: Record<StationId, readonly [number, number, number]> = {
  anvil: [-4.5, 4.45, 0.25],
  hoist: [-1.75, 4.5, 0.25],
  ballast: [0.1, 3.25, 0.25],
  relay: [2.25, 2.15, 0.25],
  release: [4.6, 3.25, 0.25]
};

function commission(
  id: number,
  title: string,
  client: string,
  brief: string,
  budget: number,
  solution: Commission["solution"],
  thresholds: Commission["thresholds"],
  hints: Commission["hints"],
  accents: Partial<Record<StationId, string>> = {}
): Commission {
  const defaults: Record<StationId, { accepts: PieceType[]; label: string; short: string; detail: string }> = {
    anvil: { accepts: ["lever", "dominoes"], label: "Impulse", short: "A", detail: "Redirects the arriving marble’s kinetic energy." },
    hoist: { accepts: ["pulley"], label: "Rope drive", short: "P", detail: "Turns shaft work into lift. Rope range is constrained." },
    ballast: { accepts: ["counterweight"], label: "Ballast", short: "W", detail: "Stores gravitational energy before the latch can move." },
    relay: { accepts: ["dominoes"], label: "Sequence", short: "D", detail: "Carries the lantern contact into the birdcage latch." },
    release: { accepts: ["spring", "lever"], label: "Bell catch", short: "S", detail: "Releases the rooftop hammer only above its energy threshold." }
  };
  return {
    id, title, client, brief, budget, solution, thresholds, hints,
    stock: { lever: 2, pulley: 1, counterweight: 1, dominoes: 1, spring: 1 },
    stations: (Object.keys(defaults) as StationId[]).map((key) => ({
      id: key, ...defaults[key], position: positions[key],
      detail: [defaults[key].detail, accents[key]].filter(Boolean).join(" ")
    }))
  };
}

export const COMMISSIONS: readonly Commission[] = [
  commission(0, "The Lamplighter’s Errand", "Mara Vale · night archivist",
    "Light the reading lantern, free the yellow songbird, then sound the rooftop bell.",
    178,
    {
      anvil: { piece: "lever", setting: 2 }, hoist: { piece: "pulley", setting: 2 },
      ballast: { piece: "counterweight", setting: 2 }, relay: { piece: "dominoes", setting: 2 },
      release: { piece: "spring", setting: 2 }
    },
    { impact: 4.4, lift: 10, bell: 3.8 },
    ["Start with real collisions: a lever must receive the marble before the pulley can turn.",
      "Medium settings form a balanced machine. The ballast and catch both use notch 2.",
      "Set lever 2, rope 2, mass 2, spacing 2 and catch 2, then release the marble."]),
  commission(1, "The Rooftop Duet", "Orrin & Wren · conservatory keepers",
    "A gentler rope and heavier drive must carry the sequence without snapping the latch.",
    165,
    {
      anvil: { piece: "lever", setting: 3 }, hoist: { piece: "pulley", setting: 3 },
      ballast: { piece: "counterweight", setting: 3 }, relay: { piece: "dominoes", setting: 1 },
      release: { piece: "spring", setting: 1 }
    },
    { impact: 4.5, lift: 10.2, bell: 3.9 },
    ["The larger counterweight is essential; small ballast stalls the birdcage hoist.",
      "A long lever and short rope make the lantern contact, then the close-spaced tiles fire the catch.",
      "Set lever 3, rope 3, mass 3, spacing 1 and catch 1."]),
  commission(2, "The Porcelain Finale", "Ivo Quill · master of small ceremonies",
    "A late, softly sprung bell for the finished workshop. Keep every transfer clean.",
    178,
    {
      anvil: { piece: "lever", setting: 1 }, hoist: { piece: "pulley", setting: 2 },
      ballast: { piece: "counterweight", setting: 3 }, relay: { piece: "dominoes", setting: 3 },
      release: { piece: "spring", setting: 3 }
    },
    { impact: 4.3, lift: 10.0, bell: 3.75 },
    ["Do not force the first impact: the short lever preserves enough energy for the wide-spaced relay.",
      "Heavy ballast, medium rope, wide dominoes and a soft catch make the final transfer.",
      "Set lever 1, rope 2, mass 3, spacing 3 and catch 3."])
];

export const PIECE_INFO: Readonly<Record<PieceType, { readonly label: string; readonly units: readonly [string, string, string]; readonly costs: readonly [number, number, number] }>> = {
  lever: { label: "Maple lever", units: ["short arm", "medium arm", "long arm"], costs: [22, 30, 38] },
  pulley: { label: "Porcelain pulley", units: ["0.8 m rope", "1.2 m rope", "1.6 m rope"], costs: [26, 32, 38] },
  counterweight: { label: "Brass weight", units: ["1 kg", "2 kg", "3 kg"], costs: [20, 32, 44] },
  dominoes: { label: "Ivory dominoes", units: ["close row", "medium row", "wide row"], costs: [18, 26, 34] },
  spring: { label: "Copper catch", units: ["soft catch", "firm catch", "stiff catch"], costs: [20, 28, 36] }
};

export function totalCost(commission: Commission, placements: Partial<Record<StationId, { piece: PieceType; setting: number }>>): number {
  return commission.stations.reduce((sum, station) => {
    const placed = placements[station.id];
    return sum + (placed ? PIECE_INFO[placed.piece].costs[placed.setting - 1] ?? 0 : 0);
  }, 0);
}
