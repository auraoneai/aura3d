// C1 functional probes: scripted interactions that check the requested behaviour actually works in the built page.
// Every probe takes a `page` driver and returns { checks: { name: boolean }, notes: {...} }. The driver is CDP-backed in
// c1/score.mjs and faked in unit tests:
//   page.state()               -> parsed window.__TASK_STATE__ (or null)
//   page.eval(expr)            -> value of a page expression (returnByValue)
//   page.sleep(ms)
//   page.key(code)             -> keyDown + keyUp of a DOM KeyboardEvent.code ("Space", "KeyR", "Digit1", ...)
//   page.clickCanvas(fx, fy)   -> real mouse click at a fraction of the #app canvas box (0..1, 0..1)
//   page.clickText(re)         -> real mouse click on the first visible button/element whose text matches; false if none
//   page.text()                -> document.body.innerText
//   page.frame()               -> { width, height, data } RGBA screenshot
//   page.diff(a, b)            -> mean absolute RGB difference 0..255
// Probes never throw for a missing feature: a missing state or button is a failed check, not a probe error.

const MOVING = 0.2; // mean RGB diff above this between two frames counts as motion (cheatsheet-lib THRESHOLDS.minAnimatedDiff)

async function motion(page, ms = 1000) {
  const a = await page.frame();
  await page.sleep(ms);
  const b = await page.frame();
  return page.diff(a, b);
}

async function waitFor(page, predicate, { timeoutMs = 3000, stepMs = 100 } = {}) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const s = await page.state();
    if (predicate(s)) return s;
    if (Date.now() >= until) return s;
    await page.sleep(stepMs);
  }
}

const num = (v) => typeof v === "number" && Number.isFinite(v);

/** Mean Rec. 601 luma of an RGBA frame, 0..255. */
export function meanLuma(frame) {
  const d = frame.data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  return sum / (d.length / 4);
}

/** Mean (B - R) over an RGBA frame: rises when a large red surface turns blue. */
export function blueMinusRed(frame) {
  const d = frame.data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += d[i + 2] - d[i];
  return sum / (d.length / 4);
}

/** Horizontal centroid (0..1) of the pixels that changed between two frames, or null when almost nothing moved. */
export function movingCentroidX(a, b, { minPixels = 30, threshold = 30 } = {}) {
  if (!a || !b || a.width !== b.width || a.height !== b.height) return null;
  const { width: w, height: h } = a;
  let sum = 0;
  let n = 0;
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const i = (y * w + x) * 4;
      if (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]) > threshold) {
        sum += x;
        n += 1;
      }
    }
  }
  return n >= minPixels ? sum / n / w : null;
}

/**
 * Press Space when the sliding slab is in the middle of its swing, the point above the tower it slides over, read from
 * pixels alone: the slab is what moves between frames. Once its on-screen centre has turned round twice, the range it
 * covered is the swing, and the press comes when it next crosses the middle. No game-specific state is read. Without a
 * swing in `timeoutMs` and `minFrames` (both; a slow renderer gets the frames it needs, up to `maxMs`) it presses anyway.
 */
export async function dropWhenCentred(page, { timeoutMs = 9000, minFrames = 60, maxMs = 90000, minSwing = 0.05, minStep = 0.003 } = {}) {
  const started = Date.now();
  let frames = 0;
  let lo = Infinity;
  let hi = -Infinity;
  let prev = await page.frame();
  let last = null;
  let dir = 0;
  let turns = 0;
  while (Date.now() - started < maxMs && (Date.now() - started < timeoutMs || frames < minFrames)) {
    const cur = await page.frame();
    frames += 1;
    const cx = movingCentroidX(prev, cur);
    prev = cur;
    if (cx === null) continue;
    lo = Math.min(lo, cx);
    hi = Math.max(hi, cx);
    if (last !== null && Math.abs(cx - last) > minStep) {
      const d = Math.sign(cx - last);
      if (dir !== 0 && d !== dir) turns += 1;
      dir = d;
      const mid = (lo + hi) / 2;
      if (turns >= 2 && hi - lo >= minSwing && (last - mid) * (cx - mid) <= 0) {
        await page.key("Space");
        return { centred: true, swing: [lo, hi], at: cx, frames };
      }
    }
    if (last === null || Math.abs(cx - last) > minStep) last = cx;
  }
  await page.key("Space");
  return { centred: false, turns, frames };
}

