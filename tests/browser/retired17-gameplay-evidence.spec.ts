import { expect, test, type Browser, type Page } from "@playwright/test";
import sharp from "sharp";
import { mkdirSync, writeFileSync } from "node:fs";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * Retired-17 gameplay evidence matrix.
 *
 * This is intentionally stricter than retired17-smoke: autoplay must reach a
 * route-specific terminal/results state and then leave/reset that state, while
 * keyboard and touch probes must prove the real browser input path is active,
 * mutates simulation state, and changes rendered pixels. Remote execution uses
 * the same @r17-a..e shards as the smoke spec.
 */
const ROUTES = [
  { id: "turbo-drift-circuit", path: "/apps/showcase-turbo-drift-circuit/", hook: "__AURA_TURBO_DRIFT_CIRCUIT__", shard: "a", maxFrames: 18000, key: "KeyW", touch: "throttle" },
  { id: "aura-clash-showcase", path: "/apps/aura-clash-showcase/", hook: "__AURA_AURA_CLASH_SHOWCASE__", shard: "a", maxFrames: 10800, key: "KeyJ", touch: "light" },
  { id: "blockfall-reactor", path: "/apps/showcase-blockfall-reactor/", hook: "__AURA_BLOCKFALL_REACTOR__", shard: "a", maxFrames: 10800, key: "Space", touch: "attack" },
  { id: "skyline-runner", path: "/apps/showcase-skyline-runner/", hook: "__AURA_SKYLINE_RUNNER__", shard: "a", maxFrames: 14400, key: "KeyD", touch: "jump" },
  { id: "neon-swarm", path: "/apps/showcase-neon-swarm/", hook: "__AURA_NEON_SWARM__", shard: "b", maxFrames: 18000, key: "KeyJ", touch: "confirm" },
  { id: "aurora-lander", path: "/apps/showcase-aurora-lander/", hook: "__AURA_AURORA_LANDER__", shard: "b", maxFrames: 14400, key: "KeyW", touch: "jump" },
  { id: "gravity-post", path: "/apps/showcase-gravity-post/", hook: "__AURA_GRAVITY_POST__", shard: "b", maxFrames: 18000, key: "Space", touch: "canvas-drag" },
  { id: "courier-rush", path: "/apps/showcase-courier-rush/", hook: "__AURA_COURIER_RUSH__", shard: "b", maxFrames: 18000, key: "KeyW", touch: "throttle" },
  { id: "pulse-tunnel", path: "/apps/showcase-pulse-tunnel/", hook: "__AURA_PULSE_TUNNEL__", shard: "c", maxFrames: 14400, key: "Enter", touch: "lane-right" },
  { id: "mech-hangar", path: "/apps/showcase-mech-hangar/", hook: "__AURA_MECH_HANGAR__", shard: "c", maxFrames: 10800, key: "Digit1", touch: "attack" },
  { id: "vault-breakers", path: "/apps/showcase-vault-breakers/", hook: "__AURA_VAULT_BREAKERS__", shard: "c", maxFrames: 14400, key: "Space", touch: "plunger" },
  { id: "bank-shot", path: "/apps/showcase-bank-shot/", hook: "__AURA_BANK_SHOT__", shard: "c", maxFrames: 18000, key: "Space", touch: "strike" },
  { id: "patrol-wing", path: "/apps/showcase-patrol-wing/", hook: "__AURA_PATROL_WING__", shard: "d", maxFrames: 18000, key: "Space", touch: "fire" },
  { id: "gallery-shift", path: "/apps/showcase-gallery-shift/", hook: "__AURA_GALLERY_SHIFT__", shard: "d", maxFrames: 14400, key: "KeyW", touch: "jump" },
  { id: "deep-recovery", path: "/apps/showcase-deep-recovery/", hook: "__AURA_DEEP_RECOVERY__", shard: "d", maxFrames: 18000, key: "KeyW", touch: "jump" },
  { id: "rooftop-buckets", path: "/apps/showcase-rooftop-buckets/", hook: "__AURA_ROOFTOP_BUCKETS__", shard: "d", maxFrames: 14400, key: "Space", touch: "attack" },
  { id: "neon-corridor-strike", path: "/apps/showcase-neon-corridor-strike/", hook: "__AURA_NEON_CORRIDOR_STRIKE__", shard: "e", maxFrames: 14400, key: "KeyJ", touch: "confirm" }
] as const;

