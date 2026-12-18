/**
 * Aura3D 6.4.2 — UE5 Pillar 8 Public `net` Namespace Builders (`net.room`, `net.sync`, `net.predict`).
 *
 * Pure, zero top-level side effects, zero Three.js. WP-18 wires `net`, `netRoom`, `netSync`,
 * `netPredict`, and backing replication/rollback types into `@aura3d/engine`.
 */

import {
  AckSlidingWindow,
  BitPacker,
  ClientPredictionController,
  ColumnarStateSync,
  DATAGRAM_HEADER_BYTES,
  DEFAULT_PROTO_ID,
  FixedQ16,
  FrameBuffer,
  HitboxHistoryVault,
  InMemoryLoopbackNetwork,
  InMemoryLoopbackTransport,
  MultiplayerRoom,
  RollbackSession,
  SnapshotVault,
  StateView,
  UNRELIABLE_DATACHANNEL_CONFIG,
  compressInputFrames,
  createTransportConfig,
  decodeDatagramHeader,
  decompressInputFrames,
  encodeDatagramHeader,
  fnv1a32,
  issueRoleCertificate,
  lerpAngle,
  rewindAndRaycastHitbox,
  runSyncTest,
  seqDiff,
  seqGreaterThan,
  slerpQuat,
  verifyRoleCertificate,
  type AckProcessResult,
  type ClientPredictionOptions,
  type ColumnarSyncOptions,
  type DatagramHeader,
  type DecodedEntityDelta,
  type DecodedStateDelta,
  type GossipEntry,
  type HitboxFrame,
  type HitboxPose,
  type LoopbackLinkOptions,
  type MultiplayerRoomOptions,
  type NetChannelReliability,
  type NetDataChannelConfig,
  type NetPacketHandler,
  type NetQuat,
  type NetRole,
  type NetTransport,
  type NetTransportDescriptor,
  type NetTransportKind,
  type NetTransportStats,
  type NetVec3,
  type PredictedTransformState,
  type ReconcileReport,
  type RoleCertificate,
  type RollbackSessionOptions,
  type RollbackStats,
  type RollbackStepFn,
  type SnapshotEntry,
  type SnapshotVaultOptions,
  type StateFieldSpec,
  type SubTickHitResult,
  type SyncTestOptions,
  type SyncTestResult
} from "../net/MultiplayerReplication.js";

/* ========================================================================= */
/* 1. net.room (`netRoom`)                                                   */
/* ========================================================================= */

export interface NetRoomOptions {
  readonly roomId: string;
  readonly peerId?: string;
  readonly transport?: NetTransportKind | NetTransport;
  readonly endpoint?: string;
  readonly network?: InMemoryLoopbackNetwork;
  readonly loopback?: LoopbackLinkOptions;
  readonly protoId?: number;
  readonly authSecret?: string;
  readonly gossipFanout?: number;
  readonly maxPeers?: number;
  readonly tickRate?: number;
}

export interface AuraNetRoomMetadata {
  readonly kind: "aura-net-room";
  readonly roomId: string;
  readonly peerId: string;
  readonly transportKind: NetTransportKind;
  readonly endpoint?: string;
  readonly datachannelConfig: NetDataChannelConfig;
  readonly protoId: number;
  readonly tickRate: number;
  readonly maxPeers: number;
  readonly gossipFanout: number;
}

export interface AuraNetRoomHandle {
  readonly kind: "aura-net-room";
  readonly roomId: string;
  readonly transportKind: NetTransportKind;
  readonly transportDescriptor: NetTransportDescriptor;
  readonly datachannelConfig: NetDataChannelConfig;
  readonly tickRate: number;
  readonly maxPeers: number;
  readonly room: MultiplayerRoom;
  readonly transport: NetTransport;
  readonly network: InMemoryLoopbackNetwork | null;
  issueHostCertificate(peerId: string, nowMs: number, ttlMs?: number, epoch?: number): RoleCertificate;
  acceptRoleCertificate(cert: RoleCertificate, nowMs: number): boolean;
  getHostCertificate(): RoleCertificate | null;
  sendDatagram(toPeerId: string, body: Uint8Array, nowMs?: number): DatagramHeader;
  onDatagram(
    handler: (fromPeerId: string, header: DatagramHeader, body: Uint8Array, ack: AckProcessResult) => void
  ): () => void;
  appendGossipEvent(topic: string, payload: Uint8Array): GossipEntry;
  runGossipAntiEntropyRound(nowMs?: number): number;
  getGossipCursorVector(): Readonly<Record<string, number>>;
  getGossipEntries(originPeerId?: string): readonly GossipEntry[];
  getAckWindow(peerId: string): AckSlidingWindow;
  close(): void;
  toJSON(): AuraNetRoomMetadata;
}

