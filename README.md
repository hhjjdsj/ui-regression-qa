# ui-regression-qa

A portable **Agent Skill** and standalone browser QA runner for built web UIs.

It packages checks that are easy to skip in manual review:

- responsive horizontal overflow at 320 / 390 / 768 / 1440 px
- color contrast with axe-core
- Cumulative Layout Shift (CLS)
- baseline DOM accessibility from `check-dom.js`
- whole-row click coverage
- keyboard focus samples
- active dialogs and uncaught JS exceptions

The repository root **is** the skill bundle (`ui-regression-qa/`). `SKILL.md` is the agent-facing skill definition; `assets/browser-qa.mjs` is the standalone runner. The frontmatter follows the [Agent Skills specification](https://agentskills.io/specification). Keep the directory name `ui-regression-qa` so it matches the skill name.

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
--strict
```

`--strict` exits with code 1 when a hard flag is found. `--focus-page` uses the first size and theme from the run. The helper records measurements and flags; it does not classify every heuristic as a defect.

## Example report fields

Each combination records the page, size, theme, CLS and its source entries, overflow metrics, DOM baseline summary, row-click point coverage, active dialog count, axe violations, and uncaught exceptions. `summary.flaggedResults` lists the combinations with hard flags.

## Files

| Path | Purpose |
|---|---|
| `LICENSE` | MIT project license |
| `SKILL.md` | Agent-facing instructions, acceptance thresholds, and evidence contract |
| `AGENTS.md` | Fallback pointer for agents that read `AGENTS.md` instead of Agent Skills |
| `assets/browser-qa.mjs` | Headless browser QA runner |
| `assets/check-dom.js` | Baseline DOM audit script (from the local `anti-ai-frontend` skill) |
| `assets/axe.min.js` | axe-core 4.10.2, MPL-2.0 |
| `references/field-notes.md` | False positives, calibration, and fixes that held up |
| `references/ze-map-site.md` | Concrete recipe for the ZE map site |
| `assets/LICENSE-axe-core.txt` | axe-core license text |

## Notes

- `check-dom.js` is a copy of the script shipped with the local `anti-ai-frontend` skill; its provenance is recorded in `assets/NOTICE.md`.
- `assets/axe.min.js` is axe-core 4.10.2 under MPL-2.0; the license text is kept next to it.

## License

This repository is licensed under the MIT License. See [LICENSE](LICENSE).

Bundled third-party components retain their own licenses: axe-core 4.10.2 is MPL-2.0 (see `assets/LICENSE-axe-core.txt`).
