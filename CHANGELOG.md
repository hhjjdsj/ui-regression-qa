# Changelog

## 1.5.0 — 2027-01-01

- Added `--visual-baseline <dir>` viewport pixel comparison with `--visual-threshold`, `--visual-color-threshold`, `--visual-diff <dir>`, `--visual-mask <selector>`, and per-page `visualMasks`.
- Added dependency-free PNG decoding/comparison in `assets/png-compare.mjs`, diff PNG output, and the `tests/visual.mjs` suite.
- Screenshot filenames now include a state hash (path plus effective waits/steps) so different states do not overwrite each other.

## 1.4.0 — 2027-01-01

- Added `--wait-expression` / `--wait-expression-timeout` and per-page `waitExpression` readiness waits.
- Added `result.network` HTTP-error and failed-request diagnostics for all resource types.
- Added the `tests/reliability.mjs` suite (wait timeouts, readiness expression, network diagnostics, config validation).

## 1.3.0 — 2027-01-01

- Added page-level semantic assertions: counts, text, attributes, values, URL, and title.
- Added explicit "What this proves — and what it does not" scope documentation.
- Replaced the destructive `git clean` instruction in the ZE map recipe with a safe review/restore workflow.

## 1.2.0 — 2027-01-01

- Added per-page interaction steps: `click`, `waitFor`, `wait`, `fill`, and `press`, with optional `index` and `timeoutMs`.
- Added an interactive fixture and step-failure coverage.

## 1.1.0 — 2027-01-01

- Added `--network-idle`, `--wait-for`, and per-page wait configuration.
- Added viewport and optional full-page screenshots.
- Added the smoke fixture suite, GitHub Actions CI, and portable Agent Skills packaging (README, `AGENTS.md`, MIT license).

## 1.0.0 — 2027-01-01

- Initial browser QA runner: overflow, axe contrast, CLS, DOM baseline, complete-row click coverage, focus samples, active dialogs, and JS exceptions.
