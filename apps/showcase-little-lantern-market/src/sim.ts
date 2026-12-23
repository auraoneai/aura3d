/**
 * Little Lantern Market — deterministic 60 Hz economy and queue simulation.
 * Rendering reads state; it never decides a price, a shopper's intent, or a sale.
 */
export const FIXED_DT = 1 / 60;
export const ROUND_SECONDS = 58;
export const ROUNDS = 3;
export const DEFAULT_SEED = 417;
export const STARTING_COINS = 45;
export const STORAGE_LIMIT = 18;
export const TARGET_COINS = 65;
export const TARGET_REPUTATION = 58;
export const PRODUCT_IDS = ["pear", "tea", "bell"] as const;
export type ProductId = (typeof PRODUCT_IDS)[number];
export type Weather = "clear" | "drizzle" | "rain";
export type MarketPhase = "intro" | "trading" | "closing" | "roundSummary" | "victory" | "bankrupt" | "dissatisfied";
export type CustomerKind = "commuter" | "browser" | "collector" | "regular" | "family";
export type CustomerStage = "approach" | "browse" | "queue" | "service" | "happy" | "upset" | "leaving";

export interface ProductDefinition {
  readonly name: string;
  readonly short: string;
  readonly fair: number;
  readonly cost: number;
  readonly perish: number;
  readonly color: string;
}
export const PRODUCTS = {
  pear: { name: "Sun pears", short: "Pears", fair: 7, cost: 2, perish: 0.32, color: "#edb94a" },
  tea: { name: "Canal tea", short: "Tea", fair: 9, cost: 3, perish: 0.16, color: "#78b58a" },
  bell: { name: "Clay bells", short: "Bells", fair: 14, cost: 5, perish: 0, color: "#cf8065" }
} as const satisfies Record<ProductId, ProductDefinition>;

export interface RoundOffer {
  readonly id: string;
  readonly supplier: string;
  readonly product: ProductId;
  readonly quantity: number;
  readonly unitCost: number;
  readonly note: string;
  readonly discount: boolean;
}
export interface Customer {
  readonly id: number;
  readonly name: string;
  readonly kind: CustomerKind;
  readonly want: ProductId;
  /** Hidden exact limit; its person-specific band is shared at the counter. */
  readonly budget: number;
  patience: number;
  wait: number;
  stage: CustomerStage;
  stageTime: number;
  position: { x: number; y: number; z: number };
  heading: number;
  reaction: string;
  color: string;
  offer: null | { readonly amount: number; accepted: boolean; bonus: boolean };
  decision: "pending" | "buy" | "reject" | "stockout";
  resolved: boolean;
}
export interface LedgerEntry {
  readonly frame: number;
  readonly amount: number;
  readonly text: string;
  readonly kind: "buy" | "sell" | "loss" | "info" | "deal";
}
export interface RoundSummary {
  readonly round: number;
  readonly sales: number;
  readonly walked: number;
  readonly revenue: number;
  readonly rent: number;
  readonly spoiled: number;
  readonly nextWeather: Weather;
}
export interface MarketState {
  readonly seed: number;
  rngDraws: number;
  phase: MarketPhase;
  frame: number;
  roundFrame: number;
  tradingFrames: number;
  round: number;
  coins: number;
  reputation: number;
  stock: Record<ProductId, number>;
  prices: Record<ProductId, number>;
  forecast: readonly Weather[];
  offers: readonly RoundOffer[];
  customers: Customer[];
  queue: number[];
  serviceId: number | null;
  served: number;
  missed: number;
  revenue: number;
  spent: number;
  rentPaid: number;
  spoiled: number;
  ledger: LedgerEntry[];
  selectedCustomer: number | null;
  lastEvent: string;
  roundSummaries: RoundSummary[];
  roundSpoiled: number;
  totalScore: number;
  resultReason: string;
}

export type MarketInput =
  | { readonly type: "start" }
  | { readonly type: "buy"; readonly offerId: string }
  | { readonly type: "price"; readonly product: ProductId; readonly delta: number }
  | { readonly type: "setPrice"; readonly product: ProductId; readonly value: number }
  | { readonly type: "selectNext" }
  | { readonly type: "select"; readonly customerId: number }
  | { readonly type: "counter" }
  | { readonly type: "accept" }
  | { readonly type: "decline" }
  | { readonly type: "restart"; readonly seed?: number };
