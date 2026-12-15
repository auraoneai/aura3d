function box(value, name) {
  if (!value || ![value.left, value.top, value.right, value.bottom].every(Number.isFinite) ||
      value.right <= value.left || value.bottom <= value.top) throw new Error("B10 invalid " + name);
  const { left, top, right, bottom } = value;
  return { left, top, right, bottom };
}

function contains(outer, inner) {
  return inner.left >= outer.left && inner.right <= outer.right &&
    inner.top >= outer.top && inner.bottom <= outer.bottom;
}

// Coordinates from the fixture's Range and fixed env() probe are CSS pixels
// relative to the layout viewport. Restrict them to the visible area too, e.g.
// when a browser toolbar or a zoomed visual viewport hides part of the page.
export function measureMobileControl(canvas, selector, frame, dom, target) {
  const doc = canvas.ownerDocument;
  const view = doc.defaultView;
  if (!selector?.isConnected || selector.ownerDocument !== doc ||
      !selector.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
      !target || selector.dataset.materialId !== target || typeof frame.trim !== "boolean" ||
      selector.getAttribute("aria-pressed") !== String(frame.trim) ||
      selector.textContent !== dom?.text || dom?.text !== (frame.trim ? "Gold trim" : "Graphite trim")) {
    throw new Error("B10 missing, hidden or stale trim selector");
  }
  const rect = box(dom.rect, "control");
  const label = box(dom.label, "label");
  const insets = box(dom.safe, "safe area");
  const viewport = view.visualViewport;
  const visible = viewport ? box({
    left: viewport.offsetLeft, top: viewport.offsetTop,
    right: viewport.offsetLeft + viewport.width, bottom: viewport.offsetTop + viewport.height
  }, "visual viewport") : box({ left: 0, top: 0, right: view.innerWidth, bottom: view.innerHeight }, "viewport");
  const surface = box(canvas.getBoundingClientRect(), "surface");
  if (view.innerWidth * view.devicePixelRatio !== frame.width ||
      view.innerHeight * view.devicePixelRatio !== frame.height ||
      surface.left !== 0 || surface.top !== 0 ||
      surface.right !== view.innerWidth || surface.bottom !== view.innerHeight) {
    throw new Error("B10 physical viewport and drawable disagree");
  }
  const safe = box({
    left: Math.max(insets.left, visible.left, surface.left),
    top: Math.max(insets.top, visible.top, surface.top),
    right: Math.min(insets.right, visible.right, surface.right),
    bottom: Math.min(insets.bottom, visible.bottom, surface.bottom)
  }, "visible safe area");
  if (!contains(safe, rect) || !contains(rect, label) ||
      selector.scrollWidth > selector.clientWidth || selector.scrollHeight > selector.clientHeight) {
    throw new Error("B10 clipped control or label at frame " + frame.index);
  }
  const hit = doc.elementFromPoint((label.left + label.right) / 2, (label.top + label.bottom) / 2);
  if (hit !== selector) throw new Error("B10 occluded trim label");
  // DOM geometry is not coverage in the canvas's native object-ID attachment.
  return { frame: frame.index, text: dom.text, rect, label, safe, visible, insets, dpr: view.devicePixelRatio };
}
