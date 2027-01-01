#!/usr/bin/env node
/**
 * ui-regression-qa — browser checks for a locally served web UI.
 *
 * Requires Node 22+ and an installed Chromium browser (Edge or Chrome).
 * By default it serves --dist on a free loopback port and launches a fresh
 * headless browser; it closes both before exiting.
 *
 * The skill's SKILL.md documents the full workflow. Run --help for options.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL_DIR = path.resolve(HERE, '..');
const argv = process.argv.slice(2);

const has = (name) => argv.includes(name);
const arg = (name, fallback = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const argsOf = (name) => {
  const out = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] !== name) continue;
    const value = argv[i + 1];
    if (value && !value.startsWith('--')) out.push(value);
  }
  return out;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function usage() {
  console.log(`ui-regression-qa browser-qa.mjs

Usage:
  node browser-qa.mjs --dist dist --page / --page /maps/ [options]

Core options:
  --dist <dir>             Static site directory. Default: dist (used when --base is omitted).
  --base <url>             Existing site origin, e.g. http://127.0.0.1:8794 or https://example.com.
                           When set, no local server is started and --dist is ignored.
  --page <path>            Page path to test; repeat for each page. Query strings are allowed.
  --sizes <list>           Comma-separated WIDTHxHEIGHT list. Default: 1440x1000,390x844
  --themes <list>          Comma-separated values appended as ?theme=<value>. Default: light.
                           Use "none" to append no theme parameter.
  --wait <ms>              Extra wait after the load event for late data. Default: 2500.

Browser:
  --browser <path|name>    Edge/Chrome executable. Auto-detected when omitted.
  --cdp <port>             Attach to an existing browser instead of launching one.
                           The caller is responsible for closing that browser.

Checks:
  --check-dom <path|off>   Baseline DOM audit script. Default: bundled assets/check-dom.js
  --axe <path|off>         axe-core script. Default: bundled assets/axe.min.js
  --axe-mode <contrast|full>  contrast = color-contrast rule only. full = all axe rules. Default: contrast.
  --row-selectors <list>   Comma-separated row selectors for full-row hit-area checks.
                           Example: .change-item,.insight-item,.upd-item,.uf-item,.pf-result
  --focus-page <path>      Optional page for a Tab-order/focus-visibility sample; repeat for more.

Output:
  --out <file>             Write the JSON report to this file and print a compact summary.
                           Without --out, JSON is printed to stdout.
  --strict                 Exit 1 when a hard flag is present.
  --help                   Show this help.

Requires Node 22+ (native fetch and WebSocket).`);
}

if (has('--help') || has('-h')) {
  usage();
  process.exit(0);
}

function fatal(message) {
  console.error(`ui-regression-qa: ${message}`);
  process.exit(1);
}

const PAGES = argsOf('--page');
if (!PAGES.length) fatal('At least one --page is required.');
const THEMES = (arg('--themes', 'light') || 'none').split(',').map((x) => x.trim()).filter(Boolean);
const THEME_LIST = THEMES.length ? THEMES : ['none'];
const OUT = arg('--out');
const STRICT = has('--strict');
const BASE_ARG = arg('--base');
const DIST_ARG = arg('--dist', 'dist');
let BASE = BASE_ARG ? new URL(BASE_ARG).href.replace(/\/$/, '') : null;
const WAIT_MS = Math.max(0, Number(arg('--wait', '2500')));
const LOAD_TIMEOUT_MS = Math.max(1000, Number(arg('--load-timeout', '30000')));
const FOCUS_PAGES = argsOf('--focus-page');
const FOCUS_STOPS = Math.max(1, Number(arg('--focus-stops', '8')));
const ROW_SELECTORS = (arg('--row-selectors', '') || '').split(',').map((x) => x.trim()).filter(Boolean);
const BROWSER_ARG = arg('--browser', process.env.UI_QA_BROWSER || process.env.DESIGN_QA_BROWSER || null);
const CDP_ARG = arg('--cdp', null);
const AXE_MODE = arg('--axe-mode', 'contrast');
if (!['contrast', 'full'].includes(AXE_MODE)) fatal('--axe-mode must be contrast or full.');

function parseSizes(value) {
  const list = String(value || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!list.length) fatal('--sizes is empty.');
  return list.map((token) => {
    const m = /^(\d+)(?:x(\d+))?$/.exec(token);
    if (!m) fatal(`Invalid size "${token}". Use WIDTHxHEIGHT, e.g. 1440x1000.`);
    const width = Number(m[1]);
    const height = Number(m[2] || (width <= 480 ? 800 : 900));
    if (width < 200 || height < 200) fatal(`Size "${token}" is too small.`);
    return { width, height, label: `${width}x${height}` };
  });
}

function resolveAsset(value, filename) {
  if (value === 'off') return null;
  if (value) return path.resolve(value);
  const candidate = path.join(HERE, filename);
  return fs.existsSync(candidate) ? candidate : null;
}

const SIZES = parseSizes(arg('--sizes', '1440x1000,390x844'));
let DIST = null;
let serverHandle = null;
let cdp = null;
let browserHandle = null;
let tempProfile = null;
let axePath = null;
let checkDomPath = null;
let axeSource = null;
let checkDomSource = null;

const NO_AXE = has('--no-axe');
const NO_CHECK_DOM = has('--no-check-dom');

function urlFor(page, theme) {
  const u = new URL(page, BASE.endsWith('/') ? BASE : `${BASE}/`);
  if (theme && theme !== 'none') u.searchParams.set('theme', theme);
  return u.href;
}

/* ----------------------------------------------------------------------------
 * Static server
 * ------------------------------------------------------------------------- */