export type MarketCommand = MarketInput["type"];
export type MarketEvent =
  | { readonly type: "sale"; readonly customerId: number; readonly amount: number }
  | { readonly type: "reject"; readonly customerId: number }
  | { readonly type: "spoil"; readonly amount: number }
  | { readonly type: "round"; readonly round: number }
  | { readonly type: "finish"; readonly outcome: MarketPhase }
  | { readonly type: "invalid"; readonly reason: string }
  | { readonly type: "courtesy"; readonly customerId: number };

export const INPUT_IDLE = { type: "wait" } as const;
export type StepInput = MarketInput | typeof INPUT_IDLE;
export const clamp = (value: number, minimum: number, maximum: number) => Math.max(minimum, Math.min(maximum, value));
export const money = (value: number) => Math.round(value * 100) / 100;
export const stockTotal = (stock: Readonly<Record<ProductId, number>>) => PRODUCT_IDS.reduce((sum, id) => sum + stock[id], 0);

/** Counted mulberry32: replay evidence can cover the random stream, not just positions. */
export class MarketRng {
  private state: number;
  draws = 0;
  constructor(seed: number) { this.state = seed >>> 0; }
  reset(seed: number): void { this.state = seed >>> 0; this.draws = 0; }
  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    this.draws++;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(minimum: number, maximum: number): number { return minimum + (maximum - minimum) * this.next(); }
}

/** Exported as a pure helper for demand/UI and focused demand unit tests. */
export function priceAcceptance(price: number, fair: number, budget: number, archetype: CustomerKind, repeatRep = 0): number {
  const premium = price / Math.max(1, fair);
  const preference = archetype === "collector" ? 1.26 : archetype === "family" ? 0.95 : archetype === "commuter" ? 1.02 : archetype === "regular" ? 1 : 1.1;
  return premium <= 0.9 && price <= budget ? 1 : price <= budget && premium <= preference + repeatRep / 300 ? 1 : 0;
}

export interface SaleEstimation {
  readonly price: number;
  readonly likelihood: number;
  readonly conversionRange: readonly [number, number];
  readonly thought: string;
}
export function estimateSale(customer: Pick<Customer, "kind" | "want">, price: number, weather: Weather, reputation: number): SaleEstimation {
  const fair = PRODUCTS[customer.want].fair;
  const preference = customer.kind === "collector" && customer.want === "bell" ? 0.23 : customer.kind === "commuter" && customer.want === "tea" ? 0.08 : customer.kind === "browser" && customer.want === "bell" ? 0.13 : customer.kind === "family" && customer.want === "pear" ? -0.05 : 0;
  const weatherBoost = weather !== "clear" && customer.want === "tea" ? 0.1 : weather === "rain" && customer.want === "pear" ? -0.06 : 0;
  const value = price / fair - preference - weatherBoost - (reputation - 50) / 250;
  const likelihood = clamp(1 - Math.max(0, value - 0.74) * 1.65, 0.06, 1);
  const spread = Math.round(3 + (1 - likelihood) * 4);
  const low = Math.max(1, Math.floor(price - spread));
  const high = Math.ceil(price + spread);
  return {
    price,
    likelihood,
    conversionRange: [low, high],
    thought: likelihood > 0.88 ? "That's a kind price." : likelihood > 0.62 ? "If it feels worth the walk…" : likelihood > 0.35 ? "That's a little dear for me." : "More than I can spend."
  };
}

/** Same band in world details and bot planning: neither knows the exact hidden budget. */
export function customerBudgetBand(customer: Pick<Customer, "kind" | "want">): readonly [number, number] {
  const fair = PRODUCTS[customer.want].fair;
  const addition = customer.kind === "collector" ? 7 : customer.kind === "browser" ? 4 : customer.kind === "commuter" ? 2 : customer.kind === "regular" ? 1 : 0;
  return [Math.max(1, fair - 2 + addition), fair + 3 + addition];
}

