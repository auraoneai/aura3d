/**
 * Aura3D 6.4.0 — 244 Zero-Asset Procedural Pixel VFX Presets + Deterministic
 * CPU/Canvas RGBA Pixel-Sprite Generator + Offline `glsl-studies` 41-Study
 * Flipbook Sheet Metadata Baker.
 *
 * Zero external assets, zero top-level side effects, deterministic seeded output.
 */

export type PixelVfxFamily =
  | "explosions"
  | "sparks"
  | "slash"
  | "magic"
  | "smoke"
  | "water"
  | "hit"
  | "ui"
  | "weather"
  | "cyber"
  | "cosmic";

export const PIXEL_VFX_FAMILIES: readonly PixelVfxFamily[] = Object.freeze([
  "explosions",
  "sparks",
  "slash",
  "magic",
  "smoke",
  "water",
  "hit",
  "ui",
  "weather",
  "cyber",
  "cosmic"
]);

export type PixelVfxPaletteId =
  | "fire"
  | "ice"
  | "toxic"
  | "arcane"
  | "gold"
  | "cyber"
  | "blood"
  | "smoke"
  | "water"
  | "cosmic"
  | "holy"
  | "void"
  | "retro-gb"
  | "pico8";

export type PixelVfxAlgorithm =
  | "radial-blast"
  | "directional-sparks"
  | "arc-slash"
  | "vortex-rune"
  | "rising-plume"
  | "splash-crown"
  | "impact-star"
  | "badge-pulse"
  | "weather-streak"
  | "cyber-glitch"
  | "cosmic-nova";

export interface PixelVfxPresetParams {
  readonly density: number;
  readonly speed: number;
  readonly spread: number;
  readonly symmetry: number;
  readonly coreRatio: number;
  readonly pixelOutline: boolean;
  readonly loop: boolean;
  readonly angleDeg: number;
}

export interface PixelVfxPresetDescriptor {
  readonly id: string;
  readonly name: string;
  readonly family: PixelVfxFamily;
  readonly algorithm: PixelVfxAlgorithm;
  readonly defaultPalette: PixelVfxPaletteId;
  readonly frames: number;
  readonly fps: number;
  readonly size: number;
  readonly seed: number;
  readonly params: PixelVfxPresetParams;
}

export interface PixelVfxRenderOptions {
  /** Override named palette id (default preset's `defaultPalette`). */
  readonly palette?: PixelVfxPaletteId | string;
  /** Base sprite width/height in pixels in `[8, 256]` (default preset's `size`). */
  readonly size?: number;
  /** Integer pixel-upscale factor in `[1, 8]` (default `1`). */
  readonly scale?: number;
  /** Override total frame count in `[1, 64]` (default preset's `frames`). */
  readonly totalFrames?: number;
  /** Override deterministic seed. */
  readonly seed?: number;
  /** Enable/disable 1px crisp dark pixel-art outline (default preset's `pixelOutline`). */
  readonly outline?: boolean;
}

export interface PixelVfxRenderedFrame {
  readonly presetId: string;
  readonly family: PixelVfxFamily;
  readonly palette: PixelVfxPaletteId;
  readonly width: number;
  readonly height: number;
  readonly frameIndex: number;
  readonly totalFrames: number;
  readonly nonEmptyPixels: number;
  readonly data: Uint8ClampedArray;
}

export interface PixelVfxUvRect {
  readonly frameIndex: number;
  readonly u0: number;
  readonly v0: number;
  readonly u1: number;
  readonly v1: number;
}

export interface PixelVfxFlipbookSheet {
  readonly presetId: string;
  readonly family: PixelVfxFamily;
  readonly palette: PixelVfxPaletteId;
  readonly width: number;
  readonly height: number;
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly columns: number;
  readonly rows: number;
  readonly frameCount: number;
  readonly fps: number;
  readonly uvRects: readonly PixelVfxUvRect[];
  readonly data: Uint8ClampedArray;
}

export interface GlslStudyDescriptor {
  readonly id: string;
  readonly index: number;
  readonly title: string;
  readonly category: PixelVfxFamily;
  readonly mappedPresetId: string;
  readonly columns: number;
  readonly rows: number;
  readonly frameCount: number;
  readonly fps: number;
  readonly defaultPalette: PixelVfxPaletteId;
}

export interface GlslStudyFlipbookSheet extends PixelVfxFlipbookSheet {
  readonly studyId: string;
  readonly studyTitle: string;
  readonly studyIndex: number;
}

/** Named 5-stop RGBA pixel-art colour ramps ordered from dark border/shadow -> incandescent core. */
export const PIXEL_VFX_PALETTES: Readonly<Record<PixelVfxPaletteId, readonly (readonly [number, number, number, number])[]>> = Object.freeze({
  fire: Object.freeze([
    [32, 10, 14, 255],
    [138, 28, 18, 255],
    [224, 92, 24, 255],
    [255, 198, 62, 255],
    [255, 250, 214, 255]
  ] as const),
  ice: Object.freeze([
    [12, 26, 56, 255],
    [34, 92, 168, 255],
    [94, 186, 242, 255],
    [194, 238, 255, 255],
    [248, 254, 255, 255]
  ] as const),
  toxic: Object.freeze([
    [14, 34, 16, 255],
    [42, 118, 36, 255],
    [116, 214, 52, 255],
    [206, 255, 96, 255],
    [246, 255, 206, 255]
  ] as const),
  arcane: Object.freeze([
    [24, 10, 48, 255],
    [92, 34, 168, 255],
    [168, 76, 244, 255],
    [232, 164, 255, 255],
    [255, 238, 255, 255]
  ] as const),
  gold: Object.freeze([
    [44, 24, 6, 255],
    [150, 92, 16, 255],
    [232, 174, 38, 255],
    [255, 228, 114, 255],
    [255, 252, 220, 255]
  ] as const),
  cyber: Object.freeze([
    [8, 16, 36, 255],
    [18, 112, 168, 255],
    [0, 228, 244, 255],
    [255, 68, 196, 255],
    [244, 254, 255, 255]
  ] as const),
  blood: Object.freeze([
    [28, 4, 8, 255],
    [112, 12, 22, 255],
    [194, 24, 36, 255],
    [242, 82, 72, 255],
    [255, 196, 184, 255]
  ] as const),
  smoke: Object.freeze([
    [28, 30, 36, 230],
    [68, 72, 82, 235],
    [118, 124, 136, 240],
    [176, 182, 194, 245],
    [226, 230, 238, 255]
  ] as const),
  water: Object.freeze([
    [10, 42, 78, 245],
    [26, 108, 174, 250],
    [68, 174, 228, 255],
    [164, 228, 250, 255],
    [242, 252, 255, 255]
  ] as const),
  cosmic: Object.freeze([
    [12, 8, 34, 255],
    [56, 28, 124, 255],
    [138, 68, 212, 255],
    [92, 214, 255, 255],
    [255, 246, 218, 255]
  ] as const),
  holy: Object.freeze([
    [48, 38, 18, 255],
    [168, 140, 62, 255],
    [244, 218, 122, 255],
    [255, 244, 196, 255],
    [255, 255, 248, 255]
  ] as const),
  void: Object.freeze([
    [8, 4, 14, 255],
    [42, 14, 72, 255],
    [98, 24, 142, 255],
    [178, 62, 214, 255],
    [238, 196, 255, 255]
  ] as const),
  "retro-gb": Object.freeze([
    [15, 56, 15, 255],
    [48, 98, 48, 255],
    [108, 154, 48, 255],
    [139, 172, 15, 255],
    [155, 188, 15, 255]
  ] as const),
  pico8: Object.freeze([
    [29, 43, 83, 255],
    [126, 37, 83, 255],
    [255, 0, 77, 255],
    [255, 163, 0, 255],
    [255, 241, 232, 255]
  ] as const)
});