const MIME = new Map(Object.entries({
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
}));

function sendText(res, status, message) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(message);
}

function startStaticServer(root) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendText(res, 405, 'Method Not Allowed');
        return;
      }
      let requestUrl;
      try {
        requestUrl = new URL(req.url || '/', 'http://127.0.0.1');
      } catch {
        sendText(res, 400, 'Bad Request');
        return;
      }
      let pathname;
      try {
        pathname = decodeURIComponent(requestUrl.pathname);
      } catch {
        sendText(res, 400, 'Bad Request');
        return;
      }
      if (pathname.includes('\0')) {
        sendText(res, 400, 'Bad Request');
        return;
      }

      const filePath = path.resolve(root, `.${pathname}`);
      const rel = path.relative(root, filePath);
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        sendText(res, 403, 'Forbidden');
        return;
      }

      let stat;
      try {
        stat = fs.statSync(filePath);
      } catch {
        sendText(res, 404, 'Not Found');
        return;
      }

      if (stat.isDirectory()) {
        if (!requestUrl.pathname.endsWith('/')) {
          res.writeHead(301, { Location: `${requestUrl.pathname}/${requestUrl.search}`, 'Cache-Control': 'no-store' });
          res.end();
          return;
        }
        const indexPath = path.join(filePath, 'index.html');
        try {
          stat = fs.statSync(indexPath);
        } catch {
          sendText(res, 404, 'Not Found');
          return;
        }
        serveFile(indexPath, stat);
        return;
      }

      serveFile(filePath, stat);

      function serveFile(file, fileStat) {
        const contentType = MIME.get(path.extname(file).toLowerCase()) || 'application/octet-stream';
        res.writeHead(200, {
          'Content-Type': contentType,
          'Content-Length': fileStat.size,
          'Cache-Control': 'no-store',
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        const stream = fs.createReadStream(file);
        stream.on('error', () => res.destroy());
        stream.pipe(res);
      }
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({
        server,
        root,
        base: `http://127.0.0.1:${server.address().port}`,
      });
    });
  });
}

/* ----------------------------------------------------------------------------
 * Browser launch and CDP
 * ------------------------------------------------------------------------- */

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = s.address().port;
      s.close(() => resolve(port));
    });
  });
}

