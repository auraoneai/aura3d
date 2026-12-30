/**
 * Keeps the scenery that streams past the chase camera under the WCAG 2.3.1 flash limit (no more than three opposing
 * brightness changes a second over a quarter of the central view). The gilded kerb fins stand every 6 m, so at running
 * speed 5 to 8 of them a second swept over the pale cloud bank beside the camera; flags, posts and, in a surge, the torii
 * did the same. Far scenery keeps its full contrast; what is about to pass the camera folds away, hazes over or thins out.
 * Pure presentation maths: nothing here reads or writes the simulation.
 */

export const smooth01 = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Metres ahead of the runner between which a kerb fin folds down into the kerb (full size beyond the second). */
export const FIN_FOLD = [8, 22] as const;
/** 0..1 height of the kerb fin `ahead` metres in front of the runner. */
export const finGrowth = (ahead: number): number => smooth01(FIN_FOLD[0], FIN_FOLD[1], ahead);

/** Size of the verge lantern `ahead` metres in front of the runner: near ones shrink so they cover less of the view. */
export const lanternGrowth = (ahead: number): number => 0.45 + 0.55 * smooth01(8, 34, ahead);

/**
 * Size of the prayer flag `ahead` metres in front of the runner. Four hang in every 18 m span, so 7 to 8 a second pass the
 * camera at running speed: they furl to nothing before they get there.
 */
export const flagGrowth = (ahead: number): number => smooth01(10, 30, ahead);

/**
 * Size of a road pickup `ahead` metres in front of the runner and `aside` metres to his side. Spark orbs hang every 5.2 m,
 * so a row in the next lane sweeps past the camera six or seven times a second: those shrink as they come close. A pickup
 * in his own lane, which he is about to take, keeps its size.
 */
export function pickupGrowth(ahead: number, aside: number): number {
  const near = 0.12 + 0.88 * smooth01(4, 14, ahead);
  return 1 + (near - 1) * smooth01(0.9, 1.9, Math.abs(aside));
}

/**
 * Size of a spirit `ahead` metres in front of the runner and `aside` metres to his side. Six of them walk with an ogre herd
 * 2.4 m apart, so the pale shapes pass the camera up to sixteen times a second: they shrink in another lane over the last
 * metres, and every one shrinks once it is behind him. They are a hazard, so they shrink later than the pickups do: one that
 * is about to touch him is still drawn at nearly full size (passer-film.test.ts).
 */
export function spiritGrowth(ahead: number, aside: number): number {
  const beside = 0.12 + 0.88 * smooth01(1, 7, ahead), behind = 0.12 + 0.88 * smooth01(-2.5, -0.5, ahead);
  return (1 + (beside - 1) * smooth01(0.9, 1.9, Math.abs(aside))) * behind;
}

/**
 * Frames narrower than this (width over height) are a phone held upright. The picture is a quarter as wide there, so one thing
 * close to the camera covers most of it: there no glow burst is drawn (world.ts) and an ogre leaves early (`PORTRAIT_OGRE_CUTOFF`).
 */
export const PORTRAIT_ASPECT = 0.85;
/**
 * False for a gate that is not raised: deep inside a barrel roll the road turns the gate across the view, and its dark posts and
 * beam swept over the sky and the pale clouds, in a phone's frame and in a wide one. Decided by the place alone, so no gate comes
 * or goes while in sight.
 */
export const gateStands = (s: number, rolls: readonly { readonly from: number; readonly len: number }[]): boolean =>
  !rolls.some((roll) => s > roll.from + 20 && s < roll.from + roll.len);
/**
 * Portrait: metres behind the runner at which an ogre stops being drawn. It can touch him until 1.7 m plus one step (sim.ts), and
 * keeps its full size until here; any later it covers him and half the road on its way past the camera.
 */
export const PORTRAIT_OGRE_CUTOFF = 2.8;

/**
 * Wide frame: size of an ogre `ahead` metres in front of the runner and `aside` metres to his side. One that passes in another lane
 * filled the middle of the picture for a few frames, and with a barrier and a gate post right behind it the same spot went dark
 * three times in a second. It sinks into the road as it draws level. Up to 1.5 m aside it is always full size: it can touch him
 * up to 1.2 m (sim.ts).
 */
export const ogreGrowth = (ahead: number, aside: number): number =>
  1 - 0.98 * (1 - smooth01(-1.5, 1.5, ahead)) * smooth01(1.5, 2.1, Math.abs(aside));

/** Size of the big stone lantern `ahead` metres in front of the runner: it sinks into the flank before it fills the view's edge. */
export const stoneLanternGrowth = (ahead: number): number => smooth01(3, 18, ahead);

/**
 * 0..1 strength of the torii's shadow bands on the road, from the tangent of the sun's height over the road. A low sun
 * stretches the shadows over 100 m and more, and every bend in the road then sweeps them over the whole view faster than the
 * runner moves; in a barrel roll the sun turns round the road and they whip across it. They show while the sun stands high
 * enough for the bands to lie still. Close to the camera the shader keeps only a third of them (`ROAD_FRAGMENT`).
 */
export function gateShadeAmount(sunTangent: number, s: number, rolls: readonly { readonly from: number; readonly len: number }[]): number {
  let still = smooth01(0.12, 0.2, sunTangent);
  for (const roll of rolls) still *= 1 - smooth01(roll.from - 60, roll.from - 20, s) * (1 - smooth01(roll.from + roll.len + 10, roll.from + roll.len + 50, s));
  return still;
}

/** 0..1 running blur: near paving and near cloud banks lose their fine contrast as soon as the runner is under way. */
export const flowAmount = (speed: number): number => smooth01(6, 20, speed);

/** 0..1 surge blur: paving, clouds and waves lose their fine contrast once they stream by faster than the eye follows. */
export const rushAmount = (speed: number): number => smooth01(60, 120, speed);

/** Most gates (and lantern pairs) that may pass the camera in one second. */
export const GATE_PASSES_PER_SECOND = 2;
const MAX_LEVEL = 5;

/**
 * 0..1 presence of the roadside piece with world index `index` at thinning `level`: level 0 keeps all of them, 1 every
 * second, 2 every fourth. The kept sets are nested, so a piece never comes back while the level rises.
 */
export function keepAmount(index: number, level: number): number {
  if (level <= 0 || index === 0) return 1;
  const twos = 31 - Math.clz32(index & -index);
  return Math.max(0, Math.min(1, 1 + twos - level));
}

/** Eases the thinning level towards what `speed` needs for pieces standing every `spacing` metres. */
export function createThinning(spacing: number): { step(speed: number, dt: number): number; readonly level: number } {
  const limit = spacing * GATE_PASSES_PER_SECOND;
  let target = 0;
  let level = 0;
  return {
    get level() { return level; },
    step(speed, dt) {
      while (target < MAX_LEVEL && speed > limit * 2 ** target) target++;
      while (target > 0 && speed < 0.85 * limit * 2 ** (target - 1)) target--;
      level += (target - level) * (1 - Math.exp(-7 * Math.max(0, dt)));
      if (Math.abs(target - level) < 0.02) level = target;
      return level;
    }
  };
}
