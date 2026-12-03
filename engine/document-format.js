// Keep format readers lightweight: previews/indexers must not import the engine.
const DOCUMENT_FORMAT = "graphite";
const DOCUMENT_VERSION = 5;
const DOCUMENT_FORMAT_VERSION = DOCUMENT_VERSION;

module.exports = { DOCUMENT_FORMAT, DOCUMENT_VERSION, DOCUMENT_FORMAT_VERSION };
