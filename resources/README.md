# README funding banner

[Graphite-Resources](https://github.com/DM-13-Prod/Graphite-Resources) publishes the [public snapshot](https://raw.githubusercontent.com/DM-13-Prod/Graphite-Resources/main/data/funding.json), animation and reduced-motion still together. Both Graphite READMEs point directly to `main/output/current/` in that repository. The next page load can show the new images as soon as GitHub's image cache refreshes, even if scheduled jobs are delayed. The installed plugin does not fetch this data.

[Sync funding banner](../.github/workflows/update-banner.yml) keeps a verified copy in `docs/assets/funding/` and refreshes the `?v=` cache keys in both languages. This runs hourly and on changes to the READMEs, importer or workflow on `master`. The query parameter does not pin the images to an old revision.

The [importer](funding/sync_funding.py) resolves `main` once, then downloads only the JSON and two images from that commit. It checks the currency, track order, goals, amounts, content-derived filenames, WebP headers, dimensions and SHA-256 of the pair before changing either README. A change to the goals also requires reviewing both README tables and `GOALS` in the importer. Only changed images and README references are committed. The public repository has no write access to Graphite.

Local verification from the repository root (Python 3.10+, standard library):

```sh
python -m unittest discover -s resources/funding -v
python resources/funding/sync_funding.py
git diff --stat -- README.md README.ru.md docs/assets/funding
```

Lettering: [Caveat](funding/assets/CAVEAT-LICENSE.txt) and [DM Sans](funding/assets/DM-SANS-LICENSE.txt), SIL Open Font License 1.1.
