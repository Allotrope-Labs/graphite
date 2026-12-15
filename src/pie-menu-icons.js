import notiSvg from "./noti.svg" with { type: "text" };
import { STROKE_WIDTH_ICON } from "./stroke-width-icon";
const SVG_NS = "http://www.w3.org/2000/svg";
// The export has a single group of filled paths. Keep the original coordinates
// and let the menu supply the ink colour, including its hover state.
const NOTI_PATHS = Array.from(notiSvg.matchAll(/<path d="([^"]+)"/g), match => match[1]);

// The same outline vocabulary as Graphite's context menus. The small fallback
// set also makes the settings test surface independent of Obsidian's icon DOM.
const OUTLINES = {
  move: ["M5 9 2 12l3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20"],
  scissors: ["M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM8.1 8.1 21 21M14 10l7-7M8.1 15.9 12 12"],
  paperclip: ["m21.4 11.6-9.2 9.2a6 6 0 0 1-8.5-8.5l10-10a4 4 0 0 1 5.7 5.7l-10 10a2 2 0 0 1-2.8-2.8l9.2-9.2"],
  "between-horizontal-start": ["M3 3v18M21 3v18M8 7l-4 5 4 5M16 7l4 5-4 5M4 12h16"],
  highlighter: ["m9 11 7-7 5 5-7 7-5-5ZM9 11l-3 3 4 4 4-3M6 14l-3 7 7-3M3 21h7"],
  "message-square": ["M21 15a2 2 0 0 1-2 2H7l-5 5V5a2 2 0 0 1 2-2h15a2 2 0 0 1 2 2ZM7 8h10M7 12h7"],
  "pen-line": ["m15 5 4 4M4 20l4-1L21 6a2.8 2.8 0 0 0-4-4L4 15l-1 6ZM12 21h9"],
  palette: ["M12 3a9 9 0 1 0 0 18h1.7a2.3 2.3 0 0 0 1.7-3.8 1.5 1.5 0 0 1 1.1-2.5H18a3 3 0 0 0 3-3A9 9 0 0 0 12 3Z", "M7.5 10h.01M10 6.5h.01M15 6.5h.01M18 10h.01"],
  "pen-tool": ["m12 3 8 8-6 9-5-5-5-5 8-7ZM4 10l-1 11 11-1M3 21l7-7", "M11 12a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z"],
  lock: ["M6 11h12a2 2 0 0 1 2 2v7H4v-7a2 2 0 0 1 2-2ZM8 11V7a4 4 0 0 1 8 0v4M12 15v2"],
  x: ["M6 6l12 12M18 6 6 18"],
  "circle-dashed": ["M9 3.5a9 9 0 0 1 6 0M18.5 6a9 9 0 0 1 3 5M21 15a9 9 0 0 1-3 4M14 21a9 9 0 0 1-5-.5M5.5 18a9 9 0 0 1-3-5M3 9a9 9 0 0 1 3-4"]
};
const SMOOTHING_ICON = [["M2 12L4 6L6 14L8 8", "1.3"], ["M8 8C11 1 12 19 18 6", "1.8"]];

function createPieIcon(doc, sector, setIcon) {
  const icon = doc.createElementNS(SVG_NS, "svg");
  icon.setAttribute("class", "graphite-pie-icon");
  icon.setAttribute("aria-hidden", "true");
  if (sector.penId === "accent-pen") icon.setAttribute("data-pen", sector.penId);
  if (sector.reserved) return icon;
  if (sector.icon === "noti") {
    icon.setAttribute("viewBox", "0 0 5200 4150");
    icon.setAttribute("width", "19"); icon.setAttribute("height", "19");
    const art = doc.createElementNS(SVG_NS, "g");
    art.setAttribute("transform", "translate(0 4150) scale(1 -1)");
    art.setAttribute("fill", "currentColor");
    art.setAttribute("stroke", "currentColor");
    art.setAttribute("stroke-width", "70");
    art.setAttribute("stroke-linejoin", "round");
    for (const d of NOTI_PATHS) {
      const path = doc.createElementNS(SVG_NS, "path");
      path.setAttribute("d", d);
      art.appendChild(path);
    }
    icon.appendChild(art);
    return icon;
  }
  const custom = sector.settingId === "width" ? STROKE_WIDTH_ICON : sector.settingId === "smoothing" ? SMOOTHING_ICON : null;
  // Use the host's actual icons on both the canvas and the settings test pad.
  if (!custom && setIcon) setIcon(icon, sector.icon);
  if (!icon.firstChild || custom) {
    const paths = custom || (OUTLINES[sector.icon] || OUTLINES["pen-line"]).map(path => [path, "1.65"]);
    icon.setAttribute("viewBox", custom ? "0 0 20 20" : "0 0 24 24");
    for (const [d, width, opacity = 1] of paths) {
      const path = doc.createElementNS(SVG_NS, "path");
      for (const [name, value] of Object.entries({ d, fill: "none", stroke: "currentColor", "stroke-width": width,
        "stroke-linecap": "round", "stroke-linejoin": "round", opacity })) path.setAttribute(name, String(value));
      icon.appendChild(path);
    }
  } else {
    icon.setAttribute("viewBox", "0 0 24 24");
    const artwork = icon.firstChild;
    artwork.setAttribute("width", "24"); artwork.setAttribute("height", "24");
  }
  icon.setAttribute("width", "19"); icon.setAttribute("height", "19");
  return icon;
}

export { createPieIcon };