type Route = (typeof ROUTES)[number];
const REPORT_ROOT = "tests/reports/retired-17-rebuild/gameplay-evidence";
let server: ExampleDevServer;
test.setTimeout(600_000);
const READY_TIMEOUT_MS = Number(process.env.R17_READY_TIMEOUT_MS ?? 240_000);
const HOOK_TIMEOUT_MS = Number(process.env.R17_HOOK_TIMEOUT_MS ?? READY_TIMEOUT_MS);
test.beforeAll(async () => {
  mkdirSync(REPORT_ROOT, { recursive: true });
  server = await startExampleDevServer();
});
test.afterAll(async () => {
  await server?.close();
});

function watchPage(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const badResponses: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text().slice(0, 500));
  });
  page.on("pageerror", (error) => pageErrors.push(String(error).slice(0, 500)));
  page.on("response", (response) => {
    if (response.status() >= 400 && !response.url().includes("favicon")) badResponses.push(`${response.status()} ${response.url()}`);
  });
  page.on("requestfailed", (request) => {
    if (!request.url().includes("favicon")) badResponses.push(`failed ${request.url()} ${request.failure()?.errorText ?? ""}`);
  });
  return { consoleErrors, pageErrors, badResponses };
}

async function gotoReady(page: Page, route: Route, autoplay: boolean, watchers?: { consoleErrors: string[]; pageErrors: string[]; badResponses: string[] }) {
  const url = `${server.origin}${route.path}?capture=1&heal=0${autoplay ? "&autoplay=1" : ""}`;
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
  try {
    await page.waitForFunction((hookName) => Boolean((window as any)[hookName]), route.hook, { timeout: HOOK_TIMEOUT_MS });
  } catch (error) {
    const detail = await page.evaluate(({ hookName, watcherSummary }) => {
      const errorGlobal = hookName.replace(/__$/, "_ERROR__");
      return {
        url: location.href,
        readyState: document.readyState,
        bootError: (window as any)[errorGlobal] ?? null,
        hookPresent: Boolean((window as any)[hookName]),
        consoleErrors: watcherSummary.consoleErrors.slice(-12),
        pageErrors: watcherSummary.pageErrors.slice(-12),
        badResponses: watcherSummary.badResponses.slice(-20),
        bodyText: document.body?.innerText?.slice(0, 1200) ?? ""
      };
    }, {
      hookName: route.hook,
      watcherSummary: {
        consoleErrors: watchers?.consoleErrors ?? [],
        pageErrors: watchers?.pageErrors ?? [],
        badResponses: watchers?.badResponses ?? []
      }
    }).catch((evalError) => ({ detailError: String(evalError) }));
    throw new Error(`${route.id} QA hook timeout: ${JSON.stringify(detail).slice(0, 8000)}`, { cause: error });
  }
  try {
    await page.waitForFunction((hookName) => (window as any)[hookName]?.ready?.() === true, route.hook, { timeout: READY_TIMEOUT_MS });
  } catch (error) {
    const detail = await page.evaluate(({ hookName, watcherSummary }) => {
      const watchers = watcherSummary;
      const hooks = (window as any)[hookName];
      const compact = (value: any): any => {
        if (value === null || typeof value !== "object") return value;
        if (Array.isArray(value)) return value.slice(0, 20).map(compact);
        return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "evidence").slice(0, 40).map(([key, entry]) => [key, compact(entry)]));
      };
      return {
        ready: hooks?.ready?.() ?? null,
        diagnostics: compact(hooks?.diagnostics?.() ?? null),
        info: compact(hooks?.info?.() ?? null),
        consoleErrors: watchers?.consoleErrors.slice(-12) ?? [],
        pageErrors: watchers?.pageErrors.slice(-12) ?? [],
        badResponses: watchers?.badResponses.slice(-20) ?? [],
        state: compact(hooks?.state?.() ?? null)
      };
    }, {
      hookName: route.hook,
      watcherSummary: {
        consoleErrors: watchers?.consoleErrors ?? [],
        pageErrors: watchers?.pageErrors ?? [],
        badResponses: watchers?.badResponses ?? []
      }
    }).catch((evalError) => ({ detailError: String(evalError) }));
    throw new Error(`${route.id} QA ready timeout: ${JSON.stringify(detail).slice(0, 8000)}`, { cause: error });
  }
  // QA readiness can precede asynchronous GLB decode. Let fetches finish before
  // pausing/closing so pending asset requests are not reported as game failures.
  await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => undefined);
  await page.evaluate((hookName) => (window as any)[hookName].pause?.(), route.hook);
  return url;
}

