import type {
  GameCameraDirector,
  GameCollisionWorld,
  GameCollisionWorldSnapshot,
  GameCombatWorld,
  GameEffectsController,
  GameAccessibilitySource,
  GameEventLog,
  GameEventLogSnapshot,
  GameEventRecord,
  GameHudBinding,
  GameInputController,
  GameKinematicBody,
  GameRuntimeSubsystemOwnership
} from "./GameRuntimeCore.js";

/**
 * The part of an app that game-runtime evidence reads: the frame counter and clock of its runtime, and the ids of its
 * runtime nodes. An `AuraApp` fits; a plain object with these fields is enough for a test.
 */
export interface GameRuntimeEvidenceApp {
  readonly runtime?: {
    readonly frame: number;
    readonly time: number;
    readonly paused: boolean;
    readonly fixedDt?: number;
    readonly alpha?: number;
  };
  readonly nodes?: {
    ids(): readonly string[];
    all?(): readonly unknown[];
  };
}

/**
 * Hud binding descriptor accepted by `evidence({ hud })`: the canonical
 * `GameHudBinding` minus the fields the runtime defaults (`debugOnly`,
 * `interactive` — both false when omitted, mirroring createGameHudBinding).
 */
export type GameHudBindingDescriptor = Omit<GameHudBinding, "debugOnly" | "interactive"> & {
  readonly debugOnly?: boolean;
  readonly interactive?: boolean;
};

/**
 * The subsystems and facts to include in game-runtime evidence, each optional: live controllers (`input`, `combat`,
 * `effects`, `camera`), kinematic bodies, a collision world or its snapshot, an event log, and plain facts about
 * animation, renderer, audio, assets, stage, HUD and accessibility. Whatever is left out is reported as not
 * configured.
 */
export interface GameRuntimeEvidenceOptions {
  readonly input?: GameInputController;
  readonly bodies?: readonly GameKinematicBody[] | Record<string, GameKinematicBody>;
  readonly collisionWorld?: GameCollisionWorld | GameCollisionWorldSnapshot;
  readonly combat?: GameCombatWorld;
  readonly events?: GameEventLog | GameEventLogSnapshot | readonly GameEventRecord[];
  readonly effects?: GameEffectsController;
  readonly camera?: GameCameraDirector;
  readonly animation?: {
    readonly controllers?: number;
    readonly activeClips?: readonly string[];
    readonly eventCount?: number;
  };
  readonly renderer?: {
    readonly backend?: string;
    readonly drawCalls?: number;
    readonly frameTimeMs?: number;
    readonly renderSize?: readonly [number, number];
    readonly assetFailures?: readonly string[];
    readonly contextLost?: boolean;
  };
  readonly audio?: {
    readonly unlocked?: boolean;
    readonly muted?: boolean;
    readonly cuesTriggered?: readonly string[];
    readonly musicPlaying?: boolean;
    readonly errors?: readonly string[];
  };
  readonly errors?: readonly GameRuntimeEvidenceError[];
  readonly assets?: {
    readonly typedAssets?: number;
    readonly missingAssets?: readonly string[];
  };
  readonly stage?: {
    readonly id?: string;
    readonly safeZones?: boolean;
    readonly bounds?: unknown;
    readonly warnings?: readonly string[];
  };
  readonly hud?: readonly GameHudBindingDescriptor[];
  readonly accessibility?: readonly GameAccessibilitySource[];
  readonly ownership?: readonly GameRuntimeSubsystemOwnership[];
  readonly appState?: Record<string, unknown>;
  /**
   * How the evidence was gathered. `mode` defaults to `"mounted-runtime"`. `expectsGame` (default true) turns on the
   * warnings about missing runtime nodes, HUD bindings and accessibility sources.
   */
  readonly source?: {
    readonly mode?: "mounted-runtime" | "scene-source";
    readonly expectsGame?: boolean;
    readonly label?: string;
  };
}

export interface GameRuntimeEvidenceError {
  readonly severity: "warning" | "error";
  readonly code: string;
  readonly message: string;
}

/**
 * Where a game-runtime evidence record came from, a mounted app or scene source alone, and which subsystems are owned
 * by the engine, by the app, or by both.
 */
export interface GameRuntimeSourceEvidence {
  readonly kind: "aura-game-runtime-source-evidence";
  readonly mode: "mounted-runtime" | "scene-source";
  readonly expectsGame: boolean;
  readonly label?: string;
  readonly aura3dOwned: readonly string[];
  readonly appOwned: readonly string[];
  readonly shared: readonly string[];
}

