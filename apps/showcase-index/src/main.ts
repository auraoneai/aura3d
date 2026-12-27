declare global {
  interface Window {
    __AURA3D_SHOWCASE_INDEX__?: {
      readonly status: "ready";
      readonly appCount: number;
      readonly gameCount: number;
      readonly routes: readonly string[];
      readonly remediation: {
        readonly schema: "aura3d-showcase-route-health-index/1.0";
        readonly generatedAt: string;
        readonly launchReady: false;
        readonly routeHealthRequired: true;
        readonly apps: readonly ShowcaseIndexEntry[];
      };
    };
  }
}

type ShowcaseClassification =
  | "candidate"
  | "diagnostic-candidate"
  | "internal-diagnostic"
  | "game-layer-diagnostic"
  | "removed-from-public-showcase"
  | "prototype-blocked"
  | "prototype"
  | "rebuild-required"
  | "blocked";

interface ShowcaseIndexEntry {
  readonly id: string;
  readonly route: string;
  readonly routeHealth: string;
  readonly classification: ShowcaseClassification;
  readonly publicShowcase: boolean;
  readonly primaryAssetStatus:
    | "typed-primary-assets"
    | "typed-supporting-assets"
    | "release-validated-typed-primary-assets"
    | "compiler-selected-primary-asset"
    | "compiler-selected-diagnostic-anchor"
    | "primitive-only";
  readonly primitiveStatus: "within-stated-role" | "heavy-set-dressing" | "primary-subject-proxy" | "blocked-primitive-primary";
  readonly claimStatus: "bounded" | "demoted" | "blocked";
  readonly notes: string;
}

