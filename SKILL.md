---
name: ui-regression-qa
description: "Run repeatable browser QA on a built web UI: responsive overflow at 320/390/768/1440, color contrast, CLS, keyboard focus, full-row click coverage, baseline DOM accessibility, async state checks, configurable page assertions, and optional visual baseline comparisons. Use after layout, theme, interaction, or loading-state changes; when asked to QA, test, or regression-check a page; or before deploying a UI fix."
compatibility: "Requires Node.js 22+ and a local Chromium browser (Microsoft Edge or Google Chrome). The helper launches the browser headlessly."
license: MIT
metadata:
  version: "1.5.0"
  source: "https://github.com/hhjjdsj/ui-regression-qa"
---

# UI Regression QA

The rendered browser is the source of truth. Source inspection guides what to test, but report only what the rendered page proves at a stated viewport, theme, and state.

## Scope

A clean result is preflight evidence, not release approval. This skill cannot establish that search/map data is semantically correct, that writes persist, that unconfigured or signed-in states work, or that the UI meets full WCAG, cross-browser, and performance expectations. Visual comparison is pixel-only and environment-sensitive. Use page-level `assertions` where useful, but keep data/API/journey tests site-owned. Report exit code 0 as "no detected preflight flags under the tested matrix", never as "quality approved".

This skill supplies runtime checks and evidence. Pair it with a design-review workflow for visual direction, copy, or design judgment (for example, the `anti-ai-frontend` skill if your host has it) rather than treating this file as a redesign guide. Do not turn personal taste or a heuristic into a "defect" without reproduction.

## Bundled files

- `assets/browser-qa.mjs` — headless-browser runner. It can serve `dist`, launch a fresh Edge/Chrome, run checks, write a JSON report, and close both again.
- `assets/png-compare.mjs` — dependency-free PNG decode/compare helpers used for optional viewport visual baselines.
- `assets/check-dom.js` — baseline DOM audit (overflow, images, labels, heading order, duplicate IDs, small targets, tiny text).
- `assets/axe.min.js` — axe-core 4.10.2 (MPL-2.0; see `assets/LICENSE-axe-core.txt`).
- `references/field-notes.md` — calibration, false positives, and fixes that have held up.
- `references/ze-map-site.md` — recipe for the ZE map site (build, pages, selectors, local caveats).

## Quick start

1. Build with the project's real build command; never bypass data generation.
2. From the project root:

   ```powershell
   node "<skill-dir>/assets/browser-qa.mjs" `
     --dist dist `
     --page "/" --page "/maps/" `
     --sizes 1440x1000,390x844 `
     --themes light `
     --wait 2500 `
     --out qa-report.json
   ```

   The helper serves `dist` on a free loopback port, launches a fresh headless browser with a temporary profile, disables the browser cache, and closes both before exiting. Nothing is installed into the project.

3. Read `qa-report.json`. Each result has the page, size, theme, CLS, overflow, DOM summary, row-click coverage, active-dialog count, axe findings, and a `flags` object. `summary.flaggedResults` collects hard flags.
4. Rerun with the wider matrix before shipping:

   ```powershell
   node "<skill-dir>/assets/browser-qa.mjs" `
     --dist dist `
     --page "/" --page "/maps/" --page "/search/?q=..." --page "/account/" `
   --sizes 1440x1000,768x900,390x844,320x700 `
   --themes light,dark `
   --network-idle 500 --wait 1500 `
   --row-selectors ".row-a,.row-b" `
   --focus-page "/" --focus-page "/account/" `
   --out qa-report.json
   ```