interface FamilySpec {
  readonly family: PixelVfxFamily;
  readonly algorithm: PixelVfxAlgorithm;
  readonly defaultPalette: PixelVfxPaletteId;
  readonly variants: readonly (readonly [string, string, PixelVfxPaletteId?, number?, number?])[];
}

// 24 + 22 + 22 + 24 + 22 + 22 + 22 + 22 + 22 + 21 + 21 = 244 exact presets!
const FAMILY_SPECS: readonly FamilySpec[] = [
  {
    family: "explosions",
    algorithm: "radial-blast",
    defaultPalette: "fire",
    variants: [
      ["explosion-fireball", "Fireball Burst", "fire", 12, 16],
      ["explosion-detonation", "Heavy Detonation", "fire", 14, 18],
      ["explosion-micro-pop", "Micro Pop", "fire", 8, 20],
      ["explosion-barrel-blast", "Fuel Barrel Blast", "fire", 14, 16],
      ["explosion-shrapnel-ring", "Shrapnel Ring", "gold", 12, 18],
      ["explosion-plasma-bomb", "Plasma Bomb", "cyber", 12, 18],
      ["explosion-frost-shatter", "Frost Shatter Blast", "ice", 12, 16],
      ["explosion-acid-burst", "Acid Sac Burst", "toxic", 12, 16],
      ["explosion-arcane-nova", "Arcane Nova Blast", "arcane", 14, 18],
      ["explosion-void-implosion", "Void Implosion", "void", 14, 16],
      ["explosion-smoke-grenade", "Smoke Grenade Pop", "smoke", 12, 14],
      ["explosion-c4-breach", "Breach Charge", "fire", 10, 20],
      ["explosion-napalm-bloom", "Napalm Bloom", "fire", 16, 15],
      ["explosion-emp-pulse", "EMP Pulse Blast", "cyber", 12, 20],
      ["explosion-solar-flare", "Solar Flare Burst", "gold", 14, 16],
      ["explosion-blood-pop", "Crimson Pop", "blood", 10, 18],
      ["explosion-retro-8bit", "Retro 8-Bit Boom", "pico8", 10, 14],
      ["explosion-gb-boom", "Pocket Pixel Boom", "retro-gb", 10, 14],
      ["explosion-mine-blast", "Landmine Plume", "fire", 14, 18],
      ["explosion-missile-impact", "Missile Impact", "fire", 12, 20],
      ["explosion-holy-smite", "Holy Smite Burst", "holy", 12, 16],
      ["explosion-cluster-bomblet", "Cluster Bomblet", "gold", 10, 20],
      ["explosion-reactor-melt", "Reactor Core Blast", "cyber", 16, 18],
      ["explosion-super-detonate", "Super Detonation", "cosmic", 16, 16]
    ]
  },
  {
    family: "sparks",
    algorithm: "directional-sparks",
    defaultPalette: "gold",
    variants: [
      ["spark-weld-shower", "Weld Shower", "gold", 10, 20],
      ["spark-ricochet-left", "Ricochet Left", "gold", 8, 22],
      ["spark-ricochet-right", "Ricochet Right", "gold", 8, 22],
      ["spark-metal-clash", "Steel Clash Sparks", "gold", 10, 24],
      ["spark-electric-snap", "Electric Snap", "cyber", 10, 24],
      ["spark-short-circuit", "Short Circuit Arc", "cyber", 12, 20],
      ["spark-anvil-strike", "Anvil Hammer Sparks", "fire", 10, 18],
      ["spark-grinder-spray", "Grinder Spray", "gold", 12, 24],
      ["spark-ember-fountain", "Ember Fountain", "fire", 12, 16],
      ["spark-muzzle-flash", "Muzzle Flash Sparks", "gold", 6, 24],
      ["spark-plasma-spit", "Plasma Spit", "cyber", 10, 22],
      ["spark-arcane-glitter", "Arcane Glitter", "arcane", 12, 16],
      ["spark-frost-shards", "Frost Shard Spray", "ice", 10, 18],
      ["spark-poison-droplets", "Venom Spit Sparks", "toxic", 10, 18],
      ["spark-holy-motes", "Radiant Motes", "holy", 12, 14],
      ["spark-void-flecks", "Void Rift Flecks", "void", 12, 16],
      ["spark-brake-skid", "Rail Brake Sparks", "fire", 10, 22],
      ["spark-fuse-burn", "Burning Fuse", "gold", 10, 18],
      ["spark-tesla-coil", "Tesla Coil Discharge", "ice", 10, 24],
      ["spark-firework-crackle", "Firework Crackle", "pico8", 12, 18],
      ["spark-jet-afterburn", "Afterburner Sparks", "fire", 10, 22],
      ["spark-coin-burst", "Gold Coin Sparkle", "gold", 10, 18]
    ]
  },
  {
    family: "slash",
    algorithm: "arc-slash",
    defaultPalette: "ice",
    variants: [
      ["slash-crescent-arc", "Crescent Blade Arc", "ice", 8, 22],
      ["slash-heavy-cleave", "Heavy Cleave", "fire", 10, 20],
      ["slash-cross-cut", "X-Cross Cut", "ice", 10, 22],
      ["slash-upper-rising", "Rising Fang Slash", "gold", 8, 22],
      ["slash-downward-chop", "Overhead Chop", "fire", 8, 22],
      ["slash-whirlwind-360", "Whirlwind Spin", "ice", 12, 24],
      ["slash-katana-flash", "Katana Iai Flash", "holy", 8, 24],
      ["slash-claw-triple", "Triple Claw Rend", "blood", 8, 22],
      ["slash-arcane-wave", "Arcane Blade Wave", "arcane", 10, 20],
      ["slash-cyber-mono", "Monowire Swipe", "cyber", 8, 24],
      ["slash-void-rend", "Void Dimension Rend", "void", 10, 20],
      ["slash-flame-whip", "Flame Whip Arc", "fire", 10, 20],
      ["slash-frost-edge", "Frostbite Sweep", "ice", 10, 18],
      ["slash-venom-curve", "Venom Scythe Curve", "toxic", 10, 20],
      ["slash-holy-crescent", "Sacred Crescent", "holy", 10, 20],
      ["slash-rapier-thrust", "Rapier Piercing Streak", "gold", 8, 24],
      ["slash-dagger-flurry", "Dagger Flurry", "ice", 10, 24],
      ["slash-hammer-arc", "Warhammer Smash Arc", "gold", 10, 18],
      ["slash-shadow-strike", "Shadow Cut", "void", 8, 22],
      ["slash-laser-saber", "Laser Saber Swing", "cyber", 8, 24],
      ["slash-water-blade", "Tidal Blade Arc", "water", 10, 20],
      ["slash-cosmic-rift", "Starlight Cleave", "cosmic", 10, 20]
    ]
  },
  {
    family: "magic",
    algorithm: "vortex-rune",
    defaultPalette: "arcane",
    variants: [
      ["magic-arcane-circle", "Arcane Summon Circle", "arcane", 14, 14],
      ["magic-mana-vortex", "Mana Vortex", "arcane", 14, 16],
      ["magic-heal-bloom", "Healing Light Bloom", "holy", 12, 14],
      ["magic-shield-ward", "Protective Ward Ring", "ice", 12, 14],
      ["magic-teleport-spiral", "Teleport Spiral", "cyber", 14, 18],
      ["magic-curse-sigil", "Curse Sigil", "void", 14, 14],
      ["magic-fire-pillar", "Pyre Sigil Pillar", "fire", 14, 16],
      ["magic-frost-nova-rune", "Frost Nova Rune", "ice", 12, 16],
      ["magic-poison-hex", "Venom Hex Ring", "toxic", 12, 14],
      ["magic-holy-halo", "Radiant Halo", "holy", 12, 14],
      ["magic-soul-orb", "Soul Wisp Orb", "arcane", 12, 16],
      ["magic-time-clock", "Chrono Dial", "gold", 14, 14],
      ["magic-gravity-well", "Gravity Well", "void", 14, 16],
      ["magic-buff-aura", "Power Buff Aura", "gold", 12, 16],
      ["magic-debuff-drain", "Hex Drain Swirl", "blood", 12, 16],
      ["magic-portal-gate", "Portal Rift Gate", "cosmic", 16, 16],
      ["magic-lightning-glyph", "Storm Glyph", "cyber", 12, 20],
      ["magic-nature-bloom", "Verdant Bloom", "toxic", 12, 14],
      ["magic-blood-ritual", "Crimson Ritual", "blood", 14, 14],
      ["magic-enchant-spark", "Enchantment Pulse", "arcane", 12, 16],
      ["magic-barrier-hex", "Hexagonal Ward", "cyber", 12, 16],
      ["magic-meteor-target", "Meteor Reticle", "fire", 12, 16],
      ["magic-spirit-flame", "Spirit Flame Ring", "ice", 12, 16],
      ["magic-astral-bind", "Astral Star Bind", "cosmic", 14, 16]
    ]
  },
  {
    family: "smoke",
    algorithm: "rising-plume",
    defaultPalette: "smoke",
    variants: [
      ["smoke-puff-small", "Small Dust Puff", "smoke", 10, 14],
      ["smoke-puff-large", "Large Billow Puff", "smoke", 14, 12],
      ["smoke-campfire-wisp", "Campfire Wisp", "smoke", 12, 12],
      ["smoke-chimney-stack", "Chimney Plume", "smoke", 14, 12],
      ["smoke-footstep-dust", "Footstep Dust", "smoke", 8, 16],
      ["smoke-dash-cloud", "Dash Cloud Burst", "smoke", 10, 18],
      ["smoke-landing-ring", "Landing Dust Ring", "smoke", 10, 16],
      ["smoke-toxic-fumes", "Toxic Miasma", "toxic", 14, 12],
      ["smoke-steam-vent", "Pressurized Steam Vent", "ice", 12, 16],
      ["smoke-engine-exhaust", "Exhaust Chug", "smoke", 10, 16],
      ["smoke-ninja-poof", "Ninja Vanish Poof", "smoke", 10, 20],
      ["smoke-incense-curl", "Incense Ribbon", "arcane", 14, 10],
      ["smoke-burning-oil", "Black Oil Plume", "void", 14, 12],
      ["smoke-volcano-ash", "Volcanic Ash Puff", "fire", 14, 12],
      ["smoke-tire-burnout", "Tire Burnout Cloud", "smoke", 12, 16],
      ["smoke-gunpowder-trail", "Gunpowder Haze", "smoke", 10, 16],
      ["smoke-cauldron-mist", "Cauldron Mist", "toxic", 14, 12],
      ["smoke-dry-ice", "Dry Ice Fog", "ice", 14, 10],
      ["smoke-crimson-mist", "Crimson Haze", "blood", 12, 12],
      ["smoke-gold-sand", "Desert Sand Gust", "gold", 12, 16],
      ["smoke-retro-cloud", "Retro Pixel Puff", "retro-gb", 10, 12],
      ["smoke-rocket-plume", "Rocket Launch Plume", "fire", 14, 18]
    ]
  },
  {
    family: "water",
    algorithm: "splash-crown",
    defaultPalette: "water",
    variants: [
      ["water-splash-crown", "Splash Crown", "water", 12, 18],
      ["water-droplet-ripple", "Droplet Ripple", "water", 10, 14],
      ["water-cannonball-plunge", "Heavy Plunge Splash", "water", 14, 16],
      ["water-surf-foam", "Surf Foam Crest", "water", 12, 14],
      ["water-bubble-pop", "Bubble Pop", "ice", 8, 18],
      ["water-bubble-stream", "Rising Bubble Stream", "water", 12, 14],
      ["water-waterfall-mist", "Waterfall Spray", "water", 12, 16],
      ["water-geyser-jet", "Geyser Eruption", "water", 14, 18],
      ["water-puddle-step", "Puddle Footstep", "water", 8, 18],
      ["water-wave-curl", "Pixel Wave Curl", "water", 12, 16],
      ["water-slime-splat", "Slime Splat", "toxic", 10, 16],
      ["water-lava-bloop", "Magma Bubble Bloop", "fire", 12, 14],
      ["water-ink-splash", "Ink Blot Splash", "void", 10, 18],
      ["water-blood-splatter", "Crimson Splatter", "blood", 10, 20],
      ["water-potion-spill", "Potion Spill", "arcane", 10, 16],
      ["water-rain-splash", "Raindrop Ring", "ice", 8, 18],
      ["water-fountain-arc", "Fountain Spray", "water", 12, 16],
      ["water-boat-wake", "Boat Wake Foam", "water", 12, 14],
      ["water-ice-melt", "Melt Drip", "ice", 10, 12],
      ["water-toxic-splash", "Acid Splash Crown", "toxic", 12, 18],
      ["water-oil-splatter", "Oil Slick Burst", "smoke", 10, 16],
      ["water-tidal-burst", "Tidal Surge Burst", "water", 14, 18]
    ]
  },
  {
    family: "hit",
    algorithm: "impact-star",
    defaultPalette: "gold",
    variants: [
      ["hit-impact-star", "Impact Star Flash", "gold", 8, 24],
      ["hit-critical-burst", "Critical Strike Star", "fire", 10, 24],
      ["hit-block-parry", "Shield Parry Flash", "ice", 8, 24],
      ["hit-punch-smack", "Brawler Smack", "gold", 8, 22],
      ["hit-bullet-chip", "Bullet Ricochet Chip", "gold", 8, 24],
      ["hit-laser-scorch", "Laser Scorch Flash", "cyber", 8, 24],
      ["hit-magic-spark", "Spell Impact Flash", "arcane", 10, 22],
      ["hit-frost-crack", "Frost Impact Crack", "ice", 10, 20],
      ["hit-poison-pop", "Venom Hit Pop", "toxic", 8, 20],
      ["hit-holy-burst", "Radiant Hit Burst", "holy", 10, 22],
      ["hit-void-crush", "Void Crush Flash", "void", 10, 22],
      ["hit-blood-flash", "Crimson Impact", "blood", 8, 22],
      ["hit-comic-pow", "Comic Pow Starburst", "pico8", 8, 20],
      ["hit-armor-clang", "Armor Clang Ring", "smoke", 8, 22],
      ["hit-headshot-ping", "Headshot Ping Star", "fire", 8, 24],
      ["hit-counter-glint", "Counter Glint Cross", "holy", 8, 24],
      ["hit-stomp-shock", "Ground Stomp Impact", "gold", 10, 20],
      ["hit-electric-zap", "Shock Zap Hit", "cyber", 8, 24],
      ["hit-wood-splinter", "Wood Hit Burst", "gold", 8, 20],
      ["hit-glass-shatter", "Glass Shatter Flash", "ice", 10, 22],
      ["hit-retro-bonk", "Retro Pixel Bonk", "retro-gb", 8, 18],
      ["hit-combo-finisher", "Combo Finisher Flare", "cosmic", 12, 24]
    ]
  },
  {
    family: "ui",
    algorithm: "badge-pulse",
    defaultPalette: "gold",
    variants: [
      ["ui-level-up-star", "Level Up Starburst", "gold", 12, 16],
      ["ui-coin-pickup", "Coin Pickup Glint", "gold", 10, 18],
      ["ui-gem-sparkle", "Gem Pickup Sparkle", "cyber", 10, 18],
      ["ui-heart-pulse", "Heart Restore Pulse", "blood", 10, 14],
      ["ui-button-click", "Button Click Ripple", "ice", 8, 22],
      ["ui-quest-ping", "Quest Beacon Ping", "gold", 12, 14],
      ["ui-alert-exclamation", "Alert Flash Ring", "fire", 10, 18],
      ["ui-check-confirm", "Confirm Check Flash", "toxic", 10, 18],
      ["ui-lock-unlock", "Unlock Shimmer", "holy", 12, 16],
      ["ui-loot-beam", "Rare Loot Shimmer", "arcane", 12, 14],
      ["ui-xp-orb-flash", "XP Orb Absorption", "toxic", 10, 18],
      ["ui-combo-ring", "Combo Meter Ring", "pico8", 10, 20],
      ["ui-target-lock", "Target Lock Reticle", "cyber", 10, 18],
      ["ui-waypoint-pulse", "Waypoint Pulse", "ice", 12, 14],
      ["ui-trophy-shine", "Trophy Shine Glint", "gold", 12, 16],
      ["ui-card-flip-glow", "Card Reveal Glow", "holy", 12, 18],
      ["ui-cooldown-ready", "Cooldown Ready Ping", "cyber", 10, 20],
      ["ui-save-spinner", "Save Disk Pulse", "retro-gb", 12, 12],
      ["ui-cursor-tap", "Cursor Tap Ring", "holy", 8, 22],
      ["ui-shield-recharge", "Shield Full Ping", "ice", 10, 18],
      ["ui-boss-warning", "Boss Warning Pulse", "blood", 12, 16],
      ["ui-victory-confetti", "Victory Burst", "pico8", 14, 18]
    ]
  },
  {
    family: "weather",
    algorithm: "weather-streak",
    defaultPalette: "ice",
    variants: [
      ["weather-rain-streak", "Rain Streak Sheet", "water", 10, 20],
      ["weather-heavy-downpour", "Heavy Downpour", "water", 10, 24],
      ["weather-snow-flurry", "Snow Flurry", "ice", 14, 10],
      ["weather-blizzard-gust", "Blizzard Gust", "ice", 12, 18],
      ["weather-wind-ribbon", "Wind Gust Ribbon", "smoke", 12, 16],
      ["weather-sandstorm-whirl", "Sandstorm Gust", "gold", 12, 18],
      ["weather-lightning-bolt", "Cloud-to-Ground Bolt", "cyber", 8, 24],
      ["weather-fork-lightning", "Forked Lightning", "ice", 10, 24],
      ["weather-sakura-petals", "Sakura Petal Drift", "pico8", 14, 12],
      ["weather-autumn-leaves", "Autumn Leaf Gust", "fire", 14, 12],
      ["weather-ash-fall", "Falling Volcanic Ash", "smoke", 14, 10],
      ["weather-firefly-drift", "Firefly Meadow Drift", "gold", 14, 10],
      ["weather-pollen-motes", "Sunbeam Pollen", "holy", 14, 10],
      ["weather-acid-rain", "Acid Rain Streaks", "toxic", 10, 22],
      ["weather-hail-pellet", "Hailstone Pelts", "ice", 10, 22],
      ["weather-fog-bank", "Rolling Mist Layer", "smoke", 16, 8],
      ["weather-heat-shimmer", "Desert Heat Shimmer", "fire", 12, 14],
      ["weather-aurora-curtain", "Aurora Borealis Wave", "cyber", 16, 10],
      ["weather-dust-devil", "Mini Dust Devil", "gold", 14, 16],
      ["weather-storm-sparks", "Static Storm Sparks", "arcane", 10, 20],
      ["weather-blood-rain", "Crimson Storm Rain", "blood", 10, 22],
      ["weather-meteor-shower", "Night Meteor Streaks", "cosmic", 12, 18]
    ]
  },
  {
    family: "cyber",
    algorithm: "cyber-glitch",
    defaultPalette: "cyber",
    variants: [
      ["cyber-glitch-burst", "RGB Glitch Burst", "cyber", 10, 22],
      ["cyber-data-stream", "Matrix Data Stream", "toxic", 12, 16],
      ["cyber-holo-flicker", "Hologram Flicker", "cyber", 12, 18],
      ["cyber-firewall-hex", "Firewall Hex Pulse", "cyber", 12, 16],
      ["cyber-scan-sweep", "Biometric Scan Sweep", "cyber", 12, 18],
      ["cyber-pixel-corrupt", "Corrupted Bit Block", "pico8", 10, 20],
      ["cyber-virus-inject", "Malware Injection", "blood", 12, 20],
      ["cyber-neon-arc", "Neon Conduit Arc", "cyber", 10, 22],
      ["cyber-hack-ring", "Breach Ring Decode", "toxic", 12, 16],
      ["cyber-crt-static", "CRT Static Burst", "smoke", 10, 24],
      ["cyber-vhs-tear", "VHS Tracking Tear", "cyber", 10, 20],
      ["cyber-laser-grid", "Laser Grid Flash", "blood", 10, 18],
      ["cyber-emp-static", "EMP Static Interference", "ice", 12, 22],
      ["cyber-packet-burst", "Data Packet Burst", "cyber", 10, 20],
      ["cyber-synth-wave", "Synthwave Equalizer", "arcane", 12, 16],
      ["cyber-drone-ping", "Drone Radar Ping", "toxic", 12, 16],
      ["cyber-circuit-trace", "PCB Circuit Trace", "gold", 12, 16],
      ["cyber-reboot-flash", "System Reboot Flash", "holy", 10, 20],
      ["cyber-teleport-defrag", "Defrag Dissolve", "cyber", 12, 18],
      ["cyber-wireframe-pulse", "Wireframe Pulse Grid", "cyber", 12, 16],
      ["cyber-bitcrush-wave", "Bitcrush Shock Ring", "pico8", 10, 22]
    ]
  },
  {
    family: "cosmic",
    algorithm: "cosmic-nova",
    defaultPalette: "cosmic",
    variants: [
      ["cosmic-supernova", "Supernova Core", "cosmic", 16, 16],
      ["cosmic-star-twinkle", "Star Twinkle Cross", "holy", 12, 12],
      ["cosmic-nebula-wisp", "Nebula Gas Wisp", "cosmic", 16, 10],
      ["cosmic-blackhole-ring", "Event Horizon Ring", "void", 16, 14],
      ["cosmic-quasar-jet", "Quasar Polar Jet", "cyber", 14, 18],
      ["cosmic-comet-tail", "Comet Tail Streak", "ice", 12, 18],
      ["cosmic-warp-jump", "Hyperspace Warp Flash", "cyber", 12, 22],
      ["cosmic-pulsar-beat", "Pulsar Beacon Pulse", "cosmic", 12, 16],
      ["cosmic-solar-corona", "Solar Corona Flare", "gold", 14, 14],
      ["cosmic-asteroid-burst", "Asteroid Shatter", "smoke", 12, 18],
      ["cosmic-wormhole-swirl", "Wormhole Swirl", "arcane", 16, 16],
      ["cosmic-eclipse-halo", "Eclipse Corona Ring", "gold", 14, 12],
      ["cosmic-stardust-bloom", "Stardust Bloom", "cosmic", 14, 14],
      ["cosmic-ion-thruster", "Ion Thruster Plume", "ice", 12, 20],
      ["cosmic-photon-torpedo", "Photon Torpedo Core", "fire", 12, 20],
      ["cosmic-dark-matter", "Dark Matter Ripple", "void", 14, 14],
      ["cosmic-constellation", "Constellation Spark", "holy", 12, 12],
      ["cosmic-planet-ring", "Planetary Ring Glint", "gold", 14, 12],
      ["cosmic-nova-shock", "Nova Shock Front", "cosmic", 14, 18],
      ["cosmic-gravity-lens", "Gravitational Lens", "ice", 14, 14],
      ["cosmic-big-bang", "Genesis Flare", "holy", 16, 18]
    ]
  }
];

