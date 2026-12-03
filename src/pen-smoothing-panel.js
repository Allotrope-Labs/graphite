const { PenSettingsPopover } = require("./pen-settings-popover");

// Keep the public lifecycle used by existing views/tests. New views may import
// PenSettingsPopover directly; the historical name now supports all settings.
class PenSmoothingPanel extends PenSettingsPopover {}

module.exports = { PenSmoothingPanel, PenSettingsPopover };
