# README artwork

`data/funding.json` contains manually reconciled USD totals, in order: Core, Android, iPad. Enter **totals**, not increments, in **Actions → Update funding banner → Run workflow** on `master`. Leave a field blank to keep it; enter `0` to reset it. Use a decimal point and at most two fractional digits. Adjust the matching README tables if you change a goal.

For a local render (Node 22+, Python 3.10+, from repository root):

```sh
npm ci --prefix resources/funding
python resources/funding/generate_funding.py
```

The renderer uses local Caveat and DM Sans outlines (see `funding/assets/` for OFL notices). It checks frame timing, writes a five-second loop and a still to `docs/assets/funding/`, then updates both README paths. A new pair of bytes gets a new content-derived name. Commit both languages, both images and the JSON together. Only the documentation workflow reads this data.