function hashU32(n: number): number {
  let x = (Math.imul(n >>> 0, 747796405) + 2891336453) >>> 0;
  x = Math.imul(((x >>> ((x >>> 28) + 4)) ^ x) >>> 0, 277803737) >>> 0;
  return ((x >>> 22) ^ x) >>> 0;
}

function hashFloat01(seed: number): number {
  return hashU32(seed) * (1 / 4294967296);
}

function buildPresetCatalog(): readonly PixelVfxPresetDescriptor[] {
  const list: PixelVfxPresetDescriptor[] = [];
  let serial = 1;
  for (const spec of FAMILY_SPECS) {
    for (let i = 0; i < spec.variants.length; i++) {
      const [id, name, palOverride, framesOverride, fpsOverride] = spec.variants[i]!;
      const seed = hashU32(serial * 0x9e3779b9 ^ (i + 17));
      const r0 = hashFloat01(seed + 1);
      const r1 = hashFloat01(seed + 2);
      const r2 = hashFloat01(seed + 3);
      list.push(
        Object.freeze({
          id,
          name,
          family: spec.family,
          algorithm: spec.algorithm,
          defaultPalette: palOverride ?? spec.defaultPalette,
          frames: framesOverride ?? 12,
          fps: fpsOverride ?? 16,
          size: 32,
          seed,
          params: Object.freeze({
            density: 0.45 + r0 * 0.5,
            speed: 0.75 + r1 * 0.65,
            spread: 0.35 + r2 * 0.55,
            symmetry: 3 + (seed % 6),
            coreRatio: 0.18 + hashFloat01(seed + 4) * 0.32,
            pixelOutline: spec.family !== "weather" && spec.family !== "smoke",
            loop: spec.family === "magic" || spec.family === "weather" || spec.family === "cyber" || spec.family === "cosmic",
            angleDeg: Math.round(hashFloat01(seed + 5) * 360)
          })
        })
      );
      serial += 1;
    }
  }
  return Object.freeze(list);
}

