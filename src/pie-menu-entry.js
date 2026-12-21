const SVG_NS = "http://www.w3.org/2000/svg";

function entryProgress(fraction) {
  if (fraction === 0 || fraction === 1) return fraction;
  let lo = 0, hi = 1, t;
  for (let i = 0; i < 24; i++) {
    t = (lo + hi) / 2;
    const x = 3 * .32 * (1 - t) ** 2 * t + 3 * .24 * (1 - t) * t ** 2 + t ** 3;
    if (x < fraction) lo = t; else hi = t;
  }
  return 3 * .08 * (1 - t) ** 2 * t + 3 * (1 - t) * t ** 2 + t ** 3;
}

// The clip grows; its content uses the reciprocal scale and stays full-size.
// Chromium 132 cannot composite animated SVG clipPath transforms. Two HTML
// transforms keep the same radial reveal off the SVG paint/layout pipeline.
const ENTRY_MOTION = { duration: 360, easing: "cubic-bezier(.32,.08,.24,1)", fill: "both" };
const ENTRY_FRAMES = Array.from({ length: ENTRY_MOTION.duration + 1 }, (_, index) => {
  const offset = index / ENTRY_MOTION.duration, radial = entryProgress(offset);
  // This floor is entirely inside the transparent central hole. It avoids an
  // infinite inverse scale at zero without exposing any part of the artwork.
  const scale = Math.max(.25, radial * 102.5 / 112);
  return { offset, scale };
});
const CLIP_FRAMES = ENTRY_FRAMES.map(({ offset, scale }) => ({ offset, transform: `scale(${scale})` }));
const ARTWORK_FRAMES = ENTRY_FRAMES.map(({ offset, scale }) => ({ offset, transform: `scale(${1 / scale})` }));

class PieMenuEntry {
  constructor(view) {
    this.view = view;
    const doc = view.doc;
    this.element = doc.createElement("div"); this.element.className = "graphite-pie-entry-clip";
    this.artwork = doc.createElement("div"); this.artwork.className = "graphite-pie-entry-artwork";
    this.svg = doc.createElementNS(SVG_NS, "svg"); this.svg.setAttribute("viewBox", "-112 -112 224 224");
    const clip = `url(#${view.holeId})`;
    this.hole = doc.createElementNS(SVG_NS, "g"); this.hole.setAttribute("clip-path", clip);
    this.use = doc.createElementNS(SVG_NS, "use"); this.use.setAttribute("clip-path", clip);
    this.hole.appendChild(this.use); this.svg.appendChild(this.hole);
    this.artwork.appendChild(this.svg); this.element.appendChild(this.artwork);
    view.menuEl.appendChild(this.element);
  }
  canAnimate() { return typeof this.element.animate === "function" && typeof this.artwork.animate === "function"; }
  open(page, motion) {
    this.page = page;
    this.use.setAttribute("href", `#${page.ring.getAttribute("id")}`);
    this.element.setAttribute("data-section", page.section);
    this.element.classList.add("is-visible");
    // Hide only the source's parent: <use> still paints its referenced ring.
    // Badges and the pointer remain in the original, unclipped foreground SVG.
    page.ring.parentNode.classList.add("graphite-pie-entry-source");
    for (const petal of page.petals.values()) petal.revealCircle.style.transform = "";
    const timing = { duration: motion.duration, easing: "linear", fill: "both" };
    return [this.element.animate(CLIP_FRAMES, timing), this.artwork.animate(ARTWORK_FRAMES, timing)];
  }
  hide() {
    this.element.classList.remove("is-visible");
    if (this.page) this.page.ring.parentNode.classList.remove("graphite-pie-entry-source");
    this.page = null;
  }
}

module.exports = { PieMenuEntry, ENTRY_MOTION };
