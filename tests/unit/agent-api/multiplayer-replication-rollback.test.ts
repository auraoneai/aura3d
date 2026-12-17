import { describe, expect, it } from "vitest";
import {
  AckSlidingWindow,
  BitPacker,
  ClientPredictionController,
  ColumnarStateSync,
  DATAGRAM_HEADER_BYTES,
  FixedQ16,
  FrameBuffer,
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
  interpolateTransformSnapshot,
  issueRoleCertificate,
  lerpAngle,
  net,
  netPredict,
  netRoom,
  netSync,
  rewindAndRaycastHitbox,
  runSyncTest,
  seqDiff,
  seqGreaterThan,
  slerpQuat,
  verifyRoleCertificate,
  type HitboxFrame,
  type PredictedTransformState,
  type StateFieldSpec
} from "../../../packages/engine/src/agent-api/nodes/multiplayerPack.js";

/** Pure deterministic Q16.16 2-player arena sim: [p0x, p0y, p0vx, p0vy, p1x, p1y, p1vx, p1vy, angle]. */
function stepFixedArena(state: Int32Array, inputs: readonly number[], _frame: number): void {
  const dt = FixedQ16.fromFloat(1 / 60);
  const accel = FixedQ16.fromFloat(18);
  const drag = FixedQ16.fromFloat(0.92);
  const gravity = FixedQ16.fromFloat(-24);
  const jumpVel = FixedQ16.fromFloat(9);
  const bound = FixedQ16.fromFloat(20);

  for (let p = 0; p < 2; p++) {
    const base = p * 4;
    const inp = inputs[p] >>> 0;
    let x = state[base];
    let y = state[base + 1];
    let vx = state[base + 2];
    let vy = state[base + 3];

    if ((inp & 0x01) !== 0) vx = FixedQ16.add(vx, FixedQ16.mul(accel, dt));
    if ((inp & 0x02) !== 0) vx = FixedQ16.sub(vx, FixedQ16.mul(accel, dt));
    if ((inp & 0x04) !== 0 && y === 0) vy = jumpVel;

    vx = FixedQ16.mul(vx, drag);
    vy = FixedQ16.add(vy, FixedQ16.mul(gravity, dt));
    x = FixedQ16.clamp(FixedQ16.add(x, FixedQ16.mul(vx, dt)), -bound, bound);
    y = FixedQ16.add(y, FixedQ16.mul(vy, dt));
    if (y < 0) {
      y = 0;
      vy = 0;
    }
    state[base] = x;
    state[base + 1] = y;
    state[base + 2] = vx;
    state[base + 3] = vy;
  }

  // Deterministic elastic collision between players using FixedQ16.sqrt & sin/cos spin.
  const dx = FixedQ16.sub(state[4], state[0]);
  const dy = FixedQ16.sub(state[5], state[1]);
  const distSq = FixedQ16.add(FixedQ16.mul(dx, dx), FixedQ16.mul(dy, dy));
  const minDist = FixedQ16.fromFloat(1.5);
  if (distSq > 0 && distSq < FixedQ16.mul(minDist, minDist)) {
    const dist = FixedQ16.sqrt(distSq);
    if (dist > 0) {
      const push = FixedQ16.div(FixedQ16.sub(minDist, dist), FixedQ16.fromInt(2));
      const nx = FixedQ16.div(dx, dist);
      state[0] = FixedQ16.sub(state[0], FixedQ16.mul(nx, push));
      state[4] = FixedQ16.add(state[4], FixedQ16.mul(nx, push));
    }
  }
  state[8] = FixedQ16.add(state[8], FixedQ16.mul(FixedQ16.fromFloat(0.25), FixedQ16.cos(state[8])));
}