/** Complete catalog of all **244** zero-asset procedural pixel VFX presets. */
export const PIXEL_VFX_PRESETS: readonly PixelVfxPresetDescriptor[] = buildPresetCatalog();

/** Exact count of procedural pixel VFX presets (`244`). */
export const PIXEL_VFX_PRESET_COUNT = PIXEL_VFX_PRESETS.length;

/** Fast O(1) lookup table from preset ID to descriptor. */
export const PIXEL_VFX_PRESET_MAP: ReadonlyMap<string, PixelVfxPresetDescriptor> = new Map(
  PIXEL_VFX_PRESETS.map((p) => [p.id, p])
);

export type AuraPixelVfxPreset = string;

export function getPixelVfxPreset(presetOrId: string | PixelVfxPresetDescriptor): PixelVfxPresetDescriptor {
  if (typeof presetOrId === "string") {
    const found = PIXEL_VFX_PRESET_MAP.get(presetOrId);
    if (!found) {
      throw new RangeError(`PixelVfxCatalog: unknown pixel VFX preset "${presetOrId}".`);
    }
    return found;
  }
  if (!presetOrId || typeof presetOrId.id !== "string" || !PIXEL_VFX_PRESET_MAP.has(presetOrId.id)) {
    throw new RangeError("PixelVfxCatalog: invalid pixel VFX preset descriptor.");
  }
  return presetOrId;
}