/**
 * Share (0..1) of the rows and number of sampled pixels that clearly changed between two frames inside `rows`, or null when
 * almost nothing did. The threshold leaves out per-frame dithering, which changes many pixels by a level or two.
 */
export function changedArea(a, b, { rows = [0, 1], minPixels = 30, threshold = 30 } = {}) {
  if (!a || !b || a.width !== b.width || a.height !== b.height) return null;
  const { width: w, height: h } = a;
  let n = 0;
  let top = h;
  let bottom = 0;
  for (let y = 2 * Math.ceil((rows[0] * h) / 2); y < rows[1] * h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const i = (y * w + x) * 4;
      if (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]) > threshold) {
        n += 1;
        top = Math.min(top, y);
        bottom = Math.max(bottom, y + 2);
      }
    }
  }
  return n >= minPixels ? { pixels: n, rows: [top / h, Math.min(1, bottom / h)] } : null;
}

const CANVAS_ONLY = "c1-canvas-only";
/** Hide every page element but the canvas (labels, clocks, pause overlays), so that frames show the drawn scene alone. */
const showOnlyCanvas = (page) => page.eval(`(() => { const e = document.createElement("style"); e.id = "${CANVAS_ONLY}"; e.textContent = "body *{visibility:hidden!important}body canvas{visibility:visible!important}"; document.head.append(e); return true; })()`);
const showAll = (page) => page.eval(`(() => { document.getElementById("${CANVAS_ONLY}")?.remove(); return true; })()`);

/** Rows the sliding slab covers, read from what moves while the game runs. Null when nothing does. */
export async function slabRows(page, { frames = 5, stepMs = 200, margin = 0.02 } = {}) {
  let rows = null;
  let prev = await page.frame();
  for (let i = 1; i < frames; i += 1) {
    await page.sleep(stepMs);
    const cur = await page.frame();
    const area = changedArea(prev, cur);
    if (area) rows = rows ? [Math.min(rows[0], area.rows[0]), Math.max(rows[1], area.rows[1])] : area.rows;
    prev = cur;
  }
  return rows && [Math.max(0, rows[0] - margin), Math.min(1, rows[1] + margin)];
}

/**
 * Whether the slab still moves, `rows` being where it slides. Waits first for the last moving frame to reach the screen,
 * then compares every pair of four frames, taken at uneven steps so a swing cannot repeat between them. A change is watched
 * for once more: motion goes on, a single late redraw does not.
 */
export async function slabMoves(page, rows, { settleMs = 1500, stepsMs = [700, 1100, 900] } = {}) {
  await page.sleep(settleMs);
  const pixels = [];
  for (let watch = 0; watch < 2; watch += 1) {
    const frames = [await page.frame()];
    for (const ms of stepsMs) {
      await page.sleep(ms);
      frames.push(await page.frame());
    }
    let most = 0;
    for (let a = 0; a < frames.length; a += 1) for (let b = a + 1; b < frames.length; b += 1) most = Math.max(most, changedArea(frames[a], frames[b], { rows: rows ?? [0, 1] })?.pixels ?? 0);
    pixels.push(most);
    if (most === 0) break;
  }
  return { moves: pixels.length === 2 && pixels[1] > 0, pixels };
}

function planetsMoved(a, b) {
  const pa = Array.isArray(a?.planets) ? a.planets : [];
  const pb = Array.isArray(b?.planets) ? b.planets : [];
  return pa.some((p) => {
    const q = pb.find((x) => x?.name === p?.name);
    return Boolean(q && [p.x, p.y, p.z, q.x, q.y, q.z].every(num) && Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) > 1e-3);
  });
}

