const { computeBBox, strokeLength, hasPenLift, takePathDistances } = require("./geometry");
const { continuousArrow } = require("./arrows");
const { magnetizeStroke, magnetizeLineEnd } = require("./paper");
const { numericStroke } = require("./ink-guard");
const { baseStrokeWidth } = require("./ink-style");
const { ELLIPSE_SEGMENTS, fitEllipseBounds } = require("./ellipse-growth");
const analysisGeometry=new WeakMap();
const { primitiveEnabled, presetFactor } = require("./recognition-options");
function analysisStroke(stroke){
  if(stroke.points.length<=1024)return stroke;
  let points=analysisGeometry.get(stroke.points);
  if(!points){points=resamplePath(stroke.points,1024);analysisGeometry.set(stroke.points,points);}
  return {...stroke,points};
}

const PRIMITIVE_DEFAULTS = {
  lineMinVoxels: 12,
  lineSensitivity: 1,
  lineFlickMinSpeed: 1,
  lineFlickMinVoxels: 12,
  lineMaxAngleDeviationDeg: 60,
  lineMaxMeanAngleDeviationDeg: 25,
  lineMaxDeviationRatio: 0.045,
  lineMaxDeviationCells: 0.6,
  lineMaxDeviationPx: 14,
  lineAngleStepDegrees: 45,
  speedSensitivity: 0.15,
  speedBonusMax: 0.6,
  shapeRdpCells: 0.7,
  shapeMinSideCells: 0.75,
  shapeAngleToleranceDeg: 26,
  shapeClosureCells: 0.9,
  ellipseMinSizeCells: 2,
  ellipseMinRadiusCells: 1.5,
  ellipseClosureCells: 3.0,
  ellipseMinAspect: 0.2,
  ellipseCoverageGapDeg: 50,
  ellipseClosingDot: 0,
  ellipseSmoothPoints: ELLIPSE_SEGMENTS,
  ellipseClearancePx: 10,
  ellipseEnclosureRatio: 0.7,
  ellipseMaxExpansionScale: 1.6,
  ellipseMaxWritingScale: 3,
  waveMinLengthCells: 4,
  waveMinCycles: 1.5,
  waveMaxCycles: 20,
  waveMinWavelengthCells: 0.75,
  waveMinAmplitudeCells: 0.3,
  waveMinAmplitudeRatio: 0.015,
  waveMaxAmplitudeRatio: 0.5,
  waveMinPathRatio: 1.015,
  waveMinSineFit: 0.75,
  waveMaxResidualRatio: 0.3,
  waveMaxBacktrackRatio: 0.22,
  waveCrossingDeviationRatio: 0.45,
  wavePeakSpreadRatio: 0.3,
  waveRegularization: 0.4,
  waveSamplePoints: 160,
  waveSmoothPointsPerCycle: 28
};

function strokeSpeed(stroke) {
  const points = stroke && Array.isArray(stroke.points) ? stroke.points : [];
  if (points.length < 2) {
    return 0;
  }
  const first = points[0];
  const last = points[points.length - 1];
  const duration = Number.isFinite(first.t) && Number.isFinite(last.t)
    ? Math.max(0, last.t - first.t)
    : 0;
  return duration > 0 ? strokeLength(stroke) / duration : 0;
}

function speedSensitivity(stroke, options = {}) {
  const speed = strokeSpeed(stroke);
  const sensitivity = Number.isFinite(options.speedSensitivity)
    ? options.speedSensitivity
    : PRIMITIVE_DEFAULTS.speedSensitivity;
  const maxBonus = Number.isFinite(options.speedBonusMax)
    ? options.speedBonusMax
    : PRIMITIVE_DEFAULTS.speedBonusMax;
  const bonus = Math.min(maxBonus, Math.max(0, speed) * sensitivity);
  return {
    speed,
    factor: 1 + bonus
  };
}

function lineQuality(points, first, last, chord, cellSize) {
  if (points.length < 3) {
    return {
      maxAngleDeviation: 0,
      meanAngleDeviation: 0,
      maxDeviation: 0
    };
  }
  const chordX = last.x - first.x;
  const chordY = last.y - first.y;
  const chordAngle = Math.atan2(chordY, chordX);
  const normalX = -chordY / chord;
  const normalY = chordX / chord;
  const sampleDistance = Math.max(6, cellSize * 0.5);
  let previousSample = points[0];
  let maxAngleDeviation = 0;
  let angleSum = 0;
  let angleCount = 0;
  let maxDeviation = 0;

  for (let index = 1; index < points.length; index += 1) {
    const current = points[index];
    const sampleDx = current.x - previousSample.x;
    const sampleDy = current.y - previousSample.y;
    if (Math.hypot(sampleDx, sampleDy) >= sampleDistance) {
      let delta = Math.atan2(sampleDy, sampleDx) - chordAngle;
      delta = Math.atan2(Math.sin(delta), Math.cos(delta));
      const deviation = Math.abs(delta);
      maxAngleDeviation = Math.max(maxAngleDeviation, deviation);
      angleSum += deviation;
      angleCount += 1;
      previousSample = current;
    }
    const distance =
      Math.abs(
        (current.x - first.x) * normalX + (current.y - first.y) * normalY
      );
    maxDeviation = Math.max(maxDeviation, distance);
  }
  return {
    maxAngleDeviation,
    meanAngleDeviation: angleCount > 0 ? angleSum / angleCount : 0,
    maxDeviation
  };
}

function normalizeLineAngle(degrees) {
  const normalized = ((degrees % 180) + 180) % 180;
  return normalized === 180 ? 0 : normalized;
}

function detectLine(stroke, options = {}) {
  if (!primitiveEnabled("line",options)) return null;
  if (!stroke || !Array.isArray(stroke.points) || stroke.points.length < 2) {
    return null;
  }
  if(hasPenLift(stroke.points))return null;
  stroke=analysisStroke(stroke);
  const cellSize = Number.isFinite(options.cellSize) ? options.cellSize : 32;
  const minVoxels = Number.isFinite(options.lineMinVoxels)
    ? options.lineMinVoxels
    : PRIMITIVE_DEFAULTS.lineMinVoxels;
  const minLength = Math.max(1, cellSize * minVoxels);
  const length = strokeLength(stroke);
  if (length <= minLength) {
    return null;
  }

  const first = stroke.points[0];
  const last = stroke.points[stroke.points.length - 1];
  const chord = Math.hypot(last.x - first.x, last.y - first.y);
  if (chord <= 0) {
    return null;
  }
  const straightness = chord / length;
  const sensitivity = speedSensitivity(stroke, options);
  const lineSensitivity = Number.isFinite(options.lineSensitivity)
    ? Math.max(0.5, Math.min(2, options.lineSensitivity)) : PRIMITIVE_DEFAULTS.lineSensitivity;
  const quality = lineQuality(stroke.points, first, last, chord, cellSize);
  const baseDeviation = Math.max(
    Math.min(
      cellSize * PRIMITIVE_DEFAULTS.lineMaxDeviationCells,
      PRIMITIVE_DEFAULTS.lineMaxDeviationPx
    ),
    chord * PRIMITIVE_DEFAULTS.lineMaxDeviationRatio
  );
  const maxDeviation = lineSensitivity * Math.min(
    baseDeviation * sensitivity.factor,
    Math.max(
      PRIMITIVE_DEFAULTS.lineMaxDeviationPx,
      chord * PRIMITIVE_DEFAULTS.lineMaxDeviationRatio
    )
  );
  if (
    (quality.maxAngleDeviation * 180) / Math.PI >
      Math.min(85, PRIMITIVE_DEFAULTS.lineMaxAngleDeviationDeg * lineSensitivity) ||
    (quality.meanAngleDeviation * 180) / Math.PI >
      PRIMITIVE_DEFAULTS.lineMaxMeanAngleDeviationDeg * lineSensitivity ||
    quality.maxDeviation > maxDeviation
  ) {
    return null;
  }

  const angleStep = (PRIMITIVE_DEFAULTS.lineAngleStepDegrees * Math.PI) / 180;
  const rawAngle = Math.atan2(last.y - first.y, last.x - first.x);
  const snappedAngle = options.angleSnap === false ? rawAngle : Math.round(rawAngle / angleStep) * angleStep;
  const half = chord / 2;
  const midX = (first.x + last.x) / 2;
  const midY = (first.y + last.y) / 2;
  const dx = Math.cos(snappedAngle) * half;
  const dy = Math.sin(snappedAngle) * half;
  const anchorStart = sensitivity.speed >= PRIMITIVE_DEFAULTS.lineFlickMinSpeed &&
    length > cellSize * PRIMITIVE_DEFAULTS.lineFlickMinVoxels;
  let points = [
    {
      ...first,
      x: midX - dx,
      y: midY - dy
    },
    {
      ...last,
      x: midX + dx,
      y: midY + dy
    }
  ];

  if (anchorStart) {
    points = magnetizeLineEnd([
      { ...first },
      { ...last, x: first.x + Math.cos(snappedAngle) * chord, y: first.y + Math.sin(snappedAngle) * chord }
    ], options.gridSnap === false ? null : options.canvas);
  }

  return {
    angle: normalizeLineAngle((snappedAngle * 180) / Math.PI),
    points,
    bbox: computeBBox(points),
    length,
    chord,
    straightness,
    maxDeviation: quality.maxDeviation,
    maxAngleDeviation: quality.maxAngleDeviation,
    meanAngleDeviation: quality.meanAngleDeviation,
    speed: sensitivity.speed,
    speedFactor: sensitivity.factor,
    anchorStart,
    voxels: length / cellSize
  };
}

function solveLinearSystem(matrix, vector) {
  const size = vector.length;
  const rows = matrix.map((row, index) => row.concat([vector[index]]));
  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) {
      if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) {
        pivot = row;
      }
    }
    if (Math.abs(rows[pivot][column]) < 1e-9) {
      return null;
    }
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
    const divisor = rows[column][column];
    for (let index = column; index <= size; index += 1) {
      rows[column][index] /= divisor;
    }
    for (let row = 0; row < size; row += 1) {
      if (row === column) continue;
      const factor = rows[row][column];
      if (factor === 0) continue;
      for (let index = column; index <= size; index += 1) {
        rows[row][index] -= factor * rows[column][index];
      }
    }
  }
  return rows.map((row) => row[size]);
}