- Use `--base https://example.com` to test an existing server or production; no local server starts.
- `--wait` is the extra delay after the load and wait conditions. Use `--network-idle <ms>` for late Fetch/XHR data, `--wait-for <selector>` for visible DOM, or `--wait-expression <js>` for an application readiness flag (for example `window.__APP_READY__ === true`) when worker-driven data has no reliable selector yet. Use `--config qa-pages.json` for per-page `waitFor` / `waitExpression` / `wait` / `steps` / `assertions`; see the README for the small JSON shape.
- `--screenshots <dir>` saves viewport PNGs; add `--screenshot-full` for full-page captures (capped at 16000 px). Captures happen before row-click scrolling.
- Optional visual baselines: `--visual-baseline <dir>` compares matching viewport PNGs; `--visual-diff <dir>` writes diff PNGs for failures. Use `--visual-threshold <ratio>` (default 0.001), `--visual-color-threshold <n>` (default 16), and `--visual-mask <selector>` or page config `visualMasks` for dynamic regions. Baseline and current screenshot directories must differ; missing baselines/differences are `visual` flags. Full-page PNGs are not compared.
- `--axe-mode full` runs all axe rules; the default `contrast` runs only `color-contrast`.
- `--themes none` appends no theme query parameter.
- `--browser <path>` overrides auto-detection. `--cdp <port>` attaches to an existing DevTools browser (the caller owns its lifecycle).
- `--strict` exits 1 when a hard flag is present. `--help` lists every option.

## Standard matrix

For a normal frontend change:

- **Pages:** every page/template touched, plus home, a list/index page, a detail page, search, account, and any page with async content. The page list must be deliberate; a single happy-path page is not a QA pass.
- **Sizes:** 1440, 768, 390, **320**. The 320 pass is required even when the design target is 390.
- **Themes:** light and dark whenever query-selected or system-selected themes exist.
- **States:** default, loading, empty, error, success, long text, and partial data. The helper navigates pages; it does not open menus or mock APIs. Exercise state transitions separately when they matter.
- **Late content:** set `--wait-for` per page (via `--config`) for selectors that appear after load, and `--network-idle` for Fetch/XHR data. Do not rely on one fixed `--wait` for every async page.
- **Interaction:** use config `steps` to open menus/dialogs, apply filters, or fill fields before the final checks. Then inspect keyboard tab order and visible focus, full-row click areas, nested panels/dialogs, and the skip link. Steps are in-page only; a failed step is a hard `steps` flag and stops later steps.

The helper checks these automatically per page/size/theme:

| Check | Method / threshold |
|---|---|
| Horizontal overflow | `documentElement.scrollWidth` vs `clientWidth`; check-dom's per-element overflow list. |
| Contrast | axe `color-contrast` (or all axe rules with `--axe-mode full`). Zero automated violations. |
| CLS | `layout-shift` PerformanceObserver, measured **before** axe is injected. > 0.1 is a hard flag; investigate sources even for smaller shifts. |
| DOM baseline | check-dom: broken images, missing alt, unlabeled fields, unnamed interactive controls, heading skips, duplicate IDs, tiny text, small targets. |
| Whole-row click | With `--row-selectors`, sample points across each row; non-interactive points must resolve to the primary anchor. Nested controls (links, buttons, `<details>`) are exempt, not failures. |
| Active dialogs | More than one simultaneously open is a hard flag. |
| JS exceptions | Uncaught `Runtime.exceptionThrown` entries are reported as a flag. |

Advisory, not automatic hard failures: `smallTargets`, `tinyText`, a single visible dialog, a single small CLS shift, and load-event timeouts. These need context.

## Interpreting focus and click checks

- A keyboard stop is acceptable when focus is visibly indicated on the element **or an ancestor** (for example, a search field whose `.search:focus-within` container changes border/background). Inspect `focusVisible`, `outline`, `shadow`, `parentIndicator`, and `ancestorFocus` (including `ancestorFocusWithin`) before judging it, and Tab through the actual flow.
- A row's primary link is the first `a[href]` in the row in this helper. If a card has a different intended primary link, restructure the sample or test it manually. Every non-control point should reach the same destination.
- Keep nested controls usable: a `<details>` toggle, a tag link, or a secondary action must remain clickable above a stretched row link. The helper marks points inside such controls as exempt.
- Touch-size heuristics are not defects by themselves. check-dom uses a 32px signal; inline text links are WCAG exceptions, 24px is the WCAG 2.5.8 AA minimum, and 44px is a touch-target best practice. Report actual user impact, not a count.