export function listPixelVfxPresetsByFamily(family: PixelVfxFamily): readonly PixelVfxPresetDescriptor[] {
  if (!PIXEL_VFX_FAMILIES.includes(family)) {
    throw new RangeError(`PixelVfxCatalog: unknown family "${String(family)}".`);
  }
  return PIXEL_VFX_PRESETS.filter((p) => p.family === family);
}

/* ========================================================================= */
/* Deterministic CPU / Canvas RGBA Pixel-Sprite Generator                    */
/* ========================================================================= */

const BAYER_4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5
];

function bayerThreshold(x: number, y: number): number {
  return (BAYER_4[((y & 3) << 2) | (x & 3)]! + 0.5) / 16;
}

function noise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const n00 = hashFloat01(seed ^ Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263));
  const n10 = hashFloat01(seed ^ Math.imul(ix + 1, 374761393) ^ Math.imul(iy, 668265263));
  const n01 = hashFloat01(seed ^ Math.imul(ix, 374761393) ^ Math.imul(iy + 1, 668265263));
  const n11 = hashFloat01(seed ^ Math.imul(ix + 1, 374761393) ^ Math.imul(iy + 1, 668265263));
  const a = n00 + (n10 - n00) * ux;
  const b = n01 + (n11 - n01) * ux;
  return a + (b - a) * uy;
}

