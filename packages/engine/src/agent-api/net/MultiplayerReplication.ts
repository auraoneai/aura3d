/**
 * Aura3D 6.4.1 — UE5 Pillar 8: Built-In Multiplayer State Replication,
 * Client-Side Prediction, Sub-Tick Lag Rewind & Deterministic Rollback.
 * Pure TypeScript runtime; zero top-level side effects; zero Three.js.
 */

export type NetTransportKind = "webtransport" | "webrtc" | "websocket" | "loopback";
export type NetChannelReliability = "unreliable" | "reliable";
export type NetRole = "host" | "client" | "spectator";
export type NetVec3 = readonly [number, number, number];
export type NetQuat = readonly [number, number, number, number];
export interface NetDataChannelConfig { readonly ordered: false; readonly maxRetransmits: 0; }

/** Strict WebRTC/WebTransport unreliable datagram discipline (zero head-of-line blocking). */
export const UNRELIABLE_DATACHANNEL_CONFIG: NetDataChannelConfig = Object.freeze({ ordered: false, maxRetransmits: 0 });
export const DATAGRAM_HEADER_BYTES = 12;
export const DEFAULT_PROTO_ID = 0x41334436; // "A3D6"
const TWO_PI = Math.PI * 2;
const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

function assertInt(v: number, min: number, max: number, label: string): void {
  if (!Number.isInteger(v) || v < min || v > max) {
    throw new RangeError(`${label} must be an integer in [${min}, ${max}] (got ${String(v)}).`);
  }
}

function assertFinite(v: number, min: number, max: number, label: string): void {
  if (!Number.isFinite(v) || v < min || v > max) {
    throw new RangeError(`${label} must be finite in [${min}, ${max}] (got ${String(v)}).`);
  }
}

/* ========================================================================= */
/* 1. 12-Byte Sliding-Window 33-Packet ACK Datagram Header                   */
/* ========================================================================= */

export interface DatagramHeader { readonly protoId: number; readonly seq: number; readonly ack: number; readonly ackBits: number; }
export interface AckProcessResult { readonly duplicate: boolean; readonly stale: boolean; readonly newlyAcked: readonly number[]; readonly newlyLost: readonly number[]; }

export function seqGreaterThan(a: number, b: number): boolean {
  const ua = a & 0xffff, ub = b & 0xffff;
  return (ua > ub && ua - ub <= 32768) || (ua < ub && ub - ua > 32768);
}

export function seqDiff(newer: number, older: number): number {
  return ((newer & 0xffff) - (older & 0xffff)) & 0xffff;
}

export function encodeDatagramHeader(header: DatagramHeader, target?: Uint8Array, offset = 0): Uint8Array {
  assertInt(header.protoId, 0, 0xffffffff, "protoId");
  assertInt(header.seq, 0, 0xffff, "seq");
  assertInt(header.ack, 0, 0xffff, "ack");
  assertInt(header.ackBits, 0, 0xffffffff, "ackBits");
  const out = target ?? new Uint8Array(offset + DATAGRAM_HEADER_BYTES);
  if (!Number.isInteger(offset) || offset < 0 || out.byteLength < offset + DATAGRAM_HEADER_BYTES) {
    throw new RangeError(`Buffer too small for 12-byte datagram header at offset ${String(offset)}.`);
  }
  const view = new DataView(out.buffer, out.byteOffset + offset, DATAGRAM_HEADER_BYTES);
  view.setUint32(0, header.protoId >>> 0, false);
  view.setUint16(4, header.seq & 0xffff, false);
  view.setUint16(6, header.ack & 0xffff, false);
  view.setUint32(8, header.ackBits >>> 0, false);
  return out;
}

export function decodeDatagramHeader(bytes: Uint8Array, offset = 0): DatagramHeader {
  if (!Number.isInteger(offset) || offset < 0 || bytes.byteLength < offset + DATAGRAM_HEADER_BYTES) {
    throw new RangeError(`Datagram requires >= ${DATAGRAM_HEADER_BYTES} bytes at offset ${String(offset)} (got ${bytes.byteLength}).`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, DATAGRAM_HEADER_BYTES);
  return { protoId: view.getUint32(0, false), seq: view.getUint16(4, false), ack: view.getUint16(6, false), ackBits: view.getUint32(8, false) };
}

/** 33-packet sliding ACK window (`ack` + 32-bit `ackBits`) with u16 wraparound safety. */
export class AckSlidingWindow {
  private localSeq = 0;
  private hasRemote = false;
  private remoteAck = 0;
  private remoteAckBits = 0;
  private readonly sentPending = new Map<number, number>();
  private rttMs = 0;
  private totalAcked = 0;
  private totalLost = 0;

  nextHeader(protoId: number, nowMs = 0): DatagramHeader {
    const seq = this.localSeq & 0xffff;
    this.localSeq = (this.localSeq + 1) & 0xffff;
    this.sentPending.set(seq, nowMs);
    return { protoId: protoId >>> 0, seq, ack: this.hasRemote ? this.remoteAck : 0, ackBits: this.hasRemote ? this.remoteAckBits : 0 };
  }

  onReceive(header: DatagramHeader, nowMs = 0): AckProcessResult {
    let duplicate = false, stale = false;
    if (!this.hasRemote) {
      this.hasRemote = true;
      this.remoteAck = header.seq & 0xffff;
      this.remoteAckBits = 0;
    } else if (header.seq === this.remoteAck) {
      duplicate = true;
    } else if (seqGreaterThan(header.seq, this.remoteAck)) {
      const diff = seqDiff(header.seq, this.remoteAck);
      this.remoteAckBits = diff >= 33 ? 0 : diff === 32 ? 0x80000000 : (((this.remoteAckBits << diff) | (1 << (diff - 1))) >>> 0);
      this.remoteAck = header.seq & 0xffff;
    } else {
      const age = seqDiff(this.remoteAck, header.seq);
      if (age >= 1 && age <= 32) {
        const mask = (1 << (age - 1)) >>> 0;
        duplicate = (this.remoteAckBits & mask) !== 0;
        this.remoteAckBits = (this.remoteAckBits | mask) >>> 0;
      } else {
        stale = true;
      }
    }
    const newlyAcked: number[] = [], newlyLost: number[] = [];
    for (const [sentSeq, sentAt] of this.sentPending) {
      if (sentSeq === header.ack) {
        newlyAcked.push(sentSeq);
        this.sentPending.delete(sentSeq);
        this.updateRtt(nowMs - sentAt);
      } else if (seqGreaterThan(header.ack, sentSeq)) {
        const age = seqDiff(header.ack, sentSeq);
        if (age <= 32) {
          if (((header.ackBits >>> (age - 1)) & 1) === 1) {
            newlyAcked.push(sentSeq);
            this.sentPending.delete(sentSeq);
            this.updateRtt(nowMs - sentAt);
          }
        } else {
          newlyLost.push(sentSeq);
          this.sentPending.delete(sentSeq);
        }
      }
    }
    this.totalAcked += newlyAcked.length;
    this.totalLost += newlyLost.length;
    return { duplicate, stale, newlyAcked, newlyLost };
  }

  isRemoteReceived(seq: number): boolean {
    if (!this.hasRemote) return false;
    const s = seq & 0xffff;
    if (s === this.remoteAck) return true;
    if (!seqGreaterThan(this.remoteAck, s)) return false;
    const age = seqDiff(this.remoteAck, s);
    return age >= 1 && age <= 32 && ((this.remoteAckBits >>> (age - 1)) & 1) === 1;
  }

  getStats() {
    return { remoteAck: this.remoteAck, remoteAckBits: this.remoteAckBits, pendingCount: this.sentPending.size, totalAcked: this.totalAcked, totalLost: this.totalLost, rttMs: this.rttMs } as const;
  }

  private updateRtt(sampleMs: number): void {
    if (sampleMs >= 0 && Number.isFinite(sampleMs)) this.rttMs = this.rttMs === 0 ? sampleMs : this.rttMs * 0.85 + sampleMs * 0.15;
  }
}

/* ========================================================================= */
/* 2. Signed RoleCertificate, Pluggable Transport & MultiplayerRoom          */
/* ========================================================================= */

export interface RoleCertificate {
  readonly roomId: string; readonly peerId: string; readonly role: NetRole;
  readonly epoch: number; readonly issuedAtMs: number; readonly expiresAtMs: number;
  readonly issuerId: string; readonly signature: string;
}

export function fnv1a32(data: Uint8Array | Int32Array): number {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  let h = FNV_OFFSET;
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], FNV_PRIME) >>> 0;
  return h >>> 0;
}

function keyedMac128(secret: string, message: string): string {
  const lanes = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35];
  const input = `${secret}\x1f${message}\x1f${secret.length}:${message.length}`;
  for (let l = 0; l < 4; l++) {
    let h = (lanes[l] ^ ((l + 1) * 0x45d9f3b)) >>> 0;
    for (let i = 0; i < input.length; i++) {
      h = Math.imul(h ^ ((input.charCodeAt(i) + i * (l + 3)) & 0xff), FNV_PRIME ^ (l * 0x27d4eb2d)) >>> 0;
      h = ((h << 13) | (h >>> 19)) >>> 0;
    }
    lanes[l] = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  }
  return lanes.map((v) => v.toString(16).padStart(8, "0")).join("");
}

export function issueRoleCertificate(params: {
  readonly roomId: string; readonly peerId: string; readonly role: NetRole; readonly epoch: number;
  readonly issuedAtMs: number; readonly ttlMs: number; readonly issuerId: string; readonly secret: string;
}): RoleCertificate {
  if (!params.roomId.trim() || !params.peerId.trim() || !params.secret) {
    throw new RangeError("issueRoleCertificate requires non-empty roomId, peerId, and secret.");
  }
  assertInt(params.epoch, 0, 0x7fffffff, "epoch");
  if (!Number.isFinite(params.ttlMs) || params.ttlMs <= 0) throw new RangeError(`ttlMs must be > 0 (got ${String(params.ttlMs)}).`);
  const expiresAtMs = params.issuedAtMs + params.ttlMs;
  const payload = `${params.roomId}|${params.peerId}|${params.role}|${params.epoch}|${params.issuedAtMs}|${expiresAtMs}|${params.issuerId}`;
  return { ...params, expiresAtMs, signature: keyedMac128(params.secret, payload) };
}