function linearResidualSse(t, values) {
  let meanT = 0;
  let meanValue = 0;
  for (let index = 0; index < t.length; index += 1) {
    meanT += t[index];
    meanValue += values[index];
  }
  meanT /= t.length;
  meanValue /= t.length;
  let covariance = 0;
  let variance = 0;
  for (let index = 0; index < t.length; index += 1) {
    covariance += (t[index] - meanT) * (values[index] - meanValue);
    variance += (t[index] - meanT) ** 2;
  }
  const slope = variance > 0 ? covariance / variance : 0;
  const offset = meanValue - slope * meanT;
  let sse = 0;
  for (let index = 0; index < t.length; index += 1) {
    const residual = values[index] - (offset + slope * t[index]);
    sse += residual * residual;
  }
  return { sse, slope, offset };
}

function fitHarmonic(t, values, omega, sine, cosine) {
  // The normal matrix is symmetric. Accumulate its upper triangle in the
  // original sample order and reuse the trigonometric basis for the residual.
  let x=0, s=0, c=0, xx=0, xs=0, xc=0, ss=0, sc=0, cc=0;
  let y=0, xy=0, sy=0, cy=0;
  for (let index = 0; index < t.length; index += 1) {
    const u=t[index] - 0.5, value=values[index], phase=omega*t[index];
    const sin=Math.sin(phase), cos=Math.cos(phase);
    sine[index]=sin; cosine[index]=cos;
    x+=u; s+=sin; c+=cos;
    xx+=u*u; xs+=u*sin; xc+=u*cos;
    ss+=sin*sin; sc+=sin*cos; cc+=cos*cos;
    y+=value; xy+=u*value; sy+=sin*value; cy+=cos*value;
  }
  const coefficients = solveLinearSystem([
    [t.length,x,s,c], [x,xx,xs,xc], [s,xs,ss,sc], [c,xc,sc,cc]
  ], [y,xy,sy,cy]);
  if (!coefficients) {
    return null;
  }
  let sse = 0;
  for (let index = 0; index < t.length; index += 1) {
    const predicted = coefficients[0] + coefficients[1] * (t[index] - 0.5) +
      coefficients[2] * sine[index] + coefficients[3] * cosine[index];
    sse += (values[index] - predicted) ** 2;
  }
  return {
    coefficients,
    sse,
    amplitude: Math.hypot(coefficients[2], coefficients[3])
  };
}

function smoothSeries(values, window) {
  if (!Number.isFinite(window) || window < 3 || values.length < window) {
    return values.slice();
  }
  const radius = Math.floor(window / 2);
  return values.map((_, index) => {
    let sum = 0;
    let count = 0;
    for (let offset = -radius; offset <= radius; offset += 1) {
      const sample = index + offset;
      if (sample < 0 || sample >= values.length) continue;
      sum += values[sample];
      count += 1;
    }
    return count > 0 ? sum / count : 0;
  });
}

// A sine wave is only a wave when the bends are regular: zero crossings must
// alternate at a steady rhythm and every half-cycle must reach a similar peak.
function waveOscillationStats(t, residual) {
  const smoothed = smoothSeries(residual, 3);
  const crossings = [];
  for (let index = 1; index < smoothed.length; index += 1) {
    const previous = smoothed[index - 1];
    const current = smoothed[index];
    if (previous === 0 || current === 0 || Math.sign(previous) === Math.sign(current)) {
      continue;
    }
    const fraction = previous / (previous - current);
    crossings.push(t[index - 1] + (t[index] - t[index - 1]) * fraction);
  }
  if (crossings.length < 3) return null;
  const gaps = [];
  for (let index = 1; index < crossings.length; index += 1) {
    gaps.push(crossings[index] - crossings[index - 1]);
  }
  const meanGap = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
  if (!(meanGap > 0)) {
    return null;
  }
  const variance =
    gaps.reduce((sum, gap) => sum + (gap - meanGap) ** 2, 0) / gaps.length;
  const deviation = Math.sqrt(variance) / meanGap;
  if (
    deviation > PRIMITIVE_DEFAULTS.waveCrossingDeviationRatio ||
    Math.max(...gaps) > meanGap * 2.2 ||
    Math.min(...gaps) < meanGap * 0.35
  ) {
    return null;
  }
  const peaks = [];
  for (let index = 0; index < crossings.length - 1; index += 1) {
    const from = crossings[index];
    const to = crossings[index + 1];
    let peak = 0;
    let peakValue = 0;
    for (let sample = 0; sample < t.length; sample += 1) {
      if (t[sample] <= from || t[sample] >= to) continue;
      if (Math.abs(smoothed[sample]) > peak) {
        peak = Math.abs(smoothed[sample]);
        peakValue = smoothed[sample];
      }
    }
    if (peak > 0) {
      peaks.push({ value: peakValue, magnitude: peak });
    }
  }
  if (peaks.length < 2) {
    return null;
  }
  const positive = peaks.filter((peak) => peak.value > 0);
  const negative = peaks.filter((peak) => peak.value < 0);
  if (positive.length === 0 || negative.length === 0) {
    return null;
  }
  const peakSizes = peaks.map((peak) => peak.magnitude);
  const maxPeak = Math.max(...peakSizes);
  const minPeak = Math.min(...peakSizes);
  if (minPeak < maxPeak * PRIMITIVE_DEFAULTS.wavePeakSpreadRatio) return null;
  return { crossings: crossings.length, minPeak, maxPeak };
}

function waveProfile(t, values, baseline) {
  const residual = smoothSeries(values.map((value, index) =>
    value - baseline.offset - baseline.slope * t[index]
  ), 3);
  const sorted = residual.slice().sort((a, b) => a - b);
  const range = sorted[Math.floor(sorted.length * 0.95)] - sorted[Math.floor(sorted.length * 0.05)];
  if (range < 3) return null;
  const threshold = Math.max(1.5, range * 0.17);
  const extrema = [];
  let direction = 0;
  let low = 0;
  let high = 0;
  for (let index = 1; index < residual.length; index += 1) {
    if (direction === 0) {
      if (residual[index] < residual[low]) low = index;
      if (residual[index] > residual[high]) high = index;
      if (residual[high] - residual[low] >= threshold) {
        direction = high > low ? 1 : -1;
      }
    } else if (direction > 0) {
      if (residual[index] >= residual[high]) high = index;
      else if (residual[high] - residual[index] >= threshold) {
        extrema.push({ index: high, t: t[high], value: residual[high], sign: 1 });
        direction = -1;
        low = index;
      }
    } else {
      if (residual[index] <= residual[low]) low = index;
      else if (residual[index] - residual[low] >= threshold) {
        extrema.push({ index: low, t: t[low], value: residual[low], sign: -1 });
        direction = 1;
        high = index;
      }
    }
  }
  const lastExtreme = direction > 0 ? high : low;
  const hasTerminalExtreme = extrema.length > 0 && lastExtreme > extrema[extrema.length - 1].index &&
    Math.abs(residual[lastExtreme] - extrema[extrema.length - 1].value) >= threshold;
  if (hasTerminalExtreme) {
    extrema.push({ index: lastExtreme, t: t[lastExtreme], value: residual[lastExtreme], sign: direction });
  }
  const confirmed = hasTerminalExtreme ? extrema.slice(0, -1) : extrema;
  return { residual, extrema, confirmed, baseline };
}

// A handwritten m/w can be an excellent two-period sine fit. Look for two
// compact arches with three reversals and full-height outer legs, in the
// stroke's own coordinate system. A sine starting on the midline only has
// half-height outer legs. Allow a short entry stroke or exit hook.
function doubleArch(profile, span) {
  const { confirmed, residual } = profile;
  if (confirmed.length < 3 || confirmed.length > 5) return false;
  const turns = [{t:0,value:residual[0]}, ...confirmed, {t:1,value:residual.at(-1)}];
  for (let i = 0; i + 4 < turns.length; i++) {
    const [start, a, b, c, end] = turns.slice(i, i + 5);
    // Entry and exit hooks together may use half a leg (1/8 of the
    // stroke). A regular 2.5-period wave has a fifth leg, not a hook.
    if (end.t - start.t < 7 / 8) continue;
    const height = Math.max(Math.abs(a.value - b.value), Math.abs(c.value - b.value));
    if (height < span / 4.5) continue;
    if ((a.value - start.value) * a.sign >= height * .6 &&
        (c.value - end.value) * c.sign >= height * .6) return true;
  }
  return false;
}

function fitWaveBends(t, span, profile) {
  const { residual, extrema, confirmed, baseline } = profile;
  if (confirmed.length < 4) return null;
  const gaps = [];
  const swings = [];
  for (let index = 1; index < confirmed.length; index += 1) {
    gaps.push(confirmed[index].t - confirmed[index - 1].t);
    swings.push(Math.abs(confirmed[index].value - confirmed[index - 1].value));
  }
  // An endpoint can finish partway through the last bend. Keep it for
  // smoothing, but do not treat that partial interval as a full half-cycle.
  const meanGap = gaps.reduce((sum, value) => sum + value, 0) / gaps.length;
  // Compare whole periods so steep rises and shallow falls are still valid.
  const periods = gaps.slice(1).map((gap, index) => gap + gaps[index]);
  const meanPeriod = periods.reduce((sum, value) => sum + value, 0) / periods.length;
  const deviation = Math.sqrt(periods.reduce((sum, value) => sum + (value - meanPeriod) ** 2, 0) / periods.length) / meanPeriod;
  const medianSwing = swings.slice().sort((a, b) => a - b)[Math.floor(swings.length / 2)];
  if (gaps.some((gap) => gap <= 0) || deviation > 0.6 ||
    Math.max(...periods) > meanPeriod * 2.6 || Math.min(...periods) * span < 6 ||
    Math.min(...swings) < medianSwing * 0.22 || Math.max(...swings) > medianSwing * 4.5) return null;
  const period = 2 * meanGap;
  if (period * span < 7 || confirmed[0].t > period * 2.5 ||
    1 - confirmed[confirmed.length - 1].t > period * 2.5 ||
    confirmed[confirmed.length - 1].t - confirmed[0].t < 0.5) return null;
  // Fit each bend separately: hand-drawn waves can have unequal half-cycles
  // and a decaying amplitude without matching a single global sinusoid.
  let error = 0;
  let count = 0;
  let straightBends = 0;
  for (let side = 1; side < confirmed.length; side += 1) {
    const a = confirmed[side - 1];
    const b = confirmed[side];
    for (let index = a.index; index <= b.index; index += 1) {
      const fraction = (t[index] - a.t) / (b.t - a.t);
      const predicted = (a.value + b.value) / 2 + (a.value - b.value) / 2 * Math.cos(Math.PI * fraction);
      error += ((residual[index] - predicted) / Math.abs(b.value - a.value)) ** 2;
      count += 1;
    }
    const trim = Math.max(1, Math.floor((b.index - a.index) * 0.1));
    const start = a.index + trim;
    const end = b.index - trim + 1;
    if (end - start >= 5) {
      const straight = linearResidualSse(t.slice(start, end), residual.slice(start, end));
      if (Math.sqrt(straight.sse / (end - start)) / Math.abs(b.value - a.value) < 0.015) straightBends += 1;
    }
  }
  const fitError = Math.sqrt(error / count);
  if (fitError > 0.24) return null;
  const amplitude = medianSwing / 2;
  return { extrema, confirmed, amplitude, period, baseline, residual, fitError,
    straightBendRatio: straightBends / gaps.length,
    peakSpread: Math.min(...swings) / Math.max(...swings) };
}

