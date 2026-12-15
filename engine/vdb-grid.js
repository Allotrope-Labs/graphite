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
  #owners = new Map();
  #pendingOrder = null;

  constructor(cellSize = 8) {
    this.cellSize = cellSize;
    this.cells = new Map();
    // Keep the public Map enumerable so structuredClone and worker transfers
    // see exactly the same ordered entries as a full grid rebuild.
    Object.defineProperty(this, 'owners', {
      enumerable: true,
      get: () => this.orderedOwners(),
      set: owners => { this.#owners = owners; this.#pendingOrder = null; }
    });
  }

  // A keyed read during clustering or preview never needs the page's order.
  get ownerLookup() { return this.#owners; }

  deferOwnerOrder(...sequences) {
    this.#pendingOrder = { sequences, appended: new Set() };
  }

  orderedOwners() {
    if (!this.#pendingOrder) return this.#owners;
    const { sequences, appended } = this.#pendingOrder;
    const ordered = new Map();
    for (const ids of sequences) for (const id of ids) {
      const cells = this.#owners.get(id);
      if (cells && !appended.has(id)) ordered.set(id, cells);
    }
    for (const id of appended) ordered.set(id, this.#owners.get(id));
    this.owners = ordered;
    return ordered;
  }

  registerCells(ownerId, cells) {
    let ownerCells = this.#owners.get(ownerId);
    if (!ownerCells) {
      ownerCells = new Set();
      this.#owners.set(ownerId, ownerCells);
      this.#pendingOrder?.appended.add(ownerId);
    }
    // Most cells belong to just this owner. Share one read-only singleton
    // across them, and detach a bucket only where another owner crosses it.
    let singleton;
    for (const key of cells) {
      if (ownerCells.has(key)) {
        continue;
      }
      ownerCells.add(key);
      const bucket = this.cells.get(key);
      if (!bucket) this.cells.set(key, singleton ||= new Set([ownerId]));
      else if (bucket.size === 1) this.cells.set(key, new Set(bucket).add(ownerId));
      else bucket.add(ownerId);
    }
  }

  registerStroke(ownerId, points, sketch = false) {
    this.registerCells(ownerId, rasterizeStroke(points, this.cellSize, sketch));
  }

  unregisterOwner(ownerId) {
    const ownerCells = this.#owners.get(ownerId);
    if (!ownerCells) {
      return;
    }
    for (const key of ownerCells) {
      const bucket = this.cells.get(key);
      if (!bucket) {
        continue;
      }
      if (bucket.size === 1) this.cells.delete(key);
      else bucket.delete(ownerId);
    }
    this.#owners.delete(ownerId);
    this.#pendingOrder?.appended.delete(ownerId);
  }

  hasOwner(ownerId) {
    return this.#owners.has(ownerId);
  }

  getOwnerCells(ownerId) {
    return new Set(this.#owners.get(ownerId) || []);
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
    this.#owners.clear();
    this.#pendingOrder = null;
  }

  get cellCount() {
    return this.cells.size;
  }
}

module.exports = { VDBGrid };