export function verifyRoleCertificate(cert: RoleCertificate, secret: string, nowMs: number, expectedRoomId?: string, minEpoch = 0): boolean {
  if (!cert || !secret || !Number.isFinite(nowMs)) return false;
  if (expectedRoomId !== undefined && cert.roomId !== expectedRoomId) return false;
  if (cert.epoch < minEpoch || nowMs < cert.issuedAtMs || nowMs > cert.expiresAtMs) return false;
  const expected = keyedMac128(secret, `${cert.roomId}|${cert.peerId}|${cert.role}|${cert.epoch}|${cert.issuedAtMs}|${cert.expiresAtMs}|${cert.issuerId}`);
  if (cert.signature.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= cert.signature.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export interface NetTransportStats { readonly packetsSent: number; readonly packetsDelivered: number; readonly packetsDropped: number; readonly bytesSent: number; readonly bytesReceived: number; }
export type NetPacketHandler = (fromPeerId: string, payload: Uint8Array, nowMs: number) => void;
export interface NetTransport {
  readonly kind: NetTransportKind; readonly localPeerId: string; readonly datachannelConfig: NetDataChannelConfig;
  send(toPeerId: string, payload: Uint8Array, channel?: NetChannelReliability): void;
  broadcast(payload: Uint8Array, channel?: NetChannelReliability): void;
  onPacket(handler: NetPacketHandler): () => void;
  getPeers(): readonly string[];
  getStats(): NetTransportStats;
  close(): void;
}
export interface NetTransportDescriptor { readonly kind: NetTransportKind; readonly endpoint?: string; readonly datachannelConfig: NetDataChannelConfig; }
export interface LoopbackLinkOptions { readonly oneWayLatencyMs?: number; readonly jitterMs?: number; readonly packetLossRate?: number; readonly seed?: number; }

export function createTransportConfig(kind: NetTransportKind, endpoint?: string): NetTransportDescriptor {
  if (kind !== "webtransport" && kind !== "webrtc" && kind !== "websocket" && kind !== "loopback") {
    throw new RangeError(`Unsupported transport kind "${String(kind)}".`);
  }
  return { kind, endpoint, datachannelConfig: UNRELIABLE_DATACHANNEL_CONFIG };
}

/** Deterministic in-memory virtual network simulating latency, jitter & packet loss. */
export class InMemoryLoopbackNetwork {
  private readonly peers = new Map<string, InMemoryLoopbackTransport>();
  private readonly queue: Array<{ fromPeerId: string; toPeerId: string; payload: Uint8Array; deliverAtMs: number }> = [];
  private nowMs = 0;
  private rngState: number;
  readonly oneWayLatencyMs: number;
  readonly jitterMs: number;
  readonly packetLossRate: number;

  constructor(options: LoopbackLinkOptions = {}) {
    this.oneWayLatencyMs = options.oneWayLatencyMs ?? 0;
    this.jitterMs = options.jitterMs ?? 0;
    this.packetLossRate = options.packetLossRate ?? 0;
    assertFinite(this.oneWayLatencyMs, 0, 60_000, "oneWayLatencyMs");
    assertFinite(this.jitterMs, 0, 60_000, "jitterMs");
    assertFinite(this.packetLossRate, 0, 1, "packetLossRate");
    this.rngState = ((options.seed ?? 0x9e3779b9) >>> 0) || 1;
  }

  get currentTimeMs(): number { return this.nowMs; }

  createPeer(peerId: string): InMemoryLoopbackTransport {
    if (!peerId.trim()) throw new RangeError("peerId must be non-empty.");
    if (this.peers.has(peerId)) throw new RangeError(`Duplicate loopback peer "${peerId}".`);
    const t = new InMemoryLoopbackTransport(peerId, this);
    this.peers.set(peerId, t);
    return t;
  }

  removePeer(peerId: string): void { this.peers.delete(peerId); }
  getPeerIds(exclude?: string): string[] { return [...this.peers.keys()].filter((id) => id !== exclude); }

  enqueue(fromPeerId: string, toPeerId: string, payload: Uint8Array, reliable: boolean): boolean {
    if (!this.peers.has(toPeerId)) return false;
    if (!reliable && this.packetLossRate > 0 && this.nextRand() < this.packetLossRate) return false;
    const jitter = this.jitterMs > 0 ? (this.nextRand() * 2 - 1) * this.jitterMs : 0;
    this.queue.push({ fromPeerId, toPeerId, payload: payload.slice(), deliverAtMs: this.nowMs + Math.max(0, this.oneWayLatencyMs + jitter) });
    return true;
  }

  advance(dtMs: number): number {
    assertFinite(dtMs, 0, Number.MAX_SAFE_INTEGER, "dtMs");
    this.nowMs += dtMs;
    return this.flush();
  }

  flush(): number {
    let delivered = 0;
    for (let i = 0; i < this.queue.length; ) {
      if (this.queue[i].deliverAtMs <= this.nowMs) {
        const pkt = this.queue.splice(i, 1)[0];
        this.peers.get(pkt.toPeerId)?._deliver(pkt.fromPeerId, pkt.payload, this.nowMs);
        delivered++;
      } else {
        i++;
      }
    }
    return delivered;
  }

  private nextRand(): number {
    let x = this.rngState;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    this.rngState = x >>> 0;
    return this.rngState / 0x100000000;
  }
}

export class InMemoryLoopbackTransport implements NetTransport {
  readonly kind: NetTransportKind = "loopback";
  readonly localPeerId: string;
  readonly datachannelConfig: NetDataChannelConfig = UNRELIABLE_DATACHANNEL_CONFIG;
  private readonly handlers = new Set<NetPacketHandler>();
  private packetsSent = 0; private packetsDelivered = 0; private packetsDropped = 0;
  private bytesSent = 0; private bytesReceived = 0;

  constructor(localPeerId: string, private readonly network: InMemoryLoopbackNetwork) {
    this.localPeerId = localPeerId;
  }

  static createPair(peerA = "peer-a", peerB = "peer-b", options?: LoopbackLinkOptions) {
    const network = new InMemoryLoopbackNetwork(options);
    return { network, a: network.createPeer(peerA), b: network.createPeer(peerB) } as const;
  }

  send(toPeerId: string, payload: Uint8Array, channel: NetChannelReliability = "unreliable"): void {
    this.packetsSent++;
    this.bytesSent += payload.byteLength;
    if (!this.network.enqueue(this.localPeerId, toPeerId, payload, channel === "reliable")) this.packetsDropped++;
  }

  broadcast(payload: Uint8Array, channel: NetChannelReliability = "unreliable"): void {
    for (const peerId of this.network.getPeerIds(this.localPeerId)) this.send(peerId, payload, channel);
  }

  onPacket(handler: NetPacketHandler): () => void {
    this.handlers.add(handler);
    return () => { this.handlers.delete(handler); };
  }

  getPeers(): readonly string[] { return this.network.getPeerIds(this.localPeerId); }
  getStats(): NetTransportStats {
    return { packetsSent: this.packetsSent, packetsDelivered: this.packetsDelivered, packetsDropped: this.packetsDropped, bytesSent: this.bytesSent, bytesReceived: this.bytesReceived };
  }
  close(): void { this.handlers.clear(); this.network.removePeer(this.localPeerId); }
  _deliver(fromPeerId: string, payload: Uint8Array, nowMs: number): void {
    this.packetsDelivered++;
    this.bytesReceived += payload.byteLength;
    for (const h of this.handlers) h(fromPeerId, payload, nowMs);
  }
}

export interface GossipEntry { readonly originPeerId: string; readonly cursor: number; readonly topic: string; readonly payload: Uint8Array; }
export interface MultiplayerRoomOptions { readonly roomId: string; readonly transport: NetTransport; readonly protoId?: number; readonly authSecret?: string; readonly gossipFanout?: number; }
const MSG_APP = 0x01, MSG_GOSSIP_DIGEST = 0x02, MSG_GOSSIP_DELTA = 0x03;

/** Room coordinator: 12-byte ACK framing, signed RoleCertificate authority & fanout anti-entropy gossip. */
export class MultiplayerRoom {
  readonly roomId: string;
  readonly transport: NetTransport;
  readonly protoId: number;
  readonly gossipFanout: number;
  private readonly authSecret: string;
  private readonly ackWindows = new Map<string, AckSlidingWindow>();
  private readonly appHandlers = new Set<(fromPeerId: string, header: DatagramHeader, body: Uint8Array, ack: AckProcessResult) => void>();
  private readonly gossipStore = new Map<string, Map<number, GossipEntry>>();
  private readonly localCursors = new Map<string, number>();
  private hostCert: RoleCertificate | null = null;
  private hostEpoch = 0;
  private gossipRr = 0;
  private readonly unsub: () => void;

  constructor(options: MultiplayerRoomOptions) {
    if (!options.roomId.trim()) throw new RangeError("MultiplayerRoom requires a non-empty roomId.");
    this.roomId = options.roomId;
    this.transport = options.transport;
    this.protoId = (options.protoId ?? DEFAULT_PROTO_ID) >>> 0;
    this.authSecret = options.authSecret ?? "aura3d-default-room-secret";
    this.gossipFanout = options.gossipFanout ?? 2;
    assertInt(this.gossipFanout, 1, 64, "gossipFanout");
    this.unsub = this.transport.onPacket((from, raw, nowMs) => this.handleRawPacket(from, raw, nowMs));
  }

  getAckWindow(peerId: string): AckSlidingWindow {
    let win = this.ackWindows.get(peerId);
    if (!win) { win = new AckSlidingWindow(); this.ackWindows.set(peerId, win); }
    return win;
  }

  issueHostCertificate(peerId: string, nowMs: number, ttlMs = 60_000, epoch = this.hostEpoch + 1): RoleCertificate {
    const cert = issueRoleCertificate({ roomId: this.roomId, peerId, role: "host", epoch, issuedAtMs: nowMs, ttlMs, issuerId: this.transport.localPeerId, secret: this.authSecret });
    this.acceptRoleCertificate(cert, nowMs);
    return cert;
  }

  acceptRoleCertificate(cert: RoleCertificate, nowMs: number): boolean {
    if (!verifyRoleCertificate(cert, this.authSecret, nowMs, this.roomId, cert.role === "host" ? this.hostEpoch : 0)) return false;
    if (cert.role === "host") { this.hostCert = cert; this.hostEpoch = cert.epoch; }
    return true;
  }

  getHostCertificate(): RoleCertificate | null { return this.hostCert; }

  sendDatagram(toPeerId: string, body: Uint8Array, nowMs = 0): DatagramHeader {
    return this.sendFramed(toPeerId, MSG_APP, body, nowMs);
  }

  onDatagram(handler: (fromPeerId: string, header: DatagramHeader, body: Uint8Array, ack: AckProcessResult) => void): () => void {
    this.appHandlers.add(handler);
    return () => { this.appHandlers.delete(handler); };
  }

  appendGossipEvent(topic: string, payload: Uint8Array): GossipEntry {
    const origin = this.transport.localPeerId;
    const entry: GossipEntry = { originPeerId: origin, cursor: (this.localCursors.get(origin) ?? 0) + 1, topic, payload: payload.slice() };
    this.storeGossip(entry);
    return entry;
  }

  runGossipAntiEntropyRound(nowMs = 0): number {
    const peers = this.transport.getPeers();
    if (peers.length === 0) return 0;
    const count = Math.min(this.gossipFanout, peers.length);
    const digest = new TextEncoder().encode(JSON.stringify(Object.fromEntries(this.localCursors)));
    for (let i = 0; i < count; i++) this.sendFramed(peers[(this.gossipRr + i) % peers.length], MSG_GOSSIP_DIGEST, digest, nowMs);
    this.gossipRr = (this.gossipRr + count) % peers.length;
    return count;
  }

  getGossipCursorVector(): Readonly<Record<string, number>> { return Object.fromEntries(this.localCursors); }

  getGossipEntries(originPeerId?: string): readonly GossipEntry[] {
    const out: GossipEntry[] = [];
    for (const [origin, map] of this.gossipStore) {
      if (originPeerId === undefined || origin === originPeerId) out.push(...map.values());
    }
    return out.sort((a, b) => a.originPeerId.localeCompare(b.originPeerId) || a.cursor - b.cursor);
  }

  close(): void { this.unsub(); this.appHandlers.clear(); }

  private sendFramed(toPeerId: string, msgType: number, body: Uint8Array, nowMs: number): DatagramHeader {
    const header = this.getAckWindow(toPeerId).nextHeader(this.protoId, nowMs);
    const pkt = new Uint8Array(DATAGRAM_HEADER_BYTES + 1 + body.byteLength);
    encodeDatagramHeader(header, pkt, 0);
    pkt[DATAGRAM_HEADER_BYTES] = msgType;
    pkt.set(body, DATAGRAM_HEADER_BYTES + 1);
    this.transport.send(toPeerId, pkt, "unreliable");
    return header;
  }

  private storeGossip(entry: GossipEntry): void {
    let byCursor = this.gossipStore.get(entry.originPeerId);
    if (!byCursor) { byCursor = new Map(); this.gossipStore.set(entry.originPeerId, byCursor); }
    if (!byCursor.has(entry.cursor)) byCursor.set(entry.cursor, entry);
    let c = this.localCursors.get(entry.originPeerId) ?? 0;
    while (byCursor.has(c + 1)) c++;
    this.localCursors.set(entry.originPeerId, c);
  }

  private handleRawPacket(fromPeerId: string, raw: Uint8Array, nowMs: number): void {
    if (raw.byteLength < DATAGRAM_HEADER_BYTES + 1) return;
    const header = decodeDatagramHeader(raw, 0);
    if (header.protoId !== this.protoId) return;
    const ack = this.getAckWindow(fromPeerId).onReceive(header, nowMs);
    const type = raw[DATAGRAM_HEADER_BYTES];
    const body = raw.subarray(DATAGRAM_HEADER_BYTES + 1);
    if (type === MSG_APP) {
      for (const h of this.appHandlers) h(fromPeerId, header, body, ack);
    } else if (type === MSG_GOSSIP_DIGEST) {
      const remote = JSON.parse(new TextDecoder().decode(body)) as Record<string, number>;
      const missing: Array<{ o: string; c: number; t: string; p: number[] }> = [];
      for (const [origin, map] of this.gossipStore) {
        const cur = remote[origin] ?? 0;
        for (const e of map.values()) if (e.cursor > cur) missing.push({ o: e.originPeerId, c: e.cursor, t: e.topic, p: [...e.payload] });
      }
      if (missing.length > 0) this.sendFramed(fromPeerId, MSG_GOSSIP_DELTA, new TextEncoder().encode(JSON.stringify(missing)), nowMs);
    } else if (type === MSG_GOSSIP_DELTA) {
      const items = JSON.parse(new TextDecoder().decode(body)) as Array<{ o: string; c: number; t: string; p: number[] }>;
      for (const item of items) this.storeGossip({ originPeerId: item.o, cursor: item.c, topic: item.t, payload: Uint8Array.from(item.p) });
    }
  }
}

/* ========================================================================= */
/* 3. BitPacker, StateView, ColumnarStateSync & SnapshotVault (`net.sync`)   */
/* ========================================================================= */

/** Sub-byte bit-level quantizer & reader (`uint`, `quantizedFloat`, `rotation8`, IEEE-754 `halfFloat`). */
export class BitPacker {
  private buf: Uint8Array;
  private writeBitPos = 0;
  private readBitPos = 0;
  private totalReadBits = 0;
  private readonly f32 = new Float32Array(1);
  private readonly u32: Uint32Array;

  constructor(initialBytes = 64) {
    assertInt(initialBytes, 1, 1 << 24, "initialBytes");
    this.buf = new Uint8Array(initialBytes);
    this.u32 = new Uint32Array(this.f32.buffer);
  }

  static fromBytes(bytes: Uint8Array, totalBits?: number): BitPacker {
    const bp = new BitPacker(Math.max(1, bytes.byteLength));
    bp.buf.set(bytes);
    bp.writeBitPos = totalBits ?? bytes.byteLength * 8;
    bp.totalReadBits = bp.writeBitPos;
    return bp;
  }

  get bitLength(): number { return this.writeBitPos; }
  get byteLength(): number { return (this.writeBitPos + 7) >>> 3; }
  resetRead(): this { this.readBitPos = 0; this.totalReadBits = this.writeBitPos; return this; }
  toBytes(): Uint8Array { return this.buf.slice(0, this.byteLength); }

  writeUint(value: number, bits: number): this {
    assertInt(bits, 1, 32, "bits");
    const maxVal = bits === 32 ? 0xffffffff : ((1 << bits) - 1) >>> 0;
    assertInt(value, 0, maxVal, `uint(${bits})`);
    const needed = (this.writeBitPos + bits + 7) >>> 3;
    if (needed > this.buf.byteLength) {
      let next = this.buf.byteLength * 2;
      while (next < needed) next *= 2;
      const grown = new Uint8Array(next);
      grown.set(this.buf);
      this.buf = grown;
    }
    for (let rem = bits; rem > 0; ) {
      const byteIdx = this.writeBitPos >>> 3, bitInByte = this.writeBitPos & 7;
      const take = Math.min(rem, 8 - bitInByte);
      this.buf[byteIdx] |= ((value >>> (rem - take)) & ((1 << take) - 1)) << (8 - bitInByte - take);
      this.writeBitPos += take;
      rem -= take;
    }
    this.totalReadBits = this.writeBitPos;
    return this;
  }

  readUint(bits: number): number {
    assertInt(bits, 1, 32, "bits");
    if (this.readBitPos + bits > this.totalReadBits) {
      throw new RangeError(`BitPacker underflow: requested ${bits} bits at ${this.readBitPos}/${this.totalReadBits}.`);
    }
    let result = 0;
    for (let rem = bits; rem > 0; ) {
      const byteIdx = this.readBitPos >>> 3, bitInByte = this.readBitPos & 7;
      const take = Math.min(rem, 8 - bitInByte);
      result = ((result << take) | ((this.buf[byteIdx] >>> (8 - bitInByte - take)) & ((1 << take) - 1))) >>> 0;
      this.readBitPos += take;
      rem -= take;
    }
    return result >>> 0;
  }

  writeBool(value: boolean): this { return this.writeUint(value ? 1 : 0, 1); }
  readBool(): boolean { return this.readUint(1) === 1; }
  writeQuantizedFloat(v: number, min: number, max: number, bits: number): this { return this.writeUint(quantizeFloat(v, min, max, bits), bits); }
  readQuantizedFloat(min: number, max: number, bits: number): number { return dequantizeFloat(this.readUint(bits), min, max, bits); }
  writeRotation8(angleRad: number): this { return this.writeUint(quantizeRotation8(angleRad), 8); }
  readRotation8(): number { return (this.readUint(8) / 256) * TWO_PI; }
  writeHalfFloat(value: number): this { return this.writeUint(this.floatToHalfBits(value), 16); }
  readHalfFloat(): number { return this.halfBitsToFloat(this.readUint(16)); }

  floatToHalfBits(value: number): number {
    this.f32[0] = value === 0 ? 0 : value; // Canonicalize -0.0 -> +0.0
    const bits = this.u32[0], sign = (bits >>> 16) & 0x8000, rawExp = (bits >>> 23) & 0xff;
    let mant = bits & 0x007fffff;
    if (rawExp === 0xff) return mant !== 0 ? sign | 0x7e00 | (mant >>> 13) | 1 : sign | 0x7c00;
    let exp = rawExp - 112;
    if (exp >= 31) return sign | 0x7c00;
    if (exp <= 0) {
      if (exp < -10) return 0;
      mant |= 0x00800000;
      const shift = 14 - exp;
      const rounded = (mant + (1 << (shift - 1)) - 1 + ((mant >>> shift) & 1)) >>> shift;
      return rounded === 0 ? 0 : sign | rounded;
    }
    const rounded = mant + 0x00000fff + ((mant >>> 13) & 1);
    if ((rounded & 0x00800000) !== 0) { exp++; mant = 0; } else { mant = rounded; }
    return exp >= 31 ? sign | 0x7c00 : sign | (exp << 10) | (mant >>> 13);
  }

  halfBitsToFloat(h: number): number {
    const sign = (h & 0x8000) << 16, exp = (h >>> 10) & 0x1f, mant = h & 0x03ff;
    if (exp === 0) {
      if (mant === 0) { this.u32[0] = sign; return this.f32[0]; }
      let m = mant, e = -1;
      do { e++; m <<= 1; } while ((m & 0x0400) === 0);
      this.u32[0] = sign | ((112 - e) << 23) | ((m & 0x03ff) << 13);
      return this.f32[0];
    }
    this.u32[0] = exp === 31 ? sign | 0x7f800000 | (mant << 13) : sign | ((exp + 112) << 23) | (mant << 13);
    return this.f32[0];
  }
}

function quantizeFloat(value: number, min: number, max: number, bits: number): number {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) throw new RangeError(`quantizedFloat requires finite min < max.`);
  assertInt(bits, 1, 32, "quantizedFloat bits");
  const clean = value === 0 ? 0 : value;
  const clamped = clean < min ? min : clean > max ? max : clean;
  const maxInt = bits === 32 ? 0xffffffff : ((1 << bits) - 1) >>> 0;
  return Math.round(((clamped - min) / (max - min)) * maxInt) >>> 0;
}

function dequantizeFloat(q: number, min: number, max: number, bits: number): number {
  const maxInt = bits === 32 ? 0xffffffff : ((1 << bits) - 1) >>> 0;
  return min + (q / maxInt) * (max - min);
}

function quantizeRotation8(angleRad: number): number {
  if (!Number.isFinite(angleRad)) throw new RangeError(`rotation8 angle must be finite (got ${String(angleRad)}).`);
  const wrapped = (((angleRad === 0 ? 0 : angleRad) % TWO_PI) + TWO_PI) % TWO_PI;
  return Math.round((wrapped / TWO_PI) * 256) & 0xff;
}

/** O(1) per-client bitmask interest filter (`add`, `remove`, `has`). */
export class StateView {
  readonly maxEntities: number;
  private readonly words: Uint32Array;

  constructor(maxEntities: number) {
    assertInt(maxEntities, 1, 65535, "StateView maxEntities");
    this.maxEntities = maxEntities;
    this.words = new Uint32Array((maxEntities + 31) >>> 5);
  }

  add(entityId: number): this { assertInt(entityId, 0, this.maxEntities - 1, "entityId"); this.words[entityId >>> 5] |= 1 << (entityId & 31); return this; }
  remove(entityId: number): this { assertInt(entityId, 0, this.maxEntities - 1, "entityId"); this.words[entityId >>> 5] &= ~(1 << (entityId & 31)); return this; }
  has(entityId: number): boolean { return Number.isInteger(entityId) && entityId >= 0 && entityId < this.maxEntities && ((this.words[entityId >>> 5] >>> (entityId & 31)) & 1) === 1; }
  clear(): this { this.words.fill(0); return this; }
  count(): number {
    let total = 0;
    for (let i = 0; i < this.words.length; i++) for (let w = this.words[i]; w !== 0; w &= w - 1) total++;
    return total;
  }
}

export type StateFieldSpec =
  | { readonly name: string; readonly kind: "uint"; readonly bits: number }
  | { readonly name: string; readonly kind: "bool" }
  | { readonly name: string; readonly kind: "quantizedFloat"; readonly min: number; readonly max: number; readonly bits: number }
  | { readonly name: string; readonly kind: "rotation8" }
  | { readonly name: string; readonly kind: "halfFloat" };

export interface ColumnarSyncOptions { readonly fields: readonly StateFieldSpec[]; readonly maxEntities: number; readonly tickCapacity?: number; }
export interface DecodedEntityDelta { readonly entityId: number; readonly fieldMask: number; readonly values: Readonly<Record<string, number | boolean>>; }
export interface DecodedStateDelta { readonly targetTick: number; readonly baselineTick: number; readonly entities: readonly DecodedEntityDelta[]; readonly despawned: readonly number[]; }

/** Flat columnar `Uint8Array` tick ring (`capacity × stride`) computing ack-based deltas via exact quantized byte `memcmp`. */
export class ColumnarStateSync {
  readonly fields: readonly StateFieldSpec[];
  readonly maxEntities: number;
  readonly capacity: number;
  readonly tickStride: number;
  private readonly fieldBits: Uint8Array;
  private readonly fieldBw: Uint8Array;
  private readonly fieldColOff: Uint32Array;
  private readonly ring: Uint8Array;
  private readonly activeRing: Uint8Array;
  private readonly tickNumbers: Int32Array;
  private readonly scratch = new BitPacker(8);

  constructor(options: ColumnarSyncOptions) {
    if (!Array.isArray(options.fields) || options.fields.length === 0 || options.fields.length > 32) {
      throw new RangeError("ColumnarStateSync requires 1..32 schema fields.");
    }
    assertInt(options.maxEntities, 1, 65535, "maxEntities");
    const capacity = options.tickCapacity ?? 64;
    assertInt(capacity, 2, 16384, "tickCapacity");
    this.fields = options.fields.slice();
    this.maxEntities = options.maxEntities;
    this.capacity = capacity;
    this.fieldBits = new Uint8Array(this.fields.length);
    this.fieldBw = new Uint8Array(this.fields.length);
    this.fieldColOff = new Uint32Array(this.fields.length);
    let offset = 0;
    for (let i = 0; i < this.fields.length; i++) {
      const f = this.fields[i];
      const bits = f.kind === "bool" ? 1 : f.kind === "rotation8" ? 8 : f.kind === "halfFloat" ? 16 : f.bits;
      assertInt(bits, 1, 32, `field "${f.name}" bits`);
      this.fieldBits[i] = bits;
      this.fieldBw[i] = (bits + 7) >>> 3;
      this.fieldColOff[i] = offset;
      offset += this.fieldBw[i] * this.maxEntities;
    }
    this.tickStride = offset;
    this.ring = new Uint8Array(this.capacity * this.tickStride);
    this.activeRing = new Uint8Array(this.capacity * this.maxEntities);
    this.tickNumbers = new Int32Array(this.capacity).fill(-1);
  }

  beginTick(tick: number): void {
    assertInt(tick, 0, 0x7fffffff, "tick");
    const slot = tick % this.capacity;
    this.tickNumbers[slot] = tick;
    this.activeRing.fill(0, slot * this.maxEntities, (slot + 1) * this.maxEntities);
    this.ring.fill(0, slot * this.tickStride, (slot + 1) * this.tickStride);
  }

  recordEntity(tick: number, entityId: number, state: Readonly<Record<string, number | boolean>>): void {
    assertInt(entityId, 0, this.maxEntities - 1, "entityId");
    const slot = tick % this.capacity;
    if (this.tickNumbers[slot] !== tick) this.beginTick(tick);
    this.activeRing[slot * this.maxEntities + entityId] = 1;
    const slotBase = slot * this.tickStride;
    for (let f = 0; f < this.fields.length; f++) {
      const q = this.encodeField(this.fields[f], state[this.fields[f].name]);
      const bw = this.fieldBw[f], pos = slotBase + this.fieldColOff[f] + entityId * bw;
      for (let b = 0; b < bw; b++) this.ring[pos + b] = (q >>> ((bw - 1 - b) * 8)) & 0xff;
    }
  }

  encodeDelta(targetTick: number, baselineTick = -1, view?: StateView): Uint8Array {
    const tSlot = targetTick % this.capacity;
    if (this.tickNumbers[tSlot] !== targetTick) throw new RangeError(`Target tick ${targetTick} is not stored in tick ring.`);
    const hasBase = baselineTick >= 0 && this.tickNumbers[baselineTick % this.capacity] === baselineTick;
    const bSlot = hasBase ? baselineTick % this.capacity : -1;
    const fullMask = this.fields.length === 32 ? 0xffffffff : ((1 << this.fields.length) - 1) >>> 0;
    const dirtyIds: number[] = [], dirtyMasks: number[] = [], despawned: number[] = [];
    const tBase = tSlot * this.tickStride, bBase = bSlot * this.tickStride;

    for (let id = 0; id < this.maxEntities; id++) {
      if (view && !view.has(id)) continue;
      const nowOn = this.activeRing[tSlot * this.maxEntities + id] === 1;
      const wasOn = hasBase && this.activeRing[bSlot * this.maxEntities + id] === 1;
      if (!nowOn) { if (wasOn) despawned.push(id); continue; }
      let mask = wasOn ? 0 : fullMask;
      if (wasOn) {
        for (let f = 0; f < this.fields.length; f++) {
          const bw = this.fieldBw[f], off = this.fieldColOff[f] + id * bw;
          for (let b = 0; b < bw; b++) {
            if (this.ring[tBase + off + b] !== this.ring[bBase + off + b]) { mask = (mask | (1 << f)) >>> 0; break; }
          }
        }
      }
      if (mask !== 0) { dirtyIds.push(id); dirtyMasks.push(mask); }
    }

    const bp = new BitPacker(32 + dirtyIds.length * 8);
    bp.writeUint(targetTick >>> 0, 32).writeUint(hasBase ? (baselineTick + 1) >>> 0 : 0, 32).writeUint(dirtyIds.length, 16).writeUint(despawned.length, 16);
    for (let i = 0; i < dirtyIds.length; i++) {
      const id = dirtyIds[i], mask = dirtyMasks[i];
      bp.writeUint(id, 16).writeUint(mask, this.fields.length);
      for (let f = 0; f < this.fields.length; f++) {
        if (((mask >>> f) & 1) === 0) continue;
        const bw = this.fieldBw[f], pos = tBase + this.fieldColOff[f] + id * bw;
        let q = 0;
        for (let b = 0; b < bw; b++) q = ((q << 8) | this.ring[pos + b]) >>> 0;
        bp.writeUint(q, this.fieldBits[f]);
      }
    }
    for (const id of despawned) bp.writeUint(id, 16);
    return bp.toBytes();
  }

  decodeDelta(bytes: Uint8Array): DecodedStateDelta {
    const bp = BitPacker.fromBytes(bytes);
    const targetTick = bp.readUint(32), basePlus = bp.readUint(32), eCount = bp.readUint(16), dCount = bp.readUint(16);
    const entities: DecodedEntityDelta[] = [];
    for (let i = 0; i < eCount; i++) {
      const entityId = bp.readUint(16), fieldMask = bp.readUint(this.fields.length);
      const values: Record<string, number | boolean> = {};
      for (let f = 0; f < this.fields.length; f++) {
        if (((fieldMask >>> f) & 1) !== 0) values[this.fields[f].name] = this.decodeField(this.fields[f], bp.readUint(this.fieldBits[f]));
      }
      entities.push({ entityId, fieldMask, values });
    }
    const despawned: number[] = [];
    for (let i = 0; i < dCount; i++) despawned.push(bp.readUint(16));
    return { targetTick, baselineTick: basePlus === 0 ? -1 : basePlus - 1, entities, despawned };
  }

  private encodeField(f: StateFieldSpec, raw: number | boolean | undefined): number {
    if (f.kind === "bool") return raw ? 1 : 0;
    if (f.kind === "uint") {
      const v = typeof raw === "number" ? raw : 0;
      const maxVal = f.bits === 32 ? 0xffffffff : ((1 << f.bits) - 1) >>> 0;
      assertInt(v, 0, maxVal, `field "${f.name}"`);
      return v >>> 0;
    }
    if (f.kind === "quantizedFloat") return quantizeFloat(typeof raw === "number" ? raw : f.min, f.min, f.max, f.bits);
    if (f.kind === "rotation8") return quantizeRotation8(typeof raw === "number" ? raw : 0);
    return this.scratch.floatToHalfBits(typeof raw === "number" ? raw : 0);
  }

  private decodeField(f: StateFieldSpec, q: number): number | boolean {
    if (f.kind === "bool") return q === 1;
    if (f.kind === "uint") return q;
    if (f.kind === "quantizedFloat") return dequantizeFloat(q, f.min, f.max, f.bits);
    if (f.kind === "rotation8") return (q / 256) * TWO_PI;
    return this.scratch.halfBitsToFloat(q);
  }
}

export function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % TWO_PI + TWO_PI) % TWO_PI - Math.PI;
  if (diff < -Math.PI) diff += TWO_PI;
  return a + diff * t;
}

