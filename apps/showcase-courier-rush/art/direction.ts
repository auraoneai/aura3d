// apps/showcase-courier-rush/art/direction.ts — C-35 art direction (PRD-14 §6.9.7).
// Fantasy: rain-night dispatch with visible parcels (PRD §6.1/§6.2).
import { defineArtDirection } from "@aura3d/game/art";

export default defineArtDirection({
  id: "showcase-courier-rush",
  genre: "vehicle-delivery",
  fantasy: "Rain-night dispatch shift: a cream courier van threads wet city streets between lit storefront docks with parcels in its open bed.",
  rebuildTier: "S-world",
  wave: 2,
  references: [
    {
      file: "references/dawn-rain-city.json",
      source: "shipped comparable: wet-dawn open-world city boards (Watch Dogs / Drive Club rain)",
      licence: "reference-only",
      why: "Wet asphalt road reads, cool dawn palette and rain sheen the K2 city needs to hit"
    },
    {
      file: "references/k2-city-kit.json",
      source: "K2 modular city kit: roads, intersections, buildings, props (§14.3)",
      licence: "reference-only",
      why: "Real streets must come from the modular kit — defines block scale and draw budget"
    },
    {
      file: "references/delivery-van.json",
      source: "commercial van body under warm amber interior (shipped comparables)",
      licence: "reference-only",
      why: "Van silhouette, 4-wheel layout and interior-glow treatment the hero vehicle targets"
    }
  ],
  palette: {
    primary: ["#10141c", "#232e3d", "#3d4a5c", "#7f95ab"],
    accent: "#ffb84d",
    reservedObjective: "#49e6c8"
  },
  lighting: {
    key: { type: "directional", colorTemperatureK: 7500, shadow: true },
    fill: "ibl",
    // Key (cool moon, shadowed) plus the look's rim; storefront, lamp and
    // tail-lamp glow are emissive practicals, not lights.
    practicals: 1,
    // The single-path scene applies the engine `night-city` look preset
    // (no HDRI; cool moon key over the kit's lit windows). The former
    // "k1-dawn-overcast" HDRI claim was a mislabelled sunset file.
    environment: { hdri: "night-city", background: "enclosed" },
    exposureEV: 0.1
  },
  // §6.1 close chase: low and tight behind the 4.5 m van, looking into the
  // next junction (src/main.ts camera.rigs.chase, base 7.2 m, fov 56-62).
  framing: { rig: "chase", subjectHeightFraction: [0.25, 0.4], fovDeg: [52, 62], mobile: "portrait" },
  // The scene (src/scene.ts) renders these typed model assets: the hero
  // courierVanC (the one idol candidate with an open rear cage, so the
  // parcels show in the bed), two courierParcel boxes on its bed floor, the
  // depot parcel shelf and the dock runner. Traffic is procedural and
  // multi-material (§7.8, src/traffic-cars.ts): hatchback, sedan and box
  // van bodies of painted clearcoat shells, dark glass, chrome bumpers,
  // rubber tyres on metal rims that roll about their hubs, mirrors and
  // emissive head and tail lamps, instanced one draw per part material. The
  // idol traffic GLBs drew as shards with holes and are no longer admitted.
  // The former CC-BY awning and bollard models are replaced by procedural
  // multi-material canopies and dock posts. The city is the engine
  // city-block kit, not a typed asset. Triangle ceilings bound the measured
  // derived GLBs (van 250,154; runner 37,500).
  assets: [
    { role: "vehicle", assetKey: "courierVanC", minTriangles: 2000, maxTriangles: 260000, textureSet: "BC+N+ORM", maxTextureSize: 2048 },
    { role: "prop", assetKey: "courierParcel", maxTriangles: 16000, textureSet: "BC+N+ORM", maxTextureSize: 1024 },
    { role: "prop", assetKey: "courierDepotShelf", maxTriangles: 20000, textureSet: "BC+N+ORM", maxTextureSize: 2048 },
    { role: "hero", assetKey: "courierRunnerA", minTriangles: 2000, maxTriangles: 40000, textureSet: "BC+N+ORM", maxTextureSize: 2048 }
  ],
  // What the scene draws: engine rain with splashes and mist, emissive
  // dock rings and beacons, the strike ring and a drop flash.
  vfx: [
    { event: "rain", kind: "particles" },
    { event: "pickup", kind: "ring" },
    { event: "strike", kind: "ring" },
    { event: "drop", kind: "flash" }
  ],
  // Direction events src/main.ts cues from real gameplay (engine/bed
  // loops at start; pickup from the dispatch sensor; horn from traffic
  // proximity; skid from handbrake scrubs at speed), on the route's typed
  // WAV assets plus the game-sfx tyre-skid. Cue names stay aligned with
  // the K8 kit sample map (tests/qr/prd14/unit/kits.test.ts).
  audio: [
    { event: "engine", cue: "van-engine-loop", variants: 1 },
    { event: "skid", cue: "wet-skid", variants: 3 },
    { event: "horn", cue: "city-horn", variants: 2 },
    { event: "pickup", cue: "pickup-chime", variants: 2 },
    { event: "bed", cue: "rain-city-bed", variants: 1 }
  ],
  signatureEffect: "Cream van in the rain at a lit junction, parcels visible in its open cage, on wet reflective asphalt under warm storefronts.",
  // Known limit (not a stand-in request): courierVanC is one merged idol
  // mesh, so its wheels do not spin separately (M20) until a body/wheel
  // split is admitted; recorded in tests/reports/retired-17-rebuild/lanes/l1.json.
  standIns: [],
  criticalCategories: ["environment_world", "atmospheric_effects", "material_quality"],
  tiers: {
    low: { particles: 300, shadowMap: 1024, cascades: 1, textureMax: 1024 },
    medium: { particles: 800, shadowMap: 2048, cascades: 2, textureMax: 2048 },
    high: { particles: 1400, shadowMap: 2048, cascades: 2, textureMax: 2048 },
    ultra: { particles: 2200, shadowMap: 4096, cascades: 3, textureMax: 4096 }
  }
});
