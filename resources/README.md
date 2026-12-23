# Bundled content

`bun run build` and `bun run build:release` work offline. `bun run sync:content` refreshes news and funding only. The bundled `founders.json` is the fixed ink baseline of tutorial v1. The installed plugin checks `funding.json`, `news.json` and `founders.json` only with per-vault permission, using Cloudflare Pages first and GitHub Raw as a fallback. It compares revisions across bundled and cached snapshots, so a newer correction can lower a total even offline.

## Welcome tutorial

`data/Welcome to Graphite!.graphite` is the Compact GRPH source for the tutorial embedded in `main.js`. Its `graphiteTutorial` marker (`id: graphite.welcome`, `version: 1`) is independent of the GRPH format, document schema and JSON revisions. The [public copy](https://github.com/DM-13-Prod/Graphite-Resources/tree/main/data) is a manual backup, never an update source. Only the three JSON feeds belong in the Pages deployment.

The [packer](../scripts/pack-tutorial.js) takes an unmarked Compact drawing, preserves its geometry, compares the decoded trees apart from the marker, and refuses to overwrite an existing asset. Review the drawing and all embedded data before distribution. The source archive includes this asset; the installed plugin decodes it on explicit installation or confirmed replacement.

## README funding banner

[Sync funding banner](../.github/workflows/update-banner.yml) keeps a verified copy in `docs/assets/funding/` and refreshes the `?v=` cache keys in both languages. This runs hourly and on changes to the READMEs, importer or workflow on `master`. The query parameter does not pin the images to an old revision.

The [importer](funding/sync_funding.py) resolves `main` once, then downloads only the JSON and two images from that commit. It checks the currency, track order, goals, amounts, content-derived filenames, WebP headers, dimensions and SHA-256 of the pair before changing either README. A change to the goals also requires reviewing both README tables and `GOALS` in the importer. Only changed images and README references are committed. The public repository has no write access to Graphite.

Local verification from the repository root (Python 3.10+, standard library):

```sh
python -m unittest discover -s resources/funding -v
python resources/funding/sync_funding.py
git diff --stat -- README.md README.ru.md docs/assets/funding
```

Lettering: [Caveat](funding/assets/CAVEAT-LICENSE.txt) and [DM Sans](funding/assets/DM-SANS-LICENSE.txt), SIL Open Font License 1.1.