function evaluatePixelIntensity(
  preset: PixelVfxPresetDescriptor,
  nx: number,
  ny: number,
  t: number,
  seed: number
): number {
  const { density, spread, symmetry, coreRatio, angleDeg } = preset.params;
  const r = Math.hypot(nx, ny);
  const theta = Math.atan2(ny, nx);
  const rotRad = (angleDeg * Math.PI) / 180;
  const cR = Math.cos(rotRad);
  const sR = Math.sin(rotRad);
  const rx = nx * cR - ny * sR;
  const ry = nx * sR + ny * cR;

  // Life envelope keeps every frame alive while evolving strongly from frame 0 to N-1
  const env = preset.params.loop
    ? 0.72 + 0.28 * Math.sin(t * Math.PI * 2)
    : Math.sin(Math.min(1, Math.max(0.08, t * 0.88 + 0.08)) * Math.PI);

  switch (preset.algorithm) {
    case "radial-blast": {
      const expand = 0.22 + t * 0.72;
      const n = noise2D(nx * 4.5 + t * 2.1, ny * 4.5 - t * 1.4, seed);
      const radius = expand * (0.72 + n * 0.45 * spread);
      const shell = Math.max(0, 1 - r / Math.max(radius, 0.08));
      const hollow = t > 0.35 ? Math.max(0, 1 - Math.abs(r - expand * 0.62) / (0.28 + coreRatio * 0.25)) : shell;
      return Math.min(1, Math.max(shell * (1 - t * 0.55), hollow * 0.92) * (0.55 + env * 0.65));
    }
    case "directional-sparks": {
      let best = 0;
      const rayCount = 6 + Math.round(density * 10);
      for (let k = 0; k < rayCount; k++) {
        const a = (k / rayCount) * Math.PI * 2 + hashFloat01(seed + k * 7) * 0.8;
        const speed = 0.35 + hashFloat01(seed + k * 13) * 0.62;
        const dist = (0.12 + t * speed * 0.88) % 0.95;
        const px = Math.cos(a) * dist;
        const py = Math.sin(a) * dist + t * t * 0.28;
        const d = Math.hypot(nx - px, ny - py);
        const streak = Math.max(0, 1 - d / (0.11 + coreRatio * 0.08));
        if (streak > best) best = streak;
      }
      const core = Math.max(0, 1 - r / (0.28 * (1 - t * 0.65) + 0.08));
      return Math.min(1, Math.max(best, core * 0.85) * (0.5 + env * 0.6));
    }
    case "arc-slash": {
      const arcRadius = 0.54 + spread * 0.18;
      const band = Math.max(0, 1 - Math.abs(r - arcRadius) / (0.16 + coreRatio * 0.16));
      const sweepCenter = -Math.PI * 0.75 + t * Math.PI * 1.5;
      let dAng = theta - sweepCenter;
      while (dAng > Math.PI) dAng -= Math.PI * 2;
      while (dAng < -Math.PI) dAng += Math.PI * 2;
      const angular = Math.max(0, 1 - Math.abs(dAng) / (0.65 + spread * 0.75));
      const headBoost = Math.exp(-Math.pow((dAng - 0.15) / 0.28, 2));
      return Math.min(1, band * (angular * 0.85 + headBoost * 0.5) * (0.55 + env * 0.55));
    }
    case "vortex-rune": {
      const ring = Math.max(0, 1 - Math.abs(r - (0.52 + 0.12 * Math.sin(t * Math.PI * 2))) / 0.14);
      const spiral = 0.5 + 0.5 * Math.sin(theta * symmetry + r * 9.0 - t * Math.PI * 4);
      const star = Math.max(0, 1 - r / 0.82) * (0.5 + 0.5 * Math.cos(theta * symmetry - t * Math.PI * 2));
      const core = Math.max(0, 1 - r / (0.24 + coreRatio * 0.18));
      return Math.min(1, Math.max(ring * (0.5 + 0.5 * spiral), star * 0.72, core * 0.9) * env);
    }
    case "rising-plume": {
      const riseY = ny + (t - 0.45) * 0.75;
      const wobbleX = nx + Math.sin(ny * 4.5 + t * 5.0) * 0.14 * spread;
      const n = noise2D(wobbleX * 3.6, riseY * 3.6 + t * 2.5, seed);
      const d = Math.hypot(wobbleX * 1.15, riseY * 0.92);
      const puff = Math.max(0, 1 - d / (0.48 + n * 0.36 + t * 0.18));
      return Math.min(1, puff * (0.48 + env * 0.6));
    }
    case "splash-crown": {
      const crownR = 0.22 + t * 0.58;
      const spikes = 0.5 + 0.5 * Math.sin(theta * (symmetry + 2) + seed * 0.01);
      const ringDist = Math.abs(r - crownR * (0.8 + 0.25 * spikes));
      const crown = Math.max(0, 1 - ringDist / (0.14 + coreRatio * 0.1));
      const centerPlume = Math.max(0, 1 - Math.hypot(nx * 1.6, ny + 0.18 - Math.sin(t * Math.PI) * 0.35) / 0.36);
      return Math.min(1, Math.max(crown, centerPlume * 0.9) * (0.55 + env * 0.55));
    }
    case "impact-star": {
      const rays = Math.pow(Math.abs(Math.cos((theta + rotRad) * symmetry * 0.5)), 3.0);
      const starRadius = (0.28 + t * 0.52) * (0.45 + 0.65 * rays);
      const flash = Math.max(0, 1 - r / Math.max(starRadius, 0.1));
      const shock = Math.max(0, 1 - Math.abs(r - (0.18 + t * 0.66)) / 0.12);
      return Math.min(1, Math.max(flash, shock * 0.8) * (0.55 + env * 0.55));
    }
    case "badge-pulse": {
      const pulseR = 0.34 + 0.36 * t;
      const diamond = Math.abs(rx) + Math.abs(ry);
      const inner = Math.max(0, 1 - diamond / (0.38 + coreRatio * 0.25));
      const halo = Math.max(0, 1 - Math.abs(r - pulseR) / 0.14);
      const cross = Math.max(
        Math.max(0, 1 - Math.abs(nx) / 0.09) * Math.max(0, 1 - Math.abs(ny) / 0.78),
        Math.max(0, 1 - Math.abs(ny) / 0.09) * Math.max(0, 1 - Math.abs(nx) / 0.78)
      );
      return Math.min(1, Math.max(inner * 0.95, halo * 0.85, cross * 0.75) * (0.55 + env * 0.55));
    }
    case "weather-streak": {
      const slantX = nx * 0.85 + ny * 0.32;
      const scrollY = ny - t * 1.8;
      const lane = Math.abs(((slantX * (4 + symmetry) + 10) % 1) - 0.5);
      const seg = noise2D(slantX * 4.0, scrollY * 3.5, seed);
      const streak = Math.max(0, 1 - lane / 0.24) * (seg > 0.32 ? 1 : 0.35);
      const mask = Math.max(0, 1 - r * 0.75);
      return Math.min(1, streak * mask * (0.65 + 0.35 * density));
    }
    case "cyber-glitch": {
      const row = Math.floor((ny + 1) * 8);
      const jitter = (hashFloat01(seed ^ row ^ Math.floor(t * 16)) - 0.5) * 0.45;
      const gx = nx + jitter;
      const block = noise2D(Math.floor(gx * 6), Math.floor(ny * 6) + Math.floor(t * 8), seed);
      const scan = 0.55 + 0.45 * Math.sin(ny * 28.0 + t * 18.0);
      const ring = Math.max(0, 1 - Math.abs(Math.max(Math.abs(gx), Math.abs(ny)) - (0.35 + t * 0.45)) / 0.16);
      return Math.min(1, Math.max(ring, (block > 0.48 ? block : 0) * Math.max(0, 1 - r * 0.9)) * scan);
    }
    case "cosmic-nova": {
      const swirl = 0.5 + 0.5 * Math.sin(theta * symmetry - r * 8.0 + t * Math.PI * 2);
      const nebula = noise2D(rx * 3.5 + t, ry * 3.5 - t, seed);
      const core = Math.exp(-r * r * (5.5 - coreRatio * 4.0));
      const flare = Math.max(0, 1 - r / 0.92) * (0.45 * swirl + 0.55 * nebula);
      return Math.min(1, Math.max(core, flare * 0.88) * (0.65 + 0.35 * env));
    }
  }
}

/**
 * Deterministically renders one crisp RGBA pixel-art sprite frame for any of the 244 presets.
 */
