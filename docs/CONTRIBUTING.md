# Contributing to Graphite

Thank you for considering a contribution. Graphite is a pen-first Obsidian canvas; small changes that preserve direct writing, local storage and predictable input are easiest to review.

## Before opening a pull request

- Open or link an issue. Describe the user problem, a small proposed change, and how a pen and mouse should behave.
- Keep one PR to one focused change. Split unrelated refactors, formatting and features.
- Test with synthetic notes in a disposable vault. Include plugin and Obsidian versions, OS, input device, steps, expected/actual results and relevant console output.
- Run the relevant Bun tests; for worker, storage or shipped-runtime changes, also run `bun run build` and `bun scripts/runtime-smoke.js`. For packaging changes, exercise `scripts/release.py` on an isolated committed ref.
- Explain compatibility with older Obsidian versions, any persisted-format or settings-schema impact, added permissions, processes, host API hooks and network calls.
- Update English and Russian user documentation together. Keep technical disclosures factual and link them from [the reviewer notes](reviewer-notes/README.md).
- List every new dependency, generated asset and source. Retain license notices and confirm you may contribute the material.
- Do not include vault files, personal pen captures, calibration, device IDs, `data.json`, credentials or private reports.

## Copyright and attribution

The project license is [AGPL-3.0-only](../LICENSE). The proposed copyright assignment is in [CLA.md](CLA.md); it is an unsigned draft and is not effective. The rights holder and jurisdiction are not yet identified. **Do not sign or assume a transfer based on this draft or on submitting a PR.** Before any external work is accepted on an assignment basis, the parties need a complete instrument, private contributor identity, explicit scope, required consideration and signatures under the selected law. Existing AGPL grants remain in effect.

Request a preferred public credit in the PR. Accepted contributors are added to [AUTHORS.md](AUTHORS.md) with a link to their change.

## Review expectations

Maintainers may ask for a smaller change, synthetic reproduction or additional verification. Be explicit when the observed result depends on hardware or an Obsidian internal API. Use [Security](SECURITY.md) for vulnerabilities, not a public issue.