function isNetTransport(value: unknown): value is NetTransport {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as NetTransport).send === "function" &&
    typeof (value as NetTransport).onPacket === "function" &&
    typeof (value as NetTransport).kind === "string"
  );
}

/** `net.room(options)` — pluggable transport room with 12-byte 33-packet ACK framing, signed host RoleCertificate & gossip anti-entropy. */
export function netRoom(options: NetRoomOptions): AuraNetRoomHandle {
  if (!options || typeof options.roomId !== "string" || !options.roomId.trim()) {
    throw new RangeError("netRoom requires a non-empty roomId.");
  }
  const tickRate = options.tickRate ?? 60;
  if (!Number.isFinite(tickRate) || tickRate <= 0 || tickRate > 1000) {
    throw new RangeError(`netRoom tickRate must be in (0, 1000] (got ${String(tickRate)}).`);
  }
  const maxPeers = options.maxPeers ?? 16;
  if (!Number.isInteger(maxPeers) || maxPeers < 2 || maxPeers > 1024) {
    throw new RangeError(`netRoom maxPeers must be an integer in [2, 1024] (got ${String(maxPeers)}).`);
  }

  let transport: NetTransport;
  let transportKind: NetTransportKind;
  let ownedNetwork: InMemoryLoopbackNetwork | null = null;
  if (isNetTransport(options.transport)) {
    transport = options.transport;
    transportKind = options.transport.kind;
  } else {
    transportKind = options.transport ?? "loopback";
    createTransportConfig(transportKind, options.endpoint);
    const netBus = options.network ?? new InMemoryLoopbackNetwork(options.loopback);
    ownedNetwork = options.network ? null : netBus;
    const peerId = options.peerId?.trim() || "local-peer";
    transport = netBus.createPeer(peerId);
  }

  const transportDescriptor = createTransportConfig(transportKind, options.endpoint);
  const room = new MultiplayerRoom({
    roomId: options.roomId.trim(),
    transport,
    protoId: options.protoId,
    authSecret: options.authSecret,
    gossipFanout: options.gossipFanout
  });

  return {
    kind: "aura-net-room",
    roomId: room.roomId,
    transportKind,
    transportDescriptor,
    datachannelConfig: UNRELIABLE_DATACHANNEL_CONFIG,
    tickRate,
    maxPeers,
    room,
    transport,
    network: ownedNetwork,
    issueHostCertificate: (peerId, nowMs, ttlMs, epoch) => room.issueHostCertificate(peerId, nowMs, ttlMs, epoch),
    acceptRoleCertificate: (cert, nowMs) => room.acceptRoleCertificate(cert, nowMs),
    getHostCertificate: () => room.getHostCertificate(),
    sendDatagram: (toPeerId, body, nowMs) => room.sendDatagram(toPeerId, body, nowMs),
    onDatagram: (handler) => room.onDatagram(handler),
    appendGossipEvent: (topic, payload) => room.appendGossipEvent(topic, payload),
    runGossipAntiEntropyRound: (nowMs) => room.runGossipAntiEntropyRound(nowMs),
    getGossipCursorVector: () => room.getGossipCursorVector(),
    getGossipEntries: (originPeerId) => room.getGossipEntries(originPeerId),
    getAckWindow: (peerId) => room.getAckWindow(peerId),
    close: () => {
      room.close();
      if (ownedNetwork) transport.close();
    },
    toJSON: () => ({
      kind: "aura-net-room",
      roomId: room.roomId,
      peerId: transport.localPeerId,
      transportKind,
      endpoint: options.endpoint,
      datachannelConfig: UNRELIABLE_DATACHANNEL_CONFIG,
      protoId: room.protoId,
      tickRate,
      maxPeers,
      gossipFanout: room.gossipFanout
    })
  };
}

/* ========================================================================= */
/* 2. net.sync (`netSync`)                                                   */
/* ========================================================================= */

export interface NetTransformSnapshot {
  readonly position: NetVec3;
  readonly rotation?: NetQuat;
  readonly yaw?: number;
  readonly pitch?: number;
}

export interface NetSyncOptions extends ColumnarSyncOptions {
  readonly tickRate?: number;
  readonly targetBufferTicks?: number;
  readonly maxSnapshots?: number;
  readonly smoothRate?: number;
}

