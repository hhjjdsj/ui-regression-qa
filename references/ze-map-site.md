---
title: ZE map site QA recipe
---

# ZE map site — QA recipe

This is the concrete recipe for `E:\Astro-code\ze-map-site` as of 2027-01-01. Verify paths and tools if the project moves. Keep generic runner behavior in `README.md`/`SKILL.md`; the paths, selectors, and local caveats here are intentionally project/machine-specific.

## Build and serve

- Build (PowerShell execution policy may block `npm`; use cmd):

  ```powershell
  cmd /c "npm run build > _build.log 2>&1"
  ```

- The helper can serve `dist` itself, so a manual server is optional. For a manual loopback preview:

  ```powershell
  python -m http.server 8794 --bind 127.0.0.1 --directory dist
  ```

- The build regenerates tracked files. Before committing source changes, restore only the generated **tracked** files, then review anything untracked:

  ```powershell
  git status --short -- src/content/maps data/contributors.json
  git restore -- src/content/maps data/contributors.json
  git status --short -- src/content/maps
  ```

  Do not run `git clean` on `src/content/maps`. Untracked files there may be real map-authoring data, not build artifacts. If you have confirmed that specific untracked paths are generated output, remove only those explicit paths; never clean the whole content directory with `git clean -f`.

- Production: `https://ze-map.cn`. The site supports `?theme=light` and `?theme=dark`.

## Browser

On this machine Edge is at:

```text
C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe
```

The helper auto-detects Edge/Chrome; use `--browser` if that changes. Start with a fresh headless browser; the helper does this and uses a temporary profile.

## Standard run

```powershell
node "$env:USERPROFILE\.dsh\skills\ui-regression-qa\assets\browser-qa.mjs" `
  --dist dist `
  --page "/" `
  --page "/maps/" `
  --page "/maps/ze_dreamin/" `
  --page "/search/?q=%E6%A2%A6%E4%B9%8B%E9%9F%B5" `
  --page "/account/" `
  --page "/changelogs/" `
  --page "/updates/" `
  --page "/edit/ze_dreamin/" `
  --sizes 1440x1000,768x900,390x844,320x700 `
  --themes light,dark `
  --wait 3500 --network-idle 500 `
  --row-selectors ".change-item,.insight-item,.upd-item,.uf-item,.pf-result" `
  --focus-page "/" --focus-page "/account/" --focus-page "/edit/ze_dreamin/" `
  --out "$env:TEMP\ze-map-qa.json"
```

For a quick smoke run while iterating, use fewer pages and only 1440/390 light.

## Per-page waits

Search and other late DOM is more reliable with a visible-selector wait than one fixed delay. The helper accepts a page config; the standard CLI page list and config pages can be combined.

```json
{
  "pages": [
    { "path": "/", "waitFor": ".change-item" },
    { "path": "/maps/" },
    { "path": "/maps/ze_dreamin/", "waitFor": ".detail-stats" },
    {
      "path": "/search/?q=%E6%A2%A6%E4%B9%8B%E9%9F%B5",
      "waitFor": ".pf-result",
      "wait": 800,
      "assertions": [
        { "name": "search results are present", "selector": ".pf-result", "minCount": 1 }
      ]
    },
    { "path": "/account/", "wait": 1500 },
    { "path": "/changelogs/", "waitFor": ".upd-item" },
    { "path": "/updates/", "waitFor": ".uf-item" }
  ]
}
```

```powershell
node "$env:USERPROFILE\.dsh\skills\ui-regression-qa\assets\browser-qa.mjs" `
  --dist dist --config ze-map-qa-pages.json `
  --sizes 1440x1000,390x844 --themes light,dark `
  --network-idle 500 --wait 1000 `
  --row-selectors ".change-item,.insight-item,.upd-item,.uf-item,.pf-result" `
  --focus-page "/" --focus-page "/account/" --focus-page "/edit/ze_dreamin/" `
  --out "$env:TEMP\ze-map-qa.json"
```

For a targeted visual pass, add `--screenshots "$env:TEMP\ze-map-shots" --screenshot-full`. A full matrix of full-page PNGs is large; prefer a smaller page set when capturing.

## Interaction-state example: account menu

The header account trigger is `#am-btn` and its panel is `#am-panel`. Use a separate config when auditing the opened menu so the normal page audit is not changed:

```json
{
  "pages": [
    {
      "path": "/",
      "waitFor": ".change-item",
      "steps": [
        { "type": "click", "selector": "#am-btn" },
        { "type": "waitFor", "selector": "#am-panel" }
      ],
      "assertions": [
        { "name": "account panel is open", "selector": "#am-panel", "attribute": "hidden", "attributeValue": null }
      ]
    }
  ]
}
```

```powershell
node "$env:USERPROFILE\.dsh\skills\ui-regression-qa\assets\browser-qa.mjs" `
  --dist dist --config ze-map-account-menu.json `
  --sizes 1440x1000,390x844 --themes light,dark `
  --out "$env:TEMP\ze-map-account-menu.json"
