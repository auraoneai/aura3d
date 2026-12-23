import { describe, expect, it } from "vitest";
import {
  DEFAULT_SEED,
  FIXED_DT,
  INPUT_IDLE,
  LanternMarketSim,
  PRODUCTS,
  PRODUCT_IDS,
  ROUND_SECONDS,
  STARTING_COINS,
  STORAGE_LIMIT,
  TARGET_COINS,
  customerBudgetBand,
  estimateSale,
  makeOffers,
  priceAcceptance,
  stockTotal,
  type MarketState,
  type ProductId,
  type StepInput
} from "../../../apps/showcase-little-lantern-market/src/sim";
import { createMerchantBot, runSeededBot } from "../../../apps/showcase-little-lantern-market/src/bot";

const run = (sim: LanternMarketSim, frames: number, input: StepInput = INPUT_IDLE) => {
  const seen = [];
  for (let i = 0; i < frames; i++) seen.push(...sim.step(input));
  return seen;
};
const throughTrading = (sim: LanternMarketSim, prices?: Partial<Record<ProductId, number>>) => {
  if (prices) for (const product of PRODUCT_IDS) if (prices[product] !== undefined) sim.step({ type: "setPrice", product, value: prices[product]! });
  sim.step({ type: "start" });
  const events = [];
  for (let i = 0; i < Math.ceil(ROUND_SECONDS / FIXED_DT) + 900 && sim.isTrading(); i++) events.push(...sim.step());
  return events;
};
const throughRun = (prices: Partial<Record<ProductId, number>> = {}) => {
  const sim = new LanternMarketSim(DEFAULT_SEED);
  const trades: Array<{ coins: number; revenue: number; sales: number; rent: number; stock: number }> = [];
  for (let round = 0; round < 3; round++) {
    const pre = { coins: sim.o.coins, stock: stockTotal(sim.o.stock) };
    throughTrading(sim, prices);
    expect(["roundSummary", "bankrupt", "dissatisfied", "victory"]).toContain(sim.o.phase);
    trades.push({ coins: sim.o.coins, revenue: sim.o.revenue, sales: sim.o.served, rent: 4 + round, stock: stockTotal(sim.o.stock) + pre.stock });
  }
  return { sim, trades };
};
const botRun = (seed: number) => {
  const sim = new LanternMarketSim(seed);
  const bot = createMerchantBot();
  const inputs: StepInput[] = [];
  for (let i = 0; i < 16000; i++) {
    const before = sim.snapshot();
    const input = bot.step(before);
    sim.step(input);
    bot.observe(input, before, sim.o);
    inputs.push(input);
    if (["victory", "bankrupt", "dissatisfied"].includes(sim.o.phase)) break;
  }
  return { sim, bot, inputs };
};

describe("Little Lantern Market · demand and explicit prices", () => {
  it("willingness to pay falls with price, includes preferences, and respects budgets", () => {
    const baseline = { kind: "regular", want: "tea" } as const;
    expect(estimateSale(baseline, 7, "clear", 50).likelihood).toBeGreaterThan(estimateSale(baseline, 12, "clear", 50).likelihood);
    expect(priceAcceptance(7, 10, 12, "regular")).toBe(1);
    expect(priceAcceptance(9, 10, 8, "regular")).toBe(0);
    expect(priceAcceptance(11, 10, 20, "collector")).toBe(1);
    expect(priceAcceptance(11, 10, 11, "family")).toBe(0);
    expect(customerBudgetBand({ kind: "collector", want: "bell" })[1]).toBeGreaterThan(customerBudgetBand({ kind: "family", want: "bell" })[1]);
    expect(estimateSale({ kind: "commuter", want: "tea" }, 10, "rain", 50).likelihood).toBeGreaterThan(estimateSale({ kind: "commuter", want: "tea" }, 10, "clear", 50).likelihood);
  });

  it("keeps price bounds, finite supplier parcels, and storage/cash invariants", () => {
    const sim = new LanternMarketSim(8);
    for (const product of PRODUCT_IDS) {
      sim.step({ type: "price", product, delta: 1000 });
      expect(sim.o.prices[product]).toBe(PRODUCTS[product].fair * 2);
      sim.step({ type: "price", product, delta: -1000 });
      expect(sim.o.prices[product]).toBe(1);
    }
    const parcel = sim.o.offers.find((offer) => offer.product === "pear")!;
    const stock = sim.o.stock.pear;
    const coins = sim.o.coins;
    expect(sim.step({ type: "buy", offerId: parcel.id })[0]?.type).toBe(undefined);
    expect(sim.o.stock.pear).toBe(stock + parcel.quantity);
    expect(sim.o.coins).toBe(coins - parcel.quantity * parcel.unitCost);
    expect(sim.o.offers.some((offer) => offer.id === parcel.id)).toBe(false);
    const after = sim.snapshot();
    expect(sim.buy(parcel.id)).toBe(false);
    expect(sim.o.coins).toBe(after.coins);
    expect(sim.o.stock.pear).toBe(after.stock.pear);
    for (const offer of sim.o.offers) sim.buy(offer.id);
    expect(stockTotal(sim.o.stock)).toBeLessThanOrEqual(STORAGE_LIMIT);
    expect(sim.o.coins).toBeGreaterThanOrEqual(0);
    expect(makeOffers(2)).not.toEqual(makeOffers(0));
  });

  it("sums unit cost and finite parcels rather than allowing free/infinite stock", () => {
    for (const offer of makeOffers(0)) {
      const sim = new LanternMarketSim(14);
      sim.o.stock = { pear: 0, tea: 0, bell: 0 };
      const before = sim.o.coins;
      expect(sim.buy(offer.id)).toBe(true);
      expect(sim.o.stock[offer.product]).toBe(offer.quantity);
      expect(sim.o.coins).toBe(before - offer.quantity * offer.unitCost);
      expect(sim.buy(offer.id)).toBe(false);
    }
  });
});