const KIND_LABELS: Record<CustomerKind, string> = { commuter: "Tea-break commuter", browser: "Lantern browser", collector: "Clay collector", regular: "Canal regular", family: "Family shopper" };
export const customerKindLabel = (kind: CustomerKind) => KIND_LABELS[kind];
// A bounded route-local roster; not a claim of crowd/pathfinding AI.
const NAMES = ["Pip", "Moss", "Juniper", "Orin", "Cass", "Nell", "Bram", "Sable", "Tavi", "Rue", "Fen", "Lark", "Aster", "Wren", "Kit", "Vale", "Reed", "Iris", "May", "Flint", "Clove", "Briar", "Lake", "Fable"];
const COLORS = ["#c97861", "#7e9bc4", "#c2a25f", "#9b7ba9", "#6fae9b", "#d38ca2"];

export function makeOffers(round: number): readonly RoundOffer[] {
  const bump = round * 0.5;
  const rows: readonly [ProductId, string, number, number, string, boolean][] = [
    ["pear", "Mira's orchard", 6, 2 + bump, "Six crisp pears · typical cost", false],
    ["pear", "River ferry", 4, 2.5 + bump, "Four packed under wax cloth", false],
    ["tea", "Verdant co-op", 6, 3 + bump, "Six weatherproof tea bundles", false],
    ["tea", "Night barge", 3, 3.5 + bump, "Three late-cut leaves", false],
    ["bell", "Terra kiln", 3, 5 + bump, "Three hand-fired bells", false],
    ["bell", "Clay collective", 2, 6 + bump, "Two brightly glazed bells", false]
  ];
  return rows.map(([product, supplier, quantity, unitCost, note, discount], index) => ({
    id: `r${round}-${product}-${index % 2}`, product, supplier, quantity, unitCost, note, discount
  }));
}

export class LanternMarketSim {
  readonly o: MarketState;
  private rng: MarketRng;
  private rngSeed: number;
  private spawnClock = 0;
  private serviceClock = 0;
  private nextCustomerId = 1;
  private disposedCustomerIds = new Set<number>();
  private pendingEvents: MarketEvent[] = [];

  constructor(seed = DEFAULT_SEED) {
    this.rngSeed = seed;
    this.rng = new MarketRng(seed);
    this.o = this.initial(seed);
  }

  private initial(seed: number): MarketState {
    return {
      seed, rngDraws: 0, phase: "intro", frame: 0, roundFrame: 0, tradingFrames: 0, round: 0,
      coins: STARTING_COINS, reputation: 50, stock: { pear: 3, tea: 2, bell: 1 }, prices: { pear: 7, tea: 9, bell: 14 },
      forecast: ["clear", "drizzle", "rain"], offers: makeOffers(0), customers: [], queue: [], serviceId: null,
      served: 0, missed: 0, revenue: 0, spent: 0, rentPaid: 0, spoiled: 0, ledger: [],
      selectedCustomer: null, lastEvent: "Choose stock and prices, then light your stall.", roundSummaries: [], roundSpoiled: 0,
      totalScore: 0, resultReason: ""
    };
  }

