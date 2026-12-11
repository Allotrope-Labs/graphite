const SVG_NS = "http://www.w3.org/2000/svg";
const BRAND_PATHS = {
  github: "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61-.546-1.387-1.333-1.756-1.333-1.756-1.089-.744.084-.729.084-.729 1.205.085 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.108-.776.418-1.305.762-1.605-2.665-.303-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23a11.5 11.5 0 0 1 3.003-.404c1.02.005 2.045.138 3.003.404 2.28-1.552 3.285-1.23 3.285-1.23.65 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.623-5.475 5.92.435.372.81 1.103.81 2.222 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.924-5.373-12-12-12",
  discord: "M20.317 4.37a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.249a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.249.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.056a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.077.077 0 0 0 .084-.027c.461-.63.873-1.295 1.226-1.994a.077.077 0 0 0-.042-.106 13.15 13.15 0 0 1-1.872-.892.077.077 0 0 1-.008-.128c.126-.094.252-.192.372-.291a.074.074 0 0 1 .077-.01c3.928 1.794 8.18 1.794 12.061 0a.074.074 0 0 1 .078.009c.12.099.246.198.373.292a.077.077 0 0 1-.006.127c-.598.35-1.225.65-1.873.893a.077.077 0 0 0-.041.107c.36.698.771 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.838 19.838 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.548-13.66a.061.061 0 0 0-.03-.03ZM8.02 15.33c-1.183 0-2.157-1.086-2.157-2.42 0-1.334.956-2.42 2.157-2.42 1.21 0 2.176 1.096 2.157 2.42 0 1.334-.956 2.42-2.157 2.42Zm7.975 0c-1.183 0-2.157-1.086-2.157-2.42 0-1.334.956-2.42 2.157-2.42 1.21 0 2.176 1.096 2.157 2.42 0 1.334-.946 2.42-2.157 2.42Z",
  telegram: "M21.7 3.3 2.8 10.6c-1.3.5-1.3 1.2-.2 1.5l4.8 1.5 1.8 5.5c.2.6.1.8.8.8.5 0 .7-.2 1-.5l2.3-2.2 4.8 3.5c.9.5 1.5.2 1.7-.8l3.2-15.1c.3-1.2-.5-1.7-1.5-1.3ZM8.1 13.3l10.8-6.8c.5-.3.9-.1.5.2l-8.8 8-.3 3.2-2.2-4.6Z"
};
const ICONS = Object.freeze({
  "canvas.notebook": { name: "notebook-text", path: "M4 3h15v18H4zM8 3v18M11 8h5M11 12h5M11 16h3M2 7h4M2 12h4M2 17h4" },
  "canvas.free": { dots: true },
  "news.release": { name: "newspaper", path: "M4 4h16v16H4zM8 8h8v3H8zM8 15h8M8 18h5" },
  "news.appearance": { name: "palette", path: "M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 0-4h-1a2 2 0 0 1 0-4h5a4 4 0 0 0 4-4c0-3-4-6-9-6ZM7 9h.01M10 6h.01M15 6h.01M18 9h.01" },
  "news.pie": { name: "pie-chart", path: "M21 12h-9V3M9 3.5A9 9 0 1 0 20.5 15M15 3.5a9 9 0 0 1 5.5 5.5H15z" },
  "action.details": { name: "chevron-right", path: "m9 6 6 6-6 6" },
  "action.external": { name: "external-link", path: "M15 3h6v6M21 3l-9 9M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5" },
  "action.close": { name: "x", path: "m6 6 12 12M6 18 18 6" },
  support: { name: "heart", path: "M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z" },
  ...Object.fromEntries(Object.entries(BRAND_PATHS).map(([name, path]) => [`brand.${name}`, { path, brand: true }]))
});
function splashIcon(parent, key, setIcon) {
  const doc = parent.ownerDocument, definition = ICONS[key] || ICONS["news.release"];
  const host = doc.createElement("span"); host.className = "graphite-splash-icon";
  host.setAttribute("aria-hidden", "true"); parent.appendChild(host);
  if (definition.name && setIcon) {
    try { setIcon(host, definition.name); } catch { /* Older hosts use the local outline below. */ }
    const svg = host.querySelector("svg");
    if (svg) { svg.setAttribute("focusable", "false"); return host; }
  }
  host.replaceChildren();
  const svg = doc.createElementNS(SVG_NS, "svg");
  for (const [name, value] of Object.entries({ viewBox: "0 0 24 24", fill: definition.brand || definition.dots ? "currentColor" : "none",
    stroke: definition.brand || definition.dots ? "none" : "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", focusable: "false" })) svg.setAttribute(name, value);
  if (definition.dots) {
    for (const x of [5, 12, 19]) for (const y of [5, 12, 19]) {
      const dot = doc.createElementNS(SVG_NS, "circle");
      dot.setAttribute("cx", x); dot.setAttribute("cy", y); dot.setAttribute("r", "1.4"); svg.appendChild(dot);
    }
  } else { const path = doc.createElementNS(SVG_NS, "path"); path.setAttribute("d", definition.path); svg.appendChild(path); }
  if (definition.brand) host.classList.add("graphite-splash-brand-icon");
  host.appendChild(svg); return host;
}
module.exports = { ICONS, splashIcon };