export interface AuraNetSyncMetadata {
  readonly kind: "aura-net-sync";
  readonly tickRate: number;
  readonly maxEntities: number;
  readonly tickCapacity: number;
  readonly tickStrideBytes: number;
  readonly fieldCount: number;
  readonly targetBufferTicks: number;
}

export interface AuraNetSyncHandle {
  readonly kind: "aura-net-sync";
  readonly tickRate: number;
  readonly sync: ColumnarStateSync;
  readonly vault: SnapshotVault<NetTransformSnapshot>;
  createView(): StateView;
  beginTick(tick: number): void;
  recordEntity(tick: number, entityId: number, state: Readonly<Record<string, number | boolean>>): void;
  encodeDelta(targetTick: number, baselineTick?: number, view?: StateView): Uint8Array;
  decodeDelta(bytes: Uint8Array): DecodedStateDelta;
  pushSnapshot(entry: SnapshotEntry<NetTransformSnapshot>, arrivalTimeMs?: number): void;
  sampleSnapshot(
    renderTimeMs: number,
    interpolate?: (a: NetTransformSnapshot, b: NetTransformSnapshot, alpha: number) => NetTransformSnapshot
  ): { readonly state: NetTransformSnapshot; readonly alpha: number; readonly evalTimeMs: number } | null;
  toJSON(): AuraNetSyncMetadata;
}

export function interpolateTransformSnapshot(
  a: NetTransformSnapshot,
  b: NetTransformSnapshot,
  alpha: number
): NetTransformSnapshot {
  const position: NetVec3 = [
    a.position[0] + (b.position[0] - a.position[0]) * alpha,
    a.position[1] + (b.position[1] - a.position[1]) * alpha,
    a.position[2] + (b.position[2] - a.position[2]) * alpha
  ];
  const rotation = a.rotation && b.rotation ? slerpQuat(a.rotation, b.rotation, alpha) : (b.rotation ?? a.rotation);
  const yaw = a.yaw !== undefined && b.yaw !== undefined ? lerpAngle(a.yaw, b.yaw, alpha) : (b.yaw ?? a.yaw);
  const pitch = a.pitch !== undefined && b.pitch !== undefined ? lerpAngle(a.pitch, b.pitch, alpha) : (b.pitch ?? a.pitch);
  return { position, ...(rotation ? { rotation } : {}), ...(yaw !== undefined ? { yaw } : {}), ...(pitch !== undefined ? { pitch } : {}) };
}

/** `net.sync(options)` — columnar quantized byte-memcmp delta sync + O(1) StateView + adaptive 3-tick SnapshotVault. */
export function netSync(options: NetSyncOptions): AuraNetSyncHandle {
  if (!options || typeof options !== "object") {
    throw new RangeError("netSync requires an options object.");
  }
  const tickRate = options.tickRate ?? 60;
  if (!Number.isFinite(tickRate) || tickRate <= 0 || tickRate > 1000) {
    throw new RangeError(`netSync tickRate must be in (0, 1000] (got ${String(tickRate)}).`);
  }
  const sync = new ColumnarStateSync({
    fields: options.fields,
    maxEntities: options.maxEntities,
    tickCapacity: options.tickCapacity
  });
  const vault = new SnapshotVault<NetTransformSnapshot>({
    targetBufferTicks: options.targetBufferTicks ?? 3,
    tickDurationMs: 1000 / tickRate,
    maxSnapshots: options.maxSnapshots,
    smoothRate: options.smoothRate
  });

  return {
    kind: "aura-net-sync",
    tickRate,
    sync,
    vault,
    createView: () => new StateView(sync.maxEntities),
    beginTick: (tick) => sync.beginTick(tick),
    recordEntity: (tick, entityId, state) => sync.recordEntity(tick, entityId, state),
    encodeDelta: (targetTick, baselineTick, view) => sync.encodeDelta(targetTick, baselineTick, view),
    decodeDelta: (bytes) => sync.decodeDelta(bytes),
    pushSnapshot: (entry, arrivalTimeMs) => vault.push(entry, arrivalTimeMs),
    sampleSnapshot: (renderTimeMs, interpolate = interpolateTransformSnapshot) => vault.sample(renderTimeMs, interpolate),
    toJSON: () => ({
      kind: "aura-net-sync",
      tickRate,
      maxEntities: sync.maxEntities,
      tickCapacity: sync.capacity,
      tickStrideBytes: sync.tickStride,
      fieldCount: sync.fields.length,
      targetBufferTicks: vault.targetBufferTicks
    })
  };
}

/* ========================================================================= */
/* 3. net.predict (`netPredict`)                                             */
/* ========================================================================= */