function findBrowser() {
  const preferred = BROWSER_ARG;
  if (preferred) {
    if (path.isAbsolute(preferred) && !fs.existsSync(preferred)) {
      fatal(`Browser not found: ${preferred}`);
    }
    return preferred;
  }
  const candidates = process.platform === 'win32'
    ? [
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      ]
    : process.platform === 'darwin'
      ? [
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        ]
      : [
          '/usr/bin/google-chrome',
          '/usr/bin/chromium',
          '/usr/bin/chromium-browser',
          '/usr/bin/microsoft-edge',
        ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) fatal('No Chromium browser found. Pass --browser <path> or set UI_QA_BROWSER.');
  return found;
}

async function waitForCdp(port, timeoutMs, stderrText, exited) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    if (exited()) {
      throw new Error(`Browser exited before DevTools became ready.${stderrText() ? `\n${stderrText()}` : ''}`);
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) });
      if (res.ok) return;
    } catch (error) {
      lastError = error;
    }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for DevTools on port ${port}${lastError ? `: ${lastError.message}` : ''}`);
}

async function launchBrowser() {
  const executable = findBrowser();
  tempProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-regression-qa-'));
  const port = await freePort();
  const args = [
    '--headless=new',
    `--remote-debugging-port=${port}`,
    '--remote-allow-origins=*',
    `--user-data-dir=${tempProfile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-sync',
    'about:blank',
  ];
  if (process.platform !== 'win32') args.unshift('--no-sandbox');
  let stderr = '';
  let didExit = false;
  const child = spawn(executable, args, {
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
  });
  child.on('exit', () => { didExit = true; });
  child.on('error', (error) => {
    didExit = true;
    stderr += `\nspawn: ${error.message}`;
  });
  child.stderr?.on('data', (chunk) => {
    if (stderr.length < 4000) stderr += chunk.toString();
  });
  await waitForCdp(port, 30000, () => stderr.trim(), () => didExit);
  return { executable, port, child, cdpBase: `http://127.0.0.1:${port}` };
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`${url} returned HTTP ${res.status}`);
  return res.json();
}

async function connectCdp(cdpBase) {
  const tabs = await fetchJson(`${cdpBase}/json/list`);
  let tab = tabs.find((item) => item.type === 'page');
  if (!tab) {
    tab = await fetchJson(`${cdpBase}/json/new?about:blank`, { method: 'PUT' });
  }
  if (!tab?.webSocketDebuggerUrl) throw new Error('No debuggable page target was found.');
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('WebSocket connection to DevTools failed.')), { once: true });
  });

  let seq = 0;
  const pending = new Map();
  const loadWaiters = new Set();
  const state = { exceptions: [] };

  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id) {
      const waiter = pending.get(message.id);
      if (!waiter) return;
      pending.delete(message.id);
      if (message.error) waiter.reject(new Error(`${waiter.method}: ${message.error.message}`));
      else waiter.resolve(message.result);
      return;
    }
    if (message.method === 'Page.loadEventFired') {
      for (const waiter of [...loadWaiters]) waiter.resolve(true);
      loadWaiters.clear();
    } else if (message.method === 'Runtime.exceptionThrown') {
      const detail = message.params?.exceptionDetails;
      const text = detail?.exception?.description || detail?.text || 'Uncaught exception';
      state.exceptions.push(String(text).split('\n')[0].slice(0, 300));
    }
  });

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    seq += 1;
    pending.set(seq, { resolve, reject, method });
    ws.send(JSON.stringify({ id: seq, method, params }));
  });

  async function evaluate(expression) {
    const reply = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (reply.exceptionDetails) {
      throw new Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text || 'Evaluation failed.');
    }
    return reply.result?.value;
  }

  function waitForLoad(timeoutMs) {
    let resolveWaiter;
    let timer;
    const entry = {
      resolve(value) {
        clearTimeout(timer);
        loadWaiters.delete(entry);
        resolveWaiter(value);
      },
    };
    const promise = new Promise((resolve) => { resolveWaiter = resolve; });
    loadWaiters.add(entry);
    timer = setTimeout(() => {
      if (loadWaiters.delete(entry)) resolveWaiter(false);
    }, timeoutMs);
    return { promise, cancel: () => entry.resolve(false) };
  }

  async function navigate(url) {
    state.exceptions = [];
    const load = waitForLoad(LOAD_TIMEOUT_MS);
    const result = await send('Page.navigate', { url });
    if (result.errorText) {
      load.cancel();
      throw new Error(`Navigation failed for ${url}: ${result.errorText}`);
    }
    const loaded = await load.promise;
    await sleep(WAIT_MS);
    return { loaded, errorText: result.errorText || null };
  }

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Network.clearBrowserCache');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: CLS_OBSERVER });

  async function closeBrowser() {
    try {
      await Promise.race([send('Browser.close'), sleep(1500)]);
    } catch { /* browser may already be gone */ }
  }

  return { ws, send, evaluate, navigate, state, closeBrowser };
}