/**
 * A full description of a game's runtime at one moment: the frame loop, runtime nodes, which systems are wired, and a
 * section each for input, physics, movement, collision, events, animation, renderer, audio, effects, camera, assets,
 * stage, HUD and accessibility, plus errors and warnings. Returned by `app.evidence()`.
 */
export interface GameRuntimeEvidence {
  readonly kind: "aura-game-runtime-evidence";
  readonly source: GameRuntimeSourceEvidence;
  readonly ownership: readonly GameRuntimeSubsystemOwnership[];
  readonly loop: {
    readonly frame: number;
    readonly time: number;
    readonly fixedDt?: number;
    readonly alpha?: number;
    readonly paused: boolean;
  };
  readonly runtimeNodes: {
    readonly count: number;
    readonly ids: readonly string[];
    readonly debugLabels: Record<string, string>;
    readonly runtimeUpdatesReconstructScene: false;
    readonly sceneReconstructionRequired: false;
  };
  /**
   * One flag per system, true when it was passed in the options or, for `mutableNodes` and `frameLoop`, when the app
   * has runtime nodes and has advanced at least one frame.
   */
  readonly systems: {
    readonly mutableNodes: boolean;
    readonly frameLoop: boolean;
    readonly inputPlan: boolean;
    readonly physicsPlan: boolean;
    readonly animationPlan: boolean;
    readonly effectsPlan: boolean;
    readonly cameraPlan: boolean;
    readonly collisionPlan: boolean;
    readonly stagePlan: boolean;
  };
  readonly input: {
    readonly configured: boolean;
    readonly actions: readonly string[];
    readonly axes: readonly string[];
    readonly activeBindings: readonly string[];
    readonly frame: number;
  };
  readonly physics: {
    readonly kinematicBodies: number;
    readonly groundedBodies: number;
  };
  readonly movement: {
    readonly bodies: number;
    readonly groundedBodies: number;
    readonly airborneBodies: number;
    readonly movingBodies: number;
  };
  readonly collision: {
    readonly collisionWorld: boolean;
    readonly backend?: GameCollisionWorldSnapshot["backend"];
    readonly combatWorld: boolean;
    readonly bodies: number;
    readonly contacts: number;
    readonly sensorContacts: number;
    readonly actors: number;
    readonly activeAttacks: number;
    readonly events: number;
  };
  readonly events: {
    readonly configured: boolean;
    readonly count: number;
    readonly types: readonly string[];
    readonly last?: GameEventRecord;
  };
  readonly animation: {
    readonly controllers: number;
    readonly activeClips: readonly string[];
    readonly eventCount: number;
  };
  readonly renderer: {
    readonly backend?: string;
    readonly drawCalls?: number;
    readonly frameTimeMs?: number;
    readonly renderSize?: readonly [number, number];
    readonly assetFailures: readonly string[];
    readonly contextLost: boolean;
  };
  readonly audio: {
    readonly unlocked: boolean;
    readonly muted: boolean;
    readonly cuesTriggered: readonly string[];
    readonly musicPlaying: boolean;
    readonly errors: readonly string[];
  };
  readonly errors: readonly GameRuntimeEvidenceError[];
  readonly effects: {
    readonly active: number;
    readonly spawned: number;
    readonly pooled: number;
  };
  readonly camera: {
    readonly active: boolean;
    readonly fov?: number;
    readonly zoom?: number;
    readonly shake?: number;
    readonly reducedMotion?: boolean;
  };
  readonly assets: {
    readonly typedAssets: number;
    readonly missingAssets: readonly string[];
  };
  readonly stage: {
    readonly id?: string;
    readonly safeZones: boolean;
    readonly bounds?: unknown;
    /**
     * Readable notes about what a game is expected to have and lacks, followed by the asset, renderer and audio
     * failures and the errors passed in.
     */
    readonly warnings: readonly string[];
  };
  readonly hud: {
    readonly bindings: number;
    readonly kinds: readonly GameHudBinding["binding"][];
    readonly targetIds: readonly string[];
    readonly debugToggles: number;
    readonly interactive: number;
    readonly warnings: readonly string[];
  };
  readonly accessibility: {
    readonly sources: number;
    readonly labels: number;
    readonly focusScopes: number;
    readonly reducedMotion: boolean;
    readonly reducedFlash: boolean;
    readonly highContrast: boolean;
    readonly pauseControls: boolean;
    readonly warnings: readonly string[];
  };
  readonly warnings: readonly string[];
}

