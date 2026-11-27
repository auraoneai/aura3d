// Player-visible credits for this route, shown from the "?" help card by
// src/a11y-help.ts. No CC-BY asset ships any more: the CC-BY kart circuit was
// retired for third-party IP (assets/retired/trackModel-2026-11-26/README.md)
// and replaced by an original procedural circuit. What remains credited is
// courtesy attribution for the CC0 sound cues src/main.ts plays from the shared
// game-sfx-core pack (CC0 requires none). Each row matches the pack manifest
// entry for its sfx id (assets/packs/game-sfx-core/manifest.json);
// tests/unit/retired17/turbo-drift-circuit-credits.test.ts rebuilds the rows
// from that manifest and fails when they drift apart, and also fails if a
// CC-BY manifest entry comes back without a credit.

export interface RouteCredit {
  /** game-sfx-core ids this row covers (src/main.ts sound cues). */
  readonly sfxIds: readonly string[];
  readonly work: string;
  readonly author: string;
  readonly license: string;
  readonly licenseName: string;
  readonly licenseUrl: string;
  readonly sourceUrl: string;
}

export function isCcBy(license: string | undefined): boolean {
  return /^CC-BY(?!-?0)/i.test(license ?? "");
}

export const ROUTE_CREDITS: readonly RouteCredit[] = [
  {
    sfxIds: ["stinger.checkpoint.00", "stinger.win.00"],
    work: "Checkpoint and finish stingers (Digital Audio pack)",
    author: "Kenney Vleugels",
    license: "CC0",
    licenseName: "Creative Commons Zero 1.0 (public domain)",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    sourceUrl: "https://kenney.nl/assets/kenney-digital-audio"
  },
  {
    sfxIds: ["ui.confirm.00"],
    work: "Lap confirm cue (Interface Sounds pack)",
    author: "Kenney Vleugels",
    license: "CC0",
    licenseName: "Creative Commons Zero 1.0 (public domain)",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    sourceUrl: "https://kenney.nl/assets/interface-sounds"
  },
  {
    sfxIds: ["impact.rubber-ball.light.00"],
    work: "Off-track bump (Impact Sounds pack)",
    author: "Kenney Vleugels",
    license: "CC0",
    licenseName: "Creative Commons Zero 1.0 (public domain)",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    sourceUrl: "https://kenney.nl/assets/impact-sounds"
  },
  {
    sfxIds: ["vehicle.boost"],
    work: "Boost whoosh (Sci-fi Sounds pack)",
    author: "Kenney Vleugels",
    license: "CC0",
    licenseName: "Creative Commons Zero 1.0 (public domain)",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    sourceUrl: "https://kenney.nl/assets/sci-fi-sounds"
  }
];

/** One plain-text credit line, e.g. for the screen-reader mirror. */
export function creditLine(credit: RouteCredit): string {
  return `${credit.work} by ${credit.author}, ${credit.licenseName} (${credit.licenseUrl}). Source: ${credit.sourceUrl}.`;
}
