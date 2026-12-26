# Dual Edition development

Develop in `Allotrope-Labs/graphite`. Community is a generated, independent checkout of `Allotrope-Labs/graphite-community` on `main`. Do not maintain a second copy of the engine. The `editions/community` Markdown files are templates: their relative links resolve from the root of the **export**.

## Published editions

| Edition | Release | Plugin ID | Desktop | Installation |
| --- | --- | --- | --- | --- |
| Full | [1.1.0](https://github.com/Allotrope-Labs/graphite/releases/tag/1.1.0) | `graphite` | 1.5.0+ | [BRAT or manual](../README.md#install-in-30-seconds) |
| Community | [1.1.3](https://github.com/Allotrope-Labs/graphite-community/releases/tag/1.1.3) | `graphite-community` | 1.5.3+ | [Obsidian directory](https://community.obsidian.md/plugins/graphite-community) or [manual](https://github.com/Allotrope-Labs/graphite-community#install) |

Use each repository’s release tag to reproduce a published version. For example, [Community 1.1.3 provenance](https://github.com/Allotrope-Labs/graphite-community/blob/1.1.3/SOURCE.json) points to development commit `20a490d`. A documentation-only export updates `SOURCE.json` on `main` without changing the three install files or the release tag.

## Build and test

Use Bun, Git with `check-attr --source`, and Python 3.10+ for the Full tests and packager. Fetch the historical Full tags `1.0.4` and `1.1.0` when setting up a new development clone. Use `bun install --frozen-lockfile`, then `bun run build:all`. The build uses Bun 1.3.14 from the locked optional platform packages when started with Node or another Bun version. Full writes to the repository root; `community`, `offline` and `minimal` write to separate `dist` folders. The last two are test builds. Give every new feature an explicit [Community decision](../editions/community/profile.js), register its modules and check its presence or absence in [profiles.js](../scripts/profiles.js).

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

Graphite (Full, `graphite`, desktop 1.5.0+) and Graphite Community Edition (`graphite-community`, desktop 1.5.3+) have independent installation folders and updater IDs. Community 1.1.1 used the display name Graphite. The [guard](../src/edition-guard.js) reserves one owner per app. Community also rejects Full through `enablePlugin` while active because released Full builds do not know about Community. Check the manifest author as well as ID and name: the archived Graphite task manager shares Full’s ID and name and must remain usable alongside Community. Check that `loadPlugin` remains untouched and the enable hook is released on unload. Test startup in either order, including Full 1.0.4 and 1.1.0. Both editions still register `graphite-canvas`, `.gph` and `.graphite`.

See the [bilingual switching guide](../editions/community/docs/SWITCHING-EDITIONS.md). Use the offline tool from this checkout or the generated export. It previews the selected direction, requires both editions disabled and saves a verified backup before writing. Vault-local device preferences, setup drafts, caches and recovery are independent of the plugin folders. Check real command bindings in Obsidian, separately from the pen buttons.

## Release preparation

`bun run release:prepare -- 1.1.1` selects both editions; append `--edition full` or `--edition community` to select one. The number is an example. Use a reviewed commit with matching package and manifest versions and current local release tags. Full 1.1.0 is already released; Community 1.1.0 is for internal tests only. Preparation does not bump versions. It fails before staging if an applicable release gate is open. A passing candidate runs verification, compares installable content with the last tag of each selected repository, skips provenance-only and version-only changes, and stages local output under a new temporary directory. Full retains [its existing packager](../scripts/release.py). Community requires a clean checkout matching the verified export and stages exactly three files. These commands never publish.

### Community acceptance

After committing the verified export, run `bun run release:prepare -- 1.1.1 --edition community --candidate`. The [release manager](../scripts/prepare-release.js) verifies both trees and produces a temporary `community/` directory containing exactly the three install files, plus a sibling `acceptance.json`. Keep the report outside the repositories and release assets. A different development commit, export commit or install file requires fresh acceptance.

For each check record `status: "pass"` and nonempty `notes` describing the environment and observed result. Test the exact minimum and current desktop versions, RU/EN, both themes, narrow windows and reduced motion. Check Graph Banner and Breadcrumbs in both load orders, including unload with another plugin wrapping the same methods. Verify **Update all** targets only Community with older Full disabled or pinned in BRAT, transfer both ways and check recovery. On a physical tablet check pressure variation, stationary Intent Hold and the hardware eraser, then save and reopen. Synthetic input cannot satisfy `pen` or `eraser`.

Review [submission requirements](https://docs.obsidian.md/community-directory/submission-requirements-for-plugins) and record the [directory preview](https://docs.obsidian.md/community-directory/manage-entry). For the first Community GitHub release (1.1.1 only), if no preview is available yet, use `status: "at-submission"` with the reason for `directory` only. The official scan is still mandatory for directory publication.

Run `bun run release:prepare -- 1.1.1 --edition community --acceptance "<path-to-acceptance.json>"` with GitHub CLI available. The manager checks public access to the two commits, reruns verification and stages the accepted bytes. Missing or stale evidence blocks release preparation. GitHub release and directory submission are separate operations.