```

The final checks then run with the account panel open (`dialogs.active` should be 1). On a local static build this panel is the guest/login form; no sign-in is performed. For a signed-in state, launch (or reuse) a browser that already has a session and attach with `--cdp <port>` plus `--base https://ze-map.cn`. The helper does not store credentials.

These assertions only prove the final rendered fact they name (for example, that the search DOM has at least one result or that the account panel is open). They do not prove result relevance, data integrity, or persistence; keep those checks in site-owned API/data tests.

## Known local caveats

- The local static server has no worker API. `/account/` can keep showing a guest/error-ish state or differ from production signed-in behavior. Test the real backend when it matters.
- Local `/api/me?lite=1` requests return 404 from the static server and show up in `result.network.httpErrors`. That is a diagnostic, not a hard flag; do not gate on network diagnostics without ignoring expected local endpoints.
- `/edit/ze_dreamin/` had 15 local image 404s because the simple static server does not serve `/terr`; production image paths returned 200. Do not classify those as product defects without checking production.
- Search uses Pagefind; results arrive asynchronously from a worker. `--network-idle` alone does not see worker Fetch requests, so use a page-specific `waitFor: ".pf-result"` or give it at least 3–4 seconds. If the site later exposes a readiness flag, `waitExpression` is the most direct option.
- Detail pages with videos may fill captions/titles from a later API call. Use a `waitFor` selector for the late block, increase `--wait`, or verify the state on production.
- Use the helper's `--themes` rather than manually appending theme parameters.
- Visual baselines are optional and viewport-only. For this site, compare a small, deterministic page set and mask changing regions (dates, galleries, account timestamps, or other live content); baselines are tied to the local renderer, fonts, and zoom/device scale.

## Current selectors worth checking

| Area | Selector / note |
|---|---|
| Home author changes | `.change-item`; the title link is `.change-map` and stretches across the row. |
| Home recent/new lists | `.insight-item`; title links live in `.insight-main a`. |
| Changelogs | `.upd-item`; title link is `.upd-map`. |
| Updates feed | `.uf-item`; title link is `a.uf-map`; `.uf-extra` sits above the row link. |
| Search results | `.pf-result`; the JS creates the rows after Pagefind responds. |
| Account states | loading `#acc-loading`, guest `#acc-guest`, user `#acc-user`; expected selected state gets `is-shown`, hidden states are inert. |
| Detail stats | `.detail-stats` uses two columns at ≤380px. |

## Verified baseline after the December 2026 fixes

These were measured before the latest content sync; use them as a regression reference, not as an assumption:

- 21 common pages × 390/1440 × light/dark: axe `color-contrast` = 0.
- Map detail at 320px: `documentElement.scrollWidth = 320`, `clientWidth = 320`.
- Account page: clean local CLS 0; production CLS about 0.002 (1440) and 0.009 (390); signed-in state was not available locally.
- Whole-row hit tests: home change/insight rows, changelogs, updates feed, and search results all resolved to their primary link at 1440 and 390; actual clicks navigated.
- Local `/edit/ze_dreamin/` still has the known `/terr` image caveat above.

## Deployment check

Before verifying production, confirm the GitHub Actions deploy run for the commit succeeded. After deploy, rerun a reduced production check:

```powershell
node "$env:USERPROFILE\.dsh\skills\ui-regression-qa\assets\browser-qa.mjs" `
  --base https://ze-map.cn `
  --page "/account/" --page "/maps/ze_dreamin/" --page "/search/?q=%E6%A2%A6" `
  --sizes 1440x1000,390x844 --themes light --network-idle 500 --wait 4000 `
  --out "$env:TEMP\ze-map-live-qa.json"
```

Do not combine production content that requires login with a guest-only check and call the signed-in state verified.

## Quality gate notes (evaluated, not installed)

As of 2027-01-01 the site repository already has:

- `.github/workflows/build-check.yml` on pull requests: content verification, cover checks, build, MDX drift, shader checks, and link checks;
- `.github/workflows/deploy.yml` on `main`: build, Cloudflare deploy, and an HTTP/content smoke test.

It does not currently run browser UI QA. A minimal next step would be a workflow step after `npm run build` that checks out a pinned `ui-regression-qa` commit and runs a small deterministic page set:

```yaml
- name: Browser UI QA
  run: |
    git clone --depth 1 https://github.com/hhjjdsj/ui-regression-qa.git .qa-skill
    node .qa-skill/assets/browser-qa.mjs \
      --dist dist \
      --page "/" --page "/search/?q=%E6%A2%A6%E4%B9%8B%E9%9F%B5" \
      --sizes 1440x1000,390x844 --themes light,dark \
      --wait 3500 --network-idle 500 \
      --row-selectors ".change-item,.uf-item,.pf-result" \
      --strict --out ui-qa.json
```

Pin a full commit hash when this is installed rather than cloning a moving branch, and upload `ui-qa.json` as a workflow artifact. Start with selector/assertion checks; add visual baselines only after the page set is stable and dynamic regions have masks. Leave `/edit/ze_dreamin/` out until the known local `/terr` image 404 behavior is verified on the runner. A PR comment/report is a separate formatter step (requires `pull-requests: write`); the runner itself outputs JSON and summary flags, not a comment.
