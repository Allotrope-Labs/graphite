// Build-time sources and runtime keys share one manifest. Optional theme variants
// can be added here and selected by key in catalog.banner.light / .dark.
const SPLASH_ASSET_FILES = Object.freeze({ banner: { path: "splash-banner.avif", mime: "image/avif" } });
function embeddedSplashAssets() {
  return typeof GRAPHITE_SPLASH_ASSETS === "object" ? GRAPHITE_SPLASH_ASSETS : globalThis.GRAPHITE_SPLASH_ASSETS || {};
}
module.exports = { SPLASH_ASSET_FILES, embeddedSplashAssets };