type NormalizedGameEventLog = {
  readonly configured: boolean;
  readonly events: readonly GameEventRecord[];
  readonly types: readonly string[];
  readonly last?: GameEventRecord;
};

function collectRuntimeNodeDebugLabels(
  ids: readonly string[],
  nodes: readonly unknown[] = []
): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const value of nodes) {
    if (!value || typeof value !== "object") continue;
    const node = value as {
      readonly id?: unknown;
      readonly debugLabel?: unknown;
      readonly name?: unknown;
      readonly kind?: unknown;
    };
    if (typeof node.id !== "string") continue;
    if (typeof node.debugLabel === "string") labels[node.id] = node.debugLabel;
    else {
      const kind = typeof node.kind === "string" ? node.kind : "runtime";
      const name = typeof node.name === "string" && node.name ? `:${node.name}` : "";
      labels[node.id] = `${kind}${name}#${node.id}`;
    }
  }
  for (const id of ids) {
    if (!labels[id]) labels[id] = `runtime:${id}`;
  }
  return labels;
}

export function collectGameRuntimeEvidence(
  app: GameRuntimeEvidenceApp,
  options: GameRuntimeEvidenceOptions = {}
): GameRuntimeEvidence {
  const ids = app.nodes?.ids() ?? [];
  const nodeDebugLabels = collectRuntimeNodeDebugLabels(ids, app.nodes?.all?.());
  const inputSnapshot = options.input?.snapshot();
  const bodies = normalizeBodies(options.bodies);
  const collisionSnapshot = normalizeCollisionWorld(options.collisionWorld);
  const combatSnapshot = options.combat?.snapshot();
  const eventLog = normalizeGameEvents(options.events);
  const effectsSnapshot = options.effects?.snapshot();
  const cameraSnapshot = options.camera?.snapshot();
  const errors = options.errors ?? [];
  const sourceMode = options.source?.mode ?? "mounted-runtime";
  const expectsGame = options.source?.expectsGame ?? true;
  const hudBindings = options.hud ?? [];
  const accessibilitySources = options.accessibility ?? [];
  const ownership = collectSubsystemOwnership({
    ids,
    inputConfigured: Boolean(options.input),
    bodiesConfigured: bodies.length > 0,
    collisionConfigured: Boolean(options.collisionWorld),
    combatConfigured: Boolean(options.combat),
    eventsConfigured: eventLog.configured,
    effectsConfigured: Boolean(options.effects),
    cameraConfigured: Boolean(options.camera),
    animationConfigured: Boolean(options.animation),
    assetsConfigured: Boolean(options.assets),
    stageConfigured: Boolean(options.stage),
    hudConfigured: hudBindings.length > 0,
    accessibilityConfigured: accessibilitySources.length > 0,
    frameAdvanced: (app.runtime?.frame ?? 0) > 0,
    additional: options.ownership
  });
  const hudWarnings = collectHudWarnings(hudBindings, expectsGame);
  const accessibilityWarnings = collectAccessibilityWarnings(accessibilitySources, expectsGame);
  const warnings = [
    ...(ids.length === 0 && expectsGame ? ["No runtime nodes were registered. Add .runtime(game.runtimeNode(\"id\")) to mutable scene nodes."] : []),
    ...(app.runtime && app.runtime.frame <= 0 && sourceMode !== "scene-source" ? ["Frame loop has not advanced yet. Call app.step(dt) or resume the app before collecting runtime evidence."] : []),
    ...(options.stage?.warnings ?? []),
    ...hudWarnings,
    ...accessibilityWarnings,
    ...((options.assets?.missingAssets ?? []).map((asset) => `Missing typed asset: ${asset}`)),
    ...((options.renderer?.assetFailures ?? []).map((asset) => `Renderer asset failure: ${asset}`)),
    ...((options.audio?.errors ?? []).map((error) => `Audio error: ${error}`)),
    ...(errors.map((error) => `${error.severity.toUpperCase()} ${error.code}: ${error.message}`))
  ];
  return {
    kind: "aura-game-runtime-evidence",
    source: {
      kind: "aura-game-runtime-source-evidence",
      mode: sourceMode,
      expectsGame,
      label: options.source?.label,
      aura3dOwned: ownership.filter((entry) => entry.owner === "aura3d").map((entry) => entry.subsystem),
      appOwned: ownership.filter((entry) => entry.owner === "app").map((entry) => entry.subsystem),
      shared: ownership.filter((entry) => entry.owner === "shared").map((entry) => entry.subsystem)
    },
    ownership,
    loop: {
      frame: app.runtime?.frame ?? 0,
      time: app.runtime?.time ?? 0,
      fixedDt: app.runtime?.fixedDt,
      alpha: app.runtime?.alpha,
      paused: app.runtime?.paused ?? true
    },
    runtimeNodes: {
      count: ids.length,
      ids,
      debugLabels: nodeDebugLabels,
      runtimeUpdatesReconstructScene: false,
      sceneReconstructionRequired: false
    },
    systems: {
      mutableNodes: ids.length > 0,
      frameLoop: (app.runtime?.frame ?? 0) > 0,
      inputPlan: Boolean(options.input),
      physicsPlan: bodies.length > 0,
      animationPlan: Boolean(options.animation),
      effectsPlan: Boolean(options.effects),
      cameraPlan: Boolean(options.camera),
      collisionPlan: Boolean(options.combat) || Boolean(options.collisionWorld),
      stagePlan: Boolean(options.stage)
    },
    input: {
      configured: Boolean(options.input),
      actions: Object.keys(options.input?.actions ?? {}),
      axes: Object.keys(options.input?.axes ?? {}),
      activeBindings: inputSnapshot?.activeBindings ?? [],
      frame: inputSnapshot?.frame ?? 0
    },
    physics: {
      kinematicBodies: bodies.length,
      groundedBodies: bodies.filter((body) => body.grounded).length
    },
    movement: {
      bodies: bodies.length,
      groundedBodies: bodies.filter((body) => body.grounded).length,
      airborneBodies: bodies.filter((body) => !body.grounded).length,
      movingBodies: bodies.filter((body) => {
        const velocity = body.velocity;
        return Math.abs(velocity[0]) + Math.abs(velocity[1]) + Math.abs(velocity[2]) > 0.0001;
      }).length
    },
    collision: {
      collisionWorld: Boolean(options.collisionWorld),
      backend: collisionSnapshot?.backend,
      combatWorld: Boolean(options.combat),
      bodies: collisionSnapshot?.bodies.length ?? 0,
      contacts: collisionSnapshot?.contacts.length ?? 0,
      sensorContacts: collisionSnapshot?.contacts.filter((contact) => contact.sensor).length ?? 0,
      actors: combatSnapshot?.actors.length ?? 0,
      activeAttacks: combatSnapshot?.activeAttacks.length ?? 0,
      events: combatSnapshot?.events.length ?? 0
    },
    events: {
      configured: eventLog.configured,
      count: eventLog.events.length,
      types: eventLog.types,
      last: eventLog.last
    },
    animation: {
      controllers: options.animation?.controllers ?? 0,
      activeClips: options.animation?.activeClips ?? [],
      eventCount: options.animation?.eventCount ?? 0
    },
    renderer: {
      backend: options.renderer?.backend,
      drawCalls: options.renderer?.drawCalls,
      frameTimeMs: options.renderer?.frameTimeMs,
      renderSize: options.renderer?.renderSize,
      assetFailures: options.renderer?.assetFailures ?? [],
      contextLost: options.renderer?.contextLost ?? false
    },
    audio: {
      unlocked: options.audio?.unlocked ?? false,
      muted: options.audio?.muted ?? false,
      cuesTriggered: options.audio?.cuesTriggered ?? [],
      musicPlaying: options.audio?.musicPlaying ?? false,
      errors: options.audio?.errors ?? []
    },
    errors,
    effects: {
      active: effectsSnapshot?.active ?? 0,
      spawned: effectsSnapshot?.spawned ?? 0,
      pooled: effectsSnapshot?.pooled ?? 0
    },
    camera: {
      active: Boolean(options.camera),
      fov: cameraSnapshot?.fov,
      zoom: cameraSnapshot?.zoom,
      shake: cameraSnapshot?.shake,
      reducedMotion: cameraSnapshot?.reducedMotion
    },
    assets: {
      typedAssets: options.assets?.typedAssets ?? 0,
      missingAssets: options.assets?.missingAssets ?? []
    },
    stage: {
      id: options.stage?.id,
      safeZones: options.stage?.safeZones ?? false,
      bounds: options.stage?.bounds,
      warnings: options.stage?.warnings ?? []
    },
    hud: {
      bindings: hudBindings.length,
      kinds: unique(hudBindings.map((binding) => binding.binding)),
      targetIds: unique(hudBindings.map((binding) => binding.targetId).filter((targetId): targetId is string => Boolean(targetId))),
      debugToggles: hudBindings.filter((binding) => binding.binding === "debug-toggle").length,
      interactive: hudBindings.filter((binding) => binding.interactive).length,
      warnings: hudWarnings
    },
    accessibility: {
      sources: accessibilitySources.length,
      labels: accessibilitySources.filter((source) => source.feature === "label").length,
      focusScopes: accessibilitySources.filter((source) => source.feature === "focus").length,
      reducedMotion: accessibilitySources.some((source) => source.feature === "reduced-motion"),
      reducedFlash: accessibilitySources.some((source) => source.feature === "reduced-flash"),
      highContrast: accessibilitySources.some((source) => source.feature === "high-contrast"),
      pauseControls: accessibilitySources.some((source) => source.feature === "pause-controls"),
      warnings: accessibilityWarnings
    },
    warnings
  };
}

