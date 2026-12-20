const { tr } = require("../../engine/i18n");
const { SliderControl } = require("../slider-control");
const { STROKE_WIDTH_ICON } = require("../stroke-width-icon");
const { STROKE_WIDTH_MAX, STROKE_WIDTH_STEP } = require("../../engine/stroke-width-modifiers");

class StrokeWidthControl extends SliderControl {
  constructor(view, session) {
    super(view, session, {
      label: tr("Толщина штрихов", "Stroke width"), max: STROKE_WIDTH_MAX, step: STROKE_WIDTH_STEP, valueKey: "increase",
      format: value => `+${value}%`,
      describe: (value, mixed) => mixed ? tr("Разная толщина. Выберите общую толщину", "Mixed widths. Choose a width for all selected strokes.") : value ? tr("На {0} процентов толще исходного", "{0} percent thicker than the original", value) : tr("Исходная толщина", "Original width"),
      icon: STROKE_WIDTH_ICON
    });
  }
}

module.exports = { StrokeWidthControl };
