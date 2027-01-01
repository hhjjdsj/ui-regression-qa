---
title: UI QA field notes
---

# UI QA field notes

These notes come from the December 2026 pass over the ZE map site. They are examples and calibration rules, not a permanent list of current defects. Recheck the code and the rendered page before acting on any of them.

## Measure before classifying

- A source-level suspicion is a lead, not a finding. Reproduce it with a rendered page, a named viewport/theme/state, and a measured value.
- Prefer the smallest evidence: a numeric metric, the failing node, the CLS source element, or the exact focus stop.
- Do not turn a heuristic count into a ticket without checking its exceptions. See "Calibration" below.

## CLS is easily contaminated

A clean-browser run of the account page showed a 0.274 shift: a loading line was replaced by the guest form, pushing the footer down. Separately, the map library once showed a falsely high shift when an axe script was injected as a new-document script; a clean profile measured zero. After that, axe was injected only after CLS was read.

Rules:

- Measure CLS with only the layout-shift observer in a fresh tab/profile.
- Inject contrast tooling after reading CLS, or use a separate tab/run for contrast.
- Read CLS after the real async content has settled; include retries for network-backed pages.
- Treat CLS sources as a map to the problem, not as the fix. A CSS `min-height` for one state may leave another state shifting.

## Account-like loading states

The account page initially showed a loading line, then swapped in a guest form or a user panel, changing the page height. The fix kept loading, guest, and user panels as grid items in the same cell. Hidden panels used `visibility: hidden` plus `inert`/`aria-hidden`, not `display: none`, so their height remained reserved. JavaScript only toggled classes/attributes.

Results and tradeoffs:

- Clean local CLS dropped to zero; production measured small residual shifts (0.002–0.009) from late API-backed controls, well below 0.1.
- The shorter state can leave extra space at the end of the page. That is a better failure mode than moving the footer, but record it as a tradeoff.
- The real signed-in state was not available locally. Do not claim it verified unless it was exercised with a real or faithfully mocked account/API.
- Never solve CLS by hiding real content, freezing the footer, or covering the page with a permanent overlay.

## Late-loaded content changes contrast results

The first detail-page axe pass missed video captions. The captions were populated by a later API/script step and only became visible after the initial wait. A production scan with a longer wait found three light-theme failures; the fix switched card captions to theme-aware text and moved dark-overlay labels to a fixed light color.

Rules:

- Search results, workshop metadata, video titles, and API-backed panels may appear after the load event.
- Wait 3.5–5 seconds for those pages, or test against production after deployment.
- A zero in a quick local pass does not prove a zero for the deployed page.

## Whole-row clicks

The lists that should accept a click anywhere in the row were:

- home `.change-item` and `.insight-item`
- changelogs `.upd-item`
- updates `.uf-item`
- search `.pf-result`

The fix stretched the title link with an absolutely positioned `::after` over the row, rather than wrapping the whole row in a new anchor when nested controls existed.

Implementation details that mattered:

- If the title link clips its own text with `overflow: hidden` for ellipsis, move the ellipsis to an inner `<span>` so the `::after` overlay is not clipped.
- Remove same-destination thumbnail/CTA anchors (for example the thumbnail and "view map" links) after adding the stretched title link; otherwise keyboard focus is duplicated and the overlay order is unclear.
- In `.uf-item`, raise `.uf-extra` above the row overlay (`position: relative; z-index`) so its disclosure and inner links remain operable.
- Verify both hit coverage (sample row corners/center with `elementFromPoint`) and a real click on a blank part of the row. A coverage-only assertion can miss a mis-positioned overlay.
- The helper ignores points inside nested interactive controls; the goal is "whole row clickable where the row is the control", not "block every secondary control".

## 320px horizontal overflow

The detail page was 325px wide in a 320px viewport. The immediate source was `.detail-stats`: four min-content columns in a 292px container. A 380px-and-below breakpoint changed it to two columns. Recheck 320, 360, and 390 after the change.

A `scrollWidth` comparison on `documentElement` tells you there is overflow; measure the suspect container for `scrollWidth > clientWidth` before changing layout.

## Contrast checks need both themes and late content

Initial findings named a muted text token, but a full `color-contrast` sweep also found:

- accent-colored link text that did not reach 4.5:1 on light surfaces;
- white labels on orange buttons;
- the dark preview page's own accent buttons and dim labels;
- the late-loaded video captions described above.

The implemented palette pattern was to keep accent fills but add text-safe and on-accent tokens (`--accent-ink`, `--on-accent`). After changing tokens or surfaces, rerun both themes and the pages with late-loaded content.

Do not assume that an axe result of zero on one width/theme is sufficient; check both widths and themes, and inspect computed colors when a manual ratio is borderline.

## Calibration: what not to report casually

- **Focus can live on a parent:** the header search input has no outline of its own; its `.search:focus-within` form changes border and background. The helper reports the nearest focus-within ancestor separately (`ancestorFocus`), because an element-only outline check would call this a false failure. Always look for parent focus styling, custom borders, or skip-link logic before declaring focus absent.
- **Colored left borders:** neutral separators are normal list structure. Only flag a border if it is decorative and competes with content. A scan that catches any one-sided border may be a false positive.
- **Data labels/tags:** map difficulty, tags, and data-status badges encode real data. They are not decorative placeholder chips. Do not remove or restyle them as generic "tags".
- **Skeletons:** server-rendered sites can have no meaningful loading skeleton. Do not add one just to satisfy a checklist. If one already exists, it must match the real final structure.
- **Small targets:** check-dom's 32px signal is advisory. Inline text links are exceptions; 24px is the WCAG 2.5.8 AA minimum and 44px is touch best practice. A page reporting 18–20 small targets may be mostly chips and inline links; inspect samples and impact.
- **Nested dialogs / skeleton counts:** report actual visible state, not DOM count alone. A hidden dialog is not an open one.
- **Heading structure:** duplicate H1 or skipped headings need a DOM-level check; do not infer from visual hierarchy.

## Local server versus production

- A local static server does not provide the worker API. Account pages may show a guest state or API error locally, and local edits may not mirror signed-in production behavior.
- In this project the local static server did not serve `/terr`; the edit page had 15 local image 404s while production images returned 200. Do not report those as broken assets without testing the real origin.
- Use `--base https://ze-map.cn` for a final production check after deployment, with the same page/size/theme that was verified locally.

## Evidence to keep

- exact page path and viewport/theme/state;
- the failing node/selector and measured value;
- CLS entries with source nodes; focus stops with outline/shadow/parent-indicator data; row-click point samples;
- the command/report path and browser used;
- what was not tested (for example, a real signed-in session).

## Tooling notes

- The included `assets/browser-qa.mjs` serves `dist` internally, launches a fresh browser profile, disables cache, reads CLS before injecting axe, and injects the bundled check-dom/axe scripts per page.
- Node 22+ is required for native `fetch`/`WebSocket`; the script was exercised on Node 24.
- If you pass `--base`, the helper does not start a server; ensure that origin is actually running.
- Browser images can still be loading when a page reports a zero row count; wait for the relevant async content or use a longer `--wait`.
