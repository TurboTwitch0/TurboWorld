# TurboWorld build checks, 26 December 2026

First review run for the flight-map review branch. No source code was changed.

- Date: 26 December 2026 (UTC)
- Review branch: `freebuff/flight-map-review`, created from `origin/fix/recording-duration-qa`
- Exact SHA checked: `6f37e5a7be2a87d8e1b033c6da8eddae6617c8bf` ("Separate the ten Freebuff handoff prompts from WebKit verification")
- Relation to `main`: contains `main` at `a5f88fe9e50740cab072ca3e51c08ecc39e72c19` (merge base); 29 commits ahead of `main`
- Environment: Node.js v24.22.1, npm 11.19.1; clean working tree before the checks

## Results

| Command | Exit | Time | Result |
| --- | --- | --- | --- |
| `npm ci` | 0 | 9.06 s | 202 packages added, 203 audited, 0 vulnerabilities |
| `npx tsc --noEmit` | 0 | 10.66 s | No output |
| `npm test` | 0 | 6.39 s (runner 6.12 s) | 314 tests, 314 pass, 0 fail, 0 cancelled, 0 skipped |
| `npm run build` | 0 | 40.12 s (Vite build 21.02 s) | 2,437 files in `dist` |
| `node scripts/verify_catalog.js --lookup dist` | 0 | 12.03 s (audit 11.89 s) | Passed |

## Entry bundle

- Script: `/assets/index-D9gOI2iT.js` (411.12 kB, gzip 133.73 kB), SHA-256 `0e9cb83327dbf7acd7dcae737b02445d70393bf6ff84d52fde61be4ae8e93078`
- Stylesheet: `/assets/index-CMGXEYQs.css` (64.54 kB, gzip 14.29 kB), SHA-256 `4ac4c4d3f6a0b7edb826abb78b6e41cdee02e72143fa789dc624ed8640c4c547`
- `dist/index.html` references both files.

## Catalogue counts

- Unique records: 323,540 (237,174 places and 86,366 airports)
- Lookup aliases: 486,321 across 2,039 buckets
- Lookup bytes: 52,026,308 (median bucket 22,694 bytes; largest 118,602 bytes)
- Archive: `public/catalog.pmtiles`, 19,314,481 bytes
- Prebuild lookup index: 5,571 ms, with the same record, bucket and byte counts

## Failures and fixes

- None. Every command exited 0.
- No reproducible build or test defect appeared, so this run made no source or test change.

## Notes

- `AGENTS.md` and `.github` do not exist in the repository.
- Open pull request at check time: #1 (`freebuff/9974efc7a84f306b106b98ae`). Pull request #2 (`fix/webm-alpha-playback`) is merged.