function regularizeWaveBends(bends) {
  const strength = PRIMITIVE_DEFAULTS.waveRegularization;
  const first = bends.confirmed[0];
  const last = bends.confirmed[bends.confirmed.length - 1];
  const spacing = (last.t - first.t) / (bends.confirmed.length - 1);
  // Pull peaks toward an even rhythm, while retaining their order and the
  // extent of the oscillating section. Partial end bends stay in place.
  const envelopes = new Map([-1, 1].map((sign) => {
    const peaks = bends.confirmed.filter((point) => point.sign === sign);
    return [sign, linearResidualSse(peaks.map((point) => point.t), peaks.map((point) => point.value))];
  }));
  const extrema = bends.extrema.map((point, index) => {
    if (index >= bends.confirmed.length) return { ...point };
    const t = point.t + strength * (first.t + index * spacing - point.t);
    // Separate crest/trough trends tame individual bumps without removing
    // a gradual taper or drift along the whole hand-drawn wave.
    const envelope = envelopes.get(point.sign);
    const target = envelope.offset + envelope.slope * t;
    return { ...point, t, value: point.value + strength * (target - point.value) };
  });
  const swings = extrema.slice(1, bends.confirmed.length).map((point, index) =>
    Math.abs(point.value - extrema[index].value)
  );
  const amplitude = swings.slice().sort((a, b) => a - b)[Math.floor(swings.length / 2)] / 2;
  return { extrema, amplitude, peakSpread: Math.min(...swings) / Math.max(...swings) };
}

function detectWave(stroke, options = {}) {
  if (!primitiveEnabled("wave",options)) return null;
  const tolerance = presetFactor(options.wavePreset);
  if (!stroke || !Array.isArray(stroke.points) || stroke.points.length < 8) {
    return null;
  }
  if(hasPenLift(stroke.points))return null;
  stroke=analysisStroke(stroke);
  const cellSize = Number.isFinite(options.cellSize) ? options.cellSize : 32;
  const length = strokeLength(stroke);
  if (length <= cellSize * PRIMITIVE_DEFAULTS.waveMinLengthCells) {
    return null;
  }
  const samples = resamplePath(stroke.points, PRIMITIVE_DEFAULTS.waveSamplePoints);
  if (samples.length < 16) {
    return null;
  }
  let meanX = 0;
  let meanY = 0;
  for (const point of samples) {
    meanX += point.x;
    meanY += point.y;
  }
  meanX /= samples.length;
  meanY /= samples.length;
  let covarianceXX = 0;
  let covarianceXY = 0;
  let covarianceYY = 0;
  for (const point of samples) {
    const dx = point.x - meanX;
    const dy = point.y - meanY;
    covarianceXX += dx * dx;
    covarianceXY += dx * dy;
    covarianceYY += dy * dy;
  }
  if (covarianceXX + covarianceYY <= 0) {
    return null;
  }
  let axisAngle = 0.5 * Math.atan2(2 * covarianceXY, covarianceXX - covarianceYY);
  let axisX = Math.cos(axisAngle);
  let axisY = Math.sin(axisAngle);
  let normalX = -axisY;
  let normalY = axisX;
  let along = [];
  let across = [];
  let minAlong = Infinity;
  let maxAlong = -Infinity;
  for (const point of samples) {
    const dx = point.x - meanX;
    const dy = point.y - meanY;
    const u = dx * axisX + dy * axisY;
    along.push(u);
    across.push(dx * normalX + dy * normalY);
    minAlong = Math.min(minAlong, u);
    maxAlong = Math.max(maxAlong, u);
  }
  // Keep the baseline pointing the way the stroke was drawn; otherwise the
  // crossing analysis sees a time-reversed signal through most of a turn.
  if (along[along.length - 1] < along[0]) {
    axisX = -axisX;
    axisY = -axisY;
    normalX = -normalX;
    normalY = -normalY;
    axisAngle = Math.atan2(axisY, axisX);
    for (let index = 0; index < along.length; index += 1) {
      along[index] = -along[index];
      across[index] = -across[index];
    }
    const previousMin = minAlong;
    minAlong = -maxAlong;
    maxAlong = -previousMin;
  }
  const span = maxAlong - minAlong;
  if (!(span > 0) || length / span < PRIMITIVE_DEFAULTS.waveMinPathRatio) {
    return null;
  }
  let backward = 0;
  for (let index = 1; index < along.length; index += 1) {
    if (along[index] < along[index - 1]) {
      backward += along[index - 1] - along[index];
    }
  }
  if (backward > span * PRIMITIVE_DEFAULTS.waveMaxBacktrackRatio * tolerance) {
    return null;
  }
  const minAmplitude = Math.max(
    cellSize * PRIMITIVE_DEFAULTS.waveMinAmplitudeCells,
    span * PRIMITIVE_DEFAULTS.waveMinAmplitudeRatio
  );
  const maxAmplitude = span * PRIMITIVE_DEFAULTS.waveMaxAmplitudeRatio;
  if (maxAmplitude < minAmplitude) {
    return null;
  }
  const normalized = along.map((value) => (value - minAlong) / span);
  const linear = linearResidualSse(normalized, across);
  if (linear.sse / normalized.length < minAmplitude * minAmplitude * 0.2) {
    return null;
  }
  const maxCycles = Math.min(
    PRIMITIVE_DEFAULTS.waveMaxCycles,
    span / (cellSize * PRIMITIVE_DEFAULTS.waveMinWavelengthCells)
  );
  if (maxCycles < PRIMITIVE_DEFAULTS.waveMinCycles) {
    return null;
  }
  const profile = waveProfile(normalized, across, linear);
  if (profile && doubleArch(profile, span)) return null;
  const bends = profile && fitWaveBends(normalized, span, profile);
  // A triangle wave also fits a sine very well, but its half-cycles are
  // straight sides joined by sharp corners rather than rounded bends.
  if (bends && bends.straightBendRatio > 0.75) return null;
  // Crossings and peaks depend on the original residual, not the frequency.
  // If no harmonic can pass, still allow the independent tapered-bend fit.
  const oscillation = waveOscillationStats(normalized, across.map(
    (value, index) => value - (linear.offset + linear.slope * normalized[index])
  ));
  if (!oscillation && !bends) return null;
  const totalLength = length;
  const first = samples[0];
  const last = samples[samples.length - 1];
  const firstAlong = (first.x - meanX) * axisX + (first.y - meanY) * axisY;
  const lastAlong = (last.x - meanX) * axisX + (last.y - meanY) * axisY;
  const reversed = lastAlong < firstAlong;
  const evaluate = (cycles, fit) => {
    if (fit.amplitude < minAmplitude || fit.amplitude > maxAmplitude) {
      return null;
    }
    const explained = 1 - fit.sse / linear.sse;
    if (explained < 1 - (1 - PRIMITIVE_DEFAULTS.waveMinSineFit) * tolerance) {
      return null;
    }
    const residual = Math.sqrt(fit.sse / normalized.length);
    if (residual / fit.amplitude > PRIMITIVE_DEFAULTS.waveMaxResidualRatio * tolerance) {
      return null;
    }
    const expected = cycles * 2;
    if (oscillation.crossings < Math.floor(expected) - 1 || oscillation.crossings > Math.ceil(expected) + 2 ||
        oscillation.minPeak < fit.amplitude * 0.35 || oscillation.maxPeak > fit.amplitude * 1.75) return null;
    return { fit, explained, residual };
  };
  const candidates = [];
  const sine = new Float64Array(normalized.length), cosine = new Float64Array(normalized.length);
  const step = 0.1;
  for (let cycles = PRIMITIVE_DEFAULTS.waveMinCycles; oscillation && cycles <= maxCycles; cycles += step) {
    const fit = fitHarmonic(normalized, across, Math.PI * 2 * cycles, sine, cosine);
    if (fit) {
      candidates.push({ cycles, fit });
    }
  }
  candidates.sort((a, b) => a.fit.sse - b.fit.sse);
  const tried = new Set();
  for (const candidate of candidates) {
    const key = candidate.cycles.toFixed(2);
    if (tried.has(key)) continue;
    tried.add(key);
    if (tried.size > 6) break;
    const result = evaluate(candidate.cycles, candidate.fit);
    if (!result) continue;
    const { fit, explained, residual } = result;
    const omega = Math.PI * 2 * candidate.cycles;
    const firstPoint = samples[0];
    const lastPoint = samples[samples.length - 1];
    const startT = Number.isFinite(firstPoint.t) ? firstPoint.t : 0;
    const endT = Number.isFinite(lastPoint.t) ? lastPoint.t : samples.length - 1;
    const pointCount = Math.max(
      48,
      Math.min(400, Math.ceil(candidate.cycles * PRIMITIVE_DEFAULTS.waveSmoothPointsPerCycle))
    );
    const points = [];
    for (let index = 0; index <= pointCount; index += 1) {
      const fraction = index / pointCount;
      const position = reversed ? 1 - fraction : fraction;
      const u = minAlong + position * span;
      const value =
        fit.coefficients[0] +
        fit.coefficients[1] * (position - 0.5) +
        fit.coefficients[2] * Math.sin(omega * position) +
        fit.coefficients[3] * Math.cos(omega * position);
      points.push({
        x: meanX + axisX * u + normalX * value,
        y: meanY + axisY * u + normalY * value,
        pressure: 0.5,
        t: startT + (endT - startT) * fraction
      });
    }
    const angle = normalizeLineAngle((axisAngle * 180) / Math.PI);
    const wave = {
      angle,
      amplitude: fit.amplitude,
      wavelength: span / candidate.cycles,
      cycles: candidate.cycles,
      phase: Math.atan2(fit.coefficients[3], fit.coefficients[2]),
      baseline: { cx: meanX, cy: meanY, dx: axisX, dy: axisY },
      score: explained,
      residual,
      peakSpread: oscillation.minPeak / oscillation.maxPeak
    };
    const sensitivity = speedSensitivity(stroke, options);
    return {
      kind: "wave",
      points,
      bbox: computeBBox(points),
      angle,
      wave,
      amplitude: fit.amplitude,
      wavelength: wave.wavelength,
      cycles: wave.cycles,
      length: totalLength,
      span,
      closed: false,
      smoothed: true,
      speed: sensitivity.speed,
      speedFactor: sensitivity.factor
    };
  }
  if (!bends) return null;
  const bendCycles = 1 / bends.period;
  // Local bends remain visible when a wave tapers below the amplitude needed
  // for a single global sine fit. Retain the overall energy check above.
  const minBendAmplitude = Math.max(1.5, cellSize * 0.12, span * 0.005);
  if (bendCycles < PRIMITIVE_DEFAULTS.waveMinCycles || bendCycles > PRIMITIVE_DEFAULTS.waveMaxCycles ||
    bends.period * span < Math.max(7, cellSize * 0.5) ||
    bends.amplitude < minBendAmplitude || bends.amplitude > maxAmplitude) return null;
  const regularized = regularizeWaveBends(bends);
  const points = [];
  const firstTime = Number.isFinite(samples[0].t) ? samples[0].t : 0;
  const lastTime = Number.isFinite(samples[samples.length - 1].t) ? samples[samples.length - 1].t : samples.length - 1;
  const anchors = [
    { t: normalized[0], value: bends.residual[0], sign: 0 },
    ...regularized.extrema,
    { t: normalized[normalized.length - 1], value: bends.residual[bends.residual.length - 1], sign: 0 }
  ];
  for (let side = 1; side < anchors.length; side += 1) {
    const a = anchors[side - 1];
    const b = anchors[side];
    if (b.t <= a.t) continue;
    const steps = Math.max(4, Math.ceil((b.t - a.t) / bends.period * PRIMITIVE_DEFAULTS.waveSmoothPointsPerCycle));
    for (let step = side === 1 ? 0 : 1; step <= steps; step += 1) {
      const fraction = step / steps;
      const position = a.t + (b.t - a.t) * fraction;
      const blend = a.sign && b.sign ? (1 - Math.cos(Math.PI * fraction)) / 2
        : a.sign ? 1 - Math.cos(Math.PI * fraction / 2)
        : Math.sin(Math.PI * fraction / 2);
      const value = a.value + (b.value - a.value) * blend + bends.baseline.offset + bends.baseline.slope * position;
      const u = minAlong + position * span;
      points.push({
        x: meanX + axisX * u + normalX * value,
        y: meanY + axisY * u + normalY * value,
        pressure: 0.5,
        t: firstTime + (lastTime - firstTime) * position
      });
    }
  }
  const angle = normalizeLineAngle(axisAngle * 180 / Math.PI);
  const wave = {
    angle, amplitude: regularized.amplitude, wavelength: bends.period * span,
    cycles: bendCycles, phase: 0,
    baseline: { cx: meanX, cy: meanY, dx: axisX, dy: axisY },
    score: 1 - bends.fitError * bends.fitError,
    residual: bends.fitError * bends.amplitude,
    peakSpread: regularized.peakSpread
  };
  const sensitivity = speedSensitivity(stroke, options);
  return {
    kind: "wave", points, bbox: computeBBox(points), angle, wave,
    amplitude: wave.amplitude, wavelength: wave.wavelength, cycles: wave.cycles,
    length, span, closed: false, smoothed: true,
    speed: sensitivity.speed, speedFactor: sensitivity.factor
  };
}