const apps = [
  {
    id: "showcase-top-tennis",
    route: "/apps/showcase-top-tennis/",
    routeHealth: "/apps/showcase-top-tennis/route-health.json",
    classification: "candidate",
    publicShowcase: true,
    primaryAssetStatus: "release-validated-typed-primary-assets",
    primitiveStatus: "within-stated-role",
    claimStatus: "bounded",
    notes: "Championship 3D tennis stadium featuring 2-bone IK articulated athletes, 6 courts, Smash Lab, and 32-player World Tour."
  },
  {
    id: "showcase-roadster-rush",
    route: "/apps/showcase-roadster-rush/",
    routeHealth: "/apps/showcase-roadster-rush/route-health.json",
    classification: "candidate",
    publicShowcase: true,
    primaryAssetStatus: "release-validated-typed-primary-assets",
    primitiveStatus: "within-stated-role",
    claimStatus: "bounded",
    notes: "High-speed sunset freeway racer with sky-lane traffic, cold-gas thrusters, barrel rolls and carrier launch ramps."
  },
  {
    id: "showcase-heatsink",
    route: "/apps/showcase-heatsink/",
    routeHealth: "/apps/showcase-heatsink/route-health.json",
    classification: "candidate",
    publicShowcase: true,
    primaryAssetStatus: "release-validated-typed-primary-assets",
    primitiveStatus: "within-stated-role",
    claimStatus: "bounded",
    notes: "Cyberpunk anti-gravity combat drone racing with 7 armed drones, megacity highway circuits, twin laser cannons, thermal overdrive management, and 26 typed GLBs."
  },
  {
    id: "showcase-teleoperator",
    route: "/apps/showcase-teleoperator/",
    routeHealth: "/apps/showcase-teleoperator/route-health.json",
    classification: "candidate",
    publicShowcase: true,
    primaryAssetStatus: "release-validated-typed-primary-assets",
    primitiveStatus: "within-stated-role",
    claimStatus: "bounded",
    notes: "San Francisco robotaxi shifts: stop at kerb beacons to pick up and drop off five fares, five driver-assist levels, AI rival cars, signals and a scored results screen."
  },
  {
    id: "showcase-iron-crown",
    route: "/apps/showcase-iron-crown/",
    routeHealth: "/apps/showcase-iron-crown/route-health.json",
    classification: "candidate",
    publicShowcase: true,
    primaryAssetStatus: "typed-primary-assets",
    primitiveStatus: "within-stated-role",
    claimStatus: "bounded",
    notes: "2.5D arena fighter — six fighters across six stages, best-of-3 rounds with metered specials, Crown Ladder bracket, Combo Lab, and Player Studio palettes."
  },
  {
    id: "showcase-pips-big-leap",
    route: "/apps/showcase-pips-big-leap/",
    routeHealth: "/apps/showcase-pips-big-leap/route-health.json",
    classification: "candidate",
    publicShowcase: true,
    primaryAssetStatus: "typed-primary-assets",
    primitiveStatus: "within-stated-role",
    claimStatus: "bounded",
    notes: "3D mascot platformer — Pip leaps six worlds collecting sun-seeds with double-jump, dive, glide, and ground-pound, Jump Academy gauntlet, time trials, and a Brambleback boss."
  },
  {
    id: "showcase-aura-hoops-3d",
    route: "/apps/showcase-aura-hoops-3d/",
    routeHealth: "/apps/showcase-aura-hoops-3d/route-health.json",
    classification: "candidate",
    publicShowcase: true,
    primaryAssetStatus: "typed-primary-assets",
    primitiveStatus: "within-stated-role",
    claimStatus: "bounded",
    notes: "5v5 streetball: check ball, a timed shot meter, contested dunks and team kits across six courts from Rucker asphalt to the Orbit dome. Dunk Lab, Handles Lab, a squad picker and a 32-team Street Tour."
  },
  {
    id: "showcase-aura-diamond-3d",
    route: "/apps/showcase-aura-diamond-3d/",
    routeHealth: "/apps/showcase-aura-diamond-3d/route-health.json",
    classification: "candidate",
    publicShowcase: true,
    primaryAssetStatus: "typed-primary-assets",
    primitiveStatus: "within-stated-role",
    claimStatus: "bounded",
    notes: "Three-inning baseball — PCI × timing at-bats, four pitch types, and launch-angle moonshots across six ballparks from Harbor Sandlot to Lunar Park. Derby Lab, Bullpen Lab, 8 clubs, 32-team World Classic."
  },
  {
    id: "showcase-aura-fc-3d",
    route: "/apps/showcase-aura-fc-3d/",
    routeHealth: "/apps/showcase-aura-fc-3d/route-health.json",
    classification: "candidate",
    publicShowcase: true,
    primaryAssetStatus: "typed-primary-assets",
    primitiveStatus: "within-stated-role",
    claimStatus: "bounded",
    notes: "5v5 street-and-stadium soccer — driven passes, curling finishers, and skill moves across six pitches from the Favela Cage to the Glacier Arena. Shootout Lab, Touch Lab, 8 clubs, 32-team World Circuit."
  },
  {
    id: "showcase-aura-links-3d",
    route: "/apps/showcase-aura-links-3d/",
    routeHealth: "/apps/showcase-aura-links-3d/route-health.json",
    classification: "candidate",
    publicShowcase: true,
    primaryAssetStatus: "typed-primary-assets",
    primitiveStatus: "within-stated-role",
    claimStatus: "bounded",
    notes: "Three-click arcade golf — ball-flight sim with wind, lies and shot-shaping across six courses from Scottish dunes to the lunar Mare crater. Range Lab, Putting Lab, Skins match, and a 32-player Pro Circuit."
  },
  {
    id: "showcase-bunker-zero",
    route: "/apps/showcase-bunker-zero/",
    routeHealth: "/apps/showcase-bunker-zero/route-health.json",
    classification: "candidate",
    publicShowcase: true,
    primaryAssetStatus: "typed-primary-assets",
    primitiveStatus: "within-stated-role",
    claimStatus: "bounded",
    notes: "Retro corridor FPS — six floors from Stone Gatehouse to the Bunker Zero silo, four weapons, three enemy types plus the Iron Warden, push-wall secrets, keys and par medals."
  },
  {
    id: "showcase-slingshot-siege",
    route: "/apps/showcase-slingshot-siege/",
    routeHealth: "/apps/showcase-slingshot-siege/route-health.json",
    classification: "candidate",
    publicShowcase: true,
    primaryAssetStatus: "typed-primary-assets",
    primitiveStatus: "within-stated-role",
    claimStatus: "bounded",
    notes: "Cartoon physics destruction — drag-back slingshot launches, 30 levels across six chapters, five ammo types with mid-air powers, wood/stone/glass material breakage, and three-star scoring."
  },
  {
    id: "showcase-dot-dash-3d",
    route: "/apps/showcase-dot-dash-3d/",
    routeHealth: "/apps/showcase-dot-dash-3d/route-health.json",
    classification: "candidate",
    publicShowcase: true,
    primaryAssetStatus: "typed-primary-assets",
    primitiveStatus: "within-stated-role",
    claimStatus: "bounded",
    notes: "Neon maze chase — Byte outruns four Specter personalities (Blitz, Sly, Flick, Dim) across six circuit mazes; Power Orb chain hunts, fruit schedule, dash, Ghost School target overlays, Circuit Map, Player Studio."
  },
  {
    id: "showcase-cross-hop",
    route: "/apps/showcase-cross-hop/",
    routeHealth: "/apps/showcase-cross-hop/route-health.json",
    classification: "candidate",
    publicShowcase: true,
    primaryAssetStatus: "typed-primary-assets",
    primitiveStatus: "within-stated-role",
    claimStatus: "bounded",
    notes: "Endless lane hopper — four-direction hops across roads, tram lines, rivers, rails, and lava; six remixed themes, twelve unlockable critters, idle-hawk pressure, coin and rescue-pod economy. Timing School, World Tour, Player Studio, and Critterdex."
  },
  {
    id: "showcase-strange-orbit-port",
    route: "/apps/showcase-strange-orbit-port/",
    routeHealth: "/apps/showcase-strange-orbit-port/route-health.json",
    classification: "prototype",
    publicShowcase: true,
    primaryAssetStatus: "primitive-only",
    primitiveStatus: "primary-subject-proxy",
    claimStatus: "bounded",
    notes: "Moon-rim bike racing: a seven-lap cup race against five rivals with route splits, checkpoints and a rescue budget. Simulation parity verified against a recorded seven-lap run; procedural art, no career, garage or audio."
  },
  {
    id: "showcase-splat-rush-port",
    route: "/apps/showcase-splat-rush-port/",
    routeHealth: "/apps/showcase-splat-rush-port/route-health.json",
    classification: "prototype",
    publicShowcase: true,
    primaryAssetStatus: "primitive-only",
    primitiveStatus: "primary-subject-proxy",
    claimStatus: "bounded",
    notes: "Colour-gate ball runner with power-ups, colour switching and a splatter game-over; every simulation field matches a recorded reference run. No audio; platform SDKs are not included."
  },
  {
    id: "showcase-serpentine-sky-run-port",
    route: "/apps/showcase-serpentine-sky-run-port/",
    routeHealth: "/apps/showcase-serpentine-sky-run-port/route-health.json",
    classification: "prototype",
    publicShowcase: true,
    primaryAssetStatus: "primitive-only",
    primitiveStatus: "primary-subject-proxy",
    claimStatus: "bounded",
    notes: "Endless runner on a serpentine sky road: eight stages with boost rungs, roll sections and traffic hazards; the outbound run matches a recorded reference. Outbound run only (no menus, audio or later phases); primitive avatars and a gradient sky."
  },
  {
    id: "showcase-drift-and-deliver-port",
    route: "/apps/showcase-drift-and-deliver-port/",
    routeHealth: "/apps/showcase-drift-and-deliver-port/route-health.json",
    classification: "prototype",
    publicShowcase: true,
    primaryAssetStatus: "primitive-only",
    primitiveStatus: "primary-subject-proxy",
    claimStatus: "bounded",
    notes: "Arcade drift driving through a block city: coin pickups, 84 traffic cars, bloom and a chase camera; all four recorded scenarios reproduce exactly. Headlight beam cone does not draw yet; collision response untested; no audio, story or shadows."
  },
  {
    id: "showcase-heatsink-port",
    route: "/apps/showcase-heatsink-port/",
    routeHealth: "/apps/showcase-heatsink-port/route-health.json",
    classification: "prototype",
    publicShowcase: true,
    primaryAssetStatus: "primitive-only",
    primitiveStatus: "primary-subject-proxy",
    claimStatus: "bounded",
    notes: "Anti-gravity time trial on the Vesper course with boost pads, pickups, barrels and heat management; the state replay matches the recorded reference within 1e-6. the art is generated; Time Trial only, no AI or audio."
  },
  {
    id: "showcase-ninja-runner-port",
    route: "/apps/showcase-ninja-runner-port/",
    routeHealth: "/apps/showcase-ninja-runner-port/route-health.json",
    classification: "prototype",
    publicShowcase: true,
    primaryAssetStatus: "primitive-only",
    primitiveStatus: "primary-subject-proxy",
    claimStatus: "bounded",
    notes: "Lane-running combat with twelve skinned clones, form changes and a full course win; the recorded 106-second run replays event for event. A single soldier model tinted per form, procedural environment, no audio."
  },
  {
    id: "showcase-last-train-port",
    route: "/apps/showcase-last-train-port/",
    routeHealth: "/apps/showcase-last-train-port/route-health.json",
    classification: "prototype",
    publicShowcase: true,
    primaryAssetStatus: "primitive-only",
    primitiveStatus: "primary-subject-proxy",
    claimStatus: "bounded",
    notes: "Train-driving loop with day and night, passengers, fares and tips; loop length and score match a recorded loop and memory stays flat over three loops. No garage wear or requests; Gold is graded on comfort and catches only; night is a sky blend plus surface tints."
  },
  {
    id: "showcase-roadster-hours-port",
    route: "/apps/showcase-roadster-hours-port/",
    routeHealth: "/apps/showcase-roadster-hours-port/route-health.json",
    classification: "prototype",
    publicShowcase: true,
    primaryAssetStatus: "primitive-only",
    primitiveStatus: "primary-subject-proxy",
    claimStatus: "bounded",
    notes: "Coastal highway drive with jumps, traffic and relay gates. 33 to 35 vehicles per route, one batched mesh per vehicle model, with sun shadows; a recorded 6,124-step run replays to the original's final state."
  },
  {
    id: "showcase-where-the-wind-wanders-port",
    route: "/apps/showcase-where-the-wind-wanders-port/",
    routeHealth: "/apps/showcase-where-the-wind-wanders-port/route-health.json",
    classification: "prototype",
    publicShowcase: true,
    primaryAssetStatus: "primitive-only",
    primitiveStatus: "primary-subject-proxy",
    claimStatus: "bounded",
    notes: "Meadow walk collecting three letters and ringing a bell; the walking trajectory matches the recorded reference within 1e-9 over 2,098 steps. Meadow only: no boat voyage, island, journal or audio; procedural art."
  },
  {
    id: "showcase-silt-and-signal-port",
    route: "/apps/showcase-silt-and-signal-port/",
    routeHealth: "/apps/showcase-silt-and-signal-port/route-health.json",
    classification: "prototype",
    publicShowcase: true,
    primaryAssetStatus: "primitive-only",
    primitiveStatus: "primary-subject-proxy",
    claimStatus: "bounded",
    notes: "Free-ride flying over a silt world; three recorded rides reproduce the recorded simulation state to 1e-9. Stand-in ground, canal, rings and rider; no chapters, colliders or voiced scenes."
  },
  {
    id: "showcase-cloud-runner-port",
    route: "/apps/showcase-cloud-runner-port/",
    routeHealth: "/apps/showcase-cloud-runner-port/route-health.json",
    classification: "prototype",
    publicShowcase: true,
    primaryAssetStatus: "primitive-only",
    primitiveStatus: "primary-subject-proxy",
    claimStatus: "bounded",
    notes: "Obstacle runner on a cloud: the first chapter's run model matches a recorded reference run to 1e-12. Chapter-one run only: no creatures, boulders, finale or audio; procedural art."
  },
  {
    id: "showcase-shape-shift-sprint",
    route: "/apps/showcase-shape-shift-sprint/",
    routeHealth: "/apps/showcase-shape-shift-sprint/route-health.json",
    classification: "prototype",
    publicShowcase: true,
    primaryAssetStatus: "primitive-only",
    primitiveStatus: "primary-subject-proxy",
    claimStatus: "bounded",
    notes: "Shape-gate runner on a candy-primary track: steer into the wall hole matching your sphere, cube or cone form, grab morph and wildcard tokens, and chain perfect passes. Procedural geometry and synth audio; see evidence/shape-shift-sprint/README.md."
  },
  {
    id: "showcase-number-surge",
    route: "/apps/showcase-number-surge/",
    routeHealth: "/apps/showcase-number-surge/route-health.json",
    classification: "prototype",
    publicShowcase: true,
    primaryAssetStatus: "primitive-only",
    primitiveStatus: "primary-subject-proxy",
    claimStatus: "bounded",
    notes: "Arithmetic-gate runner through a neon dusk corridor: pick the higher-result operation gate to grow your number, build pick-quality combos, and smash boss walls every 300 metres. Procedural geometry and synth audio; see evidence/number-surge/README.md."
  },
  {
    id: "showcase-splat-turf",
    route: "/apps/showcase-splat-turf/",
    routeHealth: "/apps/showcase-splat-turf/route-health.json",
    classification: "prototype",
    publicShowcase: true,
    primaryAssetStatus: "primitive-only",
    primitiveStatus: "primary-subject-proxy",
    claimStatus: "bounded",
    notes: "Paint-coverage runner over a 1,200-metre course: coat six road lanes, collect paint cans to refill your tank, dodge solvent strips and eraser bots, and earn an S-to-C coverage grade. Procedural geometry and synth audio; see evidence/splat-turf/README.md."
  },
  {
    id: "showcase-polarity-orbs",
    route: "/apps/showcase-polarity-orbs/",
    routeHealth: "/apps/showcase-polarity-orbs/route-health.json",
    classification: "prototype",
    publicShowcase: true,
    primaryAssetStatus: "primitive-only",
    primitiveStatus: "primary-subject-proxy",
    claimStatus: "bounded",
    notes: "Dual-polarity runner: drag to steer and tap to flip between red and blue polarity, collect matching orbs, trigger magnet and rainbow power-ups, and dodge opposite charges. Procedural geometry and synth audio; see evidence/polarity-orbs/README.md."
  },
  {
    id: "showcase-beat-hopper",
    route: "/apps/showcase-beat-hopper/",
    routeHealth: "/apps/showcase-beat-hopper/route-health.json",
    classification: "prototype",
    publicShowcase: true,
    primaryAssetStatus: "primitive-only",
    primitiveStatus: "primary-subject-proxy",
    claimStatus: "bounded",
    notes: "Three-lane rhythm runner on a 132 BPM beat grid: swipe or press left/right to change lanes and dodge walls, tap to hop over blocks and gaps or hold to duck under bars inside PERFECT and GOOD timing windows, and grab beat orbs. Procedural geometry and sim-driven synth sequencer; see evidence/beat-hopper/README.md."
  },
  {
    id: "showcase-ramayan",
    route: "/apps/showcase-ramayan/",
    routeHealth: "/apps/showcase-ramayan/route-health.json",
    classification: "candidate",
    publicShowcase: true,
    primaryAssetStatus: "typed-primary-assets",
    primitiveStatus: "within-stated-role",
    claimStatus: "bounded",
    notes: "Third-person mythic bow-action and golden eagle sky-flight adventure across four acts: Valley hearths, Shadow Wood Ash-Club Fiend boss fight, Sunset Crag ascent, and Canyon Sky-Flight. Typed fal Idol 3D assets, HY-Motion clips, Lyria2 orchestral tracks, and procedural audio; see evidence/ramayan/README.md."
  },
  {
    id: "showcase-vault-breakers",
    route: "/apps/showcase-vault-breakers/",
    routeHealth: "/apps/showcase-vault-breakers/route-health.json",
    classification: "prototype",
    publicShowcase: true,
    primaryAssetStatus: "typed-primary-assets",
    primitiveStatus: "within-stated-role",
    claimStatus: "bounded",
    notes: "Neon pinball under the vault lights: fire motorised-joint flippers, bank five target stands, crack the vault and ride the multiball on fixed-step physics. Typed table, mechanism and ball assets; see apps/showcase-vault-breakers/README.md."
  },
  {
    id: "showcase-bank-shot",
    route: "/apps/showcase-bank-shot/",
    routeHealth: "/apps/showcase-bank-shot/route-health.json",
    classification: "prototype",
    publicShowcase: true,
    primaryAssetStatus: "typed-primary-assets",
    primitiveStatus: "within-stated-role",
    claimStatus: "bounded",
    notes: "Three-rack after-hours billiards run: aim, draw back and strike with the right power on the public Rapier-backed physics surface (sixteen ball bodies, cushions, pocket sensors). Typed table, cue and ball assets; see apps/showcase-bank-shot/README.md."
  },
  {
    id: "showcase-patrol-wing",
    route: "/apps/showcase-patrol-wing/",
    routeHealth: "/apps/showcase-patrol-wing/route-health.json",
    classification: "prototype",
    publicShowcase: true,
    primaryAssetStatus: "typed-primary-assets",
    primitiveStatus: "within-stated-role",
    claimStatus: "bounded",
    notes: "Arcade island patrol flight: hold the ring line through six ordered gates and three drone waves, then flare onto the pad for a graded landing. Typed aircraft, drone and pad-beacon models; see apps/showcase-patrol-wing/README.md."
  },
  {
    id: "showcase-blockfall-reactor",
    route: "/apps/showcase-blockfall-reactor/",
    routeHealth: "/apps/showcase-blockfall-reactor/route-health.json",
    classification: "prototype",
    publicShowcase: true,
    primaryAssetStatus: "typed-primary-assets",
    primitiveStatus: "within-stated-role",
    claimStatus: "bounded",
    notes: "Falling-block reactor well on the game.fallingBlocks kit: clear four rows at once to discharge the core. Typed cabinet and arena backdrop around instanced gameplay cells; see apps/showcase-blockfall-reactor/README.md."
  },
  {
    id: "showcase-super-dario",
    route: "/apps/showcase-super-dario/",
    routeHealth: "/apps/showcase-super-dario/route-health.json",
    classification: "prototype",
    publicShowcase: true,
    primaryAssetStatus: "guest-release",
    primitiveStatus: "within-stated-role",
    claimStatus: "bounded",
    notes: "Unofficial fan platformer by ChetasLua, adapted for Aura3D: three stages and a boss. The game module is a separately published guest release that the site build verifies by hash; it is not built from this repository."
  },
  {
    id: "showcase-tidebound",
    route: "/apps/showcase-tidebound/",
    routeHealth: "/apps/showcase-tidebound/route-health.json",
    classification: "prototype",
    publicShowcase: true,
    primaryAssetStatus: "primitive-only",
    primitiveStatus: "primary-subject-proxy",
    claimStatus: "bounded",
    notes: "Lagoon fishing adventure: board the skiff, find the lagoon, and hold through the nibble to land your first echo. Deterministic fishing state machine over world.water; procedural skiff, angler, fish and islands; see evidence/tidebound/."
  }
] as const;

