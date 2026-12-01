const { SliderControl } = require("../slider-control");
const { STROKE_WIDTH_MAX, STROKE_WIDTH_STEP } = require("../../engine/stroke-width-modifiers");

class StrokeWidthControl extends SliderControl {
  constructor(view, session) {
    super(view, session, {
      label: "Толщина штрихов", max: STROKE_WIDTH_MAX, step: STROKE_WIDTH_STEP, valueKey: "increase",
      format: value => `+${value}%`,
      describe: (value, mixed) => mixed ? "Разная толщина. Выберите общую толщину" : value ? `На ${value} процентов толще исходного` : "Исходная толщина",
      icon: [
        ["M2 12.91Q2.6 9.61 3.7 7.09Q4.67 6.07 6.39 6.01C7.38 6.16 8.8 9.04 10 11.02", "1.5"],
        ["M10 11.02C11.34 13.48 12.57 14.86 13.86 14.68Q14.93 14.68 16.2 12.91Q17.13 9.55 18 5.32", "3"],
        ["M10.5 3.5V16.5", "1", ".5"]
      ]
    });
  }
}

module.exports = { StrokeWidthControl };