  /** One fixed-step entrypoint. All decisions use this command path, including the bot. */
  step(input: StepInput = INPUT_IDLE): readonly MarketEvent[] {
    this.pendingEvents = [];
    if (input.type === "restart") { this.reset(input.seed ?? this.rngSeed); return []; }
    if (this.terminal()) return this.pendingEvents;
    if (this.o.phase !== "trading" && this.o.phase !== "closing") {
      this.command(input);
      this.o.rngDraws = this.rng.draws;
      return this.pendingEvents;
    }
    this.command(input);
    this.o.frame++;
    this.o.roundFrame++;
    if (this.o.phase === "trading") this.o.tradingFrames++;
    this.o.rngDraws = this.rng.draws;
    this.spawnClock -= FIXED_DT;
    this.serviceClock += FIXED_DT;
    if (this.o.phase === "trading" && this.spawnClock <= 0 && this.o.roundFrame < ROUND_SECONDS / FIXED_DT) {
      this.spawn();
      const weather = this.weather();
      const arrival = (this.o.round === 1 ? 3.5 : this.o.round === 2 ? 3.8 : 4.2) * (weather === "clear" ? 1 : 1.08);
      this.spawnClock = arrival + this.rng.range(-0.55, 0.65);
    }
    for (const customer of this.o.customers) this.tickCustomer(customer);
    this.o.customers = this.o.customers.filter((customer) => {
      if (customer.stage !== "leaving" || customer.stageTime <= 3) return true;
      this.disposedCustomerIds.add(customer.id);
      if (this.o.selectedCustomer === customer.id) this.o.selectedCustomer = null;
      return false;
    });
    const serviceCustomer = this.o.serviceId === null ? undefined : this.customer(this.o.serviceId);
    const awaitingResponse = !!serviceCustomer?.offer && !serviceCustomer.offer.accepted;
    const serviceReady = !serviceCustomer || serviceCustomer.stage === "happy" || serviceCustomer.stage === "upset"
      || (serviceCustomer.stage === "service" && serviceCustomer.stageTime > 0.45 && !awaitingResponse);
    if (this.o.queue.length > 0 && serviceReady) {
      const next = this.customer(this.o.queue[0]!);
      // A visitor visibly waits in line before stepping up to the till, even
      // when the counter is free — the queue is part of the causal economy.
      if (next && next.stageTime >= 0.75) {
        next.stage = "service";
        next.stageTime = 0;
        next.wait = 0;
        this.o.serviceId = next.id;
        this.o.queue.shift();
      }
    }
    if (this.o.phase === "trading" && this.o.roundFrame >= ROUND_SECONDS / FIXED_DT) this.o.phase = "closing";
    if (this.o.phase === "closing" && this.o.customers.every((customer) => customer.resolved || customer.stage === "leaving")) this.endRound();
    return this.pendingEvents;
  }

  advance(input: StepInput = INPUT_IDLE): readonly MarketEvent[] { return this.step(input); }

  private terminal(): boolean { return this.o.phase === "victory" || this.o.phase === "bankrupt" || this.o.phase === "dissatisfied"; }
  readonly isTrading = () => this.o.phase === "trading" || this.o.phase === "closing";
  readonly secondsLeft = () => Math.max(0, (ROUND_SECONDS * 60 - this.o.roundFrame) * FIXED_DT);
  readonly elapsed = () => this.o.tradingFrames * FIXED_DT;

  reset(seed?: number): void {
    this.rngSeed = seed ?? this.rngSeed;
    this.rng.reset(this.rngSeed);
    Object.assign(this.o, this.initial(this.rngSeed));
    this.spawnClock = 0;
    this.serviceClock = 0;
    this.nextCustomerId = 1;
    this.disposedCustomerIds.clear();
    this.pendingEvents = [];
  }

  start(): void {
    if (this.o.phase !== "intro" && this.o.phase !== "roundSummary") return;
    this.o.round++;
    if (this.o.round > ROUNDS) { this.finish(); return; }
    const rent = 3 + this.o.round;
    this.o.coins = money(this.o.coins - rent);
    this.o.rentPaid += rent;
    this.o.phase = "trading";
    this.o.roundFrame = 0;
    this.o.roundSpoiled = 0;
    this.o.customers = [];
    this.o.queue = [];
    this.o.serviceId = null;
    this.o.selectedCustomer = null;
    this.spawnClock = this.o.round === 1 ? 0.5 : 0.8;
    this.serviceClock = 0;
    this.log(`Round ${this.o.round} opens · ¤${rent} pitch rent · ${this.weather()} forecast`, "info");
  }

