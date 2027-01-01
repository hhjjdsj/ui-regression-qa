# ui-regression-qa

A DeepSeek Harness skill for repeatable browser QA on a built web UI. It packages the checks that are easy to skip in manual review:

- responsive horizontal overflow at 320 / 390 / 768 / 1440 px
- color contrast with axe-core
- Cumulative Layout Shift (CLS)
- baseline DOM accessibility from `check-dom.js`
- whole-row click coverage
- keyboard focus samples
- active dialogs and uncaught JS exceptions

The repository root **is** the skill bundle. `SKILL.md` is the agent-facing skill definition; `assets/browser-qa.mjs` is the standalone runner.

## Requirements

- Node.js **22+** (native `fetch` and `WebSocket`)
- Microsoft Edge or Google Chrome installed locally

No npm install is needed. The browser checks run through the DevTools protocol. The helper serves a static `dist` directory itself, launches a fresh headless browser with a temporary profile, disables the browser cache, and closes both again.

## Install for DeepSeek Harness

Clone the repository into the user skill directory (the checkout folder name must be `ui-regression-qa`):

```powershell
# Windows PowerShell
git clone https://github.com/hhjjdsj/ui-regression-qa.git "$env:USERPROFILE\.dsh\skills\ui-regression-qa"
```

```sh
# macOS / Linux
git clone https://github.com/hhjjdsj/ui-regression-qa.git ~/.dsh/skills/ui-regression-qa
```

If the skill directory already exists, pull instead of cloning into it. New sessions will discover it as `ui-regression-qa`.

## Use standalone

Build the site with its real build command, then run from the project root:

```powershell
node "$env:USERPROFILE\.dsh\skills\ui-regression-qa\assets\browser-qa.mjs" `
  --dist dist `
  --page "/" --page "/maps/" --page "/account/" `
  --sizes 1440x1000,768x900,390x844,320x700 `
  --themes light,dark `
  --wait 3500 `
  --out qa-report.json
```

Use `--base https://example.com` to test an existing server or a production deployment instead of starting a local server. See `node assets/browser-qa.mjs --help` for all options.

Typical additions:

```powershell
--row-selectors ".change-item,.insight-item,.upd-item,.uf-item,.pf-result"
--focus-page "/" --focus-page "/account/"
--axe-mode full
--strict
```

`--strict` exits with code 1 when a hard flag is found. `--focus-page` uses the first size and theme from the run. The helper records measurements and flags; it does not classify every heuristic as a defect.

## Example report fields

Each combination records the page, size, theme, CLS and its source entries, overflow metrics, DOM baseline summary, row-click point coverage, active dialog count, axe violations, and uncaught exceptions. `summary.flaggedResults` lists the combinations with hard flags.

## Files

| Path | Purpose |
|---|---|
| `SKILL.md` | Agent-facing instructions, acceptance thresholds, and evidence contract |
| `assets/browser-qa.mjs` | Headless browser QA runner |
| `assets/check-dom.js` | Baseline DOM audit script (from the local `anti-ai-frontend` skill) |
| `assets/axe.min.js` | axe-core 4.10.2, MPL-2.0 |
| `references/field-notes.md` | False positives, calibration, and fixes that held up |
| `references/ze-map-site.md` | Concrete recipe for the ZE map site |
| `assets/LICENSE-axe-core.txt` | axe-core license text |

## Notes

- `check-dom.js` is a copy of the script shipped with the local `anti-ai-frontend` skill; its provenance is recorded in `assets/NOTICE.md`.
- `assets/axe.min.js` is axe-core 4.10.2 under MPL-2.0; the license text is kept next to it.
- No project-wide license has been selected for this repository yet. Add one before redistributing if you want to grant reuse rights.
