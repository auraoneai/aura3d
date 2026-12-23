import {
  PRODUCT_IDS,
  PRODUCTS,
  ROUNDS,
  ROUND_SECONDS,
  TARGET_COINS,
  LanternMarketSim,
  customerBudgetBand,
  estimateSale,
  stockTotal,
  clamp,
  type MarketInput,
  type MarketState,
  type ProductId,
  type StepInput
} from "./sim";

export interface BotDiagnostics {
  readonly commands: number;
  readonly purchases: number;
  readonly personalPrices: number;
  readonly adjustments: number;
  readonly lastCommand: string;
}

/** A bounded planner using the same commands as human input, not simulation mutation. */
export function createMerchantBot() {
  let commands = 0;
  let purchases = 0;
  let personalPrices = 0;
  let adjustments = 0;
  let lastCommand = "observing";
  let lastFrame = -100;
  let pricePlanRound = -1;
  let cooldown = 0;
  const rejected = new Set<ProductId>();
  const targetsFor = (state: MarketState): Record<ProductId, number> => {
    const wet = state.forecast[state.round - 1] === "rain" || state.forecast[state.round - 1] === "drizzle";
    return { pear: wet ? 7 : 8, tea: wet ? 10 : 8, bell: 5 };
  };
  const pricesFor = (state: MarketState): Record<ProductId, number> => {
    const wet = state.forecast[state.round - 1] === "rain" || state.forecast[state.round - 1] === "drizzle";
    return {
      pear: rejected.has("pear") ? 7 : wet ? 6 : 8,
      tea: rejected.has("tea") ? 8 : wet ? 10 : 9,
      bell: rejected.has("bell") ? 13 : 16
    };
  };
  function issue(input: MarketInput, description: string): StepInput {
    if (input.type === "buy") purchases++;
    if (input.type === "accept") personalPrices++;
    if (input.type === "price") adjustments++;
    commands++;
    lastCommand = description;
    return input;
  }
  return {
    observe(input: StepInput, previous: MarketState, current: MarketState): void {
      // Use observed rejection to adapt the relevant price, not hidden internals.
      const left = current.customers.find((customer) => !previous.customers.some((prior) => prior.id === customer.id && prior.resolved) && customer.resolved && customer.stage === "upset");
      if (left && input.type !== "accept") rejected.add(left.want);
    },
    step(state: MarketState): StepInput {
      const targets = targetsFor(state);
      const plannedPrices = pricesFor(state);
      if (state.phase === "intro" || state.phase === "roundSummary") {
        // Do not inadvertently start an old terminal intro after reset.
        if (state.round > ROUNDS) return { type: "wait" };
        for (const product of PRODUCT_IDS) {
          const target = targets[product];
          const offers = state.offers.filter((offer) => offer.product === product);
          const offer = offers.find((entry) => state.coins >= entry.quantity * entry.unitCost + 3 + state.round && stockTotal(state.stock) + entry.quantity <= 18);
          if (offer && state.stock[product] < target) return issue({ type: "buy", offerId: offer.id }, `restocking ${product} before round ${state.round + 1}`);
        }
        for (const product of PRODUCT_IDS) {
          if (Math.abs(state.prices[product] - plannedPrices[product]) >= 1) return issue({ type: "setPrice", product, value: plannedPrices[product] }, `planning ${product} at ¤${plannedPrices[product]}`);
        }
        return issue({ type: "start" }, `opening round ${state.round + 1}`);
      }
      if (state.phase === "victory" || state.phase === "bankrupt" || state.phase === "dissatisfied" || state.phase === "closing") return { type: "wait" };
      if (state.frame < lastFrame) {
        rejected.clear();
        pricePlanRound = -1;
        lastFrame = -100;
        cooldown = 0;
      }
      // Commands are deliberately paced, like pointer and keyboard interactions.
      if (cooldown > state.frame && pricePlanRound === state.round) return { type: "wait" };
      lastFrame = state.frame;
      cooldown = state.frame + 15;
      pricePlanRound = state.round;
      // Service takes a moment. Negotiate before that moment, for the next queue member.
      const active = state.customers.filter((customer) => (customer.stage === "queue" || customer.stage === "browse" || customer.stage === "service") && !customer.resolved);
      const selected = active.find((customer) => customer.id === state.selectedCustomer);
      if (!selected || selected.stage === "browse") {
        const next = active.find((customer) => customer.stage === "queue" || customer.stage === "service");
        if (next) return issue({ type: "select", customerId: next.id }, `listening to visitor ${next.id}`);
      }
      const guest = selected?.stage === "service" || selected?.stage === "queue" ? selected : active[0];
      if (guest) {
        if (guest.offer && !guest.offer.accepted) return issue({ type: "accept" }, `welcoming ${guest.name}'s counter offer`);
        if (!guest.offer && guest.wait > 0.8 && guest.wait < 12) return issue({ type: "counter" }, `finding a personal fair price for ${guest.name}`);
      }
      // Protect enough working capital for rent; buy in finite supplier parcels.
      if (stockTotal(state.stock) < 16) {
        for (const product of PRODUCT_IDS) {
          const offer = state.offers.find((entry) => entry.product === product && state.stock[product] < targets[product] - 2 && stockTotal(state.stock) + entry.quantity <= 18 && state.coins >= entry.quantity * entry.unitCost + 4 + state.round + 8);
          if (offer) return issue({ type: "buy", offerId: offer.id }, `restocking ${product} from ${offer.supplier}`);
        }
      }
      const prices = pricesFor(state);
      for (const product of PRODUCT_IDS) {
        if (state.prices[product] !== prices[product]) {
          const direction = state.prices[product] < prices[product] ? 1 : -1;
          return issue({ type: "price", product, delta: direction }, `${direction > 0 ? "raising" : "lowering"} ${product} toward ¤${prices[product]}`);
        }
      }
      if (active.length > 1) return issue({ type: "selectNext" }, "checking in with the next visitor");
      return { type: "wait" };
    },
    diag(): BotDiagnostics { return { commands, purchases, personalPrices, adjustments, lastCommand }; },
    reset(): void {
      rejected.clear(); pricePlanRound = -1; lastFrame = -100; cooldown = 0;
      commands = 0; purchases = 0; personalPrices = 0; adjustments = 0; lastCommand = "observing";
    }
  };
}

/** Run the bot to a terminal result, capped by clear progress guards for QA. */
export function runSeededBot(seed: number) {
  const sim = new LanternMarketSim(seed);
  const bot = createMerchantBot();
  const inputs: StepInput[] = [];
  const maxSteps = Math.ceil((ROUND_SECONDS * ROUNDS + 90) / (1 / 60));
  let stalledFor = 0;
  let previousKey = "";
  while (sim.o.phase !== "victory" && sim.o.phase !== "bankrupt" && sim.o.phase !== "dissatisfied" && inputs.length < maxSteps) {
    const previous = sim.snapshot();
    const input = bot.step(previous);
    sim.step(input);
    bot.observe(input, previous, sim.o);
    inputs.push(input);
    const key = `${sim.o.phase}/${sim.o.round}/${sim.o.frame}/${sim.o.served}`;
    stalledFor = key === previousKey ? stalledFor + 1 : 0;
    previousKey = key;
    if (stalledFor > 1200) break;
  }
  return { sim, bot, inputs, maxSteps };
}

export function solvencyProjection(state: MarketState): { coins: number; target: number; enoughStock: boolean } {
  return { coins: clamp(state.coins, -999, 9999), target: TARGET_COINS, enoughStock: stockTotal(state.stock) >= 6 };
}
export { customerBudgetBand, estimateSale };
export type { ProductId };
