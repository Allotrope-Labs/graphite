# README funding banner

[Graphite-Resources](https://github.com/DM-13-Prod/Graphite-Resources) owns the renderer and the [public snapshot](https://raw.githubusercontent.com/DM-13-Prod/Graphite-Resources/main/data/funding.json). Both Graphite READMEs use local copies of the same animated WebP and reduced-motion still. The installed plugin does not fetch this data.

[Sync funding banner](../.github/workflows/update-banner.yml) runs on `master` at minutes 13 and 43 of each hour (UTC). To import immediately after the public generator has finished, use **Actions → Sync funding banner → Run workflow** in Graphite. GitHub can delay scheduled runs.

The [importer](funding/sync_funding.py) resolves `main` once, then downloads only the JSON and two images from that commit. It checks the currency, track order, goals, amounts, content-derived filenames, WebP headers, dimensions and SHA-256 of the pair before changing either README. A change to the goals also requires reviewing both README tables and `GOALS` in the importer. Only changed images and README references are committed. The public repository has no write access to Graphite.

Local verification from the repository root (Python 3.10+, standard library):

```sh
python -m unittest discover -s resources/funding -v
python resources/funding/sync_funding.py
git diff --stat -- README.md README.ru.md docs/assets/funding
```

Lettering: [Caveat](funding/assets/CAVEAT-LICENSE.txt) and [DM Sans](funding/assets/DM-SANS-LICENSE.txt), SIL Open Font License 1.1.
