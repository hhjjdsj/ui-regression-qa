# ui-regression-qa

[![CI](https://github.com/hhjjdsj/ui-regression-qa/actions/workflows/ci.yml/badge.svg)](https://github.com/hhjjdsj/ui-regression-qa/actions/workflows/ci.yml)

A portable **Agent Skill** and standalone browser QA runner for built web UIs.

It packages checks that are easy to skip in manual review:

- responsive horizontal overflow at 320 / 390 / 768 / 1440 px
- color contrast with axe-core
- Cumulative Layout Shift (CLS)
- baseline DOM accessibility from `check-dom.js`
- whole-row click coverage
- keyboard focus samples
- active dialogs and uncaught JS exceptions
- optional Fetch/XHR network-idle, visible-selector, and JavaScript readiness waits for async content
- optional per-page interaction steps (click, fill, press, waitFor, wait)
- optional page-level semantic assertions (DOM, URL, title)
- optional viewport and full-page screenshots, plus viewport baseline pixel comparison

The repository root **is** the skill bundle (`ui-regression-qa/`). `SKILL.md` is the agent-facing skill definition; `assets/browser-qa.mjs` is the standalone runner. The frontmatter follows the [Agent Skills specification](https://agentskills.io/specification). Keep the directory name `ui-regression-qa` so it matches the skill name.

## What this proves — and what it does not

A clean report is **preflight evidence**, not release approval. Under the configured pages, sizes, themes, and states, it shows that the runner did not detect a hard flag for overflow, contrast, CLS, DOM baseline, row-click coverage, or configured interaction/assertion failures.

It does **not** by itself prove:

- that search results, map metadata, rankings, or API data are semantically correct — add page assertions and site-owned API/data tests;
- that writes, favorites, edits, or permissions persist — use a journey/backend test and a real account;
- that unconfigured states (empty, error, loading, signed-in, partial data) are sound;
- full WCAG/ARIA conformance, screen-reader behavior, or complete keyboard interaction;
- cross-browser rendering, performance, or production behavior (use `--base` for a production check).
- that pixel-similar screenshots are semantically correct; visual baselines are pixel comparisons and need masks for dynamic content and a consistent rendering environment.

Use it to catch visible UI breakage and make a regression reproducible; use site-owned semantic tests for product correctness. Exit code 0 by itself should not approve a deploy.

## Requirements

- Node.js **22+** (native `fetch` and `WebSocket`)
- Microsoft Edge or Google Chrome installed locally

No npm install is needed. The browser checks run through the DevTools protocol. The helper serves a static `dist` directory itself, launches a fresh headless browser with a temporary profile, disables the browser cache, and closes both again.

## Install

Clone this repository into a skill directory supported by your agent host. The directory name must be `ui-regression-qa`:

```sh
git clone https://github.com/hhjjdsj/ui-regression-qa.git <skills-dir>/ui-regression-qa
```

If `<skills-dir>/ui-regression-qa` already exists, pull in it instead of cloning over it.

Common host locations (check your host's current documentation before installing):

| Host | Example location |
|---|---|
| DeepSeek Harness | `~/.dsh/skills/ui-regression-qa/` (user) or `<project>/.dsh/skills/ui-regression-qa/` (project) |
| Claude Code | `~/.claude/skills/ui-regression-qa/` (personal) or `<project>/.claude/skills/ui-regression-qa/` (project) |
| Codex | `~/.agents/skills/ui-regression-qa/` or `<project>/.agents/skills/ui-regression-qa/` |
| Gemini CLI | `<project>/.agents/skills/ui-regression-qa/` |
| Other Agent Skills hosts | The host's configured skills directory |

Examples for DeepSeek Harness:

```powershell
# Windows PowerShell
git clone https://github.com/hhjjdsj/ui-regression-qa.git "$env:USERPROFILE\.dsh\skills\ui-regression-qa"
```

```sh
# macOS / Linux
git clone https://github.com/hhjjdsj/ui-regression-qa.git ~/.dsh/skills/ui-regression-qa
```

Agents that only read `AGENTS.md` can still use this repository: `AGENTS.md` at the root points the agent to `SKILL.md` and the runner. Copy the whole repository where the agent can read it, or add it as a checkout inside the project.

References for host/framework conventions:

- [Agent Skills specification](https://agentskills.io/specification)
- [Claude Code skills](https://code.claude.com/docs/en/skills)
- [Codex skills](https://developers.openai.com/codex/skills)
- [Gemini CLI and Agent Skills codelab](https://codelabs.developers.google.com/gemini-cli/how-to-create-agent-skills-for-gemini-cli)

## Use standalone

Build the site with its real build command, then run from the project root:

```powershell
node "<path-to-ui-regression-qa>/assets/browser-qa.mjs" `
  --dist dist `
  --page "/" --page "/maps/" --page "/account/" `
  --sizes 1440x1000,768x900,390x844,320x700 `
  --themes light,dark `
  --wait 3500 `
  --out qa-report.json
```

Use `--base https://example.com` to test an existing server or a production deployment instead of starting a local server. See `node assets/browser-qa.mjs --help` for all options.

If you installed it for DeepSeek Harness, `<path-to-ui-regression-qa>` is `$env:USERPROFILE\.dsh\skills\ui-regression-qa` on Windows.

Typical additions:

```powershell
--row-selectors ".change-item,.insight-item,.upd-item,.uf-item,.pf-result"
--focus-page "/" --focus-page "/account/"
--axe-mode full
--network-idle 500
--wait-for ".results"
--screenshots "$env:TEMP\qa-shots" --screenshot-full
--strict
```

`--strict` exits with code 1 when a hard flag is found. `--focus-page` uses the first size and theme from the run. The helper records measurements and flags; it does not classify every heuristic as a defect.

### Waiting for late content

- `--wait-for <selector>` waits until the element exists, is visible, and has a non-zero box before continuing. `--wait-for-timeout <ms>` defaults to 15000. A selector that never appears is recorded as a `waitFor` flag.
- `--wait-expression <js>` waits until a JavaScript expression evaluates truthy. `--wait-expression-timeout <ms>` defaults to 15000. Exceptions during polling are retried; a final failure is recorded as a `waitExpression` flag. The expression runs in the page context and is trusted configuration, not sandboxed input. Use it for an application readiness signal such as `window.__APP_READY__ === true` when a selector is not enough.
- `--network-idle <ms>` waits until no **Fetch or XHR** request has been in flight for `<ms>`. Requests with HTTP status 400 or above are treated as finished once their headers arrive, even when the page does not consume the error body. Images, fonts, media, worker scripts, and other background requests are intentionally ignored so lazy-loading pages do not hang the audit. `--network-idle-timeout <ms>` defaults to 10000 and a timeout is a note, not a hard flag.
- Use `--wait-for` or a readiness expression for DOM state that arrives through a worker or another channel the Fetch/XHR tracker cannot see. Selector and expression waits can combine with network idle; they run selector, expression, then network idle, then the extra `--wait`.

`--wait-for` and `--wait-expression` apply to every page in the main matrix unless a page config overrides them. Use a config for pages that need different waits:

```json
{
  "pages": [
    { "path": "/", "waitFor": ".map-card" },
    { "path": "/search/?q=example", "waitFor": ".search-result", "wait": 800 }
  ]
}
```

```powershell
node "<path-to-ui-regression-qa>/assets/browser-qa.mjs" `
  --dist dist `
  --config qa-pages.json `
  --sizes 1440x1000,390x844 --themes light,dark `
  --network-idle 500 --wait 500 `
  --out qa-report.json
```

`--config` accepts either the page array or an object with a `pages` array. Each entry requires `path` and may set `waitFor`, `waitExpression`, `wait` (milliseconds), `steps`, and `assertions`. Entry-level values override the global `--wait-for`, `--wait-expression`, and `--wait`; `"waitFor": null` or `"waitExpression": null` disables the corresponding global wait for that page. Entries from `--page` and `--config` are combined.

`--focus-page` samples use the first size and theme, plus the global `--wait` and network-idle settings; they do not consume global or per-page `waitFor`/`waitExpression` settings, steps, or assertions.

### Interaction steps

Page entries can include a `steps` array. Steps run in order after the page navigation waits and load-time CLS sample, and before the final overflow, DOM, row-click, dialog, axe checks and screenshots. Final checks therefore audit the state created by the steps (for example an opened menu, dialog, or filtered list).

```json
{
  "pages": [
    {
      "path": "/",
      "waitFor": ".menu-button",
      "steps": [
        { "type": "click", "selector": ".menu-button" },
        { "type": "waitFor", "selector": ".menu-panel" },
        { "type": "fill", "selector": "#filter", "value": "dreamin" },
        { "type": "press", "key": "Enter" },
        { "type": "wait", "ms": 200 }
      ]
    }
  ]
}
```

Step types:

- `click` — real mouse press/release at the target center. It scrolls the target into view and fails if the target is hidden, disabled, or covered. Optional `index` (zero-based) selects among multiple matches.
- `waitFor` — waits until the selector is visible. Optional `timeoutMs`; defaults to `--wait-for-timeout`.
- `wait` — pauses for `ms`.
- `fill` — sets an `input`, `textarea`, or `select` through its native value setter and dispatches `input` and `change`. It rejects checkboxes, radios, file inputs, and non-form elements; use `click` for those. Optional `index`.
- `press` — dispatches `Enter`, `Escape`, `Tab`, `Backspace`, `Delete`, `Space`, the arrow keys, `Home`, or `End`. A preceding `fill` leaves the field focused, which is usually what you want before pressing Enter or another key.

Other behavior:

- Steps stop at the first failure. `result.steps` records each attempted step (type, selector, status, duration, error); a failed step also becomes a hard `steps` flag. Later checks still run in the state reached so far.
- Steps are only available through `--config`; `--page` takes paths only. `--focus-page` samples do not execute page steps.
- Steps are aimed at in-page state changes. A step that navigates is not awaited automatically; use separate page entries for page transitions.
- The helper does not store credentials or perform authentication. To audit a signed-in state, attach to an already-authenticated browser with `--cdp` plus `--base`, or prepare the session outside the helper. If you do drive a login form with `fill`/`click`, keep credentials out of committed config files.

### Semantic assertions

Page entries can include an `assertions` array. Assertions run after the steps and before the final overflow/DOM/axe checks; they evaluate the final page state and are reported whether they pass or fail. A failed assertion is a hard `assertions` flag, but all assertions and the remaining checks still run.

Each assertion is an object with at least one condition:

| Condition | Needs selector | Meaning |
|---|---|---|
| `count`, `minCount`, `maxCount` | yes | Matching-element count |
| `textIncludes`, `textEquals` | yes | Whitespace-normalized, case-sensitive element text (default element at `index: 0`) |
| `attribute` + `attributeValue` | yes | Exact attribute value; use `null` to assert the attribute is absent |
| `value` | yes | DOM `value` property of the element |
| `urlIncludes`, `urlEquals` | no | Current document URL |
| `titleIncludes`, `titleEquals` | no | Document title |

Optional fields: `selector`, `index` (zero-based), and `name` (used in the failure summary).

```json
{
  "pages": [
    {
      "path": "/search/?q=example",
      "waitFor": ".search-result",
      "steps": [
        { "type": "click", "selector": ".search-submit" }
      ],
      "assertions": [
        { "name": "search returned results", "selector": ".search-result", "minCount": 1 },
        { "name": "first result matches", "selector": ".search-result a", "textIncludes": "Example" },
        { "name": "URL stayed on search", "urlIncludes": "/search/" }
      ]
    }
  ]
}
```

Each result has `assertions: [{ index, name, ok, failures }]`. The `assertions` flag includes the failed count and first failure; the full detail stays in the result.

These conditions verify rendered DOM, URL, and title only. They do not verify API response bodies, data relationships, persistence, or permissions; keep those assertions in site-owned API/data/journey tests.

### Screenshots

```powershell
--screenshots "$env:TEMP\qa-shots" --screenshot-full
```

`--screenshots <dir>` saves a viewport PNG for every page/size/theme combination. `--screenshot-full` additionally saves a full-page PNG and requires `--screenshots`. Files are named `<page-slug>-<short-hash>-<size>-<theme>-viewport.png` and `-full.png`; the short hash is derived from the page path plus the effective wait, network-idle, and step state, so two states of the same URL do not overwrite each other and a changed step configuration does not silently compare against the wrong baseline. Captures happen after the configured waits and interaction steps, and before the row-click check scrolls the page. Full-page captures are capped at 16000 px and do not necessarily trigger lazy images below the fold.

### Visual comparison

Viewport screenshots can be compared against a baseline directory. Create baselines first without `--visual-baseline`, review them, then compare from a different screenshot directory:

```powershell
# 1. Capture baselines; no comparison yet
node "<path-to-ui-regression-qa>/assets/browser-qa.mjs" `
  --dist dist --page "/" --page "/maps/" `
  --sizes 1440x1000,390x844 --themes light,dark `
  --screenshots .qa/baseline --out .qa/baseline-report.json

# 2. Compare current viewport screenshots
node "<path-to-ui-regression-qa>/assets/browser-qa.mjs" `
  --dist dist --page "/" --page "/maps/" `
  --sizes 1440x1000,390x844 --themes light,dark `
  --screenshots .qa/current `
  --visual-baseline .qa/baseline `
  --visual-diff .qa/diff `
  --out .qa/qa-report.json
```

Options and behavior:

- The current screenshot directory must differ from the baseline directory. `--visual-baseline` requires `--screenshots`, and `--visual-diff` requires `--visual-baseline`.
- Only **viewport** images are compared. Full-page images are still saved when `--screenshot-full` is used, but are for human inspection.
- `--visual-threshold <ratio>` is the maximum changed-pixel fraction, default `0.001` (0.1% of unmasked pixels). `--visual-color-threshold <n>` is the per-channel difference that counts as a changed pixel, default `16` on a 0-255 scale. A pixel changes when its largest RGBA channel delta exceeds the color threshold.
- A missing baseline, a dimension mismatch, an all-masked comparison, or a difference above the threshold creates a hard `visual` flag. Invalid mask selectors create a separate `visualMask` flag. Full metrics are in `result.visual`.
- `--visual-diff <dir>` writes a diff PNG for failed comparisons: changed pixels red, masked regions dark blue, unchanged context dim gray. Update a baseline only by reviewing and replacing the approved file in the baseline directory.

Masks:

- `--visual-mask <selector>` is repeatable; page config `visualMasks` adds selectors for one page. All masks apply to the visual comparison only and each is padded by one pixel.
- Mask rectangles are read from the current page at screenshot time. Mask things that legitimately change between runs (clocks, avatars, active map tiles, randomized content). If layout shifts, masks may not cover the old position, so keep baselines in a stable environment.
- Baselines are tied to browser version, OS, fonts, zoom/device scale, and theme. Compare in the same environment; regenerate baselines after intentional UI changes.
- This is a pixel comparison, not a perceptual or semantic visual judgment. A green visual diff still needs human or design-rule review for visual quality.

## Example report fields

Each combination records the page/final URL, size, theme, selector/expression/network-idle wait results, network diagnostics, step outcomes, assertion results, visual comparison metrics, screenshot paths, CLS and its source entries, overflow metrics, DOM baseline summary, row-click point coverage, active dialog count, axe violations, and uncaught exceptions. `summary.flaggedResults` lists the combinations with hard flags.

Network diagnostics are in `result.network`: `httpErrorCount`, `failedCount`, and capped `httpErrors` / `failed` samples with URL, type, method, status or error text. They cover all request types, including images and APIs, and are **diagnostics, not hard flags by default**; local static builds and expected API errors would otherwise create noise. A canceled request is marked with `canceled: true`. Inspect them, or validate the specific API/data behavior with site-owned tests.

## Tests

Run the suites locally with Node 22+ and Edge/Chrome installed:

```sh
node tests/smoke.mjs
node tests/reliability.mjs
node tests/visual.mjs
```

`smoke.mjs` covers clean/broken flags, row-click coverage, screenshots, a BOM-prefixed per-page config with selector/expression waits, interaction steps, passing semantic assertions, and separate hard flags for failing steps/assertions. `reliability.mjs` covers selector/expression timeouts, the global readiness expression, HTTP error diagnostics, and fail-fast config validation. `visual.mjs` covers baseline creation, pass/fail comparison, missing baselines, diff images, and CLI/page-config masks. GitHub Actions runs all three on Ubuntu with Node 22.

## Files

| Path | Purpose |
|---|---|
| `LICENSE` | MIT project license |
| `CHANGELOG.md` | Version history |
| `SKILL.md` | Agent-facing instructions, acceptance thresholds, and evidence contract |
| `AGENTS.md` | Fallback pointer for agents that read `AGENTS.md` instead of Agent Skills |
| `assets/browser-qa.mjs` | Headless browser QA runner |
| `assets/png-compare.mjs` | Dependency-free PNG decode/encode and viewport pixel comparison |
| `assets/check-dom.js` | Baseline DOM audit script (from the local `anti-ai-frontend` skill) |
| `assets/axe.min.js` | axe-core 4.10.2, MPL-2.0 |
| `references/field-notes.md` | False positives, calibration, and fixes that held up |
| `references/ze-map-site.md` | Concrete recipe for the ZE map site |
| `assets/LICENSE-axe-core.txt` | axe-core license text |
| `tests/` | Fixture pages, smoke, reliability, and visual suites |
| `.github/workflows/ci.yml` | GitHub Actions smoke, reliability, and visual tests |

## Notes

- `check-dom.js` is a copy of the script shipped with the local `anti-ai-frontend` skill; its provenance is recorded in `assets/NOTICE.md`.
- `assets/axe.min.js` is axe-core 4.10.2 under MPL-2.0; the license text is kept next to it.

## License

This repository is licensed under the MIT License. See [LICENSE](LICENSE).

Bundled third-party components retain their own licenses: axe-core 4.10.2 is MPL-2.0 (see `assets/LICENSE-axe-core.txt`).