export function renderPixelVfxFrame(
  presetOrId: string | PixelVfxPresetDescriptor,
  frameIndex: number,
  options: PixelVfxRenderOptions = {}
): PixelVfxRenderedFrame {
  const preset = getPixelVfxPreset(presetOrId);
  if (!Number.isInteger(frameIndex) || frameIndex < 0) {
    throw new RangeError(`renderPixelVfxFrame: frameIndex must be a non-negative integer, got ${frameIndex}.`);
  }
  const totalFrames = options.totalFrames ?? preset.frames;
  if (!Number.isInteger(totalFrames) || totalFrames < 1 || totalFrames > 64) {
    throw new RangeError(`renderPixelVfxFrame: totalFrames must be an integer in [1, 64], got ${totalFrames}.`);
  }
  const baseSize = options.size ?? preset.size;
  if (!Number.isInteger(baseSize) || baseSize < 8 || baseSize > 256) {
    throw new RangeError(`renderPixelVfxFrame: size must be an integer in [8, 256], got ${baseSize}.`);
  }
  const scale = options.scale ?? 1;
  if (!Number.isInteger(scale) || scale < 1 || scale > 8) {
    throw new RangeError(`renderPixelVfxFrame: scale must be an integer in [1, 8], got ${scale}.`);
  }

  const paletteId = (options.palette ?? preset.defaultPalette) as PixelVfxPaletteId;
  const paletteStops = PIXEL_VFX_PALETTES[paletteId];
  if (!paletteStops) {
    throw new RangeError(`renderPixelVfxFrame: unknown palette "${String(paletteId)}".`);
  }

  const seed = options.seed !== undefined ? (options.seed >>> 0) : preset.seed;
  const outline = options.outline ?? preset.params.pixelOutline;
  const wrappedFrame = frameIndex % totalFrames;
  const t = totalFrames > 1 ? wrappedFrame / (totalFrames - 1) : 0.5;

  // Rasterize into base grid index map (-1 = transparent, 0..4 = palette stop)
  const indexGrid = new Int8Array(baseSize * baseSize);
  indexGrid.fill(-1);
  const invHalf = 2 / baseSize;

  for (let py = 0; py < baseSize; py++) {
    const ny = (py + 0.5) * invHalf - 1;
    for (let px = 0; px < baseSize; px++) {
      const nx = (px + 0.5) * invHalf - 1;
      const intensity = evaluatePixelIntensity(preset, nx, ny, t, seed);
      const threshold = 0.16 + (bayerThreshold(px, py) - 0.5) * 0.12;
      if (intensity > threshold) {
        const normalized = Math.min(1, Math.max(0, (intensity - 0.14) / 0.86));
        const dithered = normalized + (bayerThreshold(px, py) - 0.5) * 0.18;
        const stopIdx = Math.min(paletteStops.length - 1, Math.max(1, Math.round(dithered * (paletteStops.length - 1))));
        indexGrid[py * baseSize + px] = stopIdx;
      }
    }
  }

  // Optional crisp 1-pixel pixel-art outline using stop 0 around filled pixels
  if (outline) {
    const outlineMask = new Uint8Array(baseSize * baseSize);
    for (let py = 0; py < baseSize; py++) {
      for (let px = 0; px < baseSize; px++) {
        const idx = py * baseSize + px;
        if (indexGrid[idx]! >= 0) continue;
        const hasNeighbor =
          (px > 0 && indexGrid[idx - 1]! >= 1) ||
          (px + 1 < baseSize && indexGrid[idx + 1]! >= 1) ||
          (py > 0 && indexGrid[idx - baseSize]! >= 1) ||
          (py + 1 < baseSize && indexGrid[idx + baseSize]! >= 1);
        if (hasNeighbor) outlineMask[idx] = 1;
      }
    }
    for (let i = 0; i < indexGrid.length; i++) {
      if (outlineMask[i] === 1) indexGrid[i] = 0;
    }
  }

  const width = baseSize * scale;
  const height = baseSize * scale;
  const data = new Uint8ClampedArray(width * height * 4);
  let nonEmptyPixels = 0;

  for (let by = 0; by < baseSize; by++) {
    for (let bx = 0; bx < baseSize; bx++) {
      const stopIdx = indexGrid[by * baseSize + bx]!;
      if (stopIdx < 0) continue;
      const rgba = paletteStops[stopIdx]!;
      for (let sy = 0; sy < scale; sy++) {
        const dy = by * scale + sy;
        for (let sx = 0; sx < scale; sx++) {
          const dx = bx * scale + sx;
          const o = (dy * width + dx) * 4;
          data[o] = rgba[0];
          data[o + 1] = rgba[1];
          data[o + 2] = rgba[2];
          data[o + 3] = rgba[3];
          nonEmptyPixels += 1;
        }
      }
    }
  }

  return {
    presetId: preset.id,
    family: preset.family,
    palette: paletteId,
    width,
    height,
    frameIndex: wrappedFrame,
    totalFrames,
    nonEmptyPixels,
    data
  };
}

/**
 * Renders every frame of a procedural pixel VFX preset and packs them into a single
 * RGBA flipbook sprite sheet with UV rect table for `effects.flipbook`.
 */
export function renderPixelVfxFlipbook(
  presetOrId: string | PixelVfxPresetDescriptor,
  options: PixelVfxRenderOptions & { readonly columns?: number; readonly fps?: number } = {}
): PixelVfxFlipbookSheet {
  const preset = getPixelVfxPreset(presetOrId);
  const frameCount = options.totalFrames ?? preset.frames;
  if (!Number.isInteger(frameCount) || frameCount < 1 || frameCount > 64) {
    throw new RangeError(`renderPixelVfxFlipbook: totalFrames must be an integer in [1, 64], got ${frameCount}.`);
  }
  const fps = options.fps ?? preset.fps;
  if (typeof fps !== "number" || !Number.isFinite(fps) || fps <= 0 || fps > 240) {
    throw new RangeError(`renderPixelVfxFlipbook: fps must be finite in (0, 240], got ${fps}.`);
  }
  const columns = options.columns ?? Math.ceil(Math.sqrt(frameCount));
  if (!Number.isInteger(columns) || columns < 1 || columns > frameCount) {
    throw new RangeError(`renderPixelVfxFlipbook: columns must be an integer in [1, ${frameCount}], got ${columns}.`);
  }
  const rows = Math.ceil(frameCount / columns);
  const first = renderPixelVfxFrame(preset, 0, { ...options, totalFrames: frameCount });
  const fw = first.width;
  const fh = first.height;
  const sheetW = fw * columns;
  const sheetH = fh * rows;
  const data = new Uint8ClampedArray(sheetW * sheetH * 4);
  const uvRects: PixelVfxUvRect[] = [];

  for (let f = 0; f < frameCount; f++) {
    const frame = f === 0 ? first : renderPixelVfxFrame(preset, f, { ...options, totalFrames: frameCount });
    const col = f % columns;
    const row = Math.floor(f / columns);
    const ox = col * fw;
    const oy = row * fh;
    for (let y = 0; y < fh; y++) {
      const srcStart = y * fw * 4;
      const dstStart = ((oy + y) * sheetW + ox) * 4;
      data.set(frame.data.subarray(srcStart, srcStart + fw * 4), dstStart);
    }
    uvRects.push(
      Object.freeze({
        frameIndex: f,
        u0: ox / sheetW,
        v0: oy / sheetH,
        u1: (ox + fw) / sheetW,
        v1: (oy + fh) / sheetH
      })
    );
  }

  return {
    presetId: preset.id,
    family: preset.family,
    palette: first.palette,
    width: sheetW,
    height: sheetH,
    frameWidth: fw,
    frameHeight: fh,
    columns,
    rows,
    frameCount,
    fps,
    uvRects: Object.freeze(uvRects),
    data
  };
}

