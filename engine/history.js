class HistoryStack {
  constructor(limit = 200) {
    this.limit = limit;
    this.entries = [];
    this.index = 0;
  }

  record(entry) {
    if (!entry) {
      return;
    }
    this.entries.length = this.index;
    this.entries.push(entry);
    if (this.entries.length > this.limit) {
      this.entries.shift();
    }
    this.index = this.entries.length;
  }

  undo() {
    if (this.index === 0) {
      return null;
    }
    this.index -= 1;
    return this.entries[this.index];
  }

  redo() {
    if (this.index >= this.entries.length) {
      return null;
    }
    const entry = this.entries[this.index];
    this.index += 1;
    return entry;
  }

  clear() {
    this.entries.length = 0;
    this.index = 0;
  }

  canUndo() {
    return this.index > 0;
  }

  canRedo() {
    return this.index < this.entries.length;
  }

  get undoCount() {
    return this.index;
  }

  get redoCount() {
    return this.entries.length - this.index;
  }
}

module.exports = { HistoryStack };