function pointSegmentDistanceSq(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (dx === 0 && dy === 0) {
    return (point.x - start.x) ** 2 + (point.y - start.y) ** 2;
  }
  let t =
    ((point.x - start.x) * dx + (point.y - start.y) * dy) /
    (dx * dx + dy * dy);
  t = Math.max(0, Math.min(1, t));
  const x = start.x + t * dx;
  const y = start.y + t * dy;
  return (point.x - x) ** 2 + (point.y - y) ** 2;
}

function simplifyPoints(points, epsilon) {
  if (!Array.isArray(points) || points.length <= 2) {
    return points ? points.slice() : [];
  }
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  const epsilonSq = epsilon * epsilon;
  while (stack.length > 0) {
    const [start, end] = stack.pop();
    let bestDistance = -1;
    let bestIndex = -1;
    for (let index = start + 1; index < end; index += 1) {
      const distance = pointSegmentDistanceSq(points[index], points[start], points[end]);
      if (distance > bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    }
    if (bestDistance > epsilonSq && bestIndex > 0) {
      keep[bestIndex] = 1;
      stack.push([start, bestIndex]);
      stack.push([bestIndex, end]);
    }
  }
  return points.filter((_, index) => keep[index] === 1);
}

function axisDeviation(a, b) {
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const quarter = Math.PI / 2;
  const wrapped = ((angle % quarter) + quarter) % quarter;
  return Math.min(wrapped, quarter - wrapped);
}

function cornerDeviation(a, b, c) {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const bcx = c.x - b.x;
  const bcy = c.y - b.y;
  const lengthA = Math.hypot(abx, aby);
  const lengthB = Math.hypot(bcx, bcy);
  if (lengthA <= 0 || lengthB <= 0) {
    return Math.PI;
  }
  const cosine = Math.max(
    -1,
    Math.min(1, (abx * bcx + aby * bcy) / (lengthA * lengthB))
  );
  return Math.abs(Math.acos(cosine) - Math.PI / 2);
}

function removeCollinear(points, tolerance) {
  const result = points.slice();
  const toleranceSq = tolerance * tolerance;
  let changed = true;
  while (changed && result.length > 3) {
    changed = false;
    for (let index = 1; index < result.length - 1; index += 1) {
      if (
        pointSegmentDistanceSq(
          result[index],
          result[index - 1],
          result[index + 1]
        ) <= toleranceSq
      ) {
        result.splice(index, 1);
        changed = true;
        break;
      }
    }
  }
  return result;
}

function snapVertices(vertices, bbox) {
  const midX = (bbox.minX + bbox.maxX) / 2;
  const midY = (bbox.minY + bbox.maxY) / 2;
  const snapped = [];
  for (const vertex of vertices) {
    const x = vertex.x <= midX ? bbox.minX : bbox.maxX;
    const y = vertex.y <= midY ? bbox.minY : bbox.maxY;
    const previous = snapped[snapped.length - 1];
    if (!previous || Math.hypot(previous.x - x, previous.y - y) > 0.5) {
      snapped.push({ ...vertex, x, y });
    }
  }
  return snapped;
}

// Sampling by travelled distance makes shape checks independent of pen speed
// and of how many pointer events happened to arrive at a corner.
function resamplePath(points, count = 128) {
  const distances = takePathDistances(points) || [0];
  for (let index = distances.length; index < points.length; index += 1) {
    distances.push(distances[index - 1] + Math.hypot(
      points[index].x - points[index - 1].x,
      points[index].y - points[index - 1].y
    ));
  }
  const total = distances[distances.length - 1];
  if (!total) {
    return points.slice(0, 1);
  }
  const sampled = [];
  let segment = 1;
  for (let index = 0; index < count; index += 1) {
    const distance = total * index / (count - 1);
    while (segment < points.length - 1 && distances[segment] < distance) {
      segment += 1;
    }
    const start = points[segment - 1];
    const end = points[segment];
    const length = distances[segment] - distances[segment - 1];
    const fraction = length > 0 ? (distance - distances[segment - 1]) / length : 0;
    sampled.push({
      ...start,
      x: start.x + (end.x - start.x) * fraction,
      y: start.y + (end.y - start.y) * fraction
    });
  }
  return sampled;
}

function contourFitsSegments(points, segments, size) {
  const distances = resamplePath(points).map((point) => Math.sqrt(Math.min(
    ...segments.map(([a, b]) => pointSegmentDistanceSq(point, a, b))
  ))).sort((a, b) => a - b);
  const mean = distances.reduce((sum, distance) => sum + distance, 0) / distances.length;
  return mean <= Math.max(0.5, size * 0.025) &&
    distances[Math.floor(distances.length * 0.9)] <= Math.max(1, size * 0.06);
}

function rectangleVertices(points, bbox) {
  const size = Math.min(bbox.maxX - bbox.minX, bbox.maxY - bbox.minY);
  if (size <= 0) return null;
  const tolerance = Math.max(1, size * 0.04);
  const vertices = simplifyPoints(points, tolerance);
  if (Math.hypot(vertices[0].x - vertices[vertices.length - 1].x,
    vertices[0].y - vertices[vertices.length - 1].y) <= size * 0.2) {
    vertices.pop();
  }
  // Include the seam in collinearity removal: the pen can start halfway along
  // a side, so the first point need not be a corner.
  let changed = true;
  while (changed && vertices.length > 4) {
    changed = false;
    for (let index = 0; index < vertices.length; index += 1) {
      if (pointSegmentDistanceSq(vertices[index],
        vertices[(index + vertices.length - 1) % vertices.length],
        vertices[(index + 1) % vertices.length]) <= tolerance * tolerance) {
        vertices.splice(index, 1);
        changed = true;
        break;
      }
    }
  }
  if (vertices.length !== 4) return null;
  const angleTolerance = PRIMITIVE_DEFAULTS.shapeAngleToleranceDeg * Math.PI / 180;
  const segments = vertices.map((vertex, index) => [vertex, vertices[(index + 1) % 4]]);
  if (vertices.some((vertex, index) => cornerDeviation(
    vertices[(index + 3) % 4], vertex, vertices[(index + 1) % 4]
  ) > angleTolerance) || !contourFitsSegments(points, segments, size)) {
    return null;
  }
  const perimeter = segments.reduce((sum, [a, b]) => sum + Math.hypot(b.x - a.x, b.y - a.y), 0);
  const length = strokeLength({ points });
  if (length < perimeter * 0.85 || length > perimeter * 1.25) {
    return null;
  }
  return vertices;
}

function intervalCoverage(intervals, length) {
  intervals.sort((a, b) => a[0] - b[0]);
  let covered = 0;
  let end = 0;
  for (const [from, to] of intervals) {
    covered += Math.max(0, to - Math.max(end, from));
    end = Math.max(end, to);
  }
  return covered / length;
}

// A capital D has one straight wall and a bowl. Reducing the outline to four
// vertices loses the curvature, especially at the relaxed checkbox tolerance.
// Compare horizontal spans on the actual segments, independent of pen speed,
// drawing direction, and where the pen crossed the seam.
function hasLetterBowl(points, box) {
  const w=box.maxX-box.minX,h=box.maxY-box.minY;
  if(w<=0 || h<=0 || w>1.4*h || w<.32*h || points.length<5)return false;
  const first=points[0],last=points.at(-1);
  if(Math.hypot(first.x-last.x,first.y-last.y)>.32*h)return false;
  const spans=[];
  for(const t of [.07,.28,.5,.72,.93]){
    const y=box.minY+h*t;
    let left=Infinity,right=-Infinity,prev=last;
    for(const p of points){
      if((prev.y<y)!==(p.y<y)){
        const x=prev.x+(p.x-prev.x)*(y-prev.y)/(p.y-prev.y);
        left=Math.min(left,x);right=Math.max(right,x);
      }
      prev=p;
    }
    if(right<=left)return false;
    spans.push({left,width:right-left});
  }
  const [top,upper,middle,lower,bottom]=spans;
  if(Math.abs(top.left-bottom.left)>.32*w || middle.width<.72*w)return false;
  return spans.every(({left},i)=>Math.abs(left-top.left-(bottom.left-top.left)*i/4)<.09*w) &&
    upper.width-top.width>.075*w && lower.width-bottom.width>.075*w &&
    middle.width-(top.width+bottom.width)/2>.15*w;
}

// Match the ink to four sides, allowing a small gap or overdraw at the seam.
// Closure distance alone cannot distinguish an unfinished box from an oval.
function fitRectangleSides(points, tolerance = 1, { minSideCoverage = .65, minCoverage = .87, minLengthRatio = .85,
  axisTolerance = Math.PI * .21 * tolerance } = {}) {
  const bbox = computeBBox(points);
  const size = Math.min(bbox.maxX - bbox.minX, bbox.maxY - bbox.minY);
  if (size <= 0 || hasLetterBowl(points,bbox)) return null;
  const vertices = simplifyPoints(points, Math.max(1, size * 0.035));
  // Reduce tiny bends and the pen-down/pen-up seam before measuring the four
  // actual sides. The sides need not lie on the extrema of the bounding box.
  while (vertices.length > 4) {
    let bestIndex = 0;
    let bestDistance = Infinity;
    for (let index = 0; index < vertices.length; index += 1) {
      const distance = pointSegmentDistanceSq(vertices[index],
        vertices[(index + vertices.length - 1) % vertices.length],
        vertices[(index + 1) % vertices.length]);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    }
    vertices.splice(bestIndex, 1);
  }
  if (vertices.length !== 4) return null;
  const segments = vertices.map((point, index) => [point, vertices[(index + 1) % 4]]);
  const lengths = segments.map(([a, b]) => Math.hypot(b.x - a.x, b.y - a.y));
  if (lengths.some((length) => length < size * 0.45)) return null;
  let sign = 0;
  for (let index = 0; index < 4; index += 1) {
    const [a, b] = segments[index];
    const c = vertices[(index + 2) % 4];
    if (cornerDeviation(a, b, c) > Math.PI / 5 * tolerance || axisDeviation(a, b) > axisTolerance) return null;
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (sign && Math.sign(cross) !== sign) return null;
    sign = Math.sign(cross);
  }
  const perimeter = lengths.reduce((sum, length) => sum + length, 0);
  const length = strokeLength({ points });
  if (length < perimeter * minLengthRatio || length > perimeter * 1.45) return null;
  const samples = resamplePath(points, 160);
  const intervals = [[], [], [], []];
  const distances = [];
  for (let index = 0; index < samples.length; index += 1) {
    const point = samples[index];
    const errors = segments.map(([a, b]) => pointSegmentDistanceSq(point, a, b));
    const side = errors.indexOf(Math.min(...errors));
    distances.push(Math.sqrt(errors[side]) / lengths[side]);
    if (index === 0) continue;
    const [a, b] = segments[side];
    const project = (p) => Math.max(0, Math.min(lengths[side],
      ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / lengths[side]));
    const from = project(samples[index - 1]);
    const to = project(point);
    intervals[side].push([Math.min(from, to), Math.max(from, to)]);
  }
  const coverage = intervals.map((side, index) => intervalCoverage(side, lengths[index]));
  if (coverage.some((value) => value < minSideCoverage) ||
    coverage.reduce((sum, value, index) => sum + value * lengths[index], 0) / perimeter < minCoverage) return null;
  distances.sort((a, b) => a - b);
  const mean = distances.reduce((sum, value) => sum + value, 0) / distances.length;
  if (mean > (0.04 + 0.5 / size) * tolerance || distances[Math.floor(distances.length * 0.85)] > (0.09 + 1 / size) * tolerance) return null;
  return { vertices, score: mean };
}

// A rounded turn, pen-up hook or slight bow can introduce several extra RDP
// vertices. Test the two arms independently, relative to their own lengths.
function fitOpenCorner(points, cellSize, tolerance) {
  const samples = resamplePath(points, 65);
  const first = samples[0], last = samples.at(-1);
  let split = 0, depth = 0;
  for (let i = 1; i < samples.length - 1; i++) {
    const d = pointSegmentDistanceSq(samples[i], first, last);
    if (d > depth) { depth = d; split = i; }
  }
  const turn = samples[split];
  if (!split || axisDeviation(first, turn) > .39 * tolerance || axisDeviation(turn, last) > .39 * tolerance ||
      cornerDeviation(first, turn, last) > .56 * tolerance) return null;
  for (const [start, end] of [[0, split], [split, samples.length - 1]]) {
    const a = samples[start], b = samples[end];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < Math.max(36, 1.5 * cellSize)) return null;
    let error = 0, travel = 0;
    for (let i = start + 1; i <= end; i++) {
      const p = samples[i], prev = samples[i - 1];
      travel += Math.hypot(p.x - prev.x, p.y - prev.y);
      error += pointSegmentDistanceSq(p, a, b);
    }
    if (travel > length * 1.18 || Math.sqrt(error / (end - start)) > length * .072 * tolerance) return null;
  }
  const vertical = Math.abs(first.y - turn.y) > Math.abs(first.x - turn.x);
  const corner = vertical ? { ...turn, x:first.x, y:last.y } : { ...turn, x:last.x, y:first.y };
  return [points[0], corner, points.at(-1)];
}