const publicApps = apps.filter((entry) => entry.publicShowcase);
const routes = publicApps.map((entry) => entry.route);

window.__AURA3D_SHOWCASE_INDEX__ = {
  status: "ready",
  appCount: publicApps.length,
  gameCount: document.querySelectorAll(".showcase-card.is-game").length,
  routes,
  remediation: {
    schema: "aura3d-showcase-route-health-index/1.0",
    generatedAt: "2026-08-22",
    launchReady: false,
    routeHealthRequired: true,
    apps
  }
};

// Genre filter. The chip row is plain anchors to the genre sections, so it works without scripting.
// Here the same chips become toggle buttons that show one genre in place.
const chips = Array.from(document.querySelectorAll<HTMLAnchorElement>("[data-genre-filter] a[data-genre]"));
const genreSections = Array.from(document.querySelectorAll<HTMLElement>(".genre-section[data-genre]"));
const genreStatus = document.querySelector<HTMLElement>("[data-genre-status]");
const library = document.getElementById("games");

function genreFromHash(): string {
  return /^#genre-([a-z-]+)$/.exec(window.location.hash)?.[1] ?? "all";
}

function showGenre(requested: string, announce: boolean): string {
  const genre = genreSections.some((section) => section.dataset.genre === requested) ? requested : "all";
  let shown = 0;
  let label = "";
  for (const section of genreSections) {
    const visible = genre === "all" || section.dataset.genre === genre;
    section.hidden = !visible;
    if (!visible) continue;
    shown += section.querySelectorAll(".showcase-card.is-game").length;
    label = (section.querySelector("h2")?.textContent ?? "").trim().toLowerCase();
  }
  for (const chip of chips) chip.setAttribute("aria-pressed", String(chip.dataset.genre === genre));
  if (announce && genreStatus) {
    genreStatus.textContent = genre === "all" ? `Showing all ${shown} games` : `Showing ${shown} ${label} games`;
  }
  return genre;
}

function selectGenre(chip: HTMLAnchorElement): void {
  const genre = showGenre(chip.dataset.genre ?? "all", true);
  const { pathname, search } = window.location;
  window.history.replaceState(null, "", genre === "all" ? pathname + search : `${pathname}${search}#genre-${genre}`);
  chip.scrollIntoView({ block: "nearest", inline: "nearest" });
  // A shorter list must not leave the reader below it: return to the top of the library when it has scrolled past.
  if (library && library.getBoundingClientRect().top < 0) library.scrollIntoView({ block: "start" });
}

if (chips.length > 0 && genreSections.length > 0) {
  for (const chip of chips) {
    chip.setAttribute("role", "button");
    chip.addEventListener("click", (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      selectGenre(chip);
    });
    chip.addEventListener("keydown", (event) => {
      if (event.key !== " ") return;
      event.preventDefault();
      selectGenre(chip);
    });
  }
  showGenre(genreFromHash(), false);
  window.addEventListener("hashchange", () => showGenre(genreFromHash(), true));
}

document.documentElement.dataset.showcaseIndexReady = "true";
