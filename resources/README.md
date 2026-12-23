# Bundled content

`bun run build` and `bun run build:release` work offline. The separate maintainer command [`bun run sync:content`](../scripts/sync-content.js) downloads and validates news and funding before writing either file. It deliberately skips `founders.json`: that file is the fixed ink baseline of tutorial v1.

## Installed plugin

The plugin bundles `news.json`, `funding.json` and `founders.json`. It keeps a separate local cache and revision for each feed in each vault. A newer correction can lower a funding total. The funding chart in **About**, support artwork and licence texts require no image or document downloads.

**Network settings → Allow network access** is off by default and recommendations preserve your choice. When enabled, the plugin checks all feeds at every startup, then news and funding every 6 hours and the Hall of Fame every 24 hours. It uses Cloudflare Pages, with GitHub Raw as a fallback. Disabling access stops checks and preserves the cache. See [endpoints, validation and retries](../docs/reviewer-notes/README.md#optional-network-access).

## Welcome tutorial

`data/Welcome to Graphite!.graphite` is the Compact GRPH source for the tutorial embedded in `main.js`. Its `graphiteTutorial` marker (`id: graphite.welcome`, `version: 1`) is independent of the GRPH format, document schema and JSON revisions. The [public copy](https://github.com/DM-13-Prod/Graphite-Resources/tree/main/data) is a manual backup, never an update source. Only the three JSON feeds belong in the Pages deployment.

The [packer](../scripts/pack-tutorial.js) takes an unmarked Compact drawing, preserves its geometry and compares the decoded trees apart from the marker. It checks the Hall of Fame ink relative to the divider, so a longer closing letter can move the entire block without changing the feed. Review the drawing and all embedded data before distribution. The source archive includes this asset; the installed plugin decodes it on explicit installation or confirmed replacement.

By default the packer refuses to overwrite an asset. To update both distribution copies, use `bun scripts/pack-tutorial.js <drawing> --replace <previous-asset-sha256> <Graphite-Resources-root>`. Both existing copies must match the supplied hash. Run `bun run build` afterwards to embed the new sheet.

## README funding banner

The READMEs reference WebP images on GitHub Raw. A Markdown viewer may fetch these images independently of Graphite’s network setting. The chart in **About** uses JSON data and local SVG paths instead.

[Sync funding banner](../.github/workflows/update-banner.yml) keeps a verified copy in `docs/assets/funding/` and refreshes the `?v=` cache keys in both languages. This runs hourly and on changes to the READMEs, importer or workflow on `master`. The query parameter does not pin the images to an old revision.

The [importer](funding/sync_funding.py) resolves `main` once, then downloads only the JSON and two images from that commit. It checks the currency, track order, goals, amounts, content-derived filenames, WebP headers, dimensions and SHA-256 of the pair before changing either README. A change to the goals also requires reviewing both README tables and `GOALS` in the importer. Only changed images and README references are committed. The public repository has no write access to Graphite.

Local verification from the repository root (Python 3.10+, standard library):

```sh
python -m unittest discover -s resources/funding -v
python resources/funding/sync_funding.py
git diff --stat -- README.md README.ru.md docs/assets/funding
```

Lettering: [Caveat](funding/assets/CAVEAT-LICENSE.txt) and [DM Sans](funding/assets/DM-SANS-LICENSE.txt), SIL Open Font License 1.1.