const CLS_OBSERVER = `(() => {
  window.__cls = 0;
  window.__clsEntries = [];
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.hadRecentInput) continue;
        window.__cls += entry.value;
        window.__clsEntries.push({
          value: +entry.value.toFixed(5),
          start: Math.round(entry.startTime),
          sources: (entry.sources || []).slice(0, 3).map((s) => s.node ? (s.node.tagName + (s.node.className ? '.' + String(s.node.className).split(/\\s+/)[0] : '')) : 'unknown'),
        });
      }
    }).observe({ type: 'layout-shift', buffered: true });
  } catch (e) {}
})();`;

/* ----------------------------------------------------------------------------
 * Page checks
 * ------------------------------------------------------------------------- */

function compactDom(dom) {
  const count = (arr) => Array.isArray(arr) ? arr.length : 0;
  const sample = (arr, n = 5) => Array.isArray(arr) ? arr.slice(0, n) : [];
  return {
    url: dom.url,
    viewport: dom.viewport,
    horizontalOverflow: dom.horizontalOverflow,
    overflowElements: { count: count(dom.overflowElements), samples: sample(dom.overflowElements) },
    brokenImages: { count: count(dom.brokenImages), samples: sample(dom.brokenImages) },
    missingAlt: { count: count(dom.missingAlt), samples: sample(dom.missingAlt) },
    unlabeledFields: { count: count(dom.unlabeledFields), samples: sample(dom.unlabeledFields) },
    unnamedInteractive: { count: count(dom.unnamedInteractive), samples: sample(dom.unnamedInteractive) },
    smallTargets: { count: count(dom.smallTargets), samples: sample(dom.smallTargets) },
    tinyText: { count: count(dom.tinyText), samples: sample(dom.tinyText) },
    headings: {
      h1Count: dom.headings?.h1Count ?? null,
      skippedHeadings: dom.headings?.skippedHeadings ?? [],
      sequence: (dom.headings?.sequence ?? []).slice(0, 20),
    },
    duplicateIds: { count: count(dom.duplicateIds), samples: sample(dom.duplicateIds) },
  };
}

const ROW_HELPER = `(selectors) => {
  const label = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.') : '');
  const interactiveSel = 'a[href], button, summary, details, input, select, textarea, [role="button"], [tabindex]';
  const out = [];
  for (const selector of selectors) {
    const stat = { selector, rows: 0, withPrimary: 0, points: 0, covered: 0, exempt: 0, failed: 0, samples: [] };
    let rows;
    try { rows = [...document.querySelectorAll(selector)]; } catch { stat.error = 'invalid selector'; out.push(stat); continue; }
    stat.rows = rows.length;
    for (const row of rows) {
      const primary = row.matches?.('a[href]') ? row : row.querySelector('a[href]');
      if (!primary) continue;
      stat.withPrimary += 1;
      row.scrollIntoView({ block: 'center', inline: 'nearest' });
      const r = row.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const top = Math.max(r.top, 0);
      const bottom = Math.min(r.bottom, innerHeight);
      if (bottom - top < 2) continue;
      const left = Math.max(r.left, 0);
      const right = Math.min(r.right, innerWidth);
      if (right - left < 2) continue;
      const xs = [left + 5, (left + right) / 2, right - 5];
      const ys = [top + 5, (top + bottom) / 2, bottom - 5];
      const points = [[xs[0], ys[0]], [xs[2], ys[0]], [xs[1], ys[1]], [xs[0], ys[2]], [xs[2], ys[2]]];
      for (const [x, y] of points) {
        const el = document.elementFromPoint(x, y);
        if (!el) continue;
        stat.points += 1;
        const anchor = el.closest('a[href]');
        if (anchor && (anchor === primary || anchor.href === primary.href)) {
          stat.covered += 1;
          continue;
        }
        const nested = el.closest(interactiveSel);
        if (nested && row.contains(nested)) {
          stat.exempt += 1;
          continue;
        }
        stat.failed += 1;
        if (stat.samples.length < 5) stat.samples.push({ point: [Math.round(x), Math.round(y)], element: label(el) });
      }
    }
    stat.pass = stat.points > 0 && stat.failed === 0;
    out.push(stat);
  }
  return out;
}`;