/* ========================================================================= */
/* Offline `glsl-studies` 41-Study VFX Flipbook Sheet Metadata Baker         */
/* ========================================================================= */

const GLSL_STUDY_TITLES: readonly (readonly [string, string, PixelVfxFamily, string, PixelVfxPaletteId])[] = [
  ["study-01-radial-shockwave", "Radial Shockwave Ring", "explosions", "explosion-shrapnel-ring", "cyber"],
  ["study-02-fireball-fbm", "FBM Fireball Plume", "explosions", "explosion-fireball", "fire"],
  ["study-03-plasma-discharge", "Plasma Arc Discharge", "sparks", "spark-electric-snap", "cyber"],
  ["study-04-crescent-slash", "Swept Crescent Slash", "slash", "slash-crescent-arc", "ice"],
  ["study-05-magic-portal", "Spiral Portal Vortex", "magic", "magic-portal-gate", "cosmic"],
  ["study-06-muzzle-flare", "Anisotropic Muzzle Flash", "sparks", "spark-muzzle-flash", "gold"],
  ["study-07-smoke-dissolve", "Curl Smoke Billow", "smoke", "smoke-puff-large", "smoke"],
  ["study-08-water-crown", "Hydro Splash Crown", "water", "water-splash-crown", "water"],
  ["study-09-impact-cross", "Critical Hit Starburst", "hit", "hit-critical-burst", "fire"],
  ["study-10-rune-summon", "Concentric Rune Summon", "magic", "magic-arcane-circle", "arcane"],
  ["study-11-lightning-fork", "Branching Lightning Fork", "weather", "weather-fork-lightning", "ice"],
  ["study-12-glitch-blocks", "Chromatic Glitch Blocks", "cyber", "cyber-glitch-burst", "cyber"],
  ["study-13-supernova-flare", "Supernova Flare", "cosmic", "cosmic-supernova", "cosmic"],
  ["study-14-acid-splatter", "Caustic Acid Splatter", "water", "water-toxic-splash", "toxic"],
  ["study-15-frost-nova", "Crystalline Frost Nova", "magic", "magic-frost-nova-rune", "ice"],
  ["study-16-void-implode", "Void Gravity Implosion", "explosions", "explosion-void-implosion", "void"],
  ["study-17-emp-wave", "EMP Expanding Wave", "explosions", "explosion-emp-pulse", "cyber"],
  ["study-18-blade-whirl", "360 Blade Whirlwind", "slash", "slash-whirlwind-360", "ice"],
  ["study-19-ember-shower", "Rising Ember Shower", "sparks", "spark-ember-fountain", "fire"],
  ["study-20-holy-halo", "Sacred Radiant Halo", "magic", "magic-holy-halo", "holy"],
  ["study-21-dust-ring", "Landing Dust Ring", "smoke", "smoke-landing-ring", "smoke"],
  ["study-22-rain-ripples", "Concentric Rain Ripples", "water", "water-rain-splash", "water"],
  ["study-23-parry-glint", "Parry Deflection Glint", "hit", "hit-block-parry", "ice"],
  ["study-24-level-up-beam", "Level-Up Beacon Burst", "ui", "ui-level-up-star", "gold"],
  ["study-25-aurora-ribbon", "Aurora Curtain Wave", "weather", "weather-aurora-curtain", "cyber"],
  ["study-26-holo-scanline", "Hologram Scan Sweep", "cyber", "cyber-scan-sweep", "cyber"],
  ["study-27-blackhole-halo", "Accretion Horizon Halo", "cosmic", "cosmic-blackhole-ring", "void"],
  ["study-28-napalm-bloom", "Incendiary Napalm Bloom", "explosions", "explosion-napalm-bloom", "fire"],
  ["study-29-tesla-sparks", "Tesla Arc Sparks", "sparks", "spark-tesla-coil", "ice"],
  ["study-30-shadow-cut", "Shadow Dimension Cut", "slash", "slash-void-rend", "void"],
  ["study-31-heal-motes", "Restoration Bloom Motes", "magic", "magic-heal-bloom", "holy"],
  ["study-32-steam-burst", "Pressurized Steam Burst", "smoke", "smoke-steam-vent", "ice"],
  ["study-33-lava-bubble", "Magma Bloop Burst", "water", "water-lava-bloop", "fire"],
  ["study-34-comic-pow", "Halftone Comic Impact", "hit", "hit-comic-pow", "pico8"],
  ["study-35-target-reticle", "Lock-On Target Reticle", "ui", "ui-target-lock", "cyber"],
  ["study-36-sakura-gust", "Sakura Petal Gust", "weather", "weather-sakura-petals", "pico8"],
  ["study-37-pcb-pulse", "PCB Trace Data Pulse", "cyber", "cyber-circuit-trace", "gold"],
  ["study-38-quasar-beam", "Quasar Polar Flare", "cosmic", "cosmic-quasar-jet", "cyber"],
  ["study-39-cluster-blast", "Cluster Munition Pop", "explosions", "explosion-cluster-bomblet", "gold"],
  ["study-40-katana-flash", "Iaijutsu Katana Flash", "slash", "slash-katana-flash", "holy"],
  ["study-41-warp-flare", "Hyperspace Warp Burst", "cosmic", "cosmic-warp-jump", "cyber"]
];

/** Complete catalog of all 41 offline `glsl-studies` flipbook VFX studies. */
export const GLSL_STUDIES_CATALOG: readonly GlslStudyDescriptor[] = Object.freeze(
  GLSL_STUDY_TITLES.map(([id, title, category, mappedPresetId, defaultPalette], idx) =>
    Object.freeze({
      id,
      index: idx + 1,
      title,
      category,
      mappedPresetId,
      columns: 4,
      rows: 4,
      frameCount: 16,
      fps: 20,
      defaultPalette
    })
  )
);

export const GLSL_STUDIES_COUNT = GLSL_STUDIES_CATALOG.length;

const GLSL_STUDY_MAP: ReadonlyMap<string, GlslStudyDescriptor> = new Map(
  GLSL_STUDIES_CATALOG.map((s) => [s.id, s])
);

/**
 * Offline flipbook sheet metadata + RGBA buffer baker for the 41 `glsl-studies` VFX recipes.
 */
export function bakeGlslStudyFlipbookSheet(
  studyId: string,
  options: PixelVfxRenderOptions & { readonly columns?: number; readonly fps?: number } = {}
): GlslStudyFlipbookSheet {
  const study = GLSL_STUDY_MAP.get(studyId);
  if (!study) {
    throw new RangeError(`bakeGlslStudyFlipbookSheet: unknown glsl-studies id "${String(studyId)}".`);
  }
  const sheet = renderPixelVfxFlipbook(study.mappedPresetId, {
    ...options,
    palette: options.palette ?? study.defaultPalette,
    totalFrames: options.totalFrames ?? study.frameCount,
    columns: options.columns ?? study.columns,
    fps: options.fps ?? study.fps
  });
  return {
    ...sheet,
    studyId: study.id,
    studyTitle: study.title,
    studyIndex: study.index
  };
}