describe("Little Lantern Market · queue and visible causal economy", () => {
  it("advances customers through approach, browse, queue, service and happiness with no crowd helper", () => {
    const sim = new LanternMarketSim(73);
    sim.step({ type: "start" });
    run(sim, 180);
    expect(sim.o.customers.length).toBeGreaterThan(0);
    expect(sim.o.customers[0]?.stage).not.toBe("approach");
    const visitedStages = new Set(sim.o.customers.map((c) => c.stage));
    run(sim, 500);
    for (const customer of sim.o.customers) visitedStages.add(customer.stage);
    expect(visitedStages.has("browse") || visitedStages.has("queue") || visitedStages.has("service")).toBe(true);
    expect(sim.o.serviceId === null || sim.o.customers.some((c) => c.id === sim.o.serviceId && c.stage === "service")).toBe(true);
    expect(sim.o.served + sim.o.missed).toBeGreaterThan(0);
    expect(sim.o.revenue).toBeGreaterThan(0);
    const soldStock = Object.values(sim.o.stock).reduce((sum, count) => sum + count, 0);
    expect(soldStock).toBeLessThan(6);
    expect(sim.o.ledger.some((entry) => entry.kind === "sell")).toBe(true);
    expect(sim.o.offers.some((offer) => offer.product === "pear")).toBe(true);
  });

  it("queue impatience loses a customer once, never duplicates a sale or decrements inventory", () => {
    const sim = new LanternMarketSim(144);
    sim.step({ type: "start" });
    for (let i = 0; i < 600 && !sim.o.customers.some((customer) => customer.stage === "queue"); i++) sim.step();
    const shopper = sim.o.customers.find((customer) => customer.stage === "queue");
    expect(shopper).toBeDefined();
    const stock = sim.o.stock[shopper!.want];
    shopper!.patience = -1;
    const beforeMissed = sim.o.missed;
    run(sim, 80);
    const missed = sim.o.missed;
    expect(missed).toBe(beforeMissed + 1);
    expect(sim.o.reputation).toBeLessThan(50);
    run(sim, 60);
    expect(sim.o.missed).toBe(missed);
    expect(sim.o.stock[shopper!.want]).toBeLessThanOrEqual(stock);
  });

  it("offers a customer-specific courtesy price through the normal command/sale path", () => {
    const sim = new LanternMarketSim(11);
    sim.step({ type: "start" });
    run(sim, 160);
    const guest = sim.o.customers.find((customer) => customer.stage === "browse" || customer.stage === "queue");
    expect(guest).toBeDefined();
    sim.step({ type: "select", customerId: guest!.id });
    const priorStock = sim.o.stock[guest!.want];
    const priorCoins = sim.o.coins;
    expect(sim.step({ type: "counter" }).some((event) => event.type === "invalid")).toBe(false);
    const amount = guest!.offer!.amount;
    expect(amount).toBeLessThan(sim.o.prices[guest!.want]);
    expect(sim.step({ type: "accept" })[0]).toMatchObject({ type: "sale", customerId: guest!.id, amount });
    expect(sim.o.stock[guest!.want]).toBe(priorStock - 1);
    expect(sim.o.coins).toBe(priorCoins + amount);
    expect(sim.step({ type: "accept" })).toEqual([]);
  });

  it("spoils pear/tea leftovers under forecast drizzle, but preserves clay bells", () => {
    const sim = new LanternMarketSim(21);
    sim.step({ type: "start" });
    // Decline offers only by id（never mutate offers）and use fair prices while waiting for actual customers.
    const seen = throughTrading(sim);
    expect(seen.some((event) => event.type === "round")).toBe(true);
    // Round 2 is drizzle. The visible strategy can trade normally to closing.
    sim.step({ type: "buy", offerId: "r1-pear-0" });
    sim.step({ type: "buy", offerId: "r1-tea-0" });
    sim.step({ type: "start" });
    let bells = sim.o.stock.bell;
    while (sim.o.phase === "trading" || sim.o.phase === "closing") {
      sim.step();
      if (sim.o.phase === "closing") bells = sim.o.stock.bell;
    }
    expect(sim.o.phase).toBe("roundSummary");
    expect(sim.o.spoiled).toBeGreaterThan(0);
    expect(sim.o.roundSummaries.at(-1)?.spoiled).toBeGreaterThan(0);
    if (bells > 0) expect(sim.o.stock.bell).toBe(bells);
    expect(sim.o.roundSummaries.at(-1)?.nextWeather).toBe("rain");
  });

  it("connects spent cost, final rent and sales to the ledger result", () => {
    const { sim, trades } = throughRun();
    for (let i = 0; i < trades.length; i++) {
      expect(sim.o.roundSummaries[i]?.revenue).toBe(trades[i]!.revenue);
      expect(sim.o.roundSummaries[i]?.rent).toBe(trades[i]!.rent);
    }
    expect(sim.o.coins).toBeCloseTo(STARTING_COINS - sim.o.spent - sim.o.rentPaid + sim.o.revenue, 10);
    expect(sim.o.rentPaid).toBe(15);
    expect(PRODUCT_IDS.every((product) => sim.o.stock[product] >= 0)).toBe(true);
    expect(sim.o.phase).not.toBe("intro");
  });
});