function detectShape(stroke, options = {}) {
  if (options.automaticFormatting === false || options.recognizeAngles === false && options.recognizeRectangles === false) return null;
  if (!stroke || !Array.isArray(stroke.points) || stroke.points.length < 3) {
    return null;
  }
  if(hasPenLift(stroke.points))return null;
  stroke=analysisStroke(stroke);
  const cellSize = Number.isFinite(options.cellSize) ? options.cellSize : 32;
  const sensitivity = speedSensitivity(stroke, options);
  const rawBBox = computeBBox(stroke.points);
  const size = Math.min(rawBBox.maxX - rawBBox.minX, rawBBox.maxY - rawBBox.minY);
  if (size < cellSize * PRIMITIVE_DEFAULTS.shapeMinSideCells) {
    return null;
  }
  const rectangle = fitRectangleSides(stroke.points,presetFactor(options.rectanglePreset));
  if (rectangle && primitiveEnabled("rectangle",options)) {
    const snapped = snapVertices(rectangle.vertices, computeBBox(rectangle.vertices));
    const points = snapped.concat([{ ...snapped[0] }]);
    return {
      kind: "rectangle", points, bbox: computeBBox(points), vertices: snapped, closed: true,
      speed: sensitivity.speed, speedFactor: sensitivity.factor
    };
  }
  const rawFirst = stroke.points[0];
  const rawLast = stroke.points[stroke.points.length - 1];
  const closureTolerance = Math.min(
    cellSize * PRIMITIVE_DEFAULTS.shapeClosureCells * sensitivity.factor * presetFactor(options.rectanglePreset),
    size * 0.2
  );
  const closed = Math.hypot(rawLast.x - rawFirst.x, rawLast.y - rawFirst.y) <= closureTolerance;
  if (closed) {
    if (!primitiveEnabled("rectangle",options)) return null;
    if (hasLetterBowl(stroke.points,rawBBox)) return null;
    const vertices = rectangleVertices(stroke.points, rawBBox);
    const axisTolerance = PRIMITIVE_DEFAULTS.shapeAngleToleranceDeg * presetFactor(options.rectanglePreset) * Math.PI / 180;
    if (!vertices || vertices.some((vertex, index) =>
      axisDeviation(vertex, vertices[(index + 1) % 4]) > axisTolerance
    )) {
      return null;
    }
    const snapped = snapVertices(vertices, rawBBox);
    if (snapped.length !== 4) return null;
    const points = snapped.concat([{ ...snapped[0] }]);
    return {
      kind: "rectangle", points, bbox: rawBBox, vertices: snapped, closed: true,
      speed: sensitivity.speed, speedFactor: sensitivity.factor
    };
  }
  if (!primitiveEnabled("angle",options)) return null;
  if (size >= 36 && stroke.points.length > 4 && !stroke.primitiveSources) {
    const points = fitOpenCorner(stroke.points, cellSize, presetFactor(options.cornerPreset));
    if (points) return { kind:"angle", points, vertices:points, bbox:computeBBox(points), closed:false,
      speed:sensitivity.speed, speedFactor:sensitivity.factor };
  }
  const epsilon = Math.max(
    2,
    Math.min(cellSize * PRIMITIVE_DEFAULTS.shapeRdpCells * sensitivity.factor, size * 0.06)
  );
  let vertices = simplifyPoints(stroke.points, epsilon);
  if (vertices.length < 3) {
    return null;
  }

  if (vertices.length > 4) {
    vertices = removeCollinear(vertices, epsilon * 1.5);
  }
  if (vertices.length < 3 || vertices.length > 4) {
    return null;
  }
  const axisTolerance =
    ((PRIMITIVE_DEFAULTS.shapeAngleToleranceDeg * presetFactor(options.cornerPreset) +
      Math.max(0, sensitivity.factor - 1) * 12) *
      Math.PI) /
    180;
  const cornerTolerance = axisTolerance;
  const segments = [];
  for (let index = 1; index < vertices.length; index += 1) {
    segments.push([vertices[index - 1], vertices[index]]);
  }
  for (const [a, b] of segments) {
    if (axisDeviation(a, b) > axisTolerance) {
      return null;
    }
  }
  if (!contourFitsSegments(stroke.points, segments, size)) {
    return null;
  }
  for (let index = 1; index < vertices.length - 1; index += 1) {
    if (cornerDeviation(vertices[index - 1], vertices[index], vertices[index + 1]) > cornerTolerance) {
      return null;
    }
  }
  const bbox = computeBBox(vertices);
  const minSide = cellSize * PRIMITIVE_DEFAULTS.shapeMinSideCells;
  if (bbox.maxX - bbox.minX < minSide || bbox.maxY - bbox.minY < minSide) {
    return null;
  }
  const snapped = snapVertices(vertices, bbox);
  if (snapped.length !== vertices.length) {
    return null;
  }
  const kind = snapped.length === 3 ? "angle" : "open-rectangle";
  const points = snapped;
  return {
    kind,
    points,
    bbox: computeBBox(points),
    vertices: snapped,
    closed: false,
    speed: sensitivity.speed,
    speedFactor: sensitivity.factor,
    rdpEpsilon: epsilon
  };
}

