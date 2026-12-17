const DEFAULT_SCRATCH_SENSITIVITY = 27;

function normalizeScratchSensitivity(value) {
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : DEFAULT_SCRATCH_SENSITIVITY;
}

module.exports = { DEFAULT_SCRATCH_SENSITIVITY, normalizeScratchSensitivity };