async function runChecks(page, theme, size) {
  const result = {
    page,
    theme,
    size: size.label,
    url: null,
    loadTimedOut: false,
    cls: null,
    overflow: null,
    dom: null,
    rowClicks: [],
    dialogs: null,
    axe: null,
    exceptions: [],
    flags: {},
    notes: [],
  };
  const url = urlFor(page, theme);
  result.url = url;
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: size.width,
    height: size.height,
    deviceScaleFactor: 1,
    mobile: size.width < 600,
  });
  const nav = await cdp.navigate(url);
  result.loadTimedOut = !nav.loaded;
  if (!nav.loaded) result.notes.push('Page load event timed out; results may be incomplete.');

  const clsRaw = await cdp.evaluate("JSON.stringify({ value: +(window.__cls || 0).toFixed(5), entries: (window.__clsEntries || []).slice(-10) })");
  result.cls = JSON.parse(clsRaw);
  const overflow = await cdp.evaluate("({ docScrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, bodyScrollWidth: document.body.scrollWidth })");
  result.overflow = {
    ...overflow,
    overflowing: overflow.docScrollWidth > overflow.clientWidth + 1,
  };

  if (checkDomSource) {
    try {
      const dom = await cdp.evaluate(checkDomSource);
      result.dom = dom ? compactDom(dom) : null;
    } catch (error) {
      result.domError = error.message;
    }
  }

  if (ROW_SELECTORS.length) {
    try {
      result.rowClicks = await cdp.evaluate(`(${ROW_HELPER})(${JSON.stringify(ROW_SELECTORS)})`);
    } catch (error) {
      result.rowError = error.message;
    }
  }

  result.dialogs = await cdp.evaluate(`(() => {
    const open = [...document.querySelectorAll('dialog[open], [role="dialog"]:not([hidden]), [aria-modal="true"]')].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    return { active: open.length };
  })()`);

  if (axeSource) {
    try {
      await cdp.evaluate(axeSource);
      const axeOptions = AXE_MODE === 'full'
        ? { resultTypes: ['violations'] }
        : { runOnly: { type: 'rule', values: ['color-contrast'] }, resultTypes: ['violations'] };
      const raw = await cdp.evaluate(`(async () => {
        const r = await axe.run(document, ${JSON.stringify(axeOptions)});
        return JSON.stringify({
          violations: r.violations.map((v) => ({
            id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length,
            samples: v.nodes.slice(0, 2).map((n) => ({ target: n.target, html: n.html.slice(0, 180), failure: String(n.failureSummary || '').replace(/\\n/g, ' ').slice(0, 240) })),
          })),
        });
      })()`);
      const parsed = JSON.parse(raw);
      result.axe = { mode: AXE_MODE, count: parsed.violations.length, violations: parsed.violations };
    } catch (error) {
      result.axe = { mode: AXE_MODE, error: error.message };
    }
  }

  result.exceptions = [...cdp.state.exceptions];
  const flags = {};
  if (result.overflow.overflowing) flags.overflow = `${result.overflow.docScrollWidth}px > ${result.overflow.clientWidth}px`;
  if (result.cls.value > 0.1) flags.cls = result.cls.value;
  if (result.dom) {
    if (result.dom.brokenImages.count) flags.brokenImages = result.dom.brokenImages.count;
    if (result.dom.missingAlt.count) flags.missingAlt = result.dom.missingAlt.count;
    if (result.dom.unlabeledFields.count) flags.unlabeledFields = result.dom.unlabeledFields.count;
    if (result.dom.unnamedInteractive.count) flags.unnamedInteractive = result.dom.unnamedInteractive.count;
    if (result.dom.headings.skippedHeadings.length) flags.skippedHeadings = result.dom.headings.skippedHeadings;
    if (result.dom.duplicateIds.count) flags.duplicateIds = result.dom.duplicateIds.count;
  }
  if (result.rowClicks.some((row) => row.failed > 0)) {
    flags.rowClicks = result.rowClicks.filter((row) => row.failed > 0).map((row) => `${row.selector}:${row.failed}`).join(', ');
  }
  if (result.rowError) flags.rowError = result.rowError.slice(0, 120);
  if (result.dialogs.active > 1) flags.dialogs = result.dialogs.active;
  if (result.axe && result.axe.count > 0) flags.axe = result.axe.count;
  if (result.axe && result.axe.error) flags.axeError = result.axe.error.slice(0, 120);
  if (result.domError) flags.domError = result.domError.slice(0, 120);
  if (result.exceptions.length) flags.exceptions = result.exceptions.slice(0, 3);
  result.flags = flags;

  return result;
}