function fitEllipse(points) {
  const bbox = computeBBox(points);
  const originX = (bbox.minX + bbox.maxX) / 2;
  const originY = (bbox.minY + bbox.maxY) / 2;
  const scale = Math.max(bbox.maxX - bbox.minX, bbox.maxY - bbox.minY) / 2;
  if (scale <= 0) {
    return null;
  }
  // Least-squares conic fit, in local coordinates to avoid loss of precision
  // far down a large canvas. Unlike covariance radii, this also fits elongated
  // ellipses and loops sampled non-uniformly around their perimeter.
  const matrix = Array.from({ length: 5 }, () => Array(6).fill(0));
  for (const point of points) {
    const x = (point.x - originX) / scale;
    const y = (point.y - originY) / scale;
    const row = [x * x, x * y, y * y, x, y];
    for (let a = 0; a < 5; a += 1) {
      for (let b = 0; b < 5; b += 1) {
        matrix[a][b] += row[a] * row[b];
      }
      matrix[a][5] += row[a];
    }
  }
  for (let column = 0; column < 5; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < 5; row += 1) {
      if (Math.abs(matrix[row][column]) > Math.abs(matrix[pivot][column])) {
        pivot = row;
      }
    }
    if (Math.abs(matrix[pivot][column]) < 1e-9) {
      return null;
    }
    [matrix[column], matrix[pivot]] = [matrix[pivot], matrix[column]];
    const divisor = matrix[column][column];
    for (let index = column; index <= 5; index += 1) {
      matrix[column][index] /= divisor;
    }
    for (let row = 0; row < 5; row += 1) {
      if (row === column) continue;
      const factor = matrix[row][column];
      for (let index = column; index <= 5; index += 1) {
        matrix[row][index] -= factor * matrix[column][index];
      }
    }
  }
  const [a, b, c, d, e] = matrix.map((row) => row[5]);
  const determinant = a * c - b * b / 4;
  if (a <= 0 || c <= 0 || determinant <= 0) {
    return null;
  }
  const x = (b * e / 2 - c * d) / (2 * determinant);
  const y = (b * d / 2 - a * e) / (2 * determinant);
  const k = 1 + a * x * x + b * x * y + c * y * y;
  const root = Math.hypot(a - c, b);
  const small = (a + c - root) / 2;
  const large = (a + c + root) / 2;
  if (small <= 0 || k <= 0) {
    return null;
  }
  return {
    cx: originX + x * scale,
    cy: originY + y * scale,
    rx: Math.sqrt(k / small) * scale,
    ry: Math.sqrt(k / large) * scale,
    rotation: 0.5 * Math.atan2(b, a - c) + Math.PI / 2
  };
}

function sampleEllipse(ellipse, count = ELLIPSE_SEGMENTS) {
  const points = [];
  const cosR = Math.cos(ellipse.rotation);
  const sinR = Math.sin(ellipse.rotation);
  for (let index = 0; index <= count; index += 1) {
    const angle = (Math.PI * 2 * index) / count;
    const x = Math.cos(angle) * ellipse.rx;
    const y = Math.sin(angle) * ellipse.ry;
    points.push({
      x: ellipse.cx + x * cosR - y * sinR,
      y: ellipse.cy + x * sinR + y * cosR,
      pressure: 0.5,
      t: index
    });
  }
  return points;
}

function ellipseRho(ellipse, point) {
  const local = ellipseLocalPoint(ellipse, point);
  return Math.hypot(local.x, local.y);
}

function ellipseLocalPoint(ellipse, point) {
  const dx = point.x - ellipse.cx;
  const dy = point.y - ellipse.cy;
  const cosR = Math.cos(ellipse.rotation);
  const sinR = Math.sin(ellipse.rotation);
  const localX = dx * cosR + dy * sinR;
  const localY = -dx * sinR + dy * cosR;
  return { x: localX / ellipse.rx, y: localY / ellipse.ry };
}

function pointAtPathDistance(points, distance) {
  if (!points.length) {
    return null;
  }
  if (distance <= 0) {
    return points[0];
  }
  let travelled = 0;
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    const segment = Math.hypot(current.x - previous.x, current.y - previous.y);
    if (travelled + segment >= distance) {
      const f = segment > 0 ? (distance - travelled) / segment : 0;
      return {
        x: previous.x + (current.x - previous.x) * f,
        y: previous.y + (current.y - previous.y) * f,
        t: previous.t
      };
    }
    travelled += segment;
  }
  return points[points.length - 1];
}

function closingTangentDot(points, totalLength, offset, step) {
  if (totalLength <= offset * 2 + step * 2) {
    return 1;
  }
  const startA = pointAtPathDistance(points, offset);
  const startB = pointAtPathDistance(points, offset + step);
  const endA = pointAtPathDistance(points, totalLength - offset - step);
  const endB = pointAtPathDistance(points, totalLength - offset);
  if (!startA || !startB || !endA || !endB) {
    return 0;
  }
  const ax = startB.x - startA.x;
  const ay = startB.y - startA.y;
  const bx = endB.x - endA.x;
  const by = endB.y - endA.y;
  const lengthA = Math.hypot(ax, ay);
  const lengthB = Math.hypot(bx, by);
  if (lengthA === 0 || lengthB === 0) {
    return 0;
  }
  return (ax * bx + ay * by) / (lengthA * lengthB);
}

function ellipseErrorsFit(errors, boost) {
  const rms = Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length);
  if (rms > 0.065 + (boost - 1) * 0.02) return false;
  errors.sort((a, b) => a - b);
  return errors[Math.floor(errors.length * 0.9)] <= 0.13 + (boost - 1) * 0.03;
}

// A pen can keep tracing the oval past the start. Look for the return to
// either endpoint in the opposite part of the path, in units of the fitted
// radii. Only the twice-traced arc gets a looser radial tolerance.
function ellipseOverlapFits(local, errors, boost) {
  const last = local.length - 1;
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  let gap = distance(local[0], local[last]), overlap = 0;
  for (let i = 1; i <= last * 0.22; i++) {
    const d = Math.min(distance(local[0], local[last - i]), distance(local[last], local[i]));
    if (d < gap) { gap = d; overlap = i; }
  }
  if (!overlap || gap > 0.35 + (boost - 1) * 0.08 || errors.some(error => error > 0.42)) return false;
  return ellipseErrorsFit(errors.slice(overlap, -overlap), boost);
}