  private finish(): void {
    if (this.o.coins < 0) {
      this.o.phase = "bankrupt";
      this.o.resultReason = "The till cannot meet the next pitch rent. Your lantern goes dark.";
    } else if (this.o.reputation < TARGET_REPUTATION) {
      this.o.phase = "dissatisfied";
      this.o.resultReason = `The market needs ${TARGET_REPUTATION} satisfaction. Too many visitors left without a fair welcome.`;
    } else if (this.o.coins < TARGET_COINS) {
      this.o.phase = "bankrupt";
      this.o.resultReason = `You kept your goodwill, but the stall cannot survive below ¤${TARGET_COINS}. Restock only with money you can reinvest.`;
    } else if (this.o.served < 12) {
      this.o.phase = "dissatisfied";
      this.o.resultReason = "A market needs customers as well as coins. Serve at least twelve visitors next time.";
    } else {
      this.o.phase = "victory";
      this.o.resultReason = `Solvent and well loved: ¤${this.o.coins} with ${this.o.reputation} satisfaction. The little lantern will glow another season.`;
    }
    this.o.totalScore = Math.max(0, Math.round(this.o.coins + this.o.reputation * 0.7 + this.o.served * 4 - this.o.missed * 5));
    this.pendingEvents.push({ type: "finish", outcome: this.o.phase });
    this.log(this.o.phase === "victory" ? "Lantern secured · the market will remember you." : this.o.resultReason, this.o.phase === "victory" ? "deal" : "loss");
  }

  private endRound(): void {
    const weather = this.weather();
    const loss: Record<ProductId, number> = { pear: 0, tea: 0, bell: 0 };
    const multiplier = weather === "rain" ? 1.7 : weather === "drizzle" ? 0.7 : 0;
    for (const id of PRODUCT_IDS) {
      if (PRODUCTS[id].perish <= 0 || this.o.stock[id] <= 0) continue;
      const amount = Math.min(this.o.stock[id], Math.ceil(this.o.stock[id] * PRODUCTS[id].perish * multiplier));
      this.o.stock[id] = Math.max(0, this.o.stock[id] - amount);
      this.o.spoiled += amount;
      this.o.roundSpoiled += amount;
      loss[id] = amount;
    }
    const spoiled = loss.pear + loss.tea + loss.bell;
    if (spoiled > 0) {
      this.log(`${weather === "rain" ? "Rain" : "Drizzle"} spoils ${spoiled} perishable unit${spoiled === 1 ? "" : "s"}. Clay bells are safe.`, "loss");
      this.pendingEvents.push({ type: "spoil", amount: spoiled });
    }
    this.o.roundSummaries.push({
      round: this.o.round, sales: this.o.served, walked: this.o.missed, revenue: this.o.revenue,
      rent: 3 + this.o.round, spoiled: this.o.roundSpoiled, nextWeather: this.o.forecast[this.o.round] ?? "rain"
    });
    this.o.roundSpoiled = 0;
    this.o.offers = makeOffers(this.o.round);
    this.pendingEvents.push({ type: "round", round: this.o.round });
    if (this.o.round >= ROUNDS) this.finish();
    else {
      this.o.phase = "roundSummary";
      this.log(`Round ${this.o.round} closes. Adapt stock before the next weather arrives.`, "info");
    }
  }

  buy(offerId: string): boolean {
    if (this.o.phase === "closing" || this.terminal()) return this.invalid("Purchasing closes while the last customers leave.");
    const offer = this.o.offers.find((entry) => entry.id === offerId);
    if (!offer) return this.invalid("That supplier offer is no longer available.");
    if (stockTotal(this.o.stock) + offer.quantity > STORAGE_LIMIT) return this.invalid(`Your baskets hold ${STORAGE_LIMIT}; sell or wait for spoilage before ordering this parcel.`);
    const cost = money(offer.unitCost * offer.quantity);
    if (this.o.coins < cost) return this.invalid(`That parcel costs ¤${cost}. Reserve cash for pitch rent.`);
    this.o.coins = money(this.o.coins - cost);
    this.o.stock[offer.product] += offer.quantity;
    this.o.spent = money(this.o.spent + cost);
    // Each supplier makes one parcel per round; the prices remain comparable, never infinite arbitrage.
    this.o.offers = this.o.offers.filter((entry) => entry.id !== offerId);
    this.log(`Pays ¤${cost} to ${offer.supplier} for ${offer.quantity} ${PRODUCTS[offer.product].short.toLowerCase()}`, "buy");
    return true;
  }

  setPrice(product: ProductId, next: number): boolean {
    if (this.terminal() || this.o.phase === "closing") return this.invalid("The ledger cannot be changed while closing or after results.");
    const price = clamp(Math.round(next), 1, PRODUCTS[product].fair * 2);
    if (price === this.o.prices[product]) return false;
    this.o.prices[product] = price;
    this.log(`${PRODUCTS[product].short} marked at ¤${price}`, "info");
    return true;
  }