describe("UE5 Pillar 8: Multiplayer Replication, Prediction, Sub-Tick Rewind & GGPO Rollback", () => {
  describe("net.room: 12-byte 33-packet ACK header, RoleCertificate & anti-entropy gossip", () => {
    it("round-trips 12-byte datagram header including uint16/uint32 boundary values", () => {
      const header = { protoId: 0xdeadbeef, seq: 65535, ack: 0, ackBits: 0xa5a55a5a };
      const encoded = encodeDatagramHeader(header);
      expect(encoded.byteLength).toBe(DATAGRAM_HEADER_BYTES);
      expect(encoded.byteLength).toBe(12);
      const decoded = decodeDatagramHeader(encoded);
      expect(decoded).toEqual(header);

      // u16 sequence wraparound arithmetic
      expect(seqGreaterThan(0, 65535)).toBe(true);
      expect(seqGreaterThan(10, 65530)).toBe(true);
      expect(seqGreaterThan(65535, 0)).toBe(false);
      expect(seqDiff(1, 65535)).toBe(2);
    });

    it("tracks all 33 packets (ack + 32 ackBits) under packet loss, out-of-order recovery & eviction", () => {
      const sender = new AckSlidingWindow();
      const receiver = new AckSlidingWindow();
      const dropped = new Set([3, 12, 30]);

      // Send 35 packets (seq 0..34); drop 3, 12, 30 on the wire
      for (let i = 0; i < 35; i++) {
        const hdr = sender.nextHeader(0x41334436, i * 16);
        if (!dropped.has(hdr.seq)) {
          receiver.onReceive(hdr, i * 16 + 20);
        }
      }

      // Receiver's window covers seq 34 (ack) down to seq 2 (32 bits -> 33 total packets!)
      expect(receiver.isRemoteReceived(34)).toBe(true);
      expect(receiver.isRemoteReceived(2)).toBe(true); // bit 31 = 34 - 1 - 31 = 2
      expect(receiver.isRemoteReceived(1)).toBe(false); // outside 33-packet window
      expect(receiver.isRemoteReceived(3)).toBe(false); // dropped
      expect(receiver.isRemoteReceived(12)).toBe(false); // dropped
      expect(receiver.isRemoteReceived(30)).toBe(false); // dropped
      expect(receiver.isRemoteReceived(31)).toBe(true);

      // Late out-of-order arrival of seq 12 recovers its bit inside ackBits
      const lateRes = receiver.onReceive({ protoId: 0x41334436, seq: 12, ack: 0, ackBits: 0 }, 600);
      expect(lateRes.duplicate).toBe(false);
      expect(receiver.isRemoteReceived(12)).toBe(true);

      // Duplicate reception of seq 12 is flagged
      const dupRes = receiver.onReceive({ protoId: 0x41334436, seq: 12, ack: 0, ackBits: 0 }, 605);
      expect(dupRes.duplicate).toBe(true);

      // Receiver sends back ACK header to sender; sender learns acked vs lost (>32 packets old unacked)
      const ackHdr = receiver.nextHeader(0x41334436, 610);
      const senderAck = sender.onReceive(ackHdr, 630);
      expect(senderAck.newlyAcked).toContain(34);
      expect(senderAck.newlyAcked).toContain(12); // recovered via ackBits!
      expect(senderAck.newlyAcked).toContain(2); // bit 31 (33rd packet)!
      expect(senderAck.newlyAcked).not.toContain(3); // still unacked (dropped)
      expect(senderAck.newlyAcked).not.toContain(30); // still unacked (dropped)
      // seq 0 & 1 fell past 32-bit window -> classified lost when unacked in ackHdr
      expect(senderAck.newlyLost).toEqual([0, 1]);
    });

    it("enforces unreliable DataChannel config, signed RoleCertificate authority & gossip anti-entropy recovery", () => {
      for (const kind of ["webtransport", "webrtc", "websocket", "loopback"] as const) {
        const cfg = createTransportConfig(kind, "https://relay.aura3d.local");
        expect(cfg.kind).toBe(kind);
        expect(cfg.datachannelConfig).toEqual({ ordered: false, maxRetransmits: 0 });
        expect(cfg.datachannelConfig).toBe(UNRELIABLE_DATACHANNEL_CONFIG);
      }

      // 3-peer mesh with packet loss healed via fanout gossip anti-entropy
      const bus = new InMemoryLoopbackNetwork({ oneWayLatencyMs: 10, packetLossRate: 0.2, seed: 42 });
      const roomA = netRoom({ roomId: "match-77", peerId: "peer-a", network: bus, authSecret: "s3cr3t-key", gossipFanout: 2 });
      const roomB = netRoom({ roomId: "match-77", peerId: "peer-b", network: bus, authSecret: "s3cr3t-key", gossipFanout: 2 });
      const roomC = netRoom({ roomId: "match-77", peerId: "peer-c", network: bus, authSecret: "s3cr3t-key", gossipFanout: 2 });

      expect(roomA.room).toBeInstanceOf(MultiplayerRoom);
      expect(roomA.datachannelConfig).toEqual({ ordered: false, maxRetransmits: 0 });

      // App datagram delivery over 12-byte ACK header framing
      const receivedBodies: number[][] = [];
      roomB.onDatagram((_from, hdr, body) => {
        if (hdr.protoId === roomA.room.protoId) receivedBodies.push(Array.from(body));
      });
      for (let i = 0; i < 6; i++) roomA.sendDatagram("peer-b", Uint8Array.from([10 + i]), bus.currentTimeMs);
      bus.advance(25);
      expect(receivedBodies.length).toBeGreaterThan(0);

      // Signed host RoleCertificate authority + tamper/expiry/epoch downgrade rejection
      const hostCert = roomA.issueHostCertificate("peer-a", 1000, 30_000, 1);
      expect(verifyRoleCertificate(hostCert, "s3cr3t-key", 1500, "match-77", 1)).toBe(true);
      expect(roomB.acceptRoleCertificate(hostCert, 1500)).toBe(true);
      expect(roomB.getHostCertificate()?.peerId).toBe("peer-a");

      // Tampered peerId fails verification
      const forged = { ...hostCert, peerId: "evil-peer" };
      expect(roomB.acceptRoleCertificate(forged, 1500)).toBe(false);
      // Expired certificate fails
      expect(verifyRoleCertificate(hostCert, "s3cr3t-key", 40_000, "match-77")).toBe(false);
      // Epoch bump succeeds, downgrade rejected
      const migratedCert = issueRoleCertificate({
        roomId: "match-77", peerId: "peer-b", role: "host", epoch: 2,
        issuedAtMs: 2000, ttlMs: 30_000, issuerId: "peer-a", secret: "s3cr3t-key"
      });
      expect(roomB.acceptRoleCertificate(migratedCert, 2100)).toBe(true);
      expect(roomB.acceptRoleCertificate(hostCert, 2200)).toBe(false); // stale epoch 1 < 2

      // Gossip cursor anti-entropy heals missing events across all 3 peers
      roomA.appendGossipEvent("spawn", Uint8Array.from([1, 2, 3]));
      roomA.appendGossipEvent("score", Uint8Array.from([9, 8]));
      roomC.appendGossipEvent("chat", Uint8Array.from([7]));

      for (let round = 0; round < 10; round++) {
        roomA.runGossipAntiEntropyRound(bus.currentTimeMs);
        roomB.runGossipAntiEntropyRound(bus.currentTimeMs);
        roomC.runGossipAntiEntropyRound(bus.currentTimeMs);
        bus.advance(15);
      }

      expect(roomB.getGossipCursorVector()).toEqual({ "peer-a": 2, "peer-c": 1 });
      expect(roomC.getGossipCursorVector()).toEqual({ "peer-a": 2, "peer-c": 1 });
      expect(roomA.getGossipEntries("peer-c")).toHaveLength(1);
      expect(roomB.getGossipEntries("peer-a")).toHaveLength(2);

      roomA.close();
      roomB.close();
      roomC.close();
    });
  });

  describe("net.sync: BitPacker, ColumnarStateSync quantized memcmp, StateView & SnapshotVault", () => {
    it("packs sub-byte uints, quantized floats, Rotation8 (<0.71 deg) & IEEE-754 half floats accurately", () => {
      const bp = new BitPacker();
      bp.writeUint(5, 3); // 3 bits
      bp.writeUint(27, 5); // 5 bits -> exact 1 byte so far
      bp.writeBool(true); // 1 bit
      bp.writeUint(99, 7); // 7 bits -> exact 2 bytes so far
      expect(bp.bitLength).toBe(16);
      expect(bp.byteLength).toBe(2);

      bp.writeUint(0xffffffff, 32);
      bp.writeQuantizedFloat(12.34, -50, 50, 12);
      bp.writeRotation8(Math.PI * 1.25);
      bp.writeRotation8(-Math.PI * 0.5);
      bp.writeHalfFloat(-3.5);
      bp.writeHalfFloat(0.0000152587890625); // subnormal FP16
      bp.writeHalfFloat(Number.POSITIVE_INFINITY);

      const bytes = bp.toBytes();
      const reader = BitPacker.fromBytes(bytes, bp.bitLength);
      expect(reader.readUint(3)).toBe(5);
      expect(reader.readUint(5)).toBe(27);
      expect(reader.readBool()).toBe(true);
      expect(reader.readUint(7)).toBe(99);
      expect(reader.readUint(32)).toBe(0xffffffff);
      expect(reader.readQuantizedFloat(-50, 50, 12)).toBeCloseTo(12.34, 1);

      const rotA = reader.readRotation8();
      expect(Math.abs(rotA - Math.PI * 1.25)).toBeLessThanOrEqual(Math.PI / 256 + 1e-6);
      const rotB = reader.readRotation8();
      expect(Math.abs(rotB - Math.PI * 1.5)).toBeLessThanOrEqual(Math.PI / 256 + 1e-6);

      expect(reader.readHalfFloat()).toBe(-3.5);
      expect(reader.readHalfFloat()).toBeCloseTo(0.0000152587890625, 7);
      expect(reader.readHalfFloat()).toBe(Number.POSITIVE_INFINITY);

      // -0.0 and +0.0 encode identically in halfFloat and quantizedFloat
      const pPos = new BitPacker().writeHalfFloat(0.0).writeQuantizedFloat(0.0, -10, 10, 10).toBytes();
      const pNeg = new BitPacker().writeHalfFloat(-0.0).writeQuantizedFloat(-0.0, -10, 10, 10).toBytes();
      expect(pNeg).toEqual(pPos);
    });

    it("computes quantized byte-memcmp deltas (eliminating -0.0/+0.0 divergence) and O(1) StateView filtering", () => {
      const fields: StateFieldSpec[] = [
        { name: "x", kind: "quantizedFloat", min: -100, max: 100, bits: 12 },
        { name: "y", kind: "halfFloat" },
        { name: "yaw", kind: "rotation8" },
        { name: "hp", kind: "uint", bits: 7 },
        { name: "grounded", kind: "bool" }
      ];
      const syncHandle = netSync({ fields, maxEntities: 64, tickCapacity: 8, tickRate: 60 });

      // Tick 0: spawn entities 0, 1, 2, 35
      syncHandle.beginTick(0);
      syncHandle.recordEntity(0, 0, { x: 0.0, y: 0.0, yaw: 0.0, hp: 100, grounded: true });
      syncHandle.recordEntity(0, 1, { x: 10.0, y: 2.5, yaw: 1.0, hp: 80, grounded: true });
      syncHandle.recordEntity(0, 2, { x: -5.0, y: 1.0, yaw: 0.5, hp: 50, grounded: false });
      syncHandle.recordEntity(0, 35, { x: 40.0, y: 3.0, yaw: 2.0, hp: 90, grounded: true });

      // Tick 1:
      // - Entity 0 flips +0.0 -> -0.0 and tiny sub-quantization noise (0.001 < step 0.0488) -> MUST NOT be dirty!
      // - Entity 1 changes ONLY `grounded` (bit 4)
      // - Entity 2 despawns
      // - Entity 35 changes `hp` (bit 3)
      syncHandle.beginTick(1);
      syncHandle.recordEntity(1, 0, { x: -0.0 + 0.001, y: -0.0, yaw: -0.0, hp: 100, grounded: true });
      syncHandle.recordEntity(1, 1, { x: 10.0, y: 2.5, yaw: 1.0, hp: 80, grounded: false });
      syncHandle.recordEntity(1, 35, { x: 40.0, y: 3.0, yaw: 2.0, hp: 65, grounded: true });

      const fullDelta = syncHandle.decodeDelta(syncHandle.encodeDelta(1, 0));
      expect(fullDelta.targetTick).toBe(1);
      expect(fullDelta.baselineTick).toBe(0);
      expect(fullDelta.despawned).toEqual([2]);
      // Entity 0 omitted because quantized encoded bytes are identical!
      expect(fullDelta.entities.map((e) => e.entityId)).toEqual([1, 35]);
      expect(fullDelta.entities[0].fieldMask).toBe(1 << 4); // only `grounded`
      expect(fullDelta.entities[0].values).toEqual({ grounded: false });
      expect(fullDelta.entities[1].fieldMask).toBe(1 << 3); // only `hp`
      expect(fullDelta.entities[1].values).toEqual({ hp: 65 });

      // O(1) StateView per-client bitmask filtering across >32 entity word boundary
      const viewA = syncHandle.createView().add(0).add(1).add(2);
      const viewB = syncHandle.createView().add(35);
      expect(viewA.has(1)).toBe(true);
      expect(viewA.has(35)).toBe(false);
      expect(viewA.count()).toBe(3);
      expect(viewB.has(35)).toBe(true);
      expect(viewB.count()).toBe(1);

      const deltaForA = syncHandle.decodeDelta(syncHandle.encodeDelta(1, 0, viewA));
      expect(deltaForA.entities.map((e) => e.entityId)).toEqual([1]);
      expect(deltaForA.despawned).toEqual([2]);

      const deltaForB = syncHandle.decodeDelta(syncHandle.encodeDelta(1, 0, viewB));
      expect(deltaForB.entities.map((e) => e.entityId)).toEqual([35]);
      expect(deltaForB.despawned).toEqual([]);

      // Evicting baseline tick 0 falls back cleanly to full snapshot
      for (let t = 2; t <= 10; t++) {
        syncHandle.beginTick(t);
        syncHandle.recordEntity(t, 1, { x: t, y: 1, yaw: 0, hp: 50, grounded: true });
      }
      const evictedDelta = syncHandle.decodeDelta(syncHandle.encodeDelta(10, 0, viewA));
      expect(evictedDelta.baselineTick).toBe(-1);
      expect(evictedDelta.entities[0].fieldMask).toBe(0b11111);
    });

    it("smoothly interpolates snapshots with adaptive 3-tick SnapshotVault & shortest-arc angle/quaternion", () => {
      // Shortest-arc angle across ±PI seam
      const midAngle = lerpAngle(Math.PI - 0.1, -Math.PI + 0.1, 0.5);
      expect(Math.abs(Math.abs(midAngle) - Math.PI)).toBeLessThan(1e-6);

      // Shortest-arc slerp with negated/antipodal quaternion (dot < 0)
      const qA: readonly [number, number, number, number] = [0, 0, 0, 1];
      const qB: readonly [number, number, number, number] = [0, -Math.sin(Math.PI / 8), 0, -Math.cos(Math.PI / 8)];
      const qMid = slerpQuat(qA, qB, 0.5);
      expect(Math.hypot(qMid[0], qMid[1], qMid[2], qMid[3])).toBeCloseTo(1, 6);
      // Should rotate +pi/8 around Y (not 2pi - pi/8!) -> w = cos(pi/16) > 0.98
      expect(qMid[3]).toBeCloseTo(Math.cos(Math.PI / 16), 5);

      const vault = new SnapshotVault<{ position: readonly [number, number, number]; yaw: number }>({
        targetBufferTicks: 3,
        tickDurationMs: 20,
        smoothRate: 0.25
      });
      expect(vault.currentTimeOffsetMs).toBe(60); // 3 ticks * 20ms

      // Push snapshots with steady arrival first, then jitter spike
      vault.push({ tick: 0, timestampMs: 0, state: { position: [0, 0, 0], yaw: Math.PI - 0.2 } }, 0);
      vault.push({ tick: 1, timestampMs: 20, state: { position: [10, 0, 0], yaw: -Math.PI + 0.2 } }, 20);
      vault.push({ tick: 2, timestampMs: 40, state: { position: [20, 0, 0], yaw: -Math.PI + 0.4 } }, 40);
      const offsetBeforeJitter = vault.currentTimeOffsetMs;
      vault.push({ tick: 3, timestampMs: 60, state: { position: [30, 0, 0], yaw: -Math.PI + 0.6 } }, 95); // +35ms jitter spike
      // timeOffset adapts upward smoothly rather than jumping abruptly
      expect(vault.currentTimeOffsetMs).toBeGreaterThan(offsetBeforeJitter);
      expect(vault.currentTimeOffsetMs - offsetBeforeJitter).toBeLessThan(15);

      // Sample midpoint between tick 0 (0ms) and tick 1 (20ms) -> evalTime = 10ms
      const renderTimeMs = 10 + vault.currentTimeOffsetMs;
      const sample = vault.sample(renderTimeMs, (a, b, alpha) => ({
        position: interpolateTransformSnapshot(a, b, alpha).position,
        yaw: lerpAngle(a.yaw, b.yaw, alpha)
      }));
      expect(sample).not.toBeNull();
      expect(sample!.alpha).toBeCloseTo(0.5, 5);
      expect(sample!.state.position[0]).toBeCloseTo(5, 5);
      expect(Math.abs(Math.abs(sample!.state.yaw) - Math.PI)).toBeLessThan(1e-5);
    });
  });

  describe("net.predict (C/S): misprediction reconciliation, visual error smoothing, prespawn & sub-tick rewind", () => {
    it("replays inputs on server misprediction, smoothly decays visual error & binds prespawns", () => {
      interface MoveInput { readonly accelX: number; }
      const step = (s: PredictedTransformState, inp: MoveInput, dt: number): PredictedTransformState => {
        const vx = s.velocity[0] + inp.accelX * dt;
        return { position: [s.position[0] + vx * dt, s.position[1], s.position[2]], velocity: [vx, 0, 0] };
      };

      const predict = netPredict<MoveInput, PredictedTransformState>({
        mode: "client-server",
        initialState: { position: [0, 0, 0], velocity: [0, 0, 0] },
        stepFn: step,
        correctionHalfLifeSeconds: 0.05
      });

      expect(predict.controller).toBeInstanceOf(ClientPredictionController);
      const dt = 0.1;
      for (let t = 0; t <= 5; t++) predict.predictTick(t, { accelX: 10 }, dt);
      const visualBeforeReconcile = predict.getVisualPosition();

      // Server corrects tick 2 (e.g., player was bumped back by -2.0m on X)
      const authAtTick2: PredictedTransformState = { position: [-1.4, 0, 0], velocity: [3, 0, 0] };
      const report = predict.reconcile(2, authAtTick2, dt);
      expect(report.mispredicted).toBe(true);
      expect(report.replayedTicks).toBe(3); // replayed ticks 3, 4, 5
      expect(report.errorMagnitude).toBeGreaterThan(1.5);

      // Zero visual pop at instant of correction: visual position stays continuous!
      const visualAtReconcile = predict.getVisualPosition();
      expect(visualAtReconcile[0]).toBeCloseTo(visualBeforeReconcile[0], 6);
      const initialErrX = Math.abs(report.correctionOffset[0]);
      expect(initialErrX).toBeGreaterThan(1.0);

      // Exponential visual decay: after 1 half-life (0.05s), error is halved
      const afterHalfLife = predict.advanceVisualCorrection(0.05);
      expect(Math.abs(afterHalfLife[0])).toBeCloseTo(initialErrX * 0.5, 4);

      // After 20 half-lives (1.0s), error decays cleanly to 0
      const afterSettle = predict.advanceVisualCorrection(1.0);
      expect(afterSettle).toEqual([0, 0, 0]);
      expect(predict.getVisualPosition()[0]).toBeCloseTo(predict.controller.state.position[0], 6);

      // Prespawn registration & authoritative server entity binding
      predict.registerPrespawn("rocket-local-1", { position: [1, 2, 3], velocity: [20, 0, 0] });
      expect(predict.bindPrespawn("rocket-local-1", 404)).toBe(true);
      expect(predict.getBoundServerEntityId("rocket-local-1")).toBe(404);
      expect(predict.bindPrespawn("nonexistent", 500)).toBe(false);

      // HitboxHistoryVault wrapper on handle
      predict.recordHitboxFrame({ timestampMs: 0, hitboxes: [{ entityId: 7, shape: "sphere", center: [0, 0, 0], radius: 1 }] });
      predict.recordHitboxFrame({ timestampMs: 100, hitboxes: [{ entityId: 7, shape: "sphere", center: [10, 0, 0], radius: 1 }] });
      const vaultHit = predict.rewindAndRaycast([5, 0, 5], [0, 0, -1], 50);
      expect(vaultHit.hit).toBe(true);
      expect(vaultHit.entityId).toBe(7);
    });

    it("detects sub-tick lag-compensated hits via rewindAndRaycastHitbox (AABB & Sphere)", () => {
      const history: HitboxFrame[] = [
        {
          timestampMs: 0,
          hitboxes: [
            { entityId: 10, shape: "aabb", center: [0, 1, 0], halfExtents: [0.5, 1, 0.5] },
            { entityId: 20, shape: "sphere", center: [0, 1, -5], radius: 0.6 }
          ]
        },
        {
          timestampMs: 50,
          hitboxes: [
            { entityId: 10, shape: "aabb", center: [5, 1, 0], halfExtents: [0.5, 1, 0.5] },
            { entityId: 20, shape: "sphere", center: [5, 1, -5], radius: 0.6 }
          ]
        },
        {
          timestampMs: 100,
          hitboxes: [
            { entityId: 10, shape: "aabb", center: [10, 1, 0], halfExtents: [0.5, 1, 0.5] },
            { entityId: 20, shape: "sphere", center: [10, 1, -5], radius: 0.6 }
          ]
        }
      ];

      // At live t=100ms, target 10 is at x=10; ray aimed at x=2.5 MISSES live position!
      const liveMiss = rewindAndRaycastHitbox(history, [2.5, 1, 5], [0, 0, -1], 100);
      expect(liveMiss.hit).toBe(false);

      // Rewound to fractional sub-tick t=25ms (alpha=0.5), target 10 is interpolated to x=2.5 -> HIT!
      const subTickAabbHit = rewindAndRaycastHitbox(history, [2.5, 1, 5], [0, 0, -1], 25);
      expect(subTickAabbHit.hit).toBe(true);
      expect(subTickAabbHit.entityId).toBe(10);
      expect(subTickAabbHit.interpolationAlpha).toBeCloseTo(0.5, 6);
      expect(subTickAabbHit.distance).toBeCloseTo(4.5, 5); // z=5 to z=0.5 front face
      expect(subTickAabbHit.point![0]).toBeCloseTo(2.5, 5);

      // Sphere target 20 at t=75ms (alpha=0.5 between 50ms & 100ms -> x=7.5, z=-5)
      const subTickSphereHit = rewindAndRaycastHitbox(history, [7.5, 1, -10], [0, 0, 1], 75);
      expect(subTickSphereHit.hit).toBe(true);
      expect(subTickSphereHit.entityId).toBe(20);
      expect(subTickSphereHit.distance).toBeCloseTo(4.4, 5); // z=-10 to z=-5.6
    });
  });

  describe("net.predict (GGPO Rollback): 80ms/15%-loss 0-desync, XOR+RLE compression & runSyncTest", () => {
    it("achieves 0 desyncs over simulated 80ms RTT latency & 15% packet-loss loopback", () => {
      // 40ms one-way = 80ms RTT + 5ms jitter + 15% packet loss
      const { network, a, b } = InMemoryLoopbackTransport.createPair("peer-0", "peer-1", {
        oneWayLatencyMs: 40,
        jitterMs: 5,
        packetLossRate: 0.15,
        seed: 20261217
      });

      const init = Int32Array.from([
        FixedQ16.fromFloat(-4), 0, 0, 0,
        FixedQ16.fromFloat(4), 0, 0, 0,
        0
      ]);

      const peer0 = netPredict({
        mode: "rollback",
        playerCount: 2,
        localPlayerIndex: 0,
        initialState: init,
        stepFn: stepFixedArena,
        maxRollbackFrames: 24,
        inputDelay: 1,
        transport: a,
        remotePeerIds: { 1: "peer-1" }
      });

      const peer1 = netPredict({
        mode: "rollback",
        playerCount: 2,
        localPlayerIndex: 1,
        initialState: init,
        stepFn: stepFixedArena,
        maxRollbackFrames: 24,
        inputDelay: 1,
        transport: b,
        remotePeerIds: { 0: "peer-0" }
      });

      expect(peer0.session).toBeInstanceOf(RollbackSession);
      expect(peer0.runSyncTest(20, 4).ok).toBe(true);
      const totalFrames = 120;
      const frameDtMs = 1000 / 60;
      let p0Frames = 0;
      let p1Frames = 0;

      const inputForP0 = (f: number) => (f % 17 < 8 ? 0x01 : 0x02) | (f % 23 === 0 ? 0x04 : 0);
      const inputForP1 = (f: number) => (f % 13 < 6 ? 0x02 : 0x01) | (f % 19 === 0 ? 0x04 : 0);

      // Run simulated real-time loop; stall locally if maxRollbackFrames reached (authentic GGPO pacing)
      for (let tick = 0; tick < 300 && (p0Frames < totalFrames || p1Frames < totalFrames); tick++) {
        if (p0Frames < totalFrames && peer0.canAdvance()) {
          peer0.advanceFrame(inputForP0(p0Frames++), network.currentTimeMs);
        } else {
          peer0.flushInputs(network.currentTimeMs);
        }
        if (p1Frames < totalFrames && peer1.canAdvance()) {
          peer1.advanceFrame(inputForP1(p1Frames++), network.currentTimeMs);
        } else {
          peer1.flushInputs(network.currentTimeMs);
        }
        network.advance(frameDtMs);
      }

      // Drain remaining in-flight / retransmitted packets so both peers confirm all 120 frames + checksums
      for (let drain = 0; drain < 30; drain++) {
        peer0.flushInputs(network.currentTimeMs);
        peer1.flushInputs(network.currentTimeMs);
        network.advance(20);
      }

      const stats0 = peer0.getStats();
      const stats1 = peer1.getStats();
      const linkDropped = a.getStats().packetsDropped + b.getStats().packetsDropped;

      expect(p0Frames).toBe(totalFrames);
      expect(p1Frames).toBe(totalFrames);
      expect(linkDropped).toBeGreaterThan(10); // genuinely endured ~15% packet loss
      expect(stats0.rollbackCount + stats1.rollbackCount).toBeGreaterThan(0); // genuinely rolled back
      expect(stats0.confirmedFrame).toBe(totalFrames);
      expect(stats1.confirmedFrame).toBe(totalFrames);
      expect(stats0.verifiedChecksumCount).toBeGreaterThan(10);
      expect(stats1.verifiedChecksumCount).toBeGreaterThan(10);
      expect(stats0.desyncCount).toBe(0);
      expect(stats1.desyncCount).toBe(0);
      expect(peer0.getChecksum(totalFrames)).toBe(peer1.getChecksum(totalFrames));
      expect(Array.from(peer0.getState())).toEqual(Array.from(peer1.getState()));

      // Confirm desync detection catches a deliberate checksum mismatch
      peer0.receiveRemoteInputs(1, totalFrames, [], totalFrames, totalFrames, (peer0.getChecksum(totalFrames)! ^ 0x1) >>> 0);
      expect(peer0.getStats().desyncCount).toBe(1);
      expect(peer0.getStats().desyncFrames).toContain(totalFrames);

      peer0.close();
      peer1.close();
    });

    it("achieves high XOR-delta + RLE input compression ratio and exact lossless round-trip", () => {
      // Realistic 60-frame held-button fighting/arena input stream (240 raw bytes)
      const stream = new Uint32Array(60);
      for (let i = 0; i < 60; i++) {
        stream[i] = i < 20 ? 0x00010005 : i < 38 ? 0x0001000d : 0x00020002;
      }
      const compressed = compressInputFrames(stream, 4);
      const ratio = (stream.byteLength) / compressed.byteLength;
      expect(ratio).toBeGreaterThan(8); // >8:1 compression on realistic held inputs!
      expect(Array.from(decompressInputFrames(compressed))).toEqual(Array.from(stream));

      // High-entropy random stream round-trips losslessly too
      const noisy = Uint32Array.from({ length: 32 }, (_, i) => ((i * 2654435761) ^ 0x55aa33cc) >>> 0);
      expect(Array.from(decompressInputFrames(compressInputFrames(noisy, 4)))).toEqual(Array.from(noisy));
    });

    it("passes runSyncTest on deterministic Q16.16 sim and catches a deliberate non-deterministic bug", () => {
      const init = Int32Array.from([FixedQ16.fromFloat(-3), 0, 0, 0, FixedQ16.fromFloat(3), 0, 0, 0, 0]);
      const passRes = runSyncTest({
        initialState: init,
        frames: 60,
        checkDistance: 6,
        playerCount: 2,
        stepFn: stepFixedArena
      });
      expect(passRes.ok).toBe(true);
      expect(passRes.testedFrames).toBe(60);
      expect(passRes.totalRollbacks).toBe(55);
      expect(passRes.finalChecksum).toBeGreaterThan(0);

      // Deliberate non-deterministic bug: un-snapshotted external counter mutates simulation state
      let leakedGlobalCounter = 0;
      const buggyRes = net.syncTest({
        initialState: new Int32Array(init),
        frames: 40,
        checkDistance: 5,
        playerCount: 2,
        stepFn(state, inputs, frame) {
          stepFixedArena(state, inputs, frame);
          leakedGlobalCounter++;
          if (frame >= 10) state[0] = (state[0] + leakedGlobalCounter) | 0;
        }
      });
      expect(buggyRes.ok).toBe(false);
      expect(buggyRes.failedFrame).toBeGreaterThanOrEqual(11);
      expect(buggyRes.mismatchWordIndex).toBe(0);
      expect(buggyRes.actualChecksum).not.toBe(buggyRes.expectedChecksum);
    });
  });

  describe("Public net namespace & RangeError guards", () => {
    it("exposes net.room, net.sync, net.predict and throws RangeError on invalid inputs", () => {
      expect(typeof net.room).toBe("function");
      expect(typeof net.sync).toBe("function");
      expect(typeof net.predict).toBe("function");
      expect(net.fixed.toFloat(net.fixed.mul(net.fixed.fromFloat(2.5), net.fixed.fromFloat(-4)))).toBe(-10);
      expect(fnv1a32(Uint8Array.from([1, 2, 3, 4]))).toBe(fnv1a32(Uint8Array.from([1, 2, 3, 4])));

      // Datagram header guards
      expect(() => decodeDatagramHeader(new Uint8Array(11))).toThrow(RangeError);
      expect(() => encodeDatagramHeader({ protoId: -1, seq: 0, ack: 0, ackBits: 0 })).toThrow(RangeError);
      expect(() => encodeDatagramHeader({ protoId: 1, seq: 70000, ack: 0, ackBits: 0 })).toThrow(RangeError);
      expect(() => encodeDatagramHeader({ protoId: 1, seq: 0, ack: 0, ackBits: 0 }, new Uint8Array(8))).toThrow(RangeError);

      // BitPacker guards
      expect(() => new BitPacker(0)).toThrow(RangeError);
      expect(() => new BitPacker().writeUint(1, 0)).toThrow(RangeError);
      expect(() => new BitPacker().writeUint(16, 4)).toThrow(RangeError);
      expect(() => BitPacker.fromBytes(new Uint8Array(1), 4).readUint(5)).toThrow(RangeError);
      expect(() => new BitPacker().writeQuantizedFloat(1, 5, 5, 8)).toThrow(RangeError);

      // ColumnarStateSync & StateView guards
      expect(() => new ColumnarStateSync({ fields: [], maxEntities: 8 })).toThrow(RangeError);
      expect(() => new StateView(0)).toThrow(RangeError);
      expect(() => new StateView(8).add(8)).toThrow(RangeError);
      const cs = new ColumnarStateSync({ fields: [{ name: "a", kind: "bool" }], maxEntities: 4 });
      expect(() => cs.encodeDelta(99)).toThrow(RangeError);

      // Rewind, FixedQ16, FrameBuffer, Compression & Pack guards
      expect(() => rewindAndRaycastHitbox([], [0, 0, 0], [0, 0, 0], 10)).toThrow(RangeError);
      expect(() => rewindAndRaycastHitbox([], [0, 0, 0], [1, 0, 0], 10, -5)).toThrow(RangeError);
      expect(() => FixedQ16.div(FixedQ16.ONE, 0)).toThrow(RangeError);
      expect(() => FixedQ16.sqrt(-1)).toThrow(RangeError);
      expect(() => FixedQ16.fromFloat(40000)).toThrow(RangeError);
      expect(() => decompressInputFrames(new Uint8Array(2))).toThrow(RangeError);
      expect(() => compressInputFrames([1], 5)).toThrow(RangeError);
      expect(() => new FrameBuffer(4, 2).load(99, new Int32Array(2))).toThrow(RangeError);
      expect(() => runSyncTest({ initialState: new Int32Array(1), frames: 0, checkDistance: 2, stepFn: () => {} })).toThrow(RangeError);
      expect(() => netRoom({ roomId: "" })).toThrow(RangeError);
      expect(() => netRoom({ roomId: "r", transport: "carrier-pigeon" as never })).toThrow(RangeError);
      expect(() => netSync({ fields: [{ name: "x", kind: "bool" }], maxEntities: 4, tickRate: 0 })).toThrow(RangeError);
      expect(() => netPredict({ mode: "invalid" as never } as never)).toThrow(RangeError);

      // Metadata serialization smoke checks
      const r = net.room({ roomId: "smoke-room", transport: "webrtc", endpoint: "wss://rtc.example" });
      expect(r.toJSON().datachannelConfig).toEqual({ ordered: false, maxRetransmits: 0 });
      expect(r.toJSON().transportKind).toBe("webrtc");
      r.close();
    });
  });
});