function detectEllipse(stroke, options = {}) {
  if (!primitiveEnabled("ellipse",options)) return null;
  if (!stroke || !Array.isArray(stroke.points) || stroke.points.length < 8) {
    return null;
  }
  if(hasPenLift(stroke.points))return null;
  stroke=analysisStroke(stroke);
  const cellSize = Number.isFinite(options.cellSize) ? options.cellSize : 32;
  const points = stroke.points;
  const first = points[0];
  const last = points[points.length - 1];
  const sensitivity = speedSensitivity(stroke, options);
  const boost = Number.isFinite(options.ellipseSensitivity)
    ? Math.max(0.5, Math.min(2, options.ellipseSensitivity))
    : 1;
  const closureTolerance =
    cellSize *
    PRIMITIVE_DEFAULTS.ellipseClosureCells *
    sensitivity.factor *
    boost;
  const totalLength = strokeLength(stroke);
  const gap = Math.hypot(last.x - first.x, last.y - first.y);
  if (gap > Math.max(closureTolerance, totalLength * 0.22)) {
    return null;
  }

  const fitPoints = resamplePath(points);
  const ellipse = fitEllipse(fitPoints);
  if (
    !ellipse ||
    ellipse.rx < cellSize * PRIMITIVE_DEFAULTS.ellipseMinSizeCells ||
    ellipse.ry < cellSize * PRIMITIVE_DEFAULTS.ellipseMinRadiusCells
  ) {
    return null;
  }
  const aspect = Math.min(ellipse.rx, ellipse.ry) / Math.max(ellipse.rx, ellipse.ry);
  if (aspect < PRIMITIVE_DEFAULTS.ellipseMinAspect) {
    return null;
  }

  const local = fitPoints.map((point) => ellipseLocalPoint(ellipse, point));
  const angles = local.map((point) => Math.atan2(point.y, point.x));
  let winding = 0;
  let travel = 0;
  for (let index = 1; index < angles.length; index += 1) {
    const delta = Math.atan2(Math.sin(angles[index] - angles[index - 1]), Math.cos(angles[index] - angles[index - 1]));
    winding += delta;
    travel += Math.abs(delta);
  }
  const turns = Math.abs(winding) / (2 * Math.PI);
  const backtrack = travel - Math.abs(winding);
  if (turns < 0.85 || turns > 1.25 || backtrack > Math.PI * 0.3) {
    return null;
  }
  const errors = local.map(point => Math.abs(Math.hypot(point.x, point.y) - 1));
  const closed = gap <= closureTolerance && turns <= 1.175 && ellipseErrorsFit(errors.slice(), boost);
  if (!closed && (turns <= 1 || backtrack > Math.PI * 0.06 || !ellipseOverlapFits(local, errors, boost))) {
    return null;
  }
  if (hasLetterBowl(points,stroke.bbox || computeBBox(points)) || rectangleVertices(points, computeBBox(points)) || fitRectangleSides(points)) {
    return null;
  }
  // Count straight runs in ellipse-normalized coordinates. A sampled polygon
  // can fit a circle quite well, but its actual sides still have sharp corners.
  const normalized = points.map((point) => ellipseLocalPoint(ellipse, point));
  if (simplifyPoints(normalized, 0.015).length <= 9) {
    return null;
  }
  angles.sort((a, b) => a - b);
  let maxGap = Math.PI * 2 - (angles[angles.length - 1] - angles[0]);
  for (let index = 1; index < angles.length; index += 1) {
    maxGap = Math.max(maxGap, angles[index] - angles[index - 1]);
  }
  const coverageGap =
    ((PRIMITIVE_DEFAULTS.ellipseCoverageGapDeg + (boost - 1) * 8) * Math.PI) /
    180;
  if (maxGap > coverageGap) {
    return null;
  }
  const offset = Math.min(cellSize * 0.5, totalLength * 0.03);
  const step = Math.min(cellSize * 0.25, totalLength * 0.02);
  const closingDot =
    PRIMITIVE_DEFAULTS.ellipseClosingDot - (boost - 1) * 0.25;
  if (closingTangentDot(points, totalLength, offset, step) < closingDot) {
    return null;
  }

  const smoothed = sampleEllipse(
    ellipse,
    PRIMITIVE_DEFAULTS.ellipseSmoothPoints
  );
  return {
    kind: "ellipse",
    points: smoothed,
    bbox: computeBBox(smoothed),
    ellipse,
    closed: true,
    speed: sensitivity.speed,
    speedFactor: sensitivity.factor,
    smoothed: true
  };
}

function expandEllipseToPoints(ellipse, points, options = {}) {
  const clearance = Number.isFinite(options.clearancePx)
    ? Math.max(0, options.clearancePx)
    : PRIMITIVE_DEFAULTS.ellipseClearancePx;
  return fitEllipsePaths(ellipse, [{ points, clearance }]);
}

function fitEllipsePaths(ellipse, paths) {
  const expanded = fitEllipseBounds(ellipse, paths);
  return {
    ellipse: expanded,
    points: sampleEllipse(expanded, PRIMITIVE_DEFAULTS.ellipseSmoothPoints)
  };
}

function ellipseStrokeCoverage(ellipse, stroke, margin = 1) {
  const points = stroke && Array.isArray(stroke.points) ? stroke.points : [];
  let inside = 0;
  let length = 0;
  for (let index = 1; index < points.length; index += 1) {
    if (points[index].move) continue;
    const start = ellipseLocalPoint(ellipse, points[index - 1]);
    const end = ellipseLocalPoint(ellipse, points[index]);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const a = dx * dx + dy * dy;
    const segmentLength = Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y);
    length += segmentLength;
    if (a === 0) continue;
    const b = 2 * (start.x * dx + start.y * dy);
    const c = start.x * start.x + start.y * start.y - margin * margin;
    const discriminant = b * b - 4 * a * c;
    if (discriminant < 0) continue;
    const root = Math.sqrt(discriminant);
    const from = Math.max(0, (-b - root) / (2 * a));
    const to = Math.min(1, (-b + root) / (2 * a));
    inside += Math.max(0, to - from) * segmentLength;
  }
  if (length === 0) {
    return points.length > 0 && ellipseRho(ellipse, points[0]) <= margin ? 1 : 0;
  }
  return inside / length;
}

function ellipseTouchesStroke(ellipse, stroke, margin = 1) {
  return ellipseStrokeCoverage(ellipse, stroke, margin) > 0 ||
    ((stroke && stroke.points) || []).some((point) => ellipseRho(ellipse, point) <= margin);
}

function ellipseContainsStroke(ellipse, stroke) {
  const points = require("./stroke-selection").visualInk(stroke).points;
  return points.length > 0 && points.every((point) => ellipseRho(ellipse, point) <= 1 + 1e-8);
}

function ellipseContainsPoint(ellipse, point) {
  return ellipseRho(ellipse, point) <= 1 + 1e-8;
}

// Measure occupied VDB area, including fractional boundary cells, rather than
// its bounding box (which can contain large empty spaces).
function ellipseVdbCoverage(ellipse, vdb) {
  if (!vdb || !Array.isArray(vdb.cells) || vdb.cells.length === 0 || !(vdb.cellSize > 0)) {
    return 0;
  }
  let covered = 0;
  const samples = 8;
  const cellSize = vdb.cellSize;
  const sampleRadius = cellSize * Math.SQRT1_2 / Math.min(ellipse.rx, ellipse.ry);
  for (const [cx, cy] of vdb.cells) {
    const center = { x: (cx + 0.5) * cellSize, y: (cy + 0.5) * cellSize };
    const rho = ellipseRho(ellipse, center);
    if (rho + sampleRadius <= 1) {
      covered += 1;
      continue;
    }
    if (rho - sampleRadius > 1) continue;
    for (let y = 0; y < samples; y += 1) {
      for (let x = 0; x < samples; x += 1) {
        if (ellipseRho(ellipse, {
          x: (cx + (x + 0.5) / samples) * cellSize,
          y: (cy + (y + 0.5) / samples) * cellSize
        }) <= 1) {
          covered += 1 / (samples * samples);
        }
      }
    }
  }
  return covered / vdb.cells.length;
}

// Coverage and the scale limit are relative to the original loop, even after
// it expands. Cache only those geometric tests. Cluster membership, ownership,
// exclusions, point order and the final fit are evaluated on every pass.
function enclosureMeasurements(cache, base, enclosure) {
  if (!cache) return null;
  let entry = cache.get(base);
  if (!entry || entry.cx !== base.cx || entry.cy !== base.cy || entry.rx !== base.rx ||
      entry.ry !== base.ry || entry.rotation !== base.rotation || entry.enclosure !== enclosure) {
    entry = { ...base, enclosure, ink: new WeakMap(), fields: new WeakMap() };
    cache.set(base, entry);
  }
  return entry;
}

// A cursive word can cross both sides of a small loop. Require substantial
// coverage of this continuous path itself, even when its entire field was
// selected. A straight or elbow connector has little travel for its span.
function enclosedWriting(base, stroke, visual, values) {
  if (stroke.primitive || stroke.barrier || stroke.symbol || stroke.arrow || stroke.sketch ||
      values.scale > PRIMITIVE_DEFAULTS.ellipseMaxWritingScale) return false;
  const coverage = values.coverage ??= ellipseStrokeCoverage(base, visual);
  if (coverage + 1e-9 < require("./stroke-selection").ELLIPSE_SELECTION_RATIO) return false;
  const { minX, maxX, minY, maxY } = visual.bbox;
  return values.cursive ??= !visual.points.some((point, i) => i && point.move) &&
    strokeLength(visual) > 1.8 * Math.hypot(maxX - minX, maxY - minY);
}