  customer(id: number): Customer | undefined { return this.o.customers.find((customer) => customer.id === id); }
  selected(): Customer | undefined { return this.o.selectedCustomer === null ? undefined : this.customer(this.o.selectedCustomer); }

  counter(): boolean {
    if (this.o.phase !== "trading") return this.invalid("Make an offer while the visitor is at the counter.");
    const customer = this.selected() ?? this.customer(this.o.serviceId ?? this.o.queue[0] ?? -1);
    if (!customer || (customer.stage !== "browse" && customer.stage !== "queue" && customer.stage !== "service")) return this.invalid("Choose a browsing or waiting visitor first.");
    if (customer.offer) return false;
    const estimate = estimateSale(customer, this.o.prices[customer.want], this.weather(), this.o.reputation);
    const price = Math.max(1, Math.min(this.o.prices[customer.want] - 1, Math.ceil(PRODUCTS[customer.want].fair * 0.93)));
    customer.offer = { amount: price, accepted: false, bonus: customer.kind === "browser" || customer.kind === "regular" };
    customer.reaction = estimate.likelihood > 0.55 ? `"Could you do ¤${price}? It would make my evening."` : `"I'll look for ¤${price} instead."`;
    this.log(`Offers ${customer.name} a personal ¤${price} price on ${PRODUCTS[customer.want].short.toLowerCase()}`, "info");
    return true;
  }

  accept(): boolean {
    const customer = this.selected();
    if (!customer?.offer || customer.offer.accepted || customer.resolved || this.o.phase !== "trading") return false;
    if (this.o.stock[customer.want] <= 0) return this.invalid("No stock for that personal offer.");
    const price = customer.offer.amount;
    customer.offer = { ...customer.offer, accepted: true };
    this.sell(customer, price);
    return true;
  }

  decline(): boolean {
    const customer = this.selected();
    if (!customer?.offer || customer.resolved) return false;
    customer.offer = null;
    customer.reaction = "They will decide at the marked price.";
    return true;
  }

  private spawn(): void {
    if (this.o.customers.length >= 9) return;
    const id = this.nextCustomerId++;
    const kind = this.pickKind();
    const want = this.pickWant(kind);
    const fair = PRODUCTS[want].fair;
    const patience = kind === "commuter" ? 9 : kind === "browser" || kind === "collector" ? 22 : kind === "regular" ? 16 : 19;
    const budget = Math.round(fair * (0.96 + this.rng.range(-0.05, 0.34)) * (kind === "collector" ? 1.24 : kind === "family" ? 0.96 : kind === "regular" ? 1 + (this.o.reputation - 50) / 300 : 1));
    const band = customerBudgetBand({ kind, want });
    const customer: Customer = {
      id, name: NAMES[(id + this.o.round * 3 - 4) % NAMES.length] ?? `Guest ${id}`, kind, want, budget,
      patience, wait: 0, stage: "approach", stageTime: 0, heading: Math.PI,
      position: { x: 4.75, y: 0, z: 1.65 + this.rng.range(-0.35, 0.35) },
      reaction: `They say ¤${band[0]}–${band[1]} sounds fair for ${PRODUCTS[want].short.toLowerCase()}.`,
      color: COLORS[(id + this.o.round) % COLORS.length] ?? COLORS[0], offer: null, decision: "pending", resolved: false
    };
    this.o.customers.push(customer);
    if (this.o.selectedCustomer === null) this.o.selectedCustomer = id;
  }

