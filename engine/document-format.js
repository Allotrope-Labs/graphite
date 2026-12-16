// Keep format readers lightweight: previews/indexers must not import the engine.
const DOCUMENT_FORMAT = "graphite";
// Maximum readable version and the default version of new drawings.
const DOCUMENT_VERSION = 7;
const DOCUMENT_FORMAT_VERSION = 6;

module.exports = { DOCUMENT_FORMAT, DOCUMENT_VERSION, DOCUMENT_FORMAT_VERSION };