function normalizeBodies(bodies: GameRuntimeEvidenceOptions["bodies"]): readonly GameKinematicBody[] {
  if (!bodies) return [];
  return Array.isArray(bodies) ? bodies : Object.values(bodies);
}

function normalizeCollisionWorld(world: GameRuntimeEvidenceOptions["collisionWorld"]): GameCollisionWorldSnapshot | undefined {
  if (!world) return undefined;
  if ("snapshot" in world) return world.snapshot();
  return world;
}

function isGameEventRecordArray(events: NonNullable<GameRuntimeEvidenceOptions["events"]>): events is readonly GameEventRecord[] {
  return Array.isArray(events);
}

function isGameEventLog(events: NonNullable<GameRuntimeEvidenceOptions["events"]>): events is GameEventLog {
  return typeof (events as GameEventLog).snapshot === "function";
}

function normalizeGameEvents(events: GameRuntimeEvidenceOptions["events"]): NormalizedGameEventLog {
  if (!events) {
    return {
      configured: false,
      events: [],
      types: []
    };
  }
  let records: readonly GameEventRecord[];
  if (isGameEventRecordArray(events)) {
    records = events;
  } else if (isGameEventLog(events)) {
    records = events.snapshot().events;
  } else {
    records = events.events;
  }
  return {
    configured: true,
    events: [...records],
    types: unique(records.map((event) => event.type)),
    last: records[records.length - 1]
  };
}