  private tickCustomer(customer: Customer): void {
    customer.stageTime += FIXED_DT;
    if (customer.stage === "approach") {
      if (this.moveCustomer(customer, { x: 2.8, z: 1.9 }, 1.25) || customer.stageTime >= 2.8) {
        customer.stage = "browse";
        customer.stageTime = 0;
        customer.reaction = estimateSale(customer, this.o.prices[customer.want], this.weather(), this.o.reputation).thought;
      }
      return;
    }
    if (customer.stage === "browse") {
      customer.wait += FIXED_DT;
      if (customer.wait >= (customer.kind === "browser" || customer.kind === "collector" ? 4 : 1.4)) {
        customer.wait = 0;
        this.joinQueue(customer);
      }
      return;
    }
    if (customer.stage === "queue") {
      customer.wait += FIXED_DT;
      this.moveCustomer(customer, { x: 1.9 + this.o.queue.indexOf(customer.id) * 0.54, z: 0.85 + this.o.queue.indexOf(customer.id) * 0.25 }, 0.8);
      if (customer.wait > customer.patience || (this.o.phase === "closing" && customer.stageTime > 1)) {
        this.leaveUnhappy(customer, customer.wait > customer.patience ? `${customer.name} left a long queue · satisfaction fell` : `${customer.name} leaves at lantern-down`, 4);
      }
      return;
    }
    if (customer.stage === "service") {
      this.moveCustomer(customer, { x: 0.9, z: -0.02 }, 1.7);
      if (customer.stageTime >= 0.45) this.attemptSale(customer);
      return;
    }
    if (customer.stage === "happy" || customer.stage === "upset") {
      this.moveCustomer(customer, { x: -3.9, z: 2.15 }, customer.stage === "happy" ? 0.95 : 1.6);
      if (customer.stageTime > 2.5) {
        customer.stage = "leaving";
        customer.stageTime = 0;
      }
      return;
    }
    this.moveCustomer(customer, { x: -4.5, z: 2.3 }, 1.35);
  }

  private moveCustomer(customer: Customer, target: { x: number; z: number }, speed: number): boolean {
    const dx = target.x - customer.position.x;
    const dz = target.z - customer.position.z;
    const distance = Math.hypot(dx, dz);
    if (distance < 0.18) {
      customer.position.y = 0;
      return true;
    }
    const step = Math.min(distance, speed * FIXED_DT);
    customer.position.x += (dx / distance) * step;
    customer.position.z += (dz / distance) * step;
    customer.heading = -Math.atan2(dz, dx) - Math.PI / 2;
    customer.position.y = Math.abs(Math.sin((this.o.frame + customer.id * 7) * 0.25)) * 0.025;
    customer.position.y = Math.min(0.035, customer.position.y);
    return false;
  }

  private joinQueue(customer: Customer): void {
    if (this.o.stock[customer.want] <= 0) {
      customer.decision = "stockout";
      this.leaveUnhappy(customer, `${customer.name} finds your ${PRODUCTS[customer.want].short.toLowerCase()} basket empty`, 3);
      return;
    }
    const estimate = estimateSale(customer, this.o.prices[customer.want], this.weather(), this.o.reputation);
    const band = customerBudgetBand(customer);
    if (this.o.prices[customer.want] > band[1]) {
      customer.decision = "reject";
      this.leaveUnhappy(customer, `${customer.name} rejects the marked ¤${this.o.prices[customer.want]} price`, customer.kind === "regular" ? 4 : 3);
      return;
    }
    if (!this.o.queue.includes(customer.id)) this.o.queue.push(customer.id);
    customer.stage = "queue";
    customer.stageTime = 0;
    // Higher prices create hesitation: customers who do buy move slowly to the till.
    customer.wait = (1 - estimate.likelihood) * 3;
    customer.reaction = customer.offer ? customer.reaction : estimate.thought;
    if (this.o.selectedCustomer === null) this.o.selectedCustomer = customer.id;
  }

  private attemptSale(customer: Customer): void {
    if (customer.resolved) return;
    if (this.o.stock[customer.want] <= 0) {
      customer.decision = "stockout";
      this.leaveUnhappy(customer, `${customer.name} finds the basket empty at the counter`, 3);
      return;
    }
    const estimate = estimateSale(customer, this.o.prices[customer.want], this.weather(), this.o.reputation);
    if (this.o.prices[customer.want] > customer.budget || this.rng.next() > estimate.likelihood) {
      customer.decision = "reject";
      this.leaveUnhappy(customer, `${customer.name} walks away from ¤${this.o.prices[customer.want]} ${PRODUCTS[customer.want].short.toLowerCase()}`, customer.kind === "regular" ? 4 : 2);
      return;
    }
    customer.decision = "buy";
    this.sell(customer, this.o.prices[customer.want]);
  }