async function rawMeanDiff(a: Buffer, b: Buffer): Promise<Record<string, number>> {
  const width = 160;
  const [aa, bb] = await Promise.all([
    sharp(a).resize({ width, withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true }),
    sharp(b).resize({ width, withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  ]);
  const length = Math.min(aa.data.length, bb.data.length);
  if (length === 0) return { meanAbs: 0, maxAbs: 0, changedPixels: 0, sampledPixels: 0 };
  let sum = 0;
  let max = 0;
  let changed = 0;
  let pixels = 0;
  for (let i = 0; i + 3 < length; i += 4) {
    const d = Math.max(Math.abs(aa.data[i]! - bb.data[i]!), Math.abs(aa.data[i + 1]! - bb.data[i + 1]!), Math.abs(aa.data[i + 2]! - bb.data[i + 2]!));
    sum += d;
    max = Math.max(max, d);
    if (d > 4) changed += 1;
    pixels += 1;
  }
  return { meanAbs: +(sum / pixels).toFixed(3), maxAbs: max, changedPixels: changed, sampledPixels: pixels };
}

async function exerciseAutoplay(browser: Browser, route: Route) {
  const context = await browser.newContext({ viewport: { width: 640, height: 360 } });
  const page = await context.newPage();
  const watchers = watchPage(page);
  const url = await gotoReady(page, route, true, watchers);
  const run = await page.evaluate(({ hookName, maxFrames, routeId }) => {
    const hooks = (window as any)[hookName];
    const terminal = (s: any): boolean => {
      switch (routeId) {
        case "turbo-drift-circuit": return s?.state === "finished" || s?.status === "finished" || s?.race?.state === "finished";
        case "aura-clash-showcase": return s?.route?.koPlayed === true || (s?.route?.timeLeft ?? 1) <= 0;
        case "blockfall-reactor": return s?.gameOver === true;
        case "skyline-runner": return s?.finished === true || s?.state === "completed" || s?.completion?.completed === true;
        case "neon-swarm": return s?.state === "complete" || s?.state === "dead";
        case "aurora-lander": return s?.state === "campaign-complete" || s?.state === "crashed";
        case "gravity-post": return s?.campaignComplete === true || s?.shiftOver === true;
        case "courier-rush": return s?.state === "won" || s?.state === "lost" || s?.phase === "shiftClear" || s?.phase === "shiftOver";
        case "pulse-tunnel": return s?.run?.state === "summary" || (s?.run?.finishedReason !== null && s?.run?.finishedReason !== undefined);
        case "mech-hangar": return s?.state === "rated";
        case "vault-breakers": return (s?.ballsLeft ?? 1) <= 0 || s?.state === "game-over" || s?.state === "ended";
        case "bank-shot": return s?.state === "rack-won" || s?.state === "rack-lost";
        case "patrol-wing": return s?.state === "complete" || s?.state === "graded" || s?.state === "incomplete" || s?.state === "crashed" || s?.state === "shot-down";
        case "gallery-shift": return s?.state === "won" || s?.state === "caught";
        case "deep-recovery": return (s?.contracts?.completed?.length ?? 0) >= (s?.contracts?.total ?? Infinity) || s?.oxygen?.blackout === true || s?.runComplete === true;
        case "rooftop-buckets": return s?.state === "victory" || s?.state === "game-over" || (s?.score ?? 0) >= (s?.target ?? Infinity);
        case "neon-corridor-strike": return s?.won === true || s?.status === "won";
        default: return false;
      }
    };
    const compact = (value: any, depth = 0): any => {
      if (value === null || typeof value !== "object") return value;
      if (depth > 4) return "[depth-truncated]";
      if (Array.isArray(value)) return value.slice(0, 24).map((entry) => compact(entry, depth + 1));
      const out: Record<string, unknown> = {};
      for (const [key, entry] of Object.entries(value).slice(0, 80)) {
        if (key === "evidence") continue;
        out[key] = compact(entry, depth + 1);
      }
      return out;
    };
    const chunk = 60;
    let stepped = 0;
    let state = hooks.state();
    const samples: unknown[] = [{ stepped: 0, state: compact(state) }];
    let terminalAt: number | null = null;
    let terminalState: any = null;
    while (stepped < maxFrames && terminalAt === null) {
      state = hooks.stepFrames(chunk);
      stepped += chunk;
      if (stepped % 900 === 0) samples.push({ stepped, state: compact(state) });
      if (terminal(state)) {
        terminalAt = stepped;
        terminalState = state;
      }
    }
    let looped = false;
    let loopEvidence: Record<string, unknown> = { reason: terminalAt === null ? "no-terminal" : "terminal-persisted" };
    if (terminalAt !== null) {
      const postLimit = Math.min(maxFrames, terminalAt + 1800);
      while (stepped < postLimit && !looped) {
        state = hooks.stepFrames(chunk);
        stepped += chunk;
        const frameDropped = typeof state?.frame === "number" && typeof terminalState?.frame === "number" && state.frame < terminalState.frame;
        const resetsIncreased = typeof state?.resets === "number" && typeof terminalState?.resets === "number" && state.resets > terminalState.resets;
        const roundAdvanced = (state?.route?.round ?? 0) > (terminalState?.route?.round ?? 0);
        if (!terminal(state) || frameDropped || resetsIncreased || roundAdvanced) {
          looped = true;
          loopEvidence = { stepped, nonTerminal: !terminal(state), frameDropped, resetsIncreased, roundAdvanced };
        }
      }
    }
    return {
      stepped,
      terminalAt,
      terminalState: compact(terminalState),
      finalState: compact(state),
      looped,
      loopEvidence,
      samples
    };
  }, { hookName: route.hook, maxFrames: route.maxFrames, routeId: route.id });
  const screenshot = await page.screenshot({ type: "png" });
  writeFileSync(`${REPORT_ROOT}/${route.id}-autoplay-terminal.png`, screenshot);
  await context.close();
  const problems: string[] = [];
  if (run.terminalAt === null) problems.push(`autoplay did not reach terminal/results state within ${run.stepped} stepped frames`);
  if (run.terminalAt !== null && !run.looped) problems.push("terminal/results state did not loop or reset during the post-terminal window");
  problems.push(...watchers.pageErrors.map((line) => `pageerror: ${line}`));
  problems.push(...watchers.consoleErrors.filter((line) => !line.includes("favicon")).map((line) => `console: ${line}`));
  problems.push(...watchers.badResponses.map((line) => `response: ${line}`));
  return { url, run, problems };
}

async function exerciseInput(browser: Browser, route: Route, mobile: boolean) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 640, height: 360 },
    hasTouch: mobile,
    isMobile: mobile
  });
  const page = await context.newPage();
  const watchers = watchPage(page);
  const url = await gotoReady(page, route, false, watchers);
  // Input probes measure gameplay input response, so the game must be in a
  // clean gameplay state when the probe starts: without autoplay several games
  // reach a terminal state on their own during boot/warmup (the aurora lander
  // crashes unflown, vault timers expire, ...), after which input truthfully
  // does nothing and the pixel probe measures a ended game rather than input
  // response. Reset+begin restarts gameplay; games without a begin gate treat
  // it as a no-op reset.
  await page.evaluate((hookName) => {
    const hooks = (window as any)[hookName];
    hooks.reset?.();
    hooks.begin?.();
  }, route.hook);
  const beforeShot = await page.screenshot({ type: "png" });
  const before = await page.evaluate((hookName) => (window as any)[hookName].state(), route.hook);

  let inputEvidence: Record<string, unknown> = {};
  await page.evaluate((hookName) => (window as any)[hookName].resume?.(), route.hook);
  if (!mobile) {
    await page.keyboard.down(route.key);
    await page.waitForTimeout(60);
    await page.evaluate((hookName) => (window as any)[hookName].stepFrames?.(27), route.hook);
    inputEvidence = await page.evaluate((hookName) => {
      const input = (window as any)[hookName].input?.() ?? null;
      return {
        activeBindings: input?.activeBindings ?? [],
        actions: Object.entries(input?.actions ?? {}).filter(([, value]: any) => value?.held || value?.pressed).map(([name]) => name),
        inputFrame: input?.frame ?? null
      };
    }, route.hook);
    await page.keyboard.up(route.key);
    await page.evaluate((hookName) => (window as any)[hookName].stepFrames?.(11), route.hook);
    await page.waitForTimeout(60);
  } else {
    const controls = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".a3g-tc[data-control]")].map((el) => ({
      control: el.dataset.control ?? "",
      visible: Boolean(el.offsetWidth && el.offsetHeight),
      rect: el.getBoundingClientRect().toJSON()
    })));
    const wanted = controls.find((control) => control.control === route.touch && control.visible)
      ?? controls.find((control) => control.control.includes(route.touch) && control.visible)
      ?? controls.find((control) => control.visible);
    if (wanted) {
      const x = wanted.rect.left + wanted.rect.width / 2;
      const y = wanted.rect.top + wanted.rect.height / 2;
      const cdp = await context.newCDPSession(page);
      const isStick = /stick/i.test(wanted.control);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 1 }] });
      if (isStick) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + 42, y, id: 1 }] });
      await page.waitForTimeout(60);
      await page.evaluate((hookName2) => (window as any)[hookName2].stepFrames?.(27), route.hook);
      inputEvidence = await page.evaluate((probe) => {
        const hookName = probe.hookName; const hitTest = { x: probe.x, y: probe.y };
        const input = (window as any)[hookName].input?.() ?? null;
        const hit = document.elementFromPoint(hitTest.x, hitTest.y) as HTMLElement | null;
        return {
          mode: "touch-control",
          activeBindings: input?.activeBindings ?? [],
          actions: Object.entries(input?.actions ?? {}).filter(([, value]: any) => value?.held || value?.pressed).map(([name]) => name),
          inputFrame: input?.frame ?? null,
          hitTest: hit ? { tag: hit.tagName, cls: hit.className?.toString?.().slice(0, 80) ?? "", control: hit.dataset?.control ?? null, chain: (() => { const out = []; let node = hit; while (node && out.length < 5) { out.push(`${node.tagName}.${(node.className?.toString?.() ?? "").split(" ")[0]}`); node = node.parentElement; } return out; })() } : null
        };
      }, { hookName: route.hook, x, y });
      inputEvidence.wanted = wanted;
      inputEvidence.controls = controls;
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await page.evaluate((hookName2) => (window as any)[hookName2].stepFrames?.(11), route.hook);
      await page.waitForTimeout(60);
    } else if (route.touch === "canvas-drag") {
      const cdp = await context.newCDPSession(page);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 195, y: 600, id: 1 }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 260, y: 545, id: 1 }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      inputEvidence = { mode: "canvas-touch-drag", wanted: route.touch, controls };
    } else {
      inputEvidence = { mode: "missing-touch-surface", wanted: route.touch, controls };
    }
  }

  await page.evaluate((hookName) => (window as any)[hookName].pause?.(), route.hook);
  const after = await page.evaluate((hookName) => (window as any)[hookName].state(), route.hook);
  const afterShot = await page.screenshot({ type: "png" });
  writeFileSync(`${REPORT_ROOT}/${route.id}-${mobile ? "touch" : "keyboard"}-before.png`, beforeShot);
  writeFileSync(`${REPORT_ROOT}/${route.id}-${mobile ? "touch" : "keyboard"}-after.png`, afterShot);
  const pixels = await rawMeanDiff(beforeShot, afterShot);
  await context.close();

  const problems: string[] = [];
  const stateChanged = JSON.stringify(before) !== JSON.stringify(after);
  if (!stateChanged) problems.push(`${mobile ? "touch" : "keyboard"} probe did not change simulation state`);
  if ((pixels.changedPixels as number) < 10) problems.push(`${mobile ? "touch" : "keyboard"} probe changed too few rendered pixels (${pixels.changedPixels})`);
  if (!mobile) {
    const active = new Set([...(inputEvidence.activeBindings as string[] ?? []), ...(inputEvidence.actions as string[] ?? [])]);
    const hasInputController = (inputEvidence.inputFrame as number | null) !== null && inputEvidence.inputFrame !== undefined;
    if (hasInputController && !active.has(route.key) && !active.has(route.key.replace(/^Key/, "").toLowerCase())) {
      problems.push(`keyboard binding ${route.key} was not active in evidence input (${JSON.stringify(inputEvidence)})`);
    }
    if (!hasInputController) inputEvidence.mode = "dom-input-no-controller";
  } else if ((inputEvidence.mode as string) === "missing-touch-surface") {
    problems.push(`no visible touch control surface found for ${route.touch}`);
  } else if ((inputEvidence.mode as string) === "touch-control") {
    const actions = inputEvidence.actions as string[] ?? [];
    const hasInputController = (inputEvidence.inputFrame as number | null) !== null && inputEvidence.inputFrame !== undefined;
    if (hasInputController && actions.length === 0) {
      problems.push(`touch control ${route.touch} produced no held/pressed action in evidence input (${JSON.stringify({ wanted: inputEvidence.wanted, inputFrame: inputEvidence.inputFrame })})`);
    }
  }
  problems.push(...watchers.pageErrors.map((line) => `pageerror: ${line}`));
  problems.push(...watchers.consoleErrors.filter((line) => !line.includes("favicon")).map((line) => `console: ${line}`));
  problems.push(...watchers.badResponses.map((line) => `response: ${line}`));
  return { url, before, after, inputEvidence, pixels, problems };
}

for (const route of ROUTES) {
  test(`${route.id} autoplay reaches results and loops @r17-gameplay @r17-${route.shard}`, async ({ browser }, testInfo) => {
    const run = await exerciseAutoplay(browser, route);
    await testInfo.attach("retired17-autoplay.json", {
      body: JSON.stringify(run, null, 2),
      contentType: "application/json"
    });
    expect(run.problems, `${route.id} autoplay/results-loop failures`).toEqual([]);
  });
  for (const mobile of [false, true] as const) {
    test(`${route.id} ${mobile ? "touch" : "keyboard"} input mutates state and pixels @r17-input @r17-${route.shard}`, async ({ browser }, testInfo) => {
      const run = await exerciseInput(browser, route, mobile);
      await testInfo.attach(`retired17-${mobile ? "touch" : "keyboard"}.json`, {
        body: JSON.stringify({ mobile, ...run, before: undefined, after: undefined }, null, 2),
        contentType: "application/json"
      });
      expect(run.problems, `${route.id} ${mobile ? "touch" : "keyboard"} input failures`).toEqual([]);
    });
  }
}
