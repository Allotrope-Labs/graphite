const {
  cellKey,
  cellPairs,
  dilateCellSet,
  expandBBox,
  extractBoundary,
  pointToCell,
  rasterizeStroke
} = require("./geometry");

class VDBGrid {
  constructor(cellSize = 8) {
    this.cellSize = cellSize;
    this.cells = new Map();
    this.owners = new Map();
  }

  registerCells(ownerId, cells) {
    let ownerCells = this.owners.get(ownerId);
    if (!ownerCells) {
      ownerCells = new Set();
      this.owners.set(ownerId, ownerCells);
    }
    for (const key of cells) {
      if (ownerCells.has(key)) {
        continue;
      }
      ownerCells.add(key);
      let bucket = this.cells.get(key);
      if (!bucket) {
        bucket = new Set();
        this.cells.set(key, bucket);
      }
      bucket.add(ownerId);
    }
  }

  registerStroke(ownerId, points) {
    this.registerCells(ownerId, rasterizeStroke(points, this.cellSize));
  }

  unregisterOwner(ownerId) {
    const ownerCells = this.owners.get(ownerId);
    if (!ownerCells) {
      return;
    }
    for (const key of ownerCells) {
      const bucket = this.cells.get(key);
      if (!bucket) {
        continue;
      }
      bucket.delete(ownerId);
      if (bucket.size === 0) {
        this.cells.delete(key);
      }
    }
    this.owners.delete(ownerId);
  }

  hasOwner(ownerId) {
    return this.owners.has(ownerId);
  }

  getOwnerCells(ownerId) {
    return new Set(this.owners.get(ownerId) || []);
  }

  getOwnerCellPairs(ownerId) {
    return cellPairs(this.getOwnerCells(ownerId));
  }

  queryOwnersInCellRange(minCx, minCy, maxCx, maxCy) {
    const owners = new Set();
    for (let cx = minCx; cx <= maxCx; cx += 1) {
      for (let cy = minCy; cy <= maxCy; cy += 1) {
        const bucket = this.cells.get(cellKey(cx, cy));
        if (!bucket) {
          continue;
        }
        for (const ownerId of bucket) {
          owners.add(ownerId);
        }
      }
    }
    return owners;
  }

  queryOwnersInBBox(bbox, margin = 0) {
    const expanded = expandBBox(bbox, margin);
    const [minCx, minCy] = pointToCell(expanded.minX, expanded.minY, this.cellSize);
    const [maxCx, maxCy] = pointToCell(expanded.maxX, expanded.maxY, this.cellSize);
    return this.queryOwnersInCellRange(minCx, minCy, maxCx, maxCy);
  }

  queryNearPoint(x, y, radius) {
    return this.queryOwnersInBBox(
      { minX: x, minY: y, maxX: x, maxY: y },
      radius
    );
  }

  isFree(bbox, margin = 0, ignoreOwner = null) {
    const owners = this.queryOwnersInBBox(bbox, margin);
    if (!ignoreOwner) {
      return owners.size === 0;
    }
    for (const ownerId of owners) {
      if (ownerId !== ignoreOwner) {
        return false;
      }
    }
    return true;
  }

  getBoundary(ownerId, paddingCells) {
    return extractBoundary(dilateCellSet(this.getOwnerCells(ownerId), paddingCells));
  }

  clear() {
    this.cells.clear();
    this.owners.clear();
  }

  get cellCount() {
    return this.cells.size;
  }
}

module.exports = { VDBGrid };