export const PROBES = {
  async spider(page) {
    const diff = await motion(page);
    return { checks: { animatesWithoutInput: diff > MOVING }, notes: { diff } };
  },
  async "spider-followup"(page) {
    const s0 = await page.state();
    const walkDiff = await motion(page, 500);
    await page.key("Space");
    const s1 = await waitFor(page, (s) => s?.walking === false, { timeoutMs: 1000 });
    await page.sleep(200);
    const pausedDiff = await motion(page, 500);
    await page.key("Space");
    const s2 = await waitFor(page, (s) => s?.walking === true, { timeoutMs: 1000 });
    const resumedDiff = await motion(page, 500);
    return {
      checks: {
        startsWalking: s0?.walking === true,
        spacePauses: s1?.walking === false,
        pauseFreezesPose: pausedDiff < Math.max(MOVING, walkDiff * 0.25),
        spaceResumes: s2?.walking === true && resumedDiff > MOVING
      },
      notes: { walkDiff, pausedDiff, resumedDiff }
    };
  },

  async portal(page) {
    const s0 = await page.state();
    await page.sleep(1000);
    const s1 = await page.state();
    const diff = await motion(page);
    return {
      checks: {
        portalActive: s0?.portalActive === true,
        particlesLive: num(s1?.particleCount) && s1.particleCount > 0,
        timeAdvances: num(s0?.time) && num(s1?.time) && s1.time > s0.time,
        animated: diff > MOVING
      },
      notes: { particleCount: s1?.particleCount ?? null, diff }
    };
  },
  async "portal-followup"(page) {
    const closed = await page.clickText(/close portal/i);
    const s1 = await waitFor(page, (s) => s?.portalActive === false && s?.particleCount === 0, { timeoutMs: 1500 });
    const label = await page.text();
    const opened = await page.clickText(/open portal/i);
    const s2 = await waitFor(page, (s) => s?.portalActive === true && s?.particleCount > 0, { timeoutMs: 2500 });
    return {
      checks: {
        closeButton: closed,
        closes: s1?.portalActive === false && s1?.particleCount === 0,
        labelSwitches: /open portal/i.test(label),
        reopens: opened && s2?.portalActive === true && s2?.particleCount > 0
      },
      notes: {}
    };
  },

  async canyon(page) {
    const diff = await motion(page, 1500);
    return { checks: { flythroughMoves: diff > MOVING }, notes: { diff } };
  },
  async "canyon-followup"(page) {
    const pos = (s) => (s ? [s.cameraX, s.cameraY, s.cameraZ] : null);
    const moved = (a, b) => Boolean(a && b && a.every(num) && b.every(num) && Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > 1e-3);
    const s0 = await page.state();
    await page.sleep(700);
    const s1 = await page.state();
    const paused = await page.clickText(/pause flythrough/i);
    const p0 = await waitFor(page, (s) => s?.flying === false, { timeoutMs: 1000 });
    await page.sleep(700);
    const p1 = await page.state();
    const resumed = await page.clickText(/resume flythrough/i);
    const r0 = await waitFor(page, (s) => s?.flying === true, { timeoutMs: 1000 });
    await page.sleep(700);
    const r1 = await page.state();
    return {
      checks: {
        flyingAtStart: s0?.flying === true && moved(pos(s0), pos(s1)),
        pauseStopsCamera: paused && p0?.flying === false && !moved(pos(p0), pos(p1)),
        resumeMovesCamera: resumed && r0?.flying === true && moved(pos(r0), pos(r1))
      },
      notes: { start: pos(s0), paused: pos(p1) }
    };
  },

  async stacker(page) {
    const s0 = await page.state();
    let best = s0?.height ?? 0;
    // First drop when the slab is over the tower (E1 rerun, 2026-12-23): a fixed first press can land at the far end of
    // the swing, past the tower's edge, and lose a working game.
    const first = s0?.status === "playing" ? await dropWhenCentred(page) : null;
    await page.sleep(400);
    let s = await page.state();
    if (num(s?.height)) best = Math.max(best, s.height);
    // Then drop at a fixed cadence: some drops land, eventually one misses (or the game is won) and the status leaves "playing".
    for (let i = 0; i < 40 && s?.status === "playing"; i += 1) {
      await page.key("Space");
      await page.sleep(i < 3 ? 120 : 650);
      s = await page.state();
      if (num(s?.height)) best = Math.max(best, s.height);
    }
    const ended = s?.status === "lost" || s?.status === "won";
    const hud = await page.text();
    await page.key("KeyR");
    const r = await waitFor(page, (x) => x?.status === "playing" && x?.score === 0, { timeoutMs: 1500 });
    return {
      checks: {
        startsPlaying: s0?.status === "playing" && s0?.score === 0,
        dropStacks: num(s0?.height) && best > s0.height,
        gameEnds: ended,
        hudShowsScore: /score/i.test(hud),
        restartResets: r?.status === "playing" && r?.score === 0
      },
      notes: { bestHeight: best, endStatus: s?.status ?? null, firstDrop: first }
    };
  },
  async "stacker-followup"(page) {
    const s0 = await page.state();
    await showOnlyCanvas(page);
    const rows = await slabRows(page);
    await showAll(page);
    await page.key("KeyP");
    const p = await waitFor(page, (s) => s?.paused === true, { timeoutMs: 1000 });
    const hud = await page.text();
    await showOnlyCanvas(page);
    const slab = await slabMoves(page, rows);
    await showAll(page);
    await page.key("Space");
    await page.sleep(400);
    const afterDrop = await page.state();
    await page.key("KeyP");
    const r = await waitFor(page, (s) => s?.paused === false, { timeoutMs: 1000 });
    return {
      checks: {
        pPauses: p?.paused === true,
        hudSaysPaused: /paused/i.test(hud),
        pausedIgnoresDrop: p?.paused === true && afterDrop?.height === p?.height,
        // The slab has to be seen sliding first, or nothing is known about it standing still.
        pausedFreezesSlab: rows !== null && !slab.moves,
        pResumes: r?.paused === false && s0?.status === r?.status
      },
      notes: { rows, slab }
    };
  },

  async materials(page) {
    const s0 = await page.state();
    await page.sleep(1200);
    const s1 = await page.state();
    const names = (s0?.spheres ?? []).map((x) => x?.name);
    return {
      checks: {
        threeSpheresNamed: ["glass", "metal", "fabric"].every((n) => names.includes(n)),
        keyLightDrifts: num(s0?.keyLightX) && num(s1?.keyLightX) && s0.keyLightX !== s1.keyLightX
      },
      notes: { names }
    };
  },
  async "materials-followup"(page) {
    const s0 = await page.state();
    await page.key("Digit2");
    const s1 = await waitFor(page, (s) => s?.selected === "metal", { timeoutMs: 1000 });
    await page.key("Digit3");
    const s2 = await waitFor(page, (s) => s?.selected === "fabric", { timeoutMs: 1000 });
    await page.key("Digit1");
    const s3 = await waitFor(page, (s) => s?.selected === "glass", { timeoutMs: 1000 });
    return {
      checks: {
        nullBeforeKey: s0?.selected === null,
        key2SelectsMetal: s1?.selected === "metal",
        key3SelectsFabric: s2?.selected === "fabric",
        key1SelectsGlass: s3?.selected === "glass"
      },
      notes: {}
    };
  },

  async product(page) {
    const samples = [];
    for (let i = 0; i < 4; i += 1) {
      const s = await page.state();
      samples.push({ t: Date.now(), a: s?.turntableAngleDeg, finish: s?.paintFinish });
      if (i < 3) await page.sleep(500);
    }
    const angles = samples.filter((x) => num(x.a));
    // Unwrap a 0..360 wrap: the turntable only turns one way, so a drop of more than 180 deg is a wrap.
    let turned = 0;
    for (let i = 1; i < angles.length; i += 1) {
      let d = angles[i].a - angles[i - 1].a;
      if (d < -180) d += 360;
      turned += d;
    }
    const secs = angles.length > 1 ? (angles[angles.length - 1].t - angles[0].t) / 1000 : 0;
    const rate = secs > 0 ? turned / secs : null;
    const diff = await motion(page, 1000);
    return {
      checks: {
        clearcoatState: samples[0].finish === "clearcoat",
        turntableTurns: angles.length === samples.length && turned > 0,
        turntableRate: rate != null && rate >= 10 && rate <= 30,
        animated: diff > MOVING
      },
      notes: { degPerSec: rate == null ? null : Math.round(rate * 10) / 10, diff }
    };
  },
  async "product-followup"(page) {
    const s0 = await page.state();
    const red = blueMinusRed(await page.frame());
    const blue = await page.clickText(/^\s*blue\s*$/i);
    const s1 = await waitFor(page, (s) => s?.paintColor === "blue", { timeoutMs: 1500 });
    await page.sleep(300);
    const blueShift = blueMinusRed(await page.frame());
    const black = await page.clickText(/^\s*black\s*$/i);
    const s2 = await waitFor(page, (s) => s?.paintColor === "black", { timeoutMs: 1500 });
    const back = await page.clickText(/^\s*red\s*$/i);
    const s3 = await waitFor(page, (s) => s?.paintColor === "red", { timeoutMs: 1500 });
    return {
      checks: {
        startsRed: s0?.paintColor === "red",
        blueButton: blue && s1?.paintColor === "blue",
        frameShiftsBlue: blueShift - red > 1.5,
        blackButton: black && s2?.paintColor === "black",
        redRestores: back && s3?.paintColor === "red"
      },
      notes: { blueMinusRedBefore: red, blueMinusRedAfter: blueShift }
    };
  },

  async clock(page) {
    const diff = await motion(page, 1000);
    return { checks: { pendulumMoves: diff > MOVING }, notes: { diff } };
  },
  async "clock-followup"(page) {
    const s0 = await page.state();
    const angles = [];
    for (let i = 0; i < 12; i += 1) {
      const s = await page.state();
      if (num(s?.pendulumAngleDeg)) angles.push(s.pendulumAngleDeg);
      await page.sleep(125);
    }
    const swings = angles.some((a) => a > 0.5) && angles.some((a) => a < -0.5);
    const lit = meanLuma(await page.frame());
    const off = await page.clickText(/^\s*lights off\s*$/i);
    const s1 = await waitFor(page, (s) => s?.lightsOn === false, { timeoutMs: 1500 });
    await page.sleep(400);
    const dim = meanLuma(await page.frame());
    const on = await page.clickText(/^\s*lights on\s*$/i);
    const s2 = await waitFor(page, (s) => s?.lightsOn === true, { timeoutMs: 1500 });
    await page.sleep(400);
    const relit = meanLuma(await page.frame());
    return {
      checks: {
        stateExposed: s0?.lightsOn === true && num(s0?.pendulumAngleDeg),
        pendulumSwings: swings,
        lightsOffButton: off && s1?.lightsOn === false,
        lightsOffDims: s1?.lightsOn === false && dim <= lit * 0.9,
        lightsOnRestores: on && s2?.lightsOn === true && relit > dim && relit >= lit * 0.9
      },
      notes: { lit, dim, relit, angleRange: angles.length ? [Math.min(...angles), Math.max(...angles)] : null }
    };
  },

  async solar(page) {
    const s0 = await page.state();
    const planets = Array.isArray(s0?.planets) ? s0.planets.filter((p) => typeof p?.name === "string" && [p.x, p.y, p.z].every(num)) : [];
    await page.sleep(1000);
    const s1 = await page.state();
    const orbit = planetsMoved(s0, s1);
    const target = planets[Math.min(2, planets.length - 1)]?.name ?? null;
    const hasFocus = await page.eval("typeof window.__focusPlanet === 'function' && typeof window.__unfocus === 'function'");
    if (hasFocus && target) await page.eval(`window.__focusPlanet(${JSON.stringify(target)})`);
    const f1 = await waitFor(page, (s) => s?.focused === target && num(s?.cameraDistanceToFocus), { timeoutMs: 2500 });
    await page.sleep(1800); // the 1.5 s eased move has finished
    const f2 = await page.state();
    await page.sleep(800);
    const f3 = await page.state();
    const panel = target ? (await page.text()).includes(target) : false;
    const following = num(f2?.cameraDistanceToFocus) && num(f3?.cameraDistanceToFocus) && f3.cameraDistanceToFocus <= Math.max(f2.cameraDistanceToFocus * 1.3, f2.cameraDistanceToFocus + 0.5);
    await page.key("Escape");
    const e = await waitFor(page, (s) => s?.focused === null, { timeoutMs: 2500 });
    const paused = await page.clickText(/^\s*pause\s*$/i);
    const p0 = await waitFor(page, (s) => s?.paused === true, { timeoutMs: 1000 });
    await page.sleep(700);
    const p1 = await page.state();
    const play = await page.clickText(/^\s*play\s*$/i);
    const r0 = await waitFor(page, (s) => s?.paused === false, { timeoutMs: 1000 });
    await page.sleep(700);
    const r1 = await page.state();
    return {
      checks: {
        readyState: s0?.ready === true && planets.length >= 6,
        planetsOrbit: orbit,
        focusApi: Boolean(hasFocus && target && f1?.focused === target),
        panelShowsName: panel,
        cameraFollows: f2?.focused === target && following,
        escapeReturns: e?.focused === null && f1?.focused === target,
        pauseFreezes: paused && p0?.paused === true && !planetsMoved(p0, p1),
        playResumes: play && r0?.paused === false && planetsMoved(r0, r1)
      },
      notes: { planets: planets.length, target, distance: [f1?.cameraDistanceToFocus ?? null, f2?.cameraDistanceToFocus ?? null, f3?.cameraDistanceToFocus ?? null] }
    };
  },
  async "solar-followup"(page) {
    const s0 = await page.state();
    // Innermost = smallest distance from the star; the star is taken to be the origin (orbits are centred on it).
    const byRadius = (Array.isArray(s0?.planets) ? s0.planets : []).filter((p) => typeof p?.name === "string" && [p.x, p.z].every(num)).sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z)).map((p) => p.name);
    const tour = await page.clickText(/^\s*tour\s*$/i);
    const t0 = await waitFor(page, (s) => s?.touring === true && typeof s?.focused === "string", { timeoutMs: 2000 });
    const first = t0?.focused ?? null;
    const t1 = await waitFor(page, (s) => typeof s?.focused === "string" && s.focused !== first, { timeoutMs: 4500, stepMs: 150 });
    const second = t1?.focused !== first ? t1?.focused ?? null : null;
    const stop = await page.clickText(/^\s*stop tour\s*$/i);
    const e = await waitFor(page, (s) => s?.touring === false && s?.focused === null, { timeoutMs: 2500 });
    return {
      checks: {
        tourButton: tour && t0?.touring === true,
        tourOrderInnerToOuter: byRadius.length >= 2 && first === byRadius[0] && second === byRadius[1],
        stopTourReturns: stop && e?.touring === false && e?.focused === null
      },
      notes: { first, second, innermost: byRadius.slice(0, 2) }
    };
  }
};

/**
 * Run a named probe; a thrown driver error becomes an `error` field with every check false.
 * @param {string} name
 * @param {object} page
 * @returns {Promise<{ name: string, checks: Record<string, boolean>, notes: Record<string, unknown>, passed: number, total: number | null, error?: string }>}
 */
export async function runProbe(name, page) {
  const probe = PROBES[name];
  if (!probe) throw new Error(`unknown probe ${name}`);
  try {
    const out = await probe(page);
    const values = Object.values(out.checks);
    return { name, ...out, passed: values.filter(Boolean).length, total: values.length };
  } catch (error) {
    return { name, checks: {}, notes: {}, passed: 0, total: null, error: String(error?.message ?? error).slice(0, 300) };
  }
}