  private sell(customer: Customer, price: number): void {
    if (customer.resolved || this.o.stock[customer.want] <= 0) return;
    const id = customer.want;
    this.o.stock[id] = Math.max(0, this.o.stock[id] - 1);
    this.o.coins = money(this.o.coins + price);
    this.o.revenue = money(this.o.revenue + price);
    this.o.served++;
    customer.resolved = true;
    customer.stage = "happy";
    customer.stageTime = 0;
    customer.reaction = customer.offer?.bonus ? "A little kindness makes a regular." : `A warm ${PRODUCTS[id].short.toLowerCase()} for the journey home.`;
    this.removeFromQueue(customer.id);
    this.o.reputation = clamp(this.o.reputation + (price <= PRODUCTS[id].fair ? 3 : 1) + (customer.offer?.accepted && customer.offer.bonus ? 2 : 0), 0, 100);
    this.log(`${customer.name} · ${PRODUCTS[id].short} · ¤${price}`, "sell");
    this.pendingEvents.push({ type: "sale", customerId: customer.id, amount: price });
  }

  private leaveUnhappy(customer: Customer, text: string, satLoss: number): void {
    if (customer.resolved) return;
    customer.resolved = true;
    customer.stage = "upset";
    customer.stageTime = 0;
    customer.reaction = "Perhaps another lantern, another evening.";
    this.o.missed++;
    this.o.reputation = clamp(this.o.reputation - satLoss, 0, 100);
    this.removeFromQueue(customer.id);
    this.log(text, "loss");
    this.pendingEvents.push({ type: "reject", customerId: customer.id });
  }

  private removeFromQueue(id: number): void {
    this.o.queue = this.o.queue.filter((entry) => entry !== id);
    if (this.o.serviceId === id) this.o.serviceId = null;
  }

  private command(input: StepInput): void {
    switch (input.type) {
      case "wait": break;
      case "start": this.start(); break;
      case "buy": this.buy(input.offerId); break;
      case "price": this.setPrice(input.product, this.o.prices[input.product] + input.delta); break;
      case "setPrice": this.setPrice(input.product, input.value); break;
      case "selectNext": {
        const active = this.o.customers.filter((c) => c.stage === "browse" || c.stage === "queue" || c.stage === "service");
        const current = active.findIndex((customer) => customer.id === this.o.selectedCustomer);
        this.o.selectedCustomer = active[(current + 1) % Math.max(1, active.length)]?.id ?? null;
        break;
      }
      case "select": this.o.selectedCustomer = this.customer(input.customerId)?.id ?? this.o.selectedCustomer; break;
      case "counter": this.counter(); break;
      case "accept": this.accept(); break;
      case "decline": this.decline(); break;
      case "restart": break;
    }
  }

  private weather(): Weather { return this.o.forecast[this.o.round - 1] ?? "clear"; }
  private invalid(reason: string): false { this.pendingEvents.push({ type: "invalid", reason }); return false; }
  private log(text: string, kind: LedgerEntry["kind"], amount = 0): void {
    this.o.ledger.unshift({ frame: this.o.frame, text, kind, amount });
    if (this.o.ledger.length > 50) this.o.ledger.pop();
    this.o.lastEvent = text;
  }

  private pickKind(): CustomerKind {
    const roll = this.rng.next();
    if (roll < 0.24) return "commuter";
    if (roll < 0.48) return "browser";
    if (roll < 0.68) return "regular";
    if (roll < 0.84) return "family";
    return "collector";
  }
  private pickWant(kind: CustomerKind): ProductId {
    if (kind === "collector") return "bell";
    if (kind === "family") return this.rng.next() < 0.75 ? "pear" : "tea";
    if (this.o.round >= 2 && kind === "commuter") return "tea";
    const roll = this.rng.next();
    return roll < 0.45 ? "pear" : roll < 0.8 ? "tea" : "bell";
  }

  /** Serializable hook for QA without engine/runtime objects. */
  snapshot(): MarketState { return structuredClone(this.o); }
  /** RNG state is always derived from the counted seed; reset and replays are deterministic. */
  disposeCustomerIds(): readonly number[] { return [...this.disposedCustomerIds]; }
}