function collectSubsystemOwnership(options: {
  readonly ids: readonly string[];
  readonly inputConfigured: boolean;
  readonly bodiesConfigured: boolean;
  readonly collisionConfigured: boolean;
  readonly combatConfigured: boolean;
  readonly eventsConfigured: boolean;
  readonly effectsConfigured: boolean;
  readonly cameraConfigured: boolean;
  readonly animationConfigured: boolean;
  readonly assetsConfigured: boolean;
  readonly stageConfigured: boolean;
  readonly hudConfigured: boolean;
  readonly accessibilityConfigured: boolean;
  readonly frameAdvanced: boolean;
  readonly additional?: readonly GameRuntimeSubsystemOwnership[];
}): readonly GameRuntimeSubsystemOwnership[] {
  const defaults: GameRuntimeSubsystemOwnership[] = [
    {
      subsystem: "runtime-nodes",
      owner: "aura3d",
      configured: options.ids.length > 0,
      evidence: "Aura3D registers scene nodes marked with .runtime(game.runtimeNode(id)); app code mutates the returned handles."
    },
    {
      subsystem: "frame-loop",
      owner: "aura3d",
      configured: options.frameAdvanced,
      evidence: "Aura3D owns app.onFrame(), app.pause(), app.resume(), and app.step(); app code owns per-frame gameplay decisions."
    },
    {
      subsystem: "input",
      owner: "app",
      configured: options.inputConfigured,
      evidence: "App code declares action maps, axes, buffering, combos, and when input.update(dt) is called."
    },
    {
      subsystem: "kinematic-bodies",
      owner: "app",
      configured: options.bodiesConfigured,
      evidence: "App code owns gameplay body state and syncs body snapshots to Aura3D runtime node handles."
    },
    {
      subsystem: "collision",
      owner: "shared",
      configured: options.collisionConfigured,
      evidence: "Aura3D provides game.collisionWorld() queries/events; app code owns game-specific collision responses."
    },
    {
      subsystem: "combat",
      owner: "app",
      configured: options.combatConfigured,
      evidence: "App code owns actors, teams, hitboxes, move timing, damage, guard, meter, and combat event handling."
    },
    {
      subsystem: "events",
      owner: "app",
      configured: options.eventsConfigured,
      evidence: "App code owns genre-specific score/objective/event semantics; Aura3D event-log helpers type them for evidence."
    },
    {
      subsystem: "effects",
      owner: "shared",
      configured: options.effectsConfigured,
      evidence: "Aura3D provides pooled effect helpers; app code decides when gameplay events spawn or suppress effects."
    },
    {
      subsystem: "camera",
      owner: "shared",
      configured: options.cameraConfigured,
      evidence: "Aura3D provides camera director math; app code supplies targets and applies camera state to the route."
    },
    {
      subsystem: "animation",
      owner: "shared",
      configured: options.animationConfigured,
      evidence: "Aura3D stores animation clips on runtime nodes; app code chooses clips, restart rules, and timing."
    },
    {
      subsystem: "assets",
      owner: "aura3d",
      configured: options.assetsConfigured,
      evidence: "Aura3D typed assets prove catalog/manifest provenance; app code imports typed assets instead of string ids."
    },
    {
      subsystem: "stage",
      owner: "shared",
      configured: options.stageConfigured,
      evidence: "Aura3D stage helpers can provide safe bounds; app code owns game-specific rules inside those bounds."
    },
    {
      subsystem: "hud",
      owner: "app",
      configured: options.hudConfigured,
      evidence: "App code owns DOM/text rendering; Aura3D source helpers type HUD bindings for evidence and diagnostics."
    },
    {
      subsystem: "accessibility",
      owner: "app",
      configured: options.accessibilityConfigured,
      evidence: "App code owns labels, focus, contrast, and pause UI; Aura3D helpers expose source evidence and reduced-motion/reduced-flash flags."
    }
  ];
  return [...defaults, ...(options.additional ?? [])];
}