## Async states and layout stability

The loading-to-loaded jump is a design state problem, not just a metric:

- Measure the rendered heights of every state that can replace another (loading, guest, user, empty, data).
- Reserve the final geometry before the state resolves when the state is unknown. For two mutually exclusive panels, a CSS grid can stack both in one cell so the taller height is always reserved; hide the inactive one with `visibility` plus `inert`/`aria-hidden`, not `display:none`, if it must still contribute height.
- Do not hide real content, freeze the footer, or add permanent empty modules just to mask layout shift.
- Verify that hidden interactive controls are not keyboard reachable.
- Keep async fetches and late metadata in the test: local API stubs can make a page look cleaner than production. Test against the real backend when available, or explicitly mark that state as unverified.
- Measure CLS in a clean browser context. Instrumentation and injected test scripts can create layout shifts that the page never had.

## Steps, assertions, and auth

- Page-level waits support a visible selector and a JS readiness expression, then network idle, then `--wait`. A readiness expression is trusted page-context code from local config; use it when the site has an explicit app-ready signal and a selector is insufficient.
- Page config `steps` support `click`, `waitFor`, `wait`, `fill`, and `press`; final overflow, DOM, row-click, dialog, axe, and screenshot evidence is collected after the steps, so it describes the state you revealed.
- `click` uses a real mouse event at the target center; `fill` supports input/textarea/select and dispatches `input`/`change`. If a step fails (missing, hidden, covered, disabled, or wait timeout), the step log records it and later steps stop.
- Page config `assertions` run after steps and before the final checks. Supported conditions: element counts, normalized text, attribute/value, document URL, and title. A failed assertion is a hard `assertions` flag; other assertions and checks still run. These are rendered-state checks, not API/data/persistence correctness.
- Step navigation is not awaited automatically. Test page-to-page transitions as separate page entries rather than clicks.
- The helper does not authenticate. For signed-in state, attach to an already-authenticated browser via `--cdp` (with `--base`) or prepare the session outside the helper. Never commit credentials in config.
- Network diagnostics (`result.network`) list HTTP 4xx/5xx responses and failed requests for all resource types. They are diagnostics, not hard flags by default; inspect them for missing resources/API failures, or assert the business behavior in site-owned tests.

## When an issue is found

1. Reproduce it at one viewport/theme and capture the smallest evidence: node, dimensions, color values, CLS value and sources, or keyboard stops.
2. Check `references/field-notes.md` before classifying it as a defect.
3. Make the smallest fix at the right layer; prefer real geometry and state handling over thresholds chosen to hide a check.
4. Rebuild and rerun the failing combination, then rerun the representative matrix so a fix for one width/theme does not break another.
5. For a deployed fix, run the same page with `--base` on production after the deployment succeeds and record the result.

Do not silently widen scope into a redesign. Pair with a design-review workflow (or the `anti-ai-frontend` skill where available) when the question is copy, visual direction, or product judgment.

## Evidence contract

A useful QA report states:

- build/serve command and environment;
- page, width, theme, and state tested;
- what passed, what failed, and the measured value;
- a reproducible sample (selector, dimensions, CLS sources, focus stop, axe node);
- assertion results when semantic assertions were configured;
- screenshot paths when screenshots were captured;
- visual baseline/current paths and diff metrics when visual comparison was configured;
- which items are false positives or unverified (for example, a missing local API);
- the post-fix regression and production verification, if deployed.

Example:

```text
FAIL /maps/example/ 320x700 light: horizontal overflow
  documentElement.scrollWidth 325 > clientWidth 320
  .detail-stats: scrollWidth 311 > clientWidth 292
  root cause: four min-content columns cannot fit 320px
```

## Related references

- `references/field-notes.md` — false positives, measured fixes, and calibration rules.
- `references/ze-map-site.md` — this repository's concrete build, selectors, and local caveats.

Source: <https://github.com/hhjjdsj/ui-regression-qa>
