// User-provided SVG Repo resources (www.svgrepo.com), adapted to currentColor.
const paths = {
  theme: ["M10 4.5V18C10 20.2 8.2 22 6 22S2 20.2 2 18V4.5C2 3 3 2 4.5 2H7.5C9 2 10 3 10 4.5Z", "M22 16.5V19.5C22 21 21 22 19.5 22H6M15.66 14H19.5C21 14 22 15 22 16.5Z", "M18.37 11.29L8.86 20.79M10 8.34L12.71 5.63C13.77 4.57 15.19 4.57 16.25 5.63L18.37 7.75C19.43 8.81 19.43 10.23 18.37 11.29Z", "M7 18A1 1 0 1 1 5 18A1 1 0 1 1 7 18"],
  hex: ["M19.4 7.34L16.66 4.6A1.92 1.92 0 0 0 14 4.53l-2 2-1.29-1.24a1 1 0 0 0-1.42 1.42L10.53 8 5 13.53a2 2 0 0 0-.57 1.21L4 18.91a1 1 0 0 0 .29.8A1 1 0 0 0 5 20h.09l4.17-.38a2 2 0 0 0 1.21-.57l5.58-5.58 1.24 1.24a1 1 0 0 0 1.42 0 1 1 0 0 0 0-1.42l-1.24-1.24 2-2a1.92 1.92 0 0 0-.07-2.71zm-13 7.6L12 9.36l2.69 2.7-2.79 2.79"]
};
function colorIcon(doc, kind) {
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [key, value] of Object.entries({ viewBox: "0 0 24 24", width: "18", height: "18", "aria-hidden": "true", fill: kind === "hex" ? "currentColor" : "none" })) svg.setAttribute(key, value);
  for (const d of paths[kind]) { const path = doc.createElementNS(svg.namespaceURI, "path"); path.setAttribute("d", d);
    if (kind === "theme") for (const [key, value] of Object.entries({ stroke: "currentColor", "stroke-width": "1.5", "stroke-linecap": "round", "stroke-linejoin": "round" })) path.setAttribute(key, value);
    svg.appendChild(path);
  }
  return svg;
}
module.exports = { colorIcon };