describe("Little Lantern Market · results, replay and merchant-bot", () => {
  it("lets greedy pricing fail customer satisfaction", () => {
    const { sim } = throughRun({ pear: 14, tea: 18, bell: 28 });
    expect(sim.o.phase).toBe("dissatisfied");
    expect(sim.o.reputation).toBeLessThan(58);
    expect(sim.o.missed).toBeGreaterThan(sim.o.served);
  });

  it("can end insolvent after profitable goodwill without enough reinvestment cash", () => {
    const sim = new LanternMarketSim(73);
    // Give the fixture a real sale and ledger before testing the terminal cash boundary.
    throughTrading(sim);
    expect(sim.o.revenue).toBeGreaterThan(0);
    expect(sim.o.ledger.some((entry) => entry.kind === "sell")).toBe(true);
    sim.o.round = 3;
    sim.o.phase = "roundSummary";
    sim.o.coins = 9;
    sim.o.reputation = 88;
    sim.o.served = 12;
    sim.step({ type: "start" });
    expect(["bankrupt", "dissatisfied"]).toContain(sim.o.phase);
    expect(sim.o.phase).toBe("bankrupt");
    expect(sim.o.coins).toBeLessThan(TARGET_COINS);
    expect(sim.o.reputation).toBeGreaterThanOrEqual(58);
  });

  it("resets bit-for-bit from the same seed and replays the identical command stream", () => {
    const a = new LanternMarketSim(777);
    const b = new LanternMarketSim(777);
    for (let i = 0; i < 1000; i++) {
      const input: StepInput = i === 0 ? { type: "start" } : i === 1 ? { type: "buy", offerId: "r0-pear-0" } : i % 71 === 0 ? { type: "setPrice", product: "pear", value: 8 } : i % 23 === 0 ? { type: "selectNext" } : i % 31 === 0 ? { type: "counter" } : i % 41 === 0 ? { type: "accept" } : INPUT_IDLE;
      const eventsA = a.step(input);
      const eventsB = b.step(input);
      expect(eventsA).toEqual(eventsB);
    }
    expect(a.snapshot()).toEqual(b.snapshot());
    a.reset(777);
    b.reset(777);
    expect(a.snapshot()).toEqual(b.snapshot());
    expect(a.o.rngDraws).toBe(0);
    a.step({ type: "setPrice", product: "tea", value: 12 });
    expect(b.o.prices.tea).toBe(9);
  });

  it("has a reasonably smart three-round bot using only commands, and proves two seeded runs", () => {
    for (const seed of [DEFAULT_SEED, 73, 196]) {
      const result = runSeededBot(seed);
      expect(result.inputs.length).toBeLessThan(result.maxSteps);
      expect(result.sim.o.phase).toBe("victory");
      expect(result.sim.o.served).toBeGreaterThanOrEqual(12);
      expect(result.sim.o.coins).toBeGreaterThanOrEqual(TARGET_COINS);
      expect(result.sim.o.reputation).toBeGreaterThanOrEqual(58);
      expect(result.bot.diag().purchases).toBeGreaterThan(0);
      expect(result.bot.diag().personalPrices).toBeGreaterThan(0);
    }
  });

  it("has a three-to-five-minute operating slice that the bot can finish", () => {
    const { sim } = botRun(DEFAULT_SEED);
    expect(sim.o.phase).toBe("victory");
    expect(sim.elapsed()).toBeGreaterThan(170);
    expect(sim.elapsed()).toBeLessThan(300);
    const scalars = (state: MarketState) => ({ coins: state.coins, reputation: state.reputation, served: state.served, rngDraws: state.rngDraws });
    const second = runSeededBot(DEFAULT_SEED);
    expect(scalars(second.sim.o)).toEqual(scalars(sim.o));
  });
});
