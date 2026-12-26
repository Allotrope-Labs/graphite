const { tr } = require("../../engine/i18n");
import artwork from "./beta.svg" with { type: "text" };

const SVG_NS = "http://www.w3.org/2000/svg";
const outline = artwork.match(/<path d="([^"]+)"/)[1];

// Keep the visible text searchable and the beta status in the control's name.
export function decorateLabel(element, item) {
  element.classList.toggle("graphite-beta-label", !!item.beta);
  if (!item.beta) return item.label;
  const doc = element.ownerDocument;
  const icon = doc.createElementNS(SVG_NS, "svg");
  icon.setAttribute("class", "graphite-settings-beta");
  icon.setAttribute("viewBox", "0 0 20 20");
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("focusable", "false");
  const path = doc.createElementNS(SVG_NS, "path");
  path.setAttribute("d", outline);
  path.setAttribute("fill", "currentColor");
  icon.appendChild(path);
  element.appendChild(icon);
  return tr("{0} (бета)", "{0} (beta)", item.label);
}