function collectHudWarnings(bindings: readonly GameHudBindingDescriptor[], expectsGame: boolean): readonly string[] {
  if (!expectsGame) return [];
  if (bindings.length === 0) return ["No HUD source bindings were supplied. Add game.hud helpers for score/objective/event-log or fighting health/meter/timer/combo/round/debug toggles."];
  const present = new Set(bindings.map((binding) => binding.binding));
  const fightingRequired: readonly GameHudBinding["binding"][] = ["health", "meter", "timer", "combo", "round", "debug-toggle"];
  const genericRequired: readonly GameHudBinding["binding"][] = ["score", "objective", "event-log"];
  const hasFightingHud = fightingRequired.every((binding) => present.has(binding));
  const hasGenericHud = genericRequired.every((binding) => present.has(binding));
  if (hasFightingHud || hasGenericHud) return [];
  const missingFighting = fightingRequired.filter((binding) => !present.has(binding)).join(", ");
  const missingGeneric = genericRequired.filter((binding) => !present.has(binding)).join(", ");
  return [
    `HUD source evidence lacks a complete binding set. Provide either fighting bindings missing [${missingFighting}] or generic game bindings missing [${missingGeneric}].`
  ];
}

function collectAccessibilityWarnings(sources: readonly GameAccessibilitySource[], expectsGame: boolean): readonly string[] {
  if (!expectsGame) return [];
  if (sources.length === 0) return ["No accessibility source helpers were supplied. Add labels, focus, reduced-motion, reduced-flash, high-contrast, and pause-controls evidence."];
  const required: readonly GameAccessibilitySource["feature"][] = ["label", "focus", "reduced-motion", "reduced-flash", "high-contrast", "pause-controls"];
  const present = new Set(sources.map((source) => source.feature));
  return required
    .filter((feature) => !present.has(feature))
    .map((feature) => `Missing accessibility ${feature} source evidence.`);
}

export function unique<T extends string>(values: readonly T[]): readonly T[] {
  return [...new Set(values)].sort();
}

/**
 * Bridge for the lean `createAuraApp` facade: before the renderer mounts (or in Node, where it never mounts) the
 * facade reads this collector so `app.evidence(options)` still reports the runtime nodes, frame clock and every
 * subsystem the caller passed, without a static import edge from the minimal app path.
 */
export const GAME_RUNTIME_EVIDENCE_COLLECTOR_KEY = Symbol.for("aura3d.game.collectRuntimeEvidence");
(globalThis as Record<symbol, unknown>)[GAME_RUNTIME_EVIDENCE_COLLECTOR_KEY] = collectGameRuntimeEvidence;
