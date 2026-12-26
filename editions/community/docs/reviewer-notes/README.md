# Graphite Community Edition · Reviewer notes

[English](../../README.md) · [Русский](../../README.ru.md) · [Switching editions](../SWITCHING-EDITIONS.md) · [Development repository](https://github.com/Allotrope-Labs/graphite)

The [Obsidian directory listing](https://community.obsidian.md/plugins/graphite-community) is for **Graphite Community Edition** by Allotrope (`graphite-community`, Desktop 1.5.3+). Full uses `graphite` and retains its 1.5.0 minimum.

## Automated review of 1.1.3

On 26 December 2026, the Obsidian scorecard showed **Health: Excellent** and **Review: Satisfactory** for [Community 1.1.3](https://github.com/Allotrope-Labs/graphite-community/releases/tag/1.1.3). The build reproduced `main.js` byte for byte and the dependency scan found no vulnerable dependencies. The two warnings were:

- **File size:** `main.js` is 9,412,630 bytes, above the 5 MB limit for Obsidian Sync Standard. Install the plugin separately on each desktop.
- **Direct filesystem access:** the desktop [source reader](../../src/storage/source.js) can read drawing bytes through Node.js `fs` with the built-in filesystem adapter. See [local work and data](#local-work-and-data) for file selection, backups and recovery.

The scorecard also flagged missing GitHub artifact attestations, vault enumeration, clipboard access and local storage under **Other**. Malware, obfuscation and network request scans were unavailable. The results apply to this release; the directory listing tracks the latest review.

## Reproduce the three-file installation

1. Check out the release tag in a fresh clone. With Node.js and Bun installed, run `bun install --frozen-lockfile`, `bun run check:build`, `bun run build`, `bun run lint`, `bun run test`, then `bun run check:build`. The lockfile supplies the Bun 1.3.14 compiler via optional platform packages; no install scripts are required. The first check compares a rebuild in memory with the supplied files before any overwrite. Check the three asset hashes against the tag’s [SOURCE.json](https://github.com/Allotrope-Labs/graphite-community/blob/1.1.3/SOURCE.json) for 1.1.3. The [current export](../../SOURCE.json) can point to a later documentation commit.
2. Inspect the `// Graphite profile: community` banner in `main.js`, [flags](../../editions/community/profile.js), [module exclusions](../../scripts/profiles.js) and [bundler](../../scripts/build.js). Disabled imports resolve to empty modules before traversal. There is no native pressure process, fundraising UI or developer recorder in the distribution. The optional manifest link is metadata for the host.
3. In a fresh desktop vault install only `main.js`, `manifest.json` and `styles.css`. Check About, setup, offline Welcome, drawing save/reopen and unload with networking off. Enable the two feeds, then disable them during a request. Test both themes and languages, and compare with [automated checks](../../scripts/community.test.js).

## Local work and data

- [Startup](../../src/main.js) registers commands, settings, views and both file extensions. [Integration startup](../../src/integrations.js) and recovery checks can run when layout becomes ready, before opening any drawing. The [index](../../src/obsidian-tags/vault-index.js) reads vault content. Renaming a target can update references in [other drawings](../../src/obsidian-files/reference-updater.js).
- [Settings](../../src/settings/storage.js) use plugin `data.json` and vault-scoped local storage for device preferences, setup progress and caches. Personal symbol samples can be exported explicitly. Pressure comes from Pointer Events. On Windows [cursor display](../../src/canvas-cursor.js) can briefly read Electron screen coordinates when the pen leaves range. Local test pads and calibration do not upload input.
- [Drawing import](../../src/storage/panel.js) and [personal calibration](../../src/symbol-recorder.js) read user-selected JSON files, which can be outside the vault. Personal samples can be downloaded as JSON. These transfers are local.
- [Desktop source reads](../../src/storage/source.js) can use Node file access for Obsidian’s built-in filesystem adapter. Other adapters supply vault bytes. [Sessions](../../src/storage/session.js), [conversion](../../src/storage/migration.js) and [recovery](../../src/storage/recovery.js) check revisions and retain recovery records under `<config>/graphite-recovery/`. See [format and recovery](../format/README.md). Hidden comments, answers, URLs and reserved ink may be present in backups and exported files. Neither GRPH nor JSON encrypts content.
- The [engine](../../engine/background.js), [storage codec](../../src/storage/codec.js) and [tile renderer](../../src/ink-tiles.js) use local workers where supported. Worker source is embedded; `engine-worker.js` also supports development tests. No additional install asset or downloaded executable is needed.
- The [tutorial](../../src/onboarding/tutorial-files.js) is embedded. Accepting the offer opens a recognised copy or creates a new file. Replacing it is a separate, confirmed operation with a recovery copy. The [Founders overlay](../../src/onboarding/founders.js) yields to edited ink and does not save remote strokes into the drawing.

## Optional network access

The per-vault `onlineContentEnabled` preference defaults to `false`. A saved opt-in, including one from Full, takes effect at plugin startup. The [loader](../../src/content/resource.js) uses fixed HTTPS GET requests under [two bases](../../resources/cdn.json): `https://graphite-resources-dgk.pages.dev`, then `https://raw.githubusercontent.com/DM-13-Prod/Graphite-Resources/main` on failure or an invalid, stale or conflicting response.

| Path | Check | Limit | Use |
| --- | --- | --- | --- |
| `/data/news.json` | Startup, then every 6 h | 256 KiB | [News parser](../../src/content/news.js): release details and known settings only. External and unknown actions are skipped individually, including when reading Full’s cache. A feed with no supported cards cannot replace the last valid copy. |
| `/data/founders.json` | Startup, then every 24 h | 2 MiB | [Constrained Compact GRPH ink](../../src/content/founders.js) for the Hall of Fame. |

Each attempt times out after 15 seconds. After both sources fail the first retry is after 60 seconds, then the usual interval. Opt-out and unloading abort pending work and clear timers. No request body, credentials, referrer, redirects, drawing, local path or device ID. Providers see normal request metadata such as the IP address. No account or telemetry is required.

Offline the latest valid bundled or cached snapshot is used. News writes to `graphite:community:news:v1` and can read `graphite:news:v1` without replacing Full’s feed. Founders uses `graphite:founders:v1`. The [start screen](../../src/splash/catalog.js) also has fixed GitHub, Discord and Telegram links. User-activated links, external assets in Markdown rendered by Obsidian, sync and plugin updaters have their own network behaviour.

## Internal host interfaces and updates

The adapters rely on implementation details that may change between desktop versions. Test with integrations enabled, disabled, then re-enabled, and check teardown after plugin unload.

| Area | Hook and limits |
| --- | --- |
| [Graph and optional Graph Banner](../../src/obsidian-graph/native-graph-adapter.js) | Watches view creation, layout and detached banner leaves. Wraps engine queries/rendering and renderer data/destruction when available. Releases owned wrappers and node decorations on teardown. |
| [Breadcrumbs](../../src/obsidian-graph/legacy-breadcrumbs.js) | Checks the installed 3.6.x manifest to keep drawing edges local. Does not wrap the plugin loader. Neither Breadcrumbs nor Graph Banner is a dependency. |
| [Tags](../../src/obsidian-tags/native-bridge.js), [Search](../../src/obsidian-tags/native-search.js), [Backlinks](../../src/obsidian-files/backlinks-adapter.js) | Extends metadata lookups, query matching and backlink previews. Changes in host internals may suppress projections. Test searches, rename resolution and unloading with an open drawing. |

The [edition guard](../../src/edition-guard.js) reserves one owner per app before settings load. When both Allotrope editions are enabled at startup Full takes precedence. Community temporarily wraps the desktop manager’s `enablePlugin` to refuse activation of Full, including releases that predate the guard. It checks the running or installed manifest’s ID, name and author, so the unrelated [archived task manager](https://community.obsidian.md/plugins/graphite) can run alongside Community. It restores its own wrapper on unload. The guard checks the running and pending plugins and removes a rejected instance of itself from the host cache. It does not intercept `loadPlugin`. Use the normal desktop toggles; older Full releases do not implement the guard themselves.

The optional [offline transfer](../../scripts/switch-edition.js) runs outside Obsidian, only on request. It copies settings and templates and maps shared command hotkeys between IDs with a preview and backups. The plugin does not migrate another plugin’s files on startup. Check **Update all** with older, equal and newer Full, with and without BRAT and with either edition disabled. Only `graphite-community` should be a candidate for this repository. Check the other folder and settings before and after installation.

[Authors](../AUTHORS.md) · [AGPL-3.0-only](../../LICENSE) · [Third-party notices](../THIRD_PARTY_NOTICES.md) · [Lucide](../assets/quick-guide/LUCIDE-LICENSE.txt) · [Caveat](../assets/quick-guide/CAVEAT-LICENSE.txt)
