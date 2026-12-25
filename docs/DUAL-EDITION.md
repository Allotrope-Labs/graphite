# Dual Edition development

Develop in `Allotrope-Labs/graphite`. Community is a generated, independent checkout of `Allotrope-Labs/graphite-community` on `main`. Do not maintain a second copy of the engine. The `editions/community` Markdown files are templates: their relative links resolve from the root of the **export**.

## Build and test

Use Bun 1.3.14, Git with `check-attr --source`, and Python 3.10+ for the Full tests and packager. Fetch the historical Full tags `1.0.4` and `1.1.0` when setting up a new development clone. Use `bun install --frozen-lockfile`, then `bun run build:all`. Full writes to the repository root; `community`, `offline` and `minimal` write to separate `dist` folders. The last two are test builds. Give every new feature an explicit [Community decision](../editions/community/profile.js), register its modules and check its presence or absence in [profiles.js](../scripts/profiles.js).

Before committing, run `bun run check:build`, `bun run lint`, `bun run test --only-failures`, `bun run test:profiles`, `bun run test:community`, `bun run test:compatibility` and `bun test ./scripts/community-export.test.js ./scripts/prepare-release.test.js`. `bun run lint:community` also displays warnings in the shared checkout. Review generated Full files together with source changes.

## Verify and export a committed revision

```sh
bun run verify:all
bun run verify:community -- --ref HEAD
bun run export:community -- --ref HEAD --dry-run
bun run export:community -- --ref HEAD
```

`verify:all` requires a clean HEAD and includes the standalone verification. Use `verify:community` alone to check a particular trusted commit. The exporter runs that revision’s build scripts and rules, checks the lockfile, builds in temporary directories, compares the installation files and worker byte for byte, and validates notices, Welcome, Founders, local documentation links and provenance. A dry run performs the same verification before listing changes. `SOURCE.json` records the development SHA and hashes of all other exported files. Repeating the export for the same SHA must produce the same `SOURCE.json` hash.

The default destination is `../graphite-community` (`--output <checkout>` overrides it). It must be a clean, independent checkout with the official origin, either empty or containing a previously committed, intact export. Review the generated changes there before any separate Community commit. The exporter does not stage, commit, push or change `.git` configuration. Do not install a repository into a vault: copy just `main.js`, `manifest.json` and `styles.css`.

## Switching editions

Full (`graphite`, desktop 1.5.0+) and Community (`graphite-community`, desktop 1.5.3+) have independent installation folders and updater IDs. The [guard](../src/edition-guard.js) reserves one owner per app. Community also rejects Full through `enablePlugin` while active because released Full builds do not know about Community. Check that `loadPlugin` remains untouched and the enable hook is released on unload. Test startup with both IDs in either order, including Full 1.0.4 and 1.1.0. Both editions still register `graphite-canvas`, `.gph` and `.graphite`.

See the [bilingual switching guide](../editions/community/docs/SWITCHING-EDITIONS.md). Use the offline tool from this checkout or the generated export. It previews the selected direction, requires both editions disabled and saves a verified backup before writing. Vault-local device preferences, setup drafts, caches and recovery are independent of the plugin folders. Check real command bindings in Obsidian, separately from the pen buttons.

## Release preparation

`bun run release:prepare -- 1.1.1` selects both editions; append `--edition full` or `--edition community` to select one. The number is an example. Use a reviewed commit with matching package and manifest versions and current local release tags. Full 1.1.0 is already released; Community 1.1.0 is for internal tests only. Preparation does not bump versions. It fails before staging if an applicable release gate is open. A passing candidate runs verification, compares installable content with the last tag of each selected repository, skips provenance-only and version-only changes, and stages local output under a new temporary directory. Full retains [its existing packager](../scripts/release.py). Community requires a clean checkout matching the verified export and stages exactly three files. These commands never publish.

Community readiness is blocked in [the release manager](../scripts/prepare-release.js). For each candidate prove that the directory updater targets only Community even with **older Full installations**, disabled or pinned in BRAT. Check both switching directions, the exact minimum and current desktop versions, pen hardware, Graph Banner and Breadcrumbs in both load orders, recovery, narrow windows, both themes/languages and reduced motion. Confirm that the development SHA is publicly reachable, recheck current submission rules, and scan the candidate branch in Community Directory. Retire guards only together with the reviewed resolution and evidence. Integration, public source push, matching tags, releases and directory submission are separate decisions.
