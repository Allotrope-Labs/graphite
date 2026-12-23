# Security policy

Graphite 1.0.0 is the first public release. Please check the [latest desktop release](https://github.com/Allotrope-Labs/graphite/releases/latest) before reporting an issue.

## Report a vulnerability

Use [GitHub private vulnerability reporting](https://github.com/Allotrope-Labs/graphite/security/advisories/new) under **Security → Report a vulnerability**. If the form is unavailable, open an issue asking for a private contact channel without including any details. Do not put exploit details, vault content, helper output, tokens or device identifiers into a public issue, PR or screenshot.

Include the affected commit or plugin version, Obsidian version, OS, selected input mode, impact and a minimal reproduction with synthetic data. Remove personal paths, notes, URLs, device identifiers and credentials. Acknowledge receipt and coordinate a fix and disclosure date with the maintainer; do not access another person's vault or device during validation.

## Network and privacy

Graphite works offline. **Network settings → Allow network access** is off by default for each vault. Both completion buttons respect the saved or explicitly edited choice, even on replay.

When enabled, Graphite checks public news, funding totals and Hall of Fame ink. The hosts see the requesting IP address. The checks send no drawings, notes, vault paths or credentials. Turning access off cancels checks and retains the local cache. Links you open in the browser, remote resources in rendered Markdown, BRAT and sync operate independently.

See [exact endpoints, request limits and cache behaviour](reviewer-notes/README.md#optional-network-access) and the [storage and Windows helper disclosures](reviewer-notes/README.md).