export function slerpQuat(a: NetQuat, b: NetQuat, t: number): NetQuat {
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  let dot = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (dot < 0) { dot = -dot; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  let s0 = 1 - t, s1 = t;
  if (dot <= 0.9995) {
    const theta = Math.acos(Math.min(1, dot));
    const sinTheta = Math.sin(theta);
    s0 = Math.sin((1 - t) * theta) / sinTheta;
    s1 = Math.sin(t * theta) / sinTheta;
  }
  const rx = a[0] * s0 + bx * s1, ry = a[1] * s0 + by * s1, rz = a[2] * s0 + bz * s1, rw = a[3] * s0 + bw * s1;
  const inv = 1 / (Math.hypot(rx, ry, rz, rw) || 1);
  return [rx * inv, ry * inv, rz * inv, rw * inv];
}

export interface SnapshotEntry<TState> { readonly tick: number; readonly timestampMs: number; readonly state: TState; }
export interface SnapshotVaultOptions { readonly targetBufferTicks?: number; readonly tickDurationMs?: number; readonly maxSnapshots?: number; readonly smoothRate?: number; }

/** Adaptive 3-tick SnapshotVault with `timeOffset` smoothing & shortest-arc interpolation. */
export class SnapshotVault<TState = { readonly position: NetVec3; readonly rotation?: NetQuat; readonly yaw?: number }> {
  readonly targetBufferTicks: number;
  readonly tickDurationMs: number;
  private readonly maxSnapshots: number;
  private readonly smoothRate: number;
  private readonly snapshots: SnapshotEntry<TState>[] = [];
  private timeOffsetMs: number;
  private jitterMs = 0;
  private lastArrivalMs = -1;

  constructor(options: SnapshotVaultOptions = {}) {
    this.targetBufferTicks = options.targetBufferTicks ?? 3;
    this.tickDurationMs = options.tickDurationMs ?? 1000 / 60;
    this.maxSnapshots = options.maxSnapshots ?? 32;
    this.smoothRate = options.smoothRate ?? 0.15;
    assertFinite(this.targetBufferTicks, 1, 64, "targetBufferTicks");
    if (!Number.isFinite(this.tickDurationMs) || this.tickDurationMs <= 0) throw new RangeError("tickDurationMs must be > 0.");
    this.timeOffsetMs = this.targetBufferTicks * this.tickDurationMs;
  }

  get currentTimeOffsetMs(): number { return this.timeOffsetMs; }
  get size(): number { return this.snapshots.length; }

  push(entry: SnapshotEntry<TState>, arrivalTimeMs = entry.timestampMs): void {
    if (this.lastArrivalMs >= 0) {
      this.jitterMs = this.jitterMs * 0.8 + Math.abs((arrivalTimeMs - this.lastArrivalMs) - this.tickDurationMs) * 0.2;
      const desired = this.targetBufferTicks * this.tickDurationMs + this.jitterMs * 1.5;
      this.timeOffsetMs += (desired - this.timeOffsetMs) * this.smoothRate;
    }
    this.lastArrivalMs = arrivalTimeMs;
    const idx = this.snapshots.findIndex((s) => s.timestampMs > entry.timestampMs);
    if (idx === -1) this.snapshots.push(entry); else this.snapshots.splice(idx, 0, entry);
    if (this.snapshots.length > this.maxSnapshots) this.snapshots.splice(0, this.snapshots.length - this.maxSnapshots);
  }

  sample(renderTimeMs: number, interpolate: (a: TState, b: TState, alpha: number) => TState) {
    if (this.snapshots.length === 0) return null;
    const evalTimeMs = renderTimeMs - this.timeOffsetMs;
    if (evalTimeMs <= this.snapshots[0].timestampMs) return { state: this.snapshots[0].state, alpha: 0, evalTimeMs } as const;
    const last = this.snapshots[this.snapshots.length - 1];
    if (evalTimeMs >= last.timestampMs) return { state: last.state, alpha: 1, evalTimeMs } as const;
    for (let i = 0; i < this.snapshots.length - 1; i++) {
      const a = this.snapshots[i], b = this.snapshots[i + 1];
      if (evalTimeMs >= a.timestampMs && evalTimeMs <= b.timestampMs) {
        const alpha = b.timestampMs > a.timestampMs ? (evalTimeMs - a.timestampMs) / (b.timestampMs - a.timestampMs) : 0;
        return { state: interpolate(a.state, b.state, alpha), alpha, evalTimeMs } as const;
      }
    }
    return { state: last.state, alpha: 1, evalTimeMs } as const;
  }
}

/* ========================================================================= */
/* 4. Client Prediction, Sub-Tick Hitbox Rewind & GGPO Rollback              */
/* ========================================================================= */

export interface PredictedTransformState { readonly position: NetVec3; readonly velocity: NetVec3; readonly yaw?: number; }
export interface ClientPredictionOptions<TInput, TState extends PredictedTransformState> {
  readonly initialState: TState; readonly stepFn: (state: TState, input: TInput, dtSeconds: number) => TState;
  readonly historyCapacity?: number; readonly reconcileEpsilon?: number; readonly correctionHalfLifeSeconds?: number;
}
export interface ReconcileReport { readonly mispredicted: boolean; readonly errorMagnitude: number; readonly replayedTicks: number; readonly correctionOffset: NetVec3; }

/** Authoritative C/S Client-Side Prediction, Reconciliation, Visual Error Smoothing & Prespawn Binding. */
export class ClientPredictionController<TInput, TState extends PredictedTransformState> {
  private simState: TState;
  private readonly stepFn: (state: TState, input: TInput, dtSeconds: number) => TState;
  private readonly capacity: number;
  private readonly reconcileEpsilon: number;
  private readonly halfLifeSeconds: number;
  private readonly historyTicks: Int32Array;
  private readonly historyInputs: Array<TInput | undefined>;
  private readonly historyStates: Array<TState | undefined>;
  private latestTick = -1;
  private correction: [number, number, number] = [0, 0, 0];
  private readonly prespawnToServer = new Map<string, number>();
  private readonly prespawnStates = new Map<string, TState>();

  constructor(options: ClientPredictionOptions<TInput, TState>) {
    this.capacity = options.historyCapacity ?? 128;
    this.reconcileEpsilon = options.reconcileEpsilon ?? 1e-3;
    this.halfLifeSeconds = options.correctionHalfLifeSeconds ?? 0.08;
    assertInt(this.capacity, 4, 8192, "historyCapacity");
    if (!Number.isFinite(this.halfLifeSeconds) || this.halfLifeSeconds <= 0) throw new RangeError("correctionHalfLifeSeconds must be > 0.");
    this.simState = options.initialState;
    this.stepFn = options.stepFn;
    this.historyTicks = new Int32Array(this.capacity).fill(-1);
    this.historyInputs = new Array(this.capacity);
    this.historyStates = new Array(this.capacity);
  }

  get state(): TState { return this.simState; }
  get correctionOffset(): NetVec3 { return [this.correction[0], this.correction[1], this.correction[2]]; }
  getVisualPosition(): NetVec3 {
    const p = this.simState.position;
    return [p[0] + this.correction[0], p[1] + this.correction[1], p[2] + this.correction[2]];
  }

  predictTick(tick: number, input: TInput, dtSeconds: number): TState {
    assertInt(tick, 0, 0x7fffffff, "tick");
    this.simState = this.stepFn(this.simState, input, dtSeconds);
    const slot = tick % this.capacity;
    this.historyTicks[slot] = tick;
    this.historyInputs[slot] = input;
    this.historyStates[slot] = this.simState;
    if (tick > this.latestTick) this.latestTick = tick;
    return this.simState;
  }

  reconcile(authoritativeTick: number, authoritativeState: TState, dtSeconds: number): ReconcileReport {
    const slot = authoritativeTick % this.capacity;
    const prev = this.historyTicks[slot] === authoritativeTick ? this.historyStates[slot] : undefined;
    const err = prev ? Math.hypot(prev.position[0] - authoritativeState.position[0], prev.position[1] - authoritativeState.position[1], prev.position[2] - authoritativeState.position[2]) : Number.POSITIVE_INFINITY;
    if (err <= this.reconcileEpsilon) return { mispredicted: false, errorMagnitude: err, replayedTicks: 0, correctionOffset: this.correctionOffset };
    const oldVis = this.getVisualPosition();
    let replayed = 0, cur = authoritativeState;
    this.historyTicks[slot] = authoritativeTick;
    this.historyStates[slot] = authoritativeState;
    for (let t = authoritativeTick + 1; t <= this.latestTick; t++) {
      const s = t % this.capacity;
      if (this.historyTicks[s] !== t || this.historyInputs[s] === undefined) break;
      cur = this.stepFn(cur, this.historyInputs[s] as TInput, dtSeconds);
      this.historyStates[s] = cur;
      replayed++;
    }
    this.simState = cur;
    this.correction = [oldVis[0] - cur.position[0], oldVis[1] - cur.position[1], oldVis[2] - cur.position[2]];
    return { mispredicted: true, errorMagnitude: err, replayedTicks: replayed, correctionOffset: this.correctionOffset };
  }

  advanceVisualCorrection(dtSeconds: number): NetVec3 {
    assertFinite(dtSeconds, 0, 100, "dtSeconds");
    const factor = Math.exp((-dtSeconds * Math.LN2) / this.halfLifeSeconds);
    for (let i = 0; i < 3; i++) {
      this.correction[i] *= factor;
      if (Math.abs(this.correction[i]) < 1e-5) this.correction[i] = 0;
    }
    return this.correctionOffset;
  }

  registerPrespawn(localId: string, state: TState): void {
    if (!localId.trim()) throw new RangeError("prespawn localId must be non-empty.");
    this.prespawnStates.set(localId, state);
  }
  bindPrespawn(localId: string, serverEntityId: number): boolean {
    if (!this.prespawnStates.has(localId)) return false;
    this.prespawnToServer.set(localId, serverEntityId);
    return true;
  }
  getBoundServerEntityId(localId: string): number | undefined { return this.prespawnToServer.get(localId); }
}

export interface HitboxPose { readonly entityId: number; readonly shape: "aabb" | "sphere"; readonly center: NetVec3; readonly halfExtents?: NetVec3; readonly radius?: number; }
export interface HitboxFrame { readonly timestampMs: number; readonly hitboxes: readonly HitboxPose[]; }
export interface SubTickHitResult { readonly hit: boolean; readonly entityId?: number; readonly distance?: number; readonly point?: NetVec3; readonly rewoundTimeMs: number; readonly interpolationAlpha: number; }

export class HitboxHistoryVault {
  private readonly frames: HitboxFrame[] = [];
  constructor(readonly maxWindowMs = 1000) {
    if (!Number.isFinite(maxWindowMs) || maxWindowMs <= 0) throw new RangeError("maxWindowMs must be > 0.");
  }
  record(frame: HitboxFrame): void {
    this.frames.push(frame);
    const cutoff = frame.timestampMs - this.maxWindowMs;
    while (this.frames.length > 2 && this.frames[0].timestampMs < cutoff) this.frames.shift();
  }
  getFrames(): readonly HitboxFrame[] { return this.frames; }
  rewindAndRaycast(origin: NetVec3, dir: NetVec3, shotTimeMs: number, maxDistance = 1000): SubTickHitResult {
    return rewindAndRaycastHitbox(this.frames, origin, dir, shotTimeMs, maxDistance);
  }
}

/** Valve-style sub-tick hitbox rewind & analytical raycast (AABB slab + Sphere). */
export function rewindAndRaycastHitbox(
  history: readonly HitboxFrame[], rayOrigin: NetVec3, rayDir: NetVec3, shotTimeMs: number, maxDistance = 1000
): SubTickHitResult {
  const len = Math.hypot(rayDir[0], rayDir[1], rayDir[2]);
  if (!Number.isFinite(len) || len <= 1e-8) throw new RangeError("rewindAndRaycastHitbox requires a non-zero rayDir.");
  if (!Number.isFinite(maxDistance) || maxDistance <= 0) throw new RangeError("maxDistance must be > 0.");
  if (history.length === 0) return { hit: false, rewoundTimeMs: shotTimeMs, interpolationAlpha: 0 };
  const dx = rayDir[0] / len, dy = rayDir[1] / len, dz = rayDir[2] / len;
  let a = history[0], b = history[history.length - 1], alpha = 0;
  if (shotTimeMs <= a.timestampMs) b = a;
  else if (shotTimeMs >= b.timestampMs) { a = b; alpha = 1; }
  else {
    for (let i = 0; i < history.length - 1; i++) {
      if (shotTimeMs >= history[i].timestampMs && shotTimeMs <= history[i + 1].timestampMs) {
        a = history[i]; b = history[i + 1];
        alpha = b.timestampMs > a.timestampMs ? (shotTimeMs - a.timestampMs) / (b.timestampMs - a.timestampMs) : 0;
        break;
      }
    }
  }
  const byIdB = new Map(b.hitboxes.map((h) => [h.entityId, h] as const));
  let bestDist = maxDistance, bestId = -1;
  for (const ha of a.hitboxes) {
    const hb = byIdB.get(ha.entityId) ?? ha;
    const cx = ha.center[0] + (hb.center[0] - ha.center[0]) * alpha;
    const cy = ha.center[1] + (hb.center[1] - ha.center[1]) * alpha;
    const cz = ha.center[2] + (hb.center[2] - ha.center[2]) * alpha;
    let dist = -1;
    if (ha.shape === "sphere") {
      const rA = ha.radius ?? 0.5, r = rA + ((hb.radius ?? rA) - rA) * alpha;
      const ox = rayOrigin[0] - cx, oy = rayOrigin[1] - cy, oz = rayOrigin[2] - cz;
      const proj = ox * dx + oy * dy + oz * dz, disc = proj * proj - (ox * ox + oy * oy + oz * oz - r * r);
      if (disc >= 0) { const t = -proj - Math.sqrt(disc); dist = t >= 0 ? t : -proj + Math.sqrt(disc); }
    } else {
      const eA = ha.halfExtents ?? [0.5, 1, 0.5], eB = hb.halfExtents ?? eA;
      const mins = [cx - (eA[0] + (eB[0] - eA[0]) * alpha), cy - (eA[1] + (eB[1] - eA[1]) * alpha), cz - (eA[2] + (eB[2] - eA[2]) * alpha)];
      const maxs = [cx + (eA[0] + (eB[0] - eA[0]) * alpha), cy + (eA[1] + (eB[1] - eA[1]) * alpha), cz + (eA[2] + (eB[2] - eA[2]) * alpha)];
      const ro = [rayOrigin[0], rayOrigin[1], rayOrigin[2]], rd = [dx, dy, dz];
      let tMin = 0, tMax = bestDist, ok = true;
      for (let axis = 0; axis < 3; axis++) {
        if (Math.abs(rd[axis]) < 1e-8) { if (ro[axis] < mins[axis] || ro[axis] > maxs[axis]) { ok = false; break; } }
        else {
          let t1 = (mins[axis] - ro[axis]) / rd[axis], t2 = (maxs[axis] - ro[axis]) / rd[axis];
          if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
          if (t1 > tMin) tMin = t1;
          if (t2 < tMax) tMax = t2;
          if (tMin > tMax) { ok = false; break; }
        }
      }
      if (ok) dist = tMin;
    }
    if (dist >= 0 && dist <= bestDist) { bestDist = dist; bestId = ha.entityId; }
  }
  return bestId === -1
    ? { hit: false, rewoundTimeMs: shotTimeMs, interpolationAlpha: alpha }
    : { hit: true, entityId: bestId, distance: bestDist, point: [rayOrigin[0] + dx * bestDist, rayOrigin[1] + dy * bestDist, rayOrigin[2] + dz * bestDist], rewoundTimeMs: shotTimeMs, interpolationAlpha: alpha };
}

/** Cross-browser deterministic Q16.16 fixed-point math (bit-exact across all JS engines & CPUs). */
export const FixedQ16 = Object.freeze({
  SHIFT: 16, ONE: 65536, HALF: 32768, PI: 205887, TWO_PI: 411775,
  fromFloat(v: number): number { if (!Number.isFinite(v) || v < -32768 || v >= 32768) throw new RangeError(`FixedQ16 out of range (got ${String(v)}).`); return Math.round(v * 65536) | 0; },
  toFloat(q: number): number { return (q | 0) / 65536; },
  fromInt(i: number): number { assertInt(i, -32768, 32767, "FixedQ16.fromInt"); return (i << 16) | 0; },
  add(a: number, b: number): number { return ((a | 0) + (b | 0)) | 0; },
  sub(a: number, b: number): number { return ((a | 0) - (b | 0)) | 0; },
  mul(a: number, b: number): number { return Number((BigInt(a | 0) * BigInt(b | 0)) >> 16n) | 0; },
  div(a: number, b: number): number { const db = b | 0; if (db === 0) throw new RangeError("FixedQ16.div division by zero."); return Number((BigInt(a | 0) << 16n) / BigInt(db)) | 0; },
  abs(a: number): number { const v = a | 0; return v < 0 ? (-v) | 0 : v; },
  clamp(v: number, min: number, max: number): number { const x = v | 0; return x < (min | 0) ? (min | 0) : x > (max | 0) ? (max | 0) : x; },
  sqrt(a: number): number {
    const v = a | 0;
    if (v < 0) throw new RangeError(`FixedQ16.sqrt negative input (${v}).`);
    if (v === 0) return 0;
    const scaled = BigInt(v) << 16n;
    let x = BigInt(v) + 1n, y = (x + scaled / x) >> 1n;
    while (y < x) { x = y; y = (x + scaled / x) >> 1n; }
    return Number(x) | 0;
  },
  sin(angleQ16: number): number {
    let x = (((angleQ16 | 0) % 411775) + 411775) % 411775, sign = 1;
    if (x > 205887) { x -= 205887; sign = -1; }
    if (x > 102943) x = 205887 - x;
    const x2 = FixedQ16.mul(x, x), x3 = FixedQ16.mul(x2, x), x5 = FixedQ16.mul(x3, x2);
    const res = (x - FixedQ16.div(x3, 6 << 16) + FixedQ16.div(x5, 120 << 16)) | 0;
    return sign < 0 ? (-res) | 0 : res;
  },
  cos(angleQ16: number): number { return FixedQ16.sin(((angleQ16 | 0) + 102943) | 0); }
});

/** XOR-delta + RLE input compression for GGPO redundant input windows. */
export function compressInputFrames(frames: Uint32Array | readonly number[], bytesPerFrame = 4): Uint8Array {
  assertInt(bytesPerFrame, 1, 4, "bytesPerFrame");
  if (frames.length > 0xffff) throw new RangeError(`Frame count ${frames.length} exceeds uint16.`);
  const rawLen = frames.length * bytesPerFrame, xorBuf = new Uint8Array(rawLen);
  let prev = 0;
  for (let i = 0; i < frames.length; i++) {
    const cur = frames[i] >>> 0, delta = (cur ^ prev) >>> 0;
    prev = cur;
    for (let b = 0; b < bytesPerFrame; b++) xorBuf[i * bytesPerFrame + b] = (delta >>> (b * 8)) & 0xff;
  }
  const out: number[] = [(frames.length >>> 8) & 0xff, frames.length & 0xff, bytesPerFrame & 0xff, 0];
  for (let i = 0; i < rawLen; ) {
    if (xorBuf[i] === 0) {
      let run = 1;
      while (i + run < rawLen && xorBuf[i + run] === 0 && run < 128) run++;
      out.push(0x80 | (run - 1));
      i += run;
    } else {
      let run = 1;
      while (i + run < rawLen && run < 128 && !(xorBuf[i + run] === 0 && i + run + 1 < rawLen && xorBuf[i + run + 1] === 0)) run++;
      out.push(run - 1);
      for (let k = 0; k < run; k++) out.push(xorBuf[i + k]);
      i += run;
    }
  }
  return Uint8Array.from(out);
}

export function decompressInputFrames(compressed: Uint8Array): Uint32Array {
  if (compressed.byteLength < 4) throw new RangeError(`Compressed input buffer too small (${compressed.byteLength} bytes).`);
  const count = (compressed[0] << 8) | compressed[1], bpf = compressed[2];
  assertInt(bpf, 1, 4, "bytesPerFrame");
  const rawLen = count * bpf, xorBuf = new Uint8Array(rawLen);
  for (let src = 4, dst = 0; dst < rawLen; ) {
    if (src >= compressed.byteLength) throw new RangeError("Truncated XOR+RLE compressed input stream.");
    const ctrl = compressed[src++], run = (ctrl & 0x7f) + 1;
    if (dst + run > rawLen) throw new RangeError("XOR+RLE stream overflows expected frame length.");
    if ((ctrl & 0x80) !== 0) { dst += run; }
    else {
      if (src + run > compressed.byteLength) throw new RangeError("Truncated literal run in XOR+RLE stream.");
      for (let k = 0; k < run; k++) xorBuf[dst++] = compressed[src++];
    }
  }
  const frames = new Uint32Array(count);
  let prev = 0;
  for (let i = 0; i < count; i++) {
    let delta = 0;
    for (let b = 0; b < bpf; b++) delta = (delta | (xorBuf[i * bpf + b] << (b * 8))) >>> 0;
    prev = (prev ^ delta) >>> 0;
    frames[i] = prev;
  }
  return frames;
}

/** Zero-allocation flat `Int32Array` ring snapshot buffer with FNV-1a checksums. */
export class FrameBuffer {
  readonly capacity: number;
  readonly stateWords: number;
  private readonly storage: Int32Array;
  private readonly frames: Int32Array;
  private readonly checksums: Uint32Array;

  constructor(capacity: number, stateWords: number) {
    assertInt(capacity, 2, 16384, "FrameBuffer capacity");
    assertInt(stateWords, 1, 1 << 20, "FrameBuffer stateWords");
    this.capacity = capacity;
    this.stateWords = stateWords;
    this.storage = new Int32Array(capacity * stateWords);
    this.frames = new Int32Array(capacity).fill(-1);
    this.checksums = new Uint32Array(capacity);
  }

  save(frame: number, state: Int32Array): number {
    if (state.length !== this.stateWords) throw new RangeError(`Expected state length ${this.stateWords} (got ${state.length}).`);
    const slot = frame % this.capacity;
    this.storage.set(state, slot * this.stateWords);
    this.frames[slot] = frame;
    return (this.checksums[slot] = fnv1a32(state));
  }

  load(frame: number, target: Int32Array): void {
    const slot = frame % this.capacity;
    if (this.frames[slot] !== frame) throw new RangeError(`Frame ${frame} not present in FrameBuffer.`);
    target.set(this.storage.subarray(slot * this.stateWords, (slot + 1) * this.stateWords));
  }

  has(frame: number): boolean { return frame >= 0 && this.frames[frame % this.capacity] === frame; }
  getChecksum(frame: number): number | undefined { return this.has(frame) ? this.checksums[frame % this.capacity] : undefined; }
}

export type RollbackStepFn = (state: Int32Array, inputs: readonly number[], frame: number) => void;
export interface RollbackSessionOptions {
  readonly playerCount?: number; readonly localPlayerIndex: number; readonly initialState: Int32Array; readonly stepFn: RollbackStepFn;
  readonly maxRollbackFrames?: number; readonly inputDelay?: number; readonly transport?: NetTransport;
  readonly remotePeerIds?: Readonly<Record<number, string>>; readonly protoId?: number;
}
export interface RollbackStats {
  readonly currentFrame: number; readonly confirmedFrame: number; readonly rollbackCount: number; readonly maxRollbackDepth: number;
  readonly totalResimulatedFrames: number; readonly verifiedChecksumCount: number; readonly desyncCount: number; readonly desyncFrames: readonly number[];
}

/** P2P/Arena GGPO Deterministic Rollback Session over unreliable datagrams. */
export class RollbackSession {
  readonly playerCount: number;
  readonly localPlayerIndex: number;
  readonly maxRollbackFrames: number;
  readonly inputDelay: number;
  readonly frameBuffer: FrameBuffer;
  private readonly state: Int32Array;
  private readonly stepFn: RollbackStepFn;
  private readonly transport?: NetTransport;
  private readonly remotePeerIds: Readonly<Record<number, string>>;
  private readonly protoId: number;
  private readonly ackWindows = new Map<string, AckSlidingWindow>();
  private readonly confirmedInputs: Array<Map<number, number>>;
  private readonly appliedInputs: Array<Map<number, number>>;
  private readonly remoteAckedLocal = new Map<number, number>();
  private readonly remoteChecksums = new Map<number, number>();
  private readonly desyncFrames: number[] = [];
  private currentFrame = 0; private confirmedFrame = 0; private latestLocalInputFrame = -1;
  private rollbackCount = 0; private maxRollbackDepth = 0; private totalResimulatedFrames = 0; private verifiedChecksumCount = 0;
  private readonly unsub?: () => void;

  constructor(options: RollbackSessionOptions) {
    this.playerCount = options.playerCount ?? 2;
    this.localPlayerIndex = options.localPlayerIndex;
    this.maxRollbackFrames = options.maxRollbackFrames ?? 12;
    this.inputDelay = options.inputDelay ?? 0;
    assertInt(this.playerCount, 2, 8, "playerCount");
    assertInt(this.localPlayerIndex, 0, this.playerCount - 1, "localPlayerIndex");
    assertInt(this.maxRollbackFrames, 1, 128, "maxRollbackFrames");
    assertInt(this.inputDelay, 0, 16, "inputDelay");
    this.state = new Int32Array(options.initialState);
    this.stepFn = options.stepFn;
    this.transport = options.transport;
    this.remotePeerIds = options.remotePeerIds ?? {};
    this.protoId = (options.protoId ?? DEFAULT_PROTO_ID) >>> 0;
    this.frameBuffer = new FrameBuffer(Math.max(this.maxRollbackFrames * 4, 64), this.state.length);
    this.frameBuffer.save(0, this.state);
    this.confirmedInputs = Array.from({ length: this.playerCount }, () => new Map<number, number>());
    this.appliedInputs = Array.from({ length: this.playerCount }, () => new Map<number, number>());
    for (let f = 0; f < this.inputDelay; f++) for (let p = 0; p < this.playerCount; p++) this.confirmedInputs[p].set(f, 0);
    if (this.transport) this.unsub = this.transport.onPacket((from, raw, nowMs) => this.onRemotePacket(from, raw, nowMs));
  }

  getState(): Int32Array { return this.state; }
  getChecksum(frame = this.currentFrame): number | undefined { return this.frameBuffer.getChecksum(frame); }
  canAdvance(): boolean { return this.currentFrame - this.confirmedFrame < this.maxRollbackFrames; }

  advanceFrame(localInput: number, nowMs = 0): { readonly frame: number; readonly checksum: number } {
    const inputFrame = this.currentFrame + this.inputDelay;
    this.confirmedInputs[this.localPlayerIndex].set(inputFrame, localInput >>> 0);
    if (inputFrame > this.latestLocalInputFrame) this.latestLocalInputFrame = inputFrame;
    this.sendInputWindow(nowMs);
    const frame = this.currentFrame;
    this.stepFn(this.state, this.resolveFrameInputs(frame), frame);
    this.currentFrame = frame + 1;
    const checksum = this.frameBuffer.save(this.currentFrame, this.state);
    this.recomputeConfirmed();
    this.checkDesyncs();
    return { frame: this.currentFrame, checksum };
  }

  /** Resends unacked compressed input window & latest confirmed checksum (handles idle/stall packet loss). */
  flushInputs(nowMs = 0): void { if (this.latestLocalInputFrame >= 0) this.sendInputWindow(nowMs); }

  receiveRemoteInputs(
    playerIndex: number, startFrame: number, inputs: Uint32Array | readonly number[],
    remoteAckedLocalFrame = -1, checksumFrame = -1, checksumValue = 0
  ): { readonly rolledBack: boolean; readonly rollbackDepth: number } {
    if (playerIndex < 0 || playerIndex >= this.playerCount || playerIndex === this.localPlayerIndex) {
      throw new RangeError(`Invalid remote playerIndex ${String(playerIndex)}.`);
    }
    if (remoteAckedLocalFrame > (this.remoteAckedLocal.get(playerIndex) ?? -1)) this.remoteAckedLocal.set(playerIndex, remoteAckedLocalFrame);
    if (checksumFrame >= 0) this.remoteChecksums.set(checksumFrame, checksumValue >>> 0);
    let earliestMismatch = -1;
    for (let i = 0; i < inputs.length; i++) {
      const f = startFrame + i, val = inputs[i] >>> 0;
      const existed = this.confirmedInputs[playerIndex].has(f);
      this.confirmedInputs[playerIndex].set(f, val);
      if (!existed && f < this.currentFrame && this.appliedInputs[playerIndex].get(f) !== val && (earliestMismatch === -1 || f < earliestMismatch)) {
        earliestMismatch = f;
      }
    }
    let rollbackDepth = 0;
    if (earliestMismatch !== -1 && this.frameBuffer.has(earliestMismatch)) {
      rollbackDepth = this.currentFrame - earliestMismatch;
      this.frameBuffer.load(earliestMismatch, this.state);
      for (let f = earliestMismatch; f < this.currentFrame; f++) {
        this.stepFn(this.state, this.resolveFrameInputs(f), f);
        this.frameBuffer.save(f + 1, this.state);
      }
      this.rollbackCount++;
      this.totalResimulatedFrames += rollbackDepth;
      if (rollbackDepth > this.maxRollbackDepth) this.maxRollbackDepth = rollbackDepth;
    }
    this.recomputeConfirmed();
    this.checkDesyncs();
    return { rolledBack: rollbackDepth > 0, rollbackDepth };
  }

  getStats(): RollbackStats {
    return {
      currentFrame: this.currentFrame, confirmedFrame: this.confirmedFrame, rollbackCount: this.rollbackCount,
      maxRollbackDepth: this.maxRollbackDepth, totalResimulatedFrames: this.totalResimulatedFrames,
      verifiedChecksumCount: this.verifiedChecksumCount, desyncCount: this.desyncFrames.length, desyncFrames: this.desyncFrames.slice()
    };
  }

  close(): void { this.unsub?.(); }

  private resolveFrameInputs(frame: number): number[] {
    const out = new Array<number>(this.playerCount);
    for (let p = 0; p < this.playerCount; p++) {
      let val = this.confirmedInputs[p].get(frame);
      if (val === undefined) {
        val = 0;
        for (let k = frame - 1; k >= Math.max(0, frame - this.maxRollbackFrames * 2); k--) {
          const prev = this.confirmedInputs[p].get(k);
          if (prev !== undefined) { val = prev; break; }
        }
      }
      this.appliedInputs[p].set(frame, val);
      out[p] = val;
    }
    return out;
  }

  private recomputeConfirmed(): void {
    while (this.confirmedFrame < this.currentFrame) {
      for (let p = 0; p < this.playerCount; p++) if (!this.confirmedInputs[p].has(this.confirmedFrame)) return;
      this.confirmedFrame++;
    }
  }

  private checkDesyncs(): void {
    for (const [frame, remoteHash] of this.remoteChecksums) {
      if (frame <= this.confirmedFrame) {
        const localHash = this.frameBuffer.getChecksum(frame);
        if (localHash !== undefined) {
          this.verifiedChecksumCount++;
          if (localHash !== remoteHash && !this.desyncFrames.includes(frame)) this.desyncFrames.push(frame);
        }
        this.remoteChecksums.delete(frame);
      }
    }
  }

  private sendInputWindow(nowMs: number): void {
    if (!this.transport) return;
    const localMap = this.confirmedInputs[this.localPlayerIndex];
    for (let p = 0; p < this.playerCount; p++) {
      if (p === this.localPlayerIndex) continue;
      const peerId = this.remotePeerIds[p];
      if (!peerId) continue;
      const acked = this.remoteAckedLocal.get(p) ?? -1;
      const startFrame = Math.max(0, Math.max(acked + 1, this.latestLocalInputFrame - this.maxRollbackFrames * 2));
      const frames: number[] = [];
      for (let f = startFrame; f <= this.latestLocalInputFrame; f++) frames.push(localMap.get(f) ?? 0);
      const compressed = compressInputFrames(frames, 4);
      let remoteContiguous = -1;
      while (this.confirmedInputs[p].has(remoteContiguous + 1)) remoteContiguous++;
      let win = this.ackWindows.get(peerId);
      if (!win) { win = new AckSlidingWindow(); this.ackWindows.set(peerId, win); }
      const pkt = new Uint8Array(DATAGRAM_HEADER_BYTES + 17 + compressed.byteLength);
      encodeDatagramHeader(win.nextHeader(this.protoId, nowMs), pkt, 0);
      const view = new DataView(pkt.buffer, pkt.byteOffset + DATAGRAM_HEADER_BYTES);
      view.setUint8(0, this.localPlayerIndex);
      view.setUint32(1, startFrame >>> 0, false);
      view.setInt32(5, remoteContiguous, false);
      view.setInt32(9, this.confirmedFrame, false);
      view.setUint32(13, (this.frameBuffer.getChecksum(this.confirmedFrame) ?? 0) >>> 0, false);
      pkt.set(compressed, DATAGRAM_HEADER_BYTES + 17);
      this.transport.send(peerId, pkt, "unreliable");
    }
  }

  private onRemotePacket(fromPeerId: string, raw: Uint8Array, nowMs: number): void {
    if (raw.byteLength < DATAGRAM_HEADER_BYTES + 21) return;
    const header = decodeDatagramHeader(raw, 0);
    if (header.protoId !== this.protoId) return;
    let win = this.ackWindows.get(fromPeerId);
    if (!win) { win = new AckSlidingWindow(); this.ackWindows.set(fromPeerId, win); }
    win.onReceive(header, nowMs);
    const v = new DataView(raw.buffer, raw.byteOffset + DATAGRAM_HEADER_BYTES);
    this.receiveRemoteInputs(v.getUint8(0), v.getUint32(1, false), decompressInputFrames(raw.subarray(DATAGRAM_HEADER_BYTES + 17)), v.getInt32(5, false), v.getInt32(9, false), v.getUint32(13, false));
  }
}

export interface SyncTestOptions {
  readonly initialState: Int32Array; readonly frames: number; readonly checkDistance: number;
  readonly playerCount?: number; readonly stepFn: RollbackStepFn; readonly inputGenerator?: (frame: number, playerIndex: number) => number;
}
export interface SyncTestResult {
  readonly ok: boolean; readonly testedFrames: number; readonly totalRollbacks: number; readonly finalChecksum: number;
  readonly failedFrame?: number; readonly expectedChecksum?: number; readonly actualChecksum?: number; readonly mismatchWordIndex?: number;
}

/** CI determinism harness forcing synthetic N-frame rollbacks every tick to verify bit-exactness. */
export function runSyncTest(options: SyncTestOptions): SyncTestResult {
  assertInt(options.frames, 1, 1_000_000, "runSyncTest frames");
  assertInt(options.checkDistance, 1, 256, "runSyncTest checkDistance");
  if (options.initialState.length < 1) throw new RangeError("runSyncTest requires non-empty initialState.");
  const playerCount = options.playerCount ?? 2;
  const gen = options.inputGenerator ?? ((f, p) => ((f * 7 + p * 13) & 0x0f) >>> 0);
  const words = options.initialState.length;
  const fb = new FrameBuffer(options.checkDistance + 4, words);
  const state = new Int32Array(options.initialState), replay = new Int32Array(words);
  const allInputs: number[][] = [];
  fb.save(0, state);
  let totalRollbacks = 0;

  for (let f = 0; f < options.frames; f++) {
    const frameInputs = Array.from({ length: playerCount }, (_, p) => gen(f, p) >>> 0);
    allInputs.push(frameInputs);
    options.stepFn(state, frameInputs, f);
    const expected = fb.save(f + 1, state);
    if (f + 1 >= options.checkDistance) {
      const origin = f + 1 - options.checkDistance;
      fb.load(origin, replay);
      for (let k = origin; k <= f; k++) options.stepFn(replay, allInputs[k], k);
      totalRollbacks++;
      const actual = fnv1a32(replay);
      let mismatch = -1;
      for (let w = 0; w < words; w++) if (replay[w] !== state[w]) { mismatch = w; break; }
      if (actual !== expected || mismatch !== -1) {
        return { ok: false, testedFrames: f + 1, totalRollbacks, finalChecksum: actual, failedFrame: f + 1, expectedChecksum: expected, actualChecksum: actual, mismatchWordIndex: mismatch };
      }
    }
  }
  return { ok: true, testedFrames: options.frames, totalRollbacks, finalChecksum: fb.getChecksum(options.frames) ?? fnv1a32(state) };
}