async function runFocusPage(page) {
  const size = SIZES[0];
  const theme = THEME_LIST[0];
  const url = urlFor(page, theme);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: size.width,
    height: size.height,
    deviceScaleFactor: 1,
    mobile: size.width < 600,
  });
  await cdp.navigate(url);
  await cdp.evaluate('document.activeElement && document.activeElement.blur && document.activeElement.blur()');
  const stops = [];
  for (let i = 0; i < FOCUS_STOPS; i += 1) {
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
    await sleep(80);
    stops.push(await cdp.evaluate(`(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return { tag: 'BODY' };
      const cs = getComputedStyle(el);
      let parentIndicator = false;
      let ancestorFocus = null;
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        if (!p.matches(':focus-within')) continue;
        const pcs = getComputedStyle(p);
        if (pcs.outlineStyle !== 'none' || pcs.boxShadow !== 'none') parentIndicator = true;
        if (!ancestorFocus) {
          ancestorFocus = {
            tag: p.tagName,
            id: p.id,
            cls: String(p.className || '').split(/\\s+/)[0],
            outline: pcs.outlineStyle + ' ' + pcs.outlineWidth,
            shadow: pcs.boxShadow === 'none' ? 'none' : 'yes',
            borderColor: pcs.borderColor,
            backgroundColor: pcs.backgroundColor,
          };
        }
      }
      return {
        tag: el.tagName,
        id: el.id,
        cls: String(el.className || '').split(/\\s+/)[0],
        text: (el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 60),
        aria: el.getAttribute('aria-label') || '',
        focusVisible: el.matches(':focus-visible'),
        outline: cs.outlineStyle + ' ' + cs.outlineWidth,
        shadow: cs.boxShadow === 'none' ? 'none' : 'yes',
        parentIndicator,
        ancestorFocusWithin: Boolean(ancestorFocus),
        ancestorFocus,
      };
    })()`));
  }
  return { page, url, stops };
}