export interface NetPredictClientServerOptions<TInput, TState extends PredictedTransformState>
  extends ClientPredictionOptions<TInput, TState> {
  readonly mode: "client-server";
  readonly hitboxWindowMs?: number;
}

export interface NetPredictRollbackOptions extends RollbackSessionOptions {
  readonly mode: "rollback";
}

export type NetPredictOptions<
  TInput = unknown,
  TState extends PredictedTransformState = PredictedTransformState
> = NetPredictClientServerOptions<TInput, TState> | NetPredictRollbackOptions;

export interface AuraNetPredictClientServerHandle<TInput, TState extends PredictedTransformState> {
  readonly kind: "aura-net-predict";
  readonly mode: "client-server";
  readonly controller: ClientPredictionController<TInput, TState>;
  readonly hitboxes: HitboxHistoryVault;
  predictTick(tick: number, input: TInput, dtSeconds: number): TState;
  reconcile(authoritativeTick: number, authoritativeState: TState, dtSeconds: number): ReconcileReport;
  advanceVisualCorrection(dtSeconds: number): NetVec3;
  getVisualPosition(): NetVec3;
  registerPrespawn(localId: string, state: TState): void;
  bindPrespawn(localId: string, serverEntityId: number): boolean;
  getBoundServerEntityId(localId: string): number | undefined;
  recordHitboxFrame(frame: HitboxFrame): void;
  rewindAndRaycast(origin: NetVec3, dir: NetVec3, shotTimeMs: number, maxDistance?: number): SubTickHitResult;
  toJSON(): { readonly kind: "aura-net-predict"; readonly mode: "client-server"; readonly hitboxWindowMs: number };
}

export interface AuraNetPredictRollbackHandle {
  readonly kind: "aura-net-predict";
  readonly mode: "rollback";
  readonly session: RollbackSession;
  readonly fixed: typeof FixedQ16;
  advanceFrame(localInput: number, nowMs?: number): { readonly frame: number; readonly checksum: number };
  flushInputs(nowMs?: number): void;
  receiveRemoteInputs(
    playerIndex: number,
    startFrame: number,
    inputs: Uint32Array | readonly number[],
    remoteAckedLocalFrame?: number,
    checksumFrame?: number,
    checksumValue?: number
  ): { readonly rolledBack: boolean; readonly rollbackDepth: number };
  canAdvance(): boolean;
  getState(): Int32Array;
  getChecksum(frame?: number): number | undefined;
  getStats(): RollbackStats;
  runSyncTest(
    frames: number,
    checkDistance: number,
    inputGenerator?: (frame: number, playerIndex: number) => number
  ): SyncTestResult;
  close(): void;
  toJSON(): {
    readonly kind: "aura-net-predict";
    readonly mode: "rollback";
    readonly playerCount: number;
    readonly localPlayerIndex: number;
    readonly maxRollbackFrames: number;
    readonly inputDelay: number;
  };
}

