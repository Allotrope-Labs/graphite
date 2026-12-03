const { SliderControl } = require("../slider-control");
const { STROKE_WIDTH_ICON } = require("../stroke-width-icon");
const { STROKE_WIDTH_MAX, STROKE_WIDTH_STEP } = require("../../engine/stroke-width-modifiers");

class StrokeWidthControl extends SliderControl {
  constructor(view, session) {
    super(view, session, {
      label: "Толщина штрихов", max: STROKE_WIDTH_MAX, step: STROKE_WIDTH_STEP, valueKey: "increase",
      format: value => `+${value}%`,
      describe: (value, mixed) => mixed ? "Разная толщина. Выберите общую толщину" : value ? `На ${value} процентов толще исходного` : "Исходная толщина",
      icon: STROKE_WIDTH_ICON
    });
  }
}

module.exports = { StrokeWidthControl };
