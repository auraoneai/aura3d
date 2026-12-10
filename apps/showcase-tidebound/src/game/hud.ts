import type { SimState, ShopItem } from "./contract";

export interface TideboundHud {
  update(state: SimState): void;
  setMuted(muted: boolean): void;
  setAutoplay(active: boolean): void;
  toggle(): boolean;
  reset(): void;
}

interface HudOptions {
  readonly onBuy: (key: string) => void;
  readonly onToggleAutoplay: () => void;
  readonly onToggleMute: () => void;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function brandMark(): SVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 44 56");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "tb-brand__mark");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "M29 5c-8 0-14 6-14 14v13c0 6-4 10-9 10 5 4 11 6 17 4 7-2 11-8 11-15V19c0-4 2-7 6-7");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "2.4");
  path.setAttribute("stroke-linecap", "round");
  const wave = document.createElementNS(ns, "path");
  wave.setAttribute("d", "M5 38c6-4 11-4 17 0s11 4 17 0M5 45c6-4 11-4 17 0s11 4 17 0");
  wave.setAttribute("stroke", "currentColor");
  wave.setAttribute("stroke-width", "2");
  wave.setAttribute("stroke-linecap", "round");
  svg.append(path, wave);
  return svg;
}

export function mountTideboundHud(options: HudOptions): TideboundHud {
  const root = element("div", "tb-ui");
  root.id = "tidebound-ui";
  root.setAttribute("aria-hidden", "false");

  const brand = element("div", "tb-brand");
  const copy = element("div");
  copy.append(
    element("div", "tb-brand__title", "TIDEBOUND"),
    element("div", "tb-brand__sub", "Echo Lagoon · clear daylight")
  );
  brand.append(brandMark(), copy);
  root.append(brand);

  const resources = element("div", "tb-resources");
  const makeResource = (label: string): { box: HTMLDivElement; value: HTMLSpanElement } => {
    const box = element("div", "tb-resource");
    const value = element("span", "tb-resource__value", "0");
    box.append(element("span", "tb-resource__label", label), value);
    resources.append(box);
    return { box, value };
  };
  const coins = makeResource("Coins");
  const bait = makeResource("Bait");
  const cooler = makeResource("Cooler");
  root.append(resources);

  const actions = element("div", "tb-actions");
  const autoButton = element("button", "tb-action", "Auto");
  autoButton.type = "button";
  autoButton.setAttribute("aria-pressed", "false");
  autoButton.addEventListener("click", () => {
    options.onToggleAutoplay();
    autoButton.blur();
  });
  const muteButton = element("button", "tb-action", "Sound");
  muteButton.type = "button";
  muteButton.setAttribute("aria-pressed", "false");
  muteButton.addEventListener("click", () => {
    options.onToggleMute();
    muteButton.blur();
  });
  actions.append(autoButton, muteButton);
  root.append(actions);

  const notice = element("div", "tb-notice");
  notice.setAttribute("role", "status");
  notice.setAttribute("aria-live", "polite");
  notice.setAttribute("aria-atomic", "true");
  root.append(notice);

  const controls = element("div", "tb-controls");
  const controlItems: Array<[string, string]> = [
    ["WASD", "move · steer"],
    ["Shift", "run"],
    ["E", "board · trade"],
    ["Space", "cast · hold to hook and reel"],
    ["H", "hide HUD"],
    ["R", "restart"],
    ["M", "mute"]
  ];
  for (const [key, label] of controlItems) {
    const item = element("span");
    const kbd = element("kbd", "", key);
    item.append(kbd, document.createTextNode(label));
    controls.append(item);
  }
  root.append(controls);

  const catchCard = element("article", "tb-catch");
  catchCard.setAttribute("aria-hidden", "true");
  const catchPaper = element("div", "tb-catch__paper");
  const catchKicker = element("div", "tb-catch__kicker", "Echo secured · on ice");
  const catchTitle = element("h2", "tb-catch__title", "");
  const catchStats = element("p", "tb-catch__stats", "");
  const catchRule = element("div", "tb-catch__rule");
  const catchFooter = element("div", "tb-catch__footer");
  const catchNumber = element("span", "", "No. 1");
  const catchValue = element("span", "", "0 coins");
  catchFooter.append(catchNumber, catchValue);
  catchPaper.append(catchKicker, catchTitle, catchStats, catchRule, catchFooter);
  catchCard.append(catchPaper);
  root.append(catchCard);

  const shop = element("section", "tb-shop");
  shop.setAttribute("aria-hidden", "true");
  shop.setAttribute("aria-label", "Mara's tackle exchange");
  const shopPanel = element("div", "tb-shop__panel");
  const shopHead = element("header", "tb-shop__head");
  const shopTitleWrap = element("div");
  shopTitleWrap.append(
    element("div", "tb-shop__kicker", "Mara's"),
    element("h2", "tb-shop__title", "Tackle · Bait · Ice")
  );
  const purse = element("div", "tb-shop__purse", "0 coins");
  shopHead.append(shopTitleWrap, purse);
  const receipt = element("p", "tb-shop__receipt", "What will it be?");
  const list = element("div", "tb-shop__list");
  const hint = element("p", "tb-shop__hint", "1–4 or click to buy · E or walk away to close");
  shopPanel.append(shopHead, receipt, list, hint);
  shop.append(shopPanel);
  root.append(shop);

  document.body.append(root);

  let hidden = false;
  let lastTime = -Infinity;
  let lastCatches = 0;
  let catchShownAt = -Infinity;
  let shopSignature = "";
  let previousFocus: HTMLElement | null = null;

  const renderShopItem = (item: ShopItem, coinsValue: number): HTMLButtonElement => {
    const row = element("button", "tb-shop__row");
    row.type = "button";
    row.disabled = item.price === null || coinsValue < item.price;
    row.setAttribute("aria-disabled", String(row.disabled));
    const key = element("span", "tb-shop__key", item.key);
    const copyWrap = element("span");
    copyWrap.append(
      element("span", "tb-shop__name", item.name),
      element("span", "tb-shop__note", item.note + " · " + item.owned)
    );
    const price = element("span", "tb-shop__price", item.price === null ? "Max" : item.price === 0 ? "Free" : String(item.price));
    row.append(key, copyWrap, price);
    row.addEventListener("click", () => {
      options.onBuy(item.key);
      row.blur();
    });
    return row;
  };

  const updateShop = (state: SimState): void => {
    const open = state.shop.open;
    shop.dataset.visible = String(open);
    shop.setAttribute("aria-hidden", String(!open));
    if (!open) {
      if (shopSignature) {
        shopSignature = "";
        list.replaceChildren();
        if (previousFocus && document.contains(previousFocus)) previousFocus.focus();
        previousFocus = null;
      }
      return;
    }
    if (!shopSignature) previousFocus = document.activeElement as HTMLElement | null;
    purse.textContent = state.coins + " coins";
    receipt.textContent = state.shop.receipt ?? "What will it be?";
    const signature = state.shop.items
      .map((item) => [item.key, item.name, item.price, item.owned, item.price !== null && state.coins >= item.price].join("|"))
      .join(";");
    if (signature !== shopSignature) {
      shopSignature = signature;
      list.replaceChildren(...state.shop.items.map((item) => renderShopItem(item, state.coins)));
      const first = list.querySelector<HTMLButtonElement>("button:not(:disabled)");
      first?.focus();
    }
  };

  const updateCatch = (state: SimState): void => {
    if (state.time < lastTime) {
      lastCatches = 0;
      catchShownAt = -Infinity;
      catchCard.dataset.visible = "false";
      catchCard.setAttribute("aria-hidden", "true");
    }
    lastTime = state.time;
    if (state.catches > lastCatches && state.lastCatch) {
      lastCatches = state.catches;
      catchShownAt = state.time;
      const record = state.lastCatch;
      catchTitle.textContent = record.species;
      catchStats.textContent = record.weight.toFixed(1) + " kg · " + Math.round(record.length) + " cm · worth " + record.value + " coins";
      catchNumber.textContent = "No. " + record.number;
      catchValue.textContent = record.value + " coins";
      catchCard.dataset.visible = "true";
      catchCard.setAttribute("aria-hidden", "false");
    }
    if (state.time - catchShownAt > 3.8) {
      catchCard.dataset.visible = "false";
      catchCard.setAttribute("aria-hidden", "true");
    }
  };

  return {
    update(state) {
      coins.value.textContent = String(state.coins);
      bait.value.textContent = String(state.bait);
      cooler.value.textContent = state.cooler.length + "/" + state.coolerSize;
      bait.box.dataset.low = String(state.bait === 0);
      cooler.box.dataset.low = String(state.cooler.length >= state.coolerSize);
      const noticeVisible = Boolean(state.notice) && state.noticeTime > 0;
      notice.textContent = noticeVisible ? state.notice ?? "" : "";
      notice.dataset.visible = String(noticeVisible);
      controls.dataset.dimmed = String(state.time >= 14);
      updateCatch(state);
      updateShop(state);
    },
    setMuted(muted) {
      muteButton.textContent = muted ? "Muted" : "Sound";
      muteButton.setAttribute("aria-pressed", String(muted));
    },
    setAutoplay(active) {
      autoButton.textContent = active ? "Auto on" : "Auto";
      autoButton.setAttribute("aria-pressed", String(active));
    },
    toggle() {
      hidden = !hidden;
      root.dataset.hidden = String(hidden);
      root.setAttribute("aria-hidden", String(hidden));
      if (hidden && document.activeElement instanceof HTMLElement) document.activeElement.blur();
      return hidden;
    },
    reset() {
      lastTime = -Infinity;
      lastCatches = 0;
      catchShownAt = -Infinity;
      shopSignature = "";
      list.replaceChildren();
      catchCard.dataset.visible = "false";
      catchCard.setAttribute("aria-hidden", "true");
      shop.dataset.visible = "false";
      shop.setAttribute("aria-hidden", "true");
    }
  };
}