async function main() {
  if (!BASE) {
    DIST = path.resolve(DIST_ARG);
    if (!fs.existsSync(DIST) || !fs.statSync(DIST).isDirectory()) {
      fatal(`--dist directory not found: ${DIST}`);
    }
  }

  if (!NO_AXE) {
    axePath = resolveAsset(arg('--axe', null), 'axe.min.js');
    if (axePath) {
      if (!fs.existsSync(axePath)) fatal(`axe script not found: ${axePath}`);
      axeSource = fs.readFileSync(axePath, 'utf8');
    }
  }
  if (!NO_CHECK_DOM) {
    checkDomPath = resolveAsset(arg('--check-dom', null), 'check-dom.js');
    if (checkDomPath) {
      if (!fs.existsSync(checkDomPath)) fatal(`check-dom script not found: ${checkDomPath}`);
      checkDomSource = fs.readFileSync(checkDomPath, 'utf8');
    }
  }

  if (CDP_ARG) {
    if (!BASE) fatal('--cdp requires --base (or use the bundled browser with --dist).');
    cdp = await connectCdp(`http://127.0.0.1:${Number(CDP_ARG)}`);
  } else {
    if (!BASE) {
      serverHandle = await startStaticServer(DIST);
      BASE = serverHandle.base;
    }
    browserHandle = await launchBrowser();
    cdp = await connectCdp(browserHandle.cdpBase);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    meta: {
      base: BASE,
      dist: DIST,
      pages: PAGES,
      sizes: SIZES,
      themes: THEME_LIST,
      waitMs: WAIT_MS,
      node: process.version,
      axe: axeSource ? { path: axePath, mode: AXE_MODE } : null,
      checkDom: checkDomSource ? checkDomPath : null,
      rowSelectors: ROW_SELECTORS,
      focusPages: FOCUS_PAGES,
      browser: browserHandle?.executable || null,
      externalCdp: CDP_ARG ? Number(CDP_ARG) : null,
    },
    warnings: [],
    results: [],
    focus: [],
  };

  if (!BASE) fatal('No base URL available.');
  if (!axeSource) report.warnings.push('axe-core is not available; contrast checks were skipped.');
  if (!checkDomSource) report.warnings.push('check-dom.js is not available; baseline DOM checks were skipped.');

  for (const page of PAGES) {
    for (const theme of THEME_LIST) {
      for (const size of SIZES) {
        process.stderr.write(`QA ${page} | ${size.label} | ${theme}\n`);
        const result = await runChecks(page, theme, size);
        report.results.push(result);
      }
    }
  }

  for (const page of FOCUS_PAGES) {
    process.stderr.write(`QA focus ${page}\n`);
    report.focus.push(await runFocusPage(page));
  }

  report.summary = {
    combinations: report.results.length,
    flagged: report.results.filter((r) => Object.keys(r.flags).length > 0).length,
    flaggedResults: report.results
      .filter((r) => Object.keys(r.flags).length > 0)
      .map((r) => ({ page: r.page, size: r.size, theme: r.theme, flags: r.flags })),
  };

  const text = JSON.stringify(report, null, 2);
  if (OUT) {
    const outPath = path.resolve(OUT);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${text}\n`);
    console.log(`Wrote ${outPath}`);
    for (const row of report.summary.flaggedResults) {
      console.log(`FLAG ${row.page} ${row.size} ${row.theme}: ${JSON.stringify(row.flags)}`);
    }
    if (!report.summary.flaggedResults.length) console.log('No hard flags.');
  } else {
    console.log(text);
  }
  if (STRICT && report.summary.flaggedResults.length) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  console.error(`ui-regression-qa error: ${error instanceof Error ? error.stack || error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  if (cdp) {
    if (browserHandle) await cdp.closeBrowser().catch(() => {});
    try { cdp.ws.close(); } catch {}
  }
  if (browserHandle) {
    await sleep(400);
    try {
      if (browserHandle.child.exitCode === null) browserHandle.child.kill();
    } catch {}
    await new Promise((resolve) => {
      if (browserHandle.child.exitCode !== null) {
        resolve();
        return;
      }
      browserHandle.child.once('exit', resolve);
      setTimeout(resolve, 2000);
    });
  }
  if (serverHandle) {
    await new Promise((resolve) => {
      try { serverHandle.server.closeAllConnections?.(); } catch {}
      serverHandle.server.close(() => resolve());
      setTimeout(resolve, 1000);
    });
  }
  if (tempProfile) {
    await sleep(200);
    try { fs.rmSync(tempProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {}
  }
}