export function netPredict<TInput, TState extends PredictedTransformState>(
  options: NetPredictClientServerOptions<TInput, TState>
): AuraNetPredictClientServerHandle<TInput, TState>;
export function netPredict(options: NetPredictRollbackOptions): AuraNetPredictRollbackHandle;
export function netPredict<TInput, TState extends PredictedTransformState>(
  options: NetPredictOptions<TInput, TState>
): AuraNetPredictClientServerHandle<TInput, TState> | AuraNetPredictRollbackHandle {
  if (!options || typeof options !== "object") {
    throw new RangeError("netPredict requires an options object with mode \"client-server\" or \"rollback\".");
  }
  if (options.mode === "client-server") {
    if (typeof options.stepFn !== "function") {
      throw new RangeError("netPredict client-server mode requires a stepFn.");
    }
    const controller = new ClientPredictionController(options);
    const hitboxes = new HitboxHistoryVault(options.hitboxWindowMs ?? 1000);
    return {
      kind: "aura-net-predict",
      mode: "client-server",
      controller,
      hitboxes,
      predictTick: (tick, input, dt) => controller.predictTick(tick, input, dt),
      reconcile: (authTick, authState, dt) => controller.reconcile(authTick, authState, dt),
      advanceVisualCorrection: (dt) => controller.advanceVisualCorrection(dt),
      getVisualPosition: () => controller.getVisualPosition(),
      registerPrespawn: (localId, state) => controller.registerPrespawn(localId, state),
      bindPrespawn: (localId, serverEntityId) => controller.bindPrespawn(localId, serverEntityId),
      getBoundServerEntityId: (localId) => controller.getBoundServerEntityId(localId),
      recordHitboxFrame: (frame) => hitboxes.record(frame),
      rewindAndRaycast: (origin, dir, shotTimeMs, maxDistance) =>
        hitboxes.rewindAndRaycast(origin, dir, shotTimeMs, maxDistance),
      toJSON: () => ({ kind: "aura-net-predict", mode: "client-server", hitboxWindowMs: hitboxes.maxWindowMs })
    };
  }
  if (options.mode === "rollback") {
    if (typeof options.stepFn !== "function") {
      throw new RangeError("netPredict rollback mode requires a stepFn.");
    }
    const initialCopy = new Int32Array(options.initialState);
    const session = new RollbackSession(options);
    return {
      kind: "aura-net-predict",
      mode: "rollback",
      session,
      fixed: FixedQ16,
      advanceFrame: (localInput, nowMs) => session.advanceFrame(localInput, nowMs),
      flushInputs: (nowMs) => session.flushInputs(nowMs),
      receiveRemoteInputs: (playerIndex, startFrame, inputs, ack, cFrame, cVal) =>
        session.receiveRemoteInputs(playerIndex, startFrame, inputs, ack, cFrame, cVal),
      canAdvance: () => session.canAdvance(),
      getState: () => session.getState(),
      getChecksum: (frame) => session.getChecksum(frame),
      getStats: () => session.getStats(),
      runSyncTest: (frames, checkDistance, inputGenerator) =>
        runSyncTest({
          initialState: new Int32Array(initialCopy),
          frames,
          checkDistance,
          playerCount: session.playerCount,
          stepFn: options.stepFn,
          inputGenerator
        }),
      close: () => session.close(),
      toJSON: () => ({
        kind: "aura-net-predict",
        mode: "rollback",
        playerCount: session.playerCount,
        localPlayerIndex: session.localPlayerIndex,
        maxRollbackFrames: session.maxRollbackFrames,
        inputDelay: session.inputDelay
      })
    };
  }
  throw new RangeError(`Unsupported netPredict mode "${String((options as { mode?: unknown }).mode)}".`);
}

/* ========================================================================= */
/* 4. Public `net` Namespace & Re-Exports (for WP-18 Barrel Wiring)          */
/* ========================================================================= */

export const net = Object.freeze({
  room: netRoom,
  sync: netSync,
  predict: netPredict,
  fixed: FixedQ16,
  syncTest: runSyncTest,
  rewindHitbox: rewindAndRaycastHitbox,
  createLoopbackPair: InMemoryLoopbackTransport.createPair,
  createTransportConfig,
  encodeDatagramHeader,
  decodeDatagramHeader,
  compressInputFrames,
  decompressInputFrames,
  lerpAngle,
  slerpQuat,
  fnv1a32
});

export {
  AckSlidingWindow,
  BitPacker,
  ClientPredictionController,
  ColumnarStateSync,
  DATAGRAM_HEADER_BYTES,
  DEFAULT_PROTO_ID,
  FixedQ16,
  FrameBuffer,
  HitboxHistoryVault,
  InMemoryLoopbackNetwork,
  InMemoryLoopbackTransport,
  MultiplayerRoom,
  RollbackSession,
  SnapshotVault,
  StateView,
  UNRELIABLE_DATACHANNEL_CONFIG,
  compressInputFrames,
  createTransportConfig,
  decodeDatagramHeader,
  decompressInputFrames,
  encodeDatagramHeader,
  fnv1a32,
  issueRoleCertificate,
  lerpAngle,
  rewindAndRaycastHitbox,
  runSyncTest,
  seqDiff,
  seqGreaterThan,
  slerpQuat,
  verifyRoleCertificate
};

export type {
  AckProcessResult,
  ClientPredictionOptions,
  ColumnarSyncOptions,
  DatagramHeader,
  DecodedEntityDelta,
  DecodedStateDelta,
  GossipEntry,
  HitboxFrame,
  HitboxPose,
  LoopbackLinkOptions,
  MultiplayerRoomOptions,
  NetChannelReliability,
  NetDataChannelConfig,
  NetPacketHandler,
  NetQuat,
  NetRole,
  NetTransport,
  NetTransportDescriptor,
  NetTransportKind,
  NetTransportStats,
  NetVec3,
  PredictedTransformState,
  ReconcileReport,
  RoleCertificate,
  RollbackSessionOptions,
  RollbackStats,
  RollbackStepFn,
  SnapshotEntry,
  SnapshotVaultOptions,
  StateFieldSpec,
  SubTickHitResult,
  SyncTestOptions,
  SyncTestResult
};
