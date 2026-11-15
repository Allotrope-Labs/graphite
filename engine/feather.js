const { icons } = require("./feather-icons.json");

function fitSymbolPaths(paths, bbox, preserveAspect = true) {
  const points = paths.flat();
  const minX = Math.min(...points.map(p => p[0])), maxX = Math.max(...points.map(p => p[0]));
  const minY = Math.min(...points.map(p => p[1])), maxY = Math.max(...points.map(p => p[1]));
  const width = Math.max(1e-9,maxX - minX), height = Math.max(1e-9,maxY - minY);
  const targetWidth = bbox.maxX - bbox.minX, targetHeight = bbox.maxY - bbox.minY;
  // Contain in BOTH dimensions: matching the larger side alone made narrow
  // handwriting expand sideways (or a flat arrow grow vertically).
  const scale = Math.min(Math.max(targetWidth, 0) / width, Math.max(targetHeight, 0) / height) * .9;
  const sx = preserveAspect ? scale : targetWidth * .9 / width, sy = preserveAspect ? scale : targetHeight / height;
  const cx = (bbox.minX + bbox.maxX) / 2, cy = (bbox.minY + bbox.maxY) / 2;
  return paths.map(path => path.map(([x, y]) => ({
    x: cx + (x - (minX + maxX) / 2) * sx,
    y: cy + (y - (minY + maxY) / 2) * sy
  })));
}

function featherPaths(symbol, bbox, preserveAspect = true) {
  const icon = icons[symbol];
  return icon ? fitSymbolPaths(icon.paths,bbox,preserveAspect) : null;
}

module.exports = { featherPaths, fitSymbolPaths };
