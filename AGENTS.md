# ui-regression-qa

This repository packages the portable Agent Skill **`ui-regression-qa`**. If your agent supports Agent Skills, load `SKILL.md`. Otherwise, use `SKILL.md` as your instructions when the task is browser QA or regression checking for a web UI.

Quick orientation:

- Skill instructions: `SKILL.md`
- Checks runner: `assets/browser-qa.mjs`
- Requirements: Node.js 22+ and a local Edge or Chrome browser
- Typical command (from a project whose built output is in `dist/`):

  ```powershell
  node "assets/browser-qa.mjs" --dist dist --page "/" --sizes 1440x1000,390x844 --themes light --out qa-report.json
  ```

- The helper serves `dist`, launches a fresh headless browser, runs DOM / contrast / CLS / focus / row-click checks, writes its report, and closes both again.
- Per-page `--config` entries can set `waitFor`, `wait`, in-page interaction `steps`, and semantic `assertions`; the final checks and screenshots run after those steps. Run `node tests/smoke.mjs` to exercise the features.
- Optional visual baselines: capture `--screenshots` once, then use `--visual-baseline` with a separate current screenshot directory and `--visual-diff` for failures. Only viewport images are compared; dynamic areas need `--visual-mask` or page `visualMasks`.
- It records evidence; it does not make design decisions. Do not turn a heuristic or a personal preference into a defect without reproducing it.
- Do not change the product under test unless the user asked for a fix; this repository is QA tooling, not a redesign brief.

See `README.md` for host installation locations and `references/field-notes.md` for calibration rules.