function expandEllipseToStrokes(ellipse, strokes, options = {}) {
  // Always select against the original loop. Selecting against an already
  // expanded preview would repeatedly capture its neighbours on every pass.
  const base = options.baseEllipse || ellipse;
  const maxScale = Number.isFinite(options.maxExpansionScale)
    ? Math.max(1, options.maxExpansionScale)
    : PRIMITIVE_DEFAULTS.ellipseMaxExpansionScale;
  const clearance = Number.isFinite(options.clearancePx)
    ? Math.max(0, options.clearancePx)
    : PRIMITIVE_DEFAULTS.ellipseClearancePx;
  const candidates = new Set();
  const content = new Set(strokes.filter((stroke) => stroke && Array.isArray(stroke.points) &&
    !(options.ellipseStroke?.manualTransform && stroke.manualTransform) &&
    !(options.ellipseId && stroke.ellipseExclusions?.includes(options.ellipseId))));
  const ink = new Map([...content].map(stroke => [stroke, require("./stroke-selection").visualInk(stroke)]));
  const enclosure = options.enclosurePoints;
  const cache = enclosureMeasurements(options.coverageCache, base, enclosure);
  // visualInk returns a new object when the points, symbol or arrow change.
  const measure = visual => {
    let value = cache?.ink.get(visual);
    if (!value) {
      value = {};
      cache?.ink.set(visual, value);
    }
    return value;
  };
  const enclosureBox = enclosure?.length > 2 ? computeBBox(enclosure) : null;
  const owned = new Set([...content].filter(stroke => options.ellipseId && stroke.ellipseId === options.ellipseId));
  for (const stroke of owned) candidates.add(stroke);
  const groups = options.groups || [];
  for (const group of groups) {
    const members = (group.strokes || []).filter(stroke => content.has(stroke));
    const inside = members.reduce((sum, stroke) => {
      const visual = ink.get(stroke);
      return sum + (measure(visual).coverage ??= ellipseStrokeCoverage(base, visual));
    }, 0);
    // The index replaces a relocated group's entire VDB, including its cells.
    let coverage = cache?.fields.get(group.vdb);
    if (coverage === undefined) {
      coverage = ellipseVdbCoverage(base, group.vdb);
      if (group.vdb) cache?.fields.set(group.vdb, coverage);
    }
    if (coverage >= PRIMITIVE_DEFAULTS.ellipseEnclosureRatio ||
      members.length > 0 && inside / members.length >= PRIMITIVE_DEFAULTS.ellipseEnclosureRatio) {
      for (const stroke of group.strokes || []) {
        if (content.has(stroke)) candidates.add(stroke);
      }
    }
  }
  for (const stroke of content) {
    // Short ink crossing the boundary is part of the enclosure too, even if
    // most of that individual stroke falls just outside. The original-loop
    // scale limit below still rejects distant tails and long connectors.
    const visual = ink.get(stroke);
    if ((measure(visual).touches ??= (ellipseTouchesStroke(base, visual, 1 + 1e-8) || enclosureBox &&
      visual.bbox.minX <= enclosureBox.maxX && visual.bbox.maxX >= enclosureBox.minX &&
      visual.bbox.minY <= enclosureBox.maxY && visual.bbox.maxY >= enclosureBox.minY &&
      visual.points.some(point => require("./tools/geometry").pointInPolygon(point, enclosure)) || false))) {
      candidates.add(stroke);
    }
  }
  const paths = [];
  const width = stroke => stroke && options.widths ? options.widths.width(stroke) : baseStrokeWidth(stroke);
  const inset = clearance + width(options.ellipseStroke) / 2;
  for (const stroke of candidates) {
    // Ink explicitly started in this existing ellipse belongs to it even past
    // the original scale limit. Keep that limit for geometric guesses only.
    const visual = ink.get(stroke), values = measure(visual);
    if (values.scale === undefined) {
      let scale = 0;
      for (const point of visual.points) scale = Math.max(scale, ellipseRho(base, point));
      values.scale = scale;
    }
    // Clearance belongs to the fit. Counting it against the reach of a stroke
    // can exclude even fully enclosed ink when the loop is narrow.
    if (owned.has(stroke) || values.scale <= maxScale ||
        (!Number.isFinite(options.maxExpansionScale) && enclosedWriting(base, stroke, visual, values))) {
      paths.push({ points: visual.points, clearance: inset + width(stroke) / 2 });
    }
  }
  return fitEllipsePaths(ellipse, paths);
}

function straightenEllipseStroke(stroke, options = {}) {
  const shape = detectEllipse(stroke, options);
  if (!shape) {
    return null;
  }
  return {
    stroke: require("./ink-style").inheritCanonicalInk({
      ...stroke,
      points: shape.points,
      bbox: shape.bbox,
      primitive: "ellipse",
      originalStrokes:require("./ink-sources").inkSources([stroke]),
      barrier: true,
      ellipse: shape.ellipse,
      ellipseBase: shape.ellipse
    }, [stroke]),
    shape
  };
}
function straightenShapeStroke(stroke, options = {}, shape = detectShape(stroke, options)) {
  if (!shape) {
    return null;
  }
  return {
    stroke: require("./ink-style").inheritCanonicalInk({
      ...stroke,
      points: shape.points,
      bbox: shape.bbox,
      primitive: shape.kind,
      originalStrokes:require("./ink-sources").inkSources([stroke]),
      primitiveDraft: ["angle", "open-rectangle"].includes(shape.kind) ? true : undefined,
      primitiveSources: stroke.primitiveSources || (["angle", "open-rectangle"].includes(shape.kind) ? [{ ...stroke }] : undefined),
      barrier: true
    }, [stroke]),
    shape
  };
}
function straightenLineStroke(stroke, options = {}, line = detectLine(stroke, options)) {
  if (!line) {
    return null;
  }
  return {
    stroke: require("./ink-style").inheritCanonicalInk({
      ...stroke,
      points: line.points,
      bbox: line.bbox,
      primitive: "line",
      originalStrokes:require("./ink-sources").inkSources([stroke]),
      primitiveDraft: true,
      primitiveSources: stroke.primitiveSources || [{ ...stroke }],
      anchorStart: line.anchorStart,
      angle: line.angle,
      barrier: true
    }, [stroke]),
    line
  };
}
function straightenWaveStroke(stroke, options = {}) {
  const wave = detectWave(stroke, options);
  if (!wave) {
    return null;
  }
  return {
    stroke: require("./ink-style").inheritCanonicalInk({
      ...stroke,
      points: wave.points,
      bbox: wave.bbox,
      primitive: "wave",
      originalStrokes:require("./ink-sources").inkSources([stroke]),
      angle: wave.angle,
      wave: wave.wave,
      barrier: false
    }, [stroke]),
    shape: wave
  };
}

function extractPrimitives(strokes, options = {}, cache = null) {
  const lines = [];
  const shapes = [];
  const textStrokes = [];
  for (const stroke of strokes) {
    if (stroke.preserveInk || stroke.writingText || stroke.writingPending || options.rawStrokeIds?.has(stroke.id)) { textStrokes.push(stroke); continue; }
    const prepared = preparedPrimitive(stroke);
    if (prepared) {
      if (prepared.line) lines.push(prepared);
      else shapes.push(prepared);
      continue;
    }
    const signature = JSON.stringify([options.automaticFormatting,options.recognizeLines,options.recognizeAngles,options.recognizeRectangles,
      options.recognizeEllipses,options.recognizeWaves,options.arrowGestures,options.lineSensitivity,options.ellipseSensitivity,
      options.lineMinVoxels,options.angleSnap,options.gridSnap,options.rectanglePreset,options.cornerPreset,options.wavePreset,options.cellSize]);
    const cached = cache?.get(stroke);
    if (cached && cached.points === stroke.points && cached.signature === signature) {
      if (cached.result?.line) lines.push(cached.result);
      else if (cached.result?.shape) shapes.push(cached.result);
      else textStrokes.push(stroke);
      continue;
    }
    const remember = (result) => cache?.set(stroke, { points: stroke.points, result, signature });
    const arrow = primitiveEnabled("arrow",options) ? detectArrow(stroke) : null;
    if (arrow) {
      const result = { stroke: require("./ink-style").inheritCanonicalInk({ ...stroke, points: arrow.points, bbox: arrow.bbox,
        originalStrokes:require("./ink-sources").inkSources([stroke]),
        primitive: "arrow", barrier: false, angle: arrow.angle, arrow: arrow.arrow }, [stroke]), shape: arrow };
      remember(result);
      shapes.push(result);
      continue;
    }
    const checkbox = require("./checkboxes").fitCheckbox(stroke,options);
    if(checkbox){
      const result={stroke:checkbox,shape:{kind:"checkbox",points:checkbox.points,bbox:checkbox.bbox,closed:true}};
      remember(result);shapes.push(result);continue;
    }
    const shapeResult = straightenShapeStroke(stroke, options);
    if (shapeResult) {
      remember(shapeResult);
      shapes.push(shapeResult);
      continue;
    }
    const ellipseResult = straightenEllipseStroke(stroke, options);
    if (ellipseResult) {
      remember(ellipseResult);
      shapes.push(ellipseResult);
      continue;
    }
    const waveResult = straightenWaveStroke(stroke, options);
    if (waveResult) {
      remember(waveResult);
      shapes.push(waveResult);
      continue;
    }
    const lineResult = straightenLineStroke(stroke, options);
    if (lineResult) {
      remember(lineResult);
      lines.push(lineResult);
    } else {
      remember(null);
      textStrokes.push(stroke);
    }
  }
  if (options.gridSnap !== false && options.canvas?.mode === "a4-grid") {
    for (const item of lines.concat(shapes)) {
      const stroke = magnetizeStroke(item.stroke, options.canvas);
      if (strokes.some(original => original === item.stroke && original.primitive)) continue;
      if (stroke === item.stroke) continue;
      item.stroke = stroke;
      if (item.line) item.line = { ...item.line, points: stroke.points, bbox: stroke.bbox, angle: stroke.angle };
      if (item.shape) item.shape = { ...item.shape, points: stroke.points, bbox: stroke.bbox };
    }
  }
  return { lines, shapes, textStrokes };
}

function detectArrow(stroke) {
  if (!stroke || !Array.isArray(stroke.points)) return null;
  const result = continuousArrow(stroke);
  return result ? { kind: "arrow", points: result.points, bbox: result.bbox, angle: result.angle,
    arrow: result.arrow, closed: false, smoothed: true } : null;
}

function preparedPrimitive(stroke) {
  const kind = stroke.primitive;
  if (kind === "line") {
    return { stroke, line: { angle: stroke.angle, length: strokeLength(stroke), straightness: 1 } };
  }
  if (!["ellipse", "rectangle", "angle", "open-rectangle", "wave", "arrow", "symbol", "checkbox"].includes(kind)) {
    return null;
  }
  if (kind === "ellipse" && !stroke.ellipse) return null;
  return {
    stroke,
    shape: {
      kind, points: stroke.points, bbox: stroke.bbox,
      ellipse: stroke.ellipse,
      wave: stroke.wave,
      arrow: stroke.arrow,
      symbol: stroke.symbol,
      angle: stroke.angle,
      closed: kind === "ellipse" || kind === "rectangle" || kind === "checkbox"
    }
  };
}

function extractLineStrokes(strokes, options = {}) {
  const result = extractPrimitives(strokes, options);
  return {
    lines: result.lines,
    textStrokes: result.textStrokes.concat(
      result.shapes.map((item) => item.stroke)
    )
  };
}

module.exports = {
  PRIMITIVE_DEFAULTS,
  detectArrow,
  detectEllipse,
  detectLine,
  detectShape,
  fitRectangleSides,
  detectWave,
  ellipseContainsPoint,
  ellipseContainsStroke,
  ellipseStrokeCoverage,
  ellipseTouchesStroke,
  ellipseVdbCoverage,
  sampleEllipse,
  expandEllipseToPoints,
  expandEllipseToStrokes,
  extractLineStrokes,
  extractPrimitives,
  normalizeLineAngle,
  speedSensitivity,
  pointSegmentDistanceSq,
  simplifyPoints,
  straightenEllipseStroke,
  straightenLineStroke,
  straightenShapeStroke,
  straightenWaveStroke,
  strokeSpeed
};











