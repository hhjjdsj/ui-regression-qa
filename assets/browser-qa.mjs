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
import { createHash } from 'node:crypto';
import { comparePngs } from './png-compare.mjs';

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
// Fetch/XHR are the requests that produce late page data; images, fonts,
// media, and worker-script loads would keep a headless audit waiting forever.
const NETWORK_IDLE_TYPES = new Set(['Fetch', 'XHR']);
const STEP_KEYS = new Map([
  ['enter', { key: 'Enter', code: 'Enter', virtualKeyCode: 13, text: '\r' }],
  ['escape', { key: 'Escape', code: 'Escape', virtualKeyCode: 27 }],
  ['tab', { key: 'Tab', code: 'Tab', virtualKeyCode: 9 }],
  ['backspace', { key: 'Backspace', code: 'Backspace', virtualKeyCode: 8 }],
  ['delete', { key: 'Delete', code: 'Delete', virtualKeyCode: 46 }],
  ['space', { key: ' ', code: 'Space', virtualKeyCode: 32, text: ' ' }],
  ['arrowup', { key: 'ArrowUp', code: 'ArrowUp', virtualKeyCode: 38 }],
  ['arrowdown', { key: 'ArrowDown', code: 'ArrowDown', virtualKeyCode: 40 }],
  ['arrowleft', { key: 'ArrowLeft', code: 'ArrowLeft', virtualKeyCode: 37 }],
  ['arrowright', { key: 'ArrowRight', code: 'ArrowRight', virtualKeyCode: 39 }],
  ['home', { key: 'Home', code: 'Home', virtualKeyCode: 36 }],
  ['end', { key: 'End', code: 'End', virtualKeyCode: 35 }],
]);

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
  --wait <ms>              Extra wait after load/idle/selector waits. Default: 2500.

Late content and per-page waits:
  --network-idle <ms>      After load, wait until no Fetch/XHR request has been pending
                           for this long. 0 (default) disables it.
  --network-idle-timeout <ms>  Maximum network-idle wait. Default: 10000.
  --wait-for <selector>    Wait until the selector is visible on every page. Default: none.
  --wait-for-timeout <ms>  Maximum selector wait. Default: 15000.
  --wait-expression <js>   Wait until a JavaScript expression is truthy, e.g.
                           window.__APP_READY__ === true. Default: none.
  --wait-expression-timeout <ms>  Maximum expression wait. Default: 15000.
  --config <file>          JSON page list for per-page waits. Accepts a page array or
                           {"pages": [...]}; each entry may have path, waitFor,
                           waitExpression, wait, steps, assertions, and visualMasks.
                           Example: [{"path":"/","waitFor":".ready","steps":[
                             {"type":"click","selector":".menu-button"}]}]
                           Steps: click (selector[, index]), waitFor (selector[, timeoutMs]),
                           wait (ms), fill (selector, value[, index]), press (key).
                           Assertions: count/minCount/maxCount, textIncludes/textEquals,
                           attribute/attributeValue, value, urlIncludes/urlEquals,
                           titleIncludes/titleEquals; optional selector/index/name.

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

Capture:
  --screenshots <dir>      Save a viewport screenshot for each page/size/theme.
  --screenshot-full        Also save full-page screenshots (requires --screenshots).

Visual comparison:
  --visual-baseline <dir>  Compare each viewport screenshot with the matching
                           <dir>/<filename>.png baseline. Requires --screenshots.
  --visual-diff <dir>      Write diff PNGs for failed comparisons. Requires --visual-baseline.
  --visual-threshold <ratio>  Maximum fraction of changed pixels, 0..1. Default: 0.001.
  --visual-color-threshold <n>  Per-channel difference that counts as changed, 0..255. Default: 16.
  --visual-mask <selector> Ignore matching elements during comparison; repeatable.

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

function numberArg(name, fallback, min = 0) {
  const raw = arg(name, null);
  if (raw === null) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min) fatal(`${name} must be a number >= ${min}.`);
  return value;
}

function normalizeStep(input, label) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fatal(`${label} must be an object.`);
  const type = typeof input.type === 'string' ? input.type.trim() : '';
  const hasOwn = (key) => Object.prototype.hasOwnProperty.call(input, key);
  const readSelector = () => {
    if (typeof input.selector !== 'string' || !input.selector.trim()) {
      fatal(`${label}.selector must be a non-empty string.`);
    }
    return input.selector.trim();
  };
  if (!type) fatal(`${label}.type must be one of click, waitFor, wait, fill, press.`);
  if (type === 'click' || type === 'fill') {
    const step = { type, selector: readSelector() };
    if (hasOwn('index')) {
      if (!Number.isInteger(input.index) || input.index < 0) {
        fatal(`${label}.index must be a non-negative integer.`);
      }
      step.index = input.index;
    }
    if (type === 'fill') {
      if (typeof input.value !== 'string') fatal(`${label}.value must be a string.`);
      step.value = input.value;
    }
    return step;
  }
  if (type === 'waitFor') {
    const step = { type, selector: readSelector() };
    if (hasOwn('timeoutMs')) {
      const timeoutMs = Number(input.timeoutMs);
      if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
        fatal(`${label}.timeoutMs must be a non-negative number of milliseconds.`);
      }
      step.timeoutMs = timeoutMs;
    }
    return step;
  }
  if (type === 'wait') {
    if (!hasOwn('ms')) fatal(`${label}.ms is required.`);
    const ms = Number(input.ms);
    if (!Number.isFinite(ms) || ms < 0) {
      fatal(`${label}.ms must be a non-negative number of milliseconds.`);
    }
    return { type, ms };
  }
  if (type === 'press') {
    if (typeof input.key !== 'string' || !input.key.trim()) fatal(`${label}.key is required.`);
    const key = input.key.trim();
    if (!STEP_KEYS.has(key.toLowerCase())) {
      fatal(`${label}.key must be one of ${[...STEP_KEYS.keys()].join(', ')}.`);
    }
    return { type, key };
  }
  fatal(`${label}.type must be one of click, waitFor, wait, fill, press.`);
}

function normalizeAssertion(input, label) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fatal(`${label} must be an object.`);
  const hasOwn = (key) => Object.prototype.hasOwnProperty.call(input, key);
  const allowed = new Set([
    'name', 'selector', 'index',
    'count', 'minCount', 'maxCount',
    'textIncludes', 'textEquals',
    'attribute', 'attributeValue', 'value',
    'urlIncludes', 'urlEquals', 'titleIncludes', 'titleEquals',
  ]);
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) fatal(`${label}.${key} is not a supported assertion field.`);
  }
  const assertion = {};
  if (hasOwn('name')) {
    if (typeof input.name !== 'string') fatal(`${label}.name must be a string.`);
    assertion.name = input.name;
  }
  if (hasOwn('selector')) {
    if (typeof input.selector !== 'string' || !input.selector.trim()) {
      fatal(`${label}.selector must be a non-empty string.`);
    }
    assertion.selector = input.selector.trim();
  }
  if (hasOwn('index')) {
    if (!Number.isInteger(input.index) || input.index < 0) {
      fatal(`${label}.index must be a non-negative integer.`);
    }
    assertion.index = input.index;
  }
  for (const field of ['count', 'minCount', 'maxCount']) {
    if (!hasOwn(field)) continue;
    if (!Number.isInteger(input[field]) || input[field] < 0) {
      fatal(`${label}.${field} must be a non-negative integer.`);
    }
    assertion[field] = input[field];
  }
  if (assertion.minCount !== undefined && assertion.maxCount !== undefined && assertion.minCount > assertion.maxCount) {
    fatal(`${label}.minCount cannot exceed maxCount.`);
  }
  for (const field of [
    'textIncludes', 'textEquals', 'value',
    'urlIncludes', 'urlEquals', 'titleIncludes', 'titleEquals',
  ]) {
    if (!hasOwn(field)) continue;
    if (typeof input[field] !== 'string') fatal(`${label}.${field} must be a string.`);
    assertion[field] = input[field];
  }
  if (hasOwn('attribute')) {
    if (typeof input.attribute !== 'string' || !input.attribute.trim()) {
      fatal(`${label}.attribute must be a non-empty string.`);
    }
    if (!hasOwn('attributeValue')) {
      fatal(`${label}.attributeValue is required when attribute is set (use null to assert absence).`);
    }
    if (input.attributeValue !== null && typeof input.attributeValue !== 'string') {
      fatal(`${label}.attributeValue must be a string or null.`);
    }
    assertion.attribute = input.attribute.trim();
    assertion.attributeValue = input.attributeValue;
  } else if (hasOwn('attributeValue')) {
    fatal(`${label}.attributeValue requires attribute.`);
  }
  const domCondition = ['count', 'minCount', 'maxCount', 'textIncludes', 'textEquals', 'attribute', 'value']
    .some((field) => assertion[field] !== undefined);
  const topCondition = ['urlIncludes', 'urlEquals', 'titleIncludes', 'titleEquals']
    .some((field) => assertion[field] !== undefined);
  if (!domCondition && !topCondition) {
    fatal(`${label} must define at least one assertion condition.`);
  }
  if (domCondition && assertion.selector === undefined) {
    fatal(`${label}.selector is required for DOM assertion conditions.`);
  }
  if (assertion.index !== undefined && assertion.selector === undefined) {
    fatal(`${label}.index requires selector.`);
  }
  return assertion;
}

function normalizePage(input, label) {
  if (typeof input === 'string') {
    if (!input.trim()) fatal(`${label} must be a non-empty path.`);
    return {
      path: input,
      waitFor: undefined,
      waitExpression: undefined,
      wait: undefined,
      steps: [],
      assertions: [],
      visualMasks: [],
    };
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    fatal(`${label} must be a path string or an object with a path.`);
  }
  if (typeof input.path !== 'string' || !input.path.trim()) {
    fatal(`${label}.path must be a non-empty string.`);
  }
  let waitFor;
  if (Object.prototype.hasOwnProperty.call(input, 'waitFor')) {
    if (input.waitFor === null || input.waitFor === '') waitFor = null;
    else if (typeof input.waitFor === 'string') waitFor = input.waitFor.trim() || null;
    else fatal(`${label}.waitFor must be a CSS selector string or null.`);
  }
  let wait;
  if (Object.prototype.hasOwnProperty.call(input, 'wait')) {
    wait = Number(input.wait);
    if (!Number.isFinite(wait) || wait < 0) {
      fatal(`${label}.wait must be a non-negative number of milliseconds.`);
    }
  }
  let waitExpression;
  if (Object.prototype.hasOwnProperty.call(input, 'waitExpression')) {
    if (input.waitExpression === null || input.waitExpression === '') waitExpression = null;
    else if (typeof input.waitExpression === 'string') waitExpression = input.waitExpression.trim() || null;
    else fatal(`${label}.waitExpression must be a JavaScript expression string or null.`);
  }
  let steps = [];
  if (Object.prototype.hasOwnProperty.call(input, 'steps')) {
    if (!Array.isArray(input.steps)) fatal(`${label}.steps must be an array.`);
    steps = input.steps.map((step, index) => normalizeStep(step, `${label}.steps[${index}]`));
  }
  let assertions = [];
  if (Object.prototype.hasOwnProperty.call(input, 'assertions')) {
    if (!Array.isArray(input.assertions)) fatal(`${label}.assertions must be an array.`);
    assertions = input.assertions.map((assertion, index) => normalizeAssertion(assertion, `${label}.assertions[${index}]`));
  }
  let visualMasks = [];
  if (Object.prototype.hasOwnProperty.call(input, 'visualMasks')) {
    if (!Array.isArray(input.visualMasks)) fatal(`${label}.visualMasks must be an array of CSS selectors.`);
    visualMasks = input.visualMasks.map((mask, index) => {
      if (typeof mask !== 'string' || !mask.trim()) {
        fatal(`${label}.visualMasks[${index}] must be a non-empty CSS selector string.`);
      }
      return mask.trim();
    });
  }
  return { path: input.path, waitFor, waitExpression, wait, steps, assertions, visualMasks };
}

function loadConfigPages(file) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    fatal(`Cannot read --config ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const entries = Array.isArray(raw) ? raw : raw?.pages;
  if (!Array.isArray(entries)) {
    fatal('--config must be a JSON array of pages or an object with a "pages" array.');
  }
  return entries.map((entry, index) => normalizePage(entry, `--config pages[${index}]`));
}

const CLI_PAGES = argsOf('--page');
const THEMES = (arg('--themes', 'light') || 'none').split(',').map((x) => x.trim()).filter(Boolean);
const THEME_LIST = THEMES.length ? THEMES : ['none'];
const OUT = arg('--out');
const STRICT = has('--strict');
const BASE_ARG = arg('--base');
const DIST_ARG = arg('--dist', 'dist');
let BASE = BASE_ARG ? new URL(BASE_ARG).href.replace(/\/$/, '') : null;
const WAIT_MS = numberArg('--wait', 2500);
const LOAD_TIMEOUT_MS = numberArg('--load-timeout', 30000, 1000);
const WAIT_FOR = (arg('--wait-for', null) || '').trim() || null;
const WAIT_FOR_TIMEOUT_MS = numberArg('--wait-for-timeout', 15000, 1000);
const WAIT_EXPRESSION = (arg('--wait-expression', null) || '').trim() || null;
const WAIT_EXPRESSION_TIMEOUT_MS = numberArg('--wait-expression-timeout', 15000, 1000);
const NETWORK_IDLE_MS = numberArg('--network-idle', 0);
const NETWORK_IDLE_TIMEOUT_MS = numberArg('--network-idle-timeout', 10000, 1000);
const FOCUS_PAGES = argsOf('--focus-page');
const FOCUS_STOPS = numberArg('--focus-stops', 8, 1);
const ROW_SELECTORS = (arg('--row-selectors', '') || '').split(',').map((x) => x.trim()).filter(Boolean);
const BROWSER_ARG = arg('--browser', process.env.UI_QA_BROWSER || process.env.DESIGN_QA_BROWSER || null);
const CDP_ARG = arg('--cdp', null);
const AXE_MODE = arg('--axe-mode', 'contrast');
const CONFIG_PATH = arg('--config', null);
const SCREENSHOT_DIR = arg('--screenshots', null) ? path.resolve(arg('--screenshots')) : null;
const SCREENSHOT_FULL = has('--screenshot-full');
const VISUAL_BASELINE = arg('--visual-baseline', null) ? path.resolve(arg('--visual-baseline')) : null;
const VISUAL_DIFF = arg('--visual-diff', null) ? path.resolve(arg('--visual-diff')) : null;
const VISUAL_THRESHOLD = numberArg('--visual-threshold', 0.001);
const VISUAL_COLOR_THRESHOLD = numberArg('--visual-color-threshold', 16);
const VISUAL_MASKS = argsOf('--visual-mask').map((mask) => mask.trim()).filter(Boolean);
if (!['contrast', 'full'].includes(AXE_MODE)) fatal('--axe-mode must be contrast or full.');
if (SCREENSHOT_FULL && !SCREENSHOT_DIR) fatal('--screenshot-full requires --screenshots <dir>.');
if (VISUAL_THRESHOLD > 1) fatal('--visual-threshold must be between 0 and 1.');
if (VISUAL_COLOR_THRESHOLD > 255) fatal('--visual-color-threshold must be between 0 and 255.');
if (VISUAL_BASELINE && !SCREENSHOT_DIR) fatal('--visual-baseline requires --screenshots <dir>.');
if (VISUAL_DIFF && !VISUAL_BASELINE) fatal('--visual-diff requires --visual-baseline <dir>.');
if (VISUAL_BASELINE && SCREENSHOT_DIR === VISUAL_BASELINE) {
  fatal('--screenshots and --visual-baseline must be different directories.');
}
if (VISUAL_BASELINE && VISUAL_DIFF && VISUAL_DIFF === VISUAL_BASELINE) {
  fatal('--visual-diff must not be the same directory as --visual-baseline.');
}
const CONFIG_PAGES = CONFIG_PATH ? loadConfigPages(CONFIG_PATH) : [];
const PAGES = [
  ...CLI_PAGES.map((page, index) => normalizePage(page, `--page #${index + 1}`)),
  ...CONFIG_PAGES,
];
if (!PAGES.length) fatal('At least one --page or --config page is required.');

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

function screenshotBasePath(pageInfo, size, theme) {
  const pagePath = String(pageInfo.path);
  const slug = pagePath
    .replace(/^\/+|\/+$/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'root';
  const themePart = String(theme).replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 24) || 'default';
  const state = {
    path: pageInfo.path,
    waitFor: pageInfo.waitFor === undefined ? WAIT_FOR : pageInfo.waitFor,
    waitExpression: pageInfo.waitExpression === undefined ? WAIT_EXPRESSION : pageInfo.waitExpression,
    wait: pageInfo.wait ?? WAIT_MS,
    networkIdle: NETWORK_IDLE_MS,
    steps: pageInfo.steps,
  };
  const digest = createHash('sha1').update(JSON.stringify(state)).digest('hex').slice(0, 8);
  return path.join(SCREENSHOT_DIR, `${slug}-${digest}-${size.label}-${themePart}`);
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
    '--disable-dev-shm-usage',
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
  const inFlight = new Map();
  const networkRequests = new Map();
  const state = {
    exceptions: [],
    network: { failed: [], httpErrors: [], failedCount: 0, httpErrorCount: 0 },
  };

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
    } else if (message.method === 'Network.requestWillBeSent') {
      const request = message.params.request || {};
      const type = message.params.type || '';
      const requestInfo = {
        url: String(request.url || '').slice(0, 300),
        type,
        method: request.method || '',
      };
      networkRequests.set(message.params.requestId, requestInfo);
      if (NETWORK_IDLE_TYPES.has(type)) inFlight.set(message.params.requestId, requestInfo);
    } else if (message.method === 'Network.responseReceived') {
      const response = message.params.response || {};
      const status = Number(response.status || 0);
      if (status >= 400) {
        const requestInfo = networkRequests.get(message.params.requestId);
        state.network.httpErrorCount += 1;
        if (state.network.httpErrors.length < 50) {
          state.network.httpErrors.push({
            url: String(requestInfo?.url || response.url || '').slice(0, 300),
            type: requestInfo?.type || message.params.type || '',
            method: requestInfo?.method || '',
            status,
          });
        }
        inFlight.delete(message.params.requestId);
      }
    } else if (message.method === 'Network.loadingFailed') {
      const requestInfo = networkRequests.get(message.params.requestId);
      if (requestInfo) {
        state.network.failedCount += 1;
        if (state.network.failed.length < 50) {
          state.network.failed.push({
            url: requestInfo.url,
            type: requestInfo.type,
            method: requestInfo.method,
            errorText: String(message.params.errorText || 'network request failed').slice(0, 300),
            canceled: Boolean(message.params.canceled),
          });
        }
      }
      inFlight.delete(message.params.requestId);
    } else if (message.method === 'Network.loadingFinished') {
      inFlight.delete(message.params.requestId);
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

  async function waitForNetworkIdle(quietMs, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    let quietSince = null;
    while (Date.now() < deadline) {
      if (inFlight.size === 0) {
        if (quietSince === null) quietSince = Date.now();
        if (Date.now() - quietSince >= quietMs) return true;
      } else {
        quietSince = null;
      }
      await sleep(100);
    }
    return false;
  }

  async function waitForSelector(selector, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    const expression = `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
    })()`;
    while (Date.now() < deadline) {
      if (await evaluate(expression)) return true;
      await sleep(100);
    }
    return false;
  }

  async function waitForExpression(expression, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    let lastError = null;
    while (Date.now() < deadline) {
      const remaining = Math.max(1, deadline - Date.now());
      try {
        const ready = await Promise.race([
          evaluate(expression),
          sleep(remaining).then(() => {
            throw new Error(`expression did not settle within ${timeoutMs}ms`);
          }),
        ]);
        if (ready) return { found: true, error: null };
        lastError = null;
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }
      await sleep(Math.min(100, Math.max(0, deadline - Date.now())));
    }
    return { found: false, error: lastError };
  }

  async function navigate(url, options = {}) {
    const waitMs = options.waitMs ?? WAIT_MS;
    const waitFor = options.waitFor ?? null;
    const waitExpression = options.waitExpression ?? null;
    const idleMs = options.idleMs ?? NETWORK_IDLE_MS;
    const idleTimeoutMs = options.idleTimeoutMs ?? NETWORK_IDLE_TIMEOUT_MS;
    const selectorTimeoutMs = options.selectorTimeoutMs ?? WAIT_FOR_TIMEOUT_MS;
    const expressionTimeoutMs = options.expressionTimeoutMs ?? WAIT_EXPRESSION_TIMEOUT_MS;
    state.exceptions = [];
    state.network = { failed: [], httpErrors: [], failedCount: 0, httpErrorCount: 0 };
    networkRequests.clear();
    inFlight.clear();
    const load = waitForLoad(LOAD_TIMEOUT_MS);
    const result = await send('Page.navigate', { url });
    if (result.errorText) {
      load.cancel();
      throw new Error(`Navigation failed for ${url}: ${result.errorText}`);
    }
    const loaded = await load.promise;
    let selectorFound = null;
    let selectorError = null;
    if (waitFor) {
      try {
        selectorFound = await waitForSelector(waitFor, selectorTimeoutMs);
      } catch (error) {
        selectorFound = false;
        selectorError = error instanceof Error ? error.message : String(error);
      }
    }
    let expressionFound = null;
    let expressionError = null;
    if (waitExpression) {
      const result = await waitForExpression(waitExpression, expressionTimeoutMs);
      expressionFound = result.found;
      expressionError = result.error;
    }
    let networkIdle = null;
    let networkIdlePending = [];
    if (idleMs > 0) {
      networkIdle = await waitForNetworkIdle(idleMs, idleTimeoutMs);
      if (!networkIdle) networkIdlePending = [...inFlight.values()].slice(0, 10);
    }
    await sleep(waitMs);
    return {
      loaded,
      errorText: result.errorText || null,
      selectorFound,
      selectorError,
      expressionFound,
      expressionError,
      networkIdle,
      networkIdlePending,
    };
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

  async function captureScreenshot(filePath, fullPage = false) {
    let response;
    let truncated = false;
    if (fullPage) {
      const metrics = await send('Page.getLayoutMetrics');
      const content = metrics.cssContentSize || metrics.contentSize;
      const width = Math.max(1, Math.ceil(content.width || 1));
      const fullHeight = Math.ceil(content.height || 1);
      const height = Math.max(1, Math.min(16000, fullHeight));
      truncated = fullHeight > height;
      response = await send('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width, height, scale: 1 },
      });
    } else {
      response = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    }
    fs.writeFileSync(filePath, Buffer.from(response.data, 'base64'));
    return { truncated };
  }

  return { ws, send, evaluate, navigate, waitForSelector, state, closeBrowser, captureScreenshot };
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

const STEP_TARGET_HELPER = String.raw`async (selector, index) => {
  const label = (el) => {
    if (!el) return 'unknown';
    const tag = el.tagName ? el.tagName.toLowerCase() : 'node';
    const id = el.id ? '#' + el.id : '';
    const cls = typeof el.className === 'string' && el.className.trim()
      ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.')
      : '';
    return tag + id + cls;
  };
  let matches;
  try {
    matches = document.querySelectorAll(selector);
  } catch (error) {
    return { ok: false, error: 'invalid selector: ' + error.message };
  }
  const el = matches[index];
  if (!el) {
    return {
      ok: false,
      error: matches.length
        ? 'index ' + index + ' is out of range (' + matches.length + ' matches)'
        : 'no element matches selector',
    };
  }
  if (el.disabled === true || el.getAttribute('aria-disabled') === 'true') {
    return { ok: false, error: 'target is disabled' };
  }
  const cs = getComputedStyle(el);
  const initial = el.getBoundingClientRect();
  if (cs.display === 'none' || cs.visibility === 'hidden' || initial.width <= 0 || initial.height <= 0) {
    return { ok: false, error: 'target is not visible' };
  }
  try {
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  } catch {
    el.scrollIntoView({ block: 'center', inline: 'center' });
  }
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  if (!el.isConnected) return { ok: false, error: 'target is no longer connected' };
  const r = el.getBoundingClientRect();
  const x = Math.min(innerWidth - 1, Math.max(1, r.left + r.width / 2));
  const y = Math.min(innerHeight - 1, Math.max(1, r.top + r.height / 2));
  const hit = document.elementFromPoint(x, y);
  if (!hit) return { ok: false, error: 'no element at the target point' };
  if (hit !== el && !el.contains(hit) && !hit.contains(el)) {
    return { ok: false, error: 'target point is covered by ' + label(hit) };
  }
  return { ok: true, x: Math.round(x), y: Math.round(y), target: label(el) };
}`;

const STEP_FILL_HELPER = String.raw`(selector, index, value) => {
  let matches;
  try {
    matches = document.querySelectorAll(selector);
  } catch (error) {
    return { ok: false, error: 'invalid selector: ' + error.message };
  }
  const el = matches[index];
  if (!el) return { ok: false, error: 'no element matches selector' };
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) {
    return { ok: false, error: 'fill supports only input, textarea, and select elements' };
  }
  if (el instanceof HTMLInputElement && ['checkbox', 'radio', 'file', 'button', 'submit', 'reset', 'image', 'hidden'].includes(el.type)) {
    return { ok: false, error: 'fill does not support input[type=' + el.type + ']' };
  }
  const proto = el instanceof HTMLInputElement
    ? HTMLInputElement.prototype
    : el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLSelectElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  if (!descriptor || typeof descriptor.set !== 'function') {
    return { ok: false, error: 'value property is not settable' };
  }
  el.focus();
  descriptor.set.call(el, value);
  if (el instanceof HTMLSelectElement && el.value !== value) {
    return { ok: false, error: 'value is not an option' };
  }
  el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return { ok: true, valueLength: String(el.value).length };
}`;

const ASSERTION_HELPER = String.raw`(assertions) => {
  const normalize = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
  const quote = (value) => JSON.stringify(value);
  return assertions.map((assertion, index) => {
    const failures = [];
    if (assertion.selector !== undefined) {
      let matches = [];
      try {
        matches = [...document.querySelectorAll(assertion.selector)];
      } catch (error) {
        failures.push('invalid selector: ' + error.message);
      }
      const count = matches.length;
      if (assertion.count !== undefined && count !== assertion.count) {
        failures.push('count: expected ' + assertion.count + ', got ' + count);
      }
      if (assertion.minCount !== undefined && count < assertion.minCount) {
        failures.push('minCount: expected at least ' + assertion.minCount + ', got ' + count);
      }
      if (assertion.maxCount !== undefined && count > assertion.maxCount) {
        failures.push('maxCount: expected at most ' + assertion.maxCount + ', got ' + count);
      }
      const needsElement = assertion.textIncludes !== undefined
        || assertion.textEquals !== undefined
        || assertion.attribute !== undefined
        || assertion.value !== undefined;
      if (needsElement) {
        const target = matches[assertion.index ?? 0];
        if (!target) {
          failures.push('element at index ' + (assertion.index ?? 0) + ' not found');
        } else {
          const text = normalize(target.innerText || target.textContent || '');
          if (assertion.textIncludes !== undefined) {
            const expected = normalize(assertion.textIncludes);
            if (!text.includes(expected)) {
              failures.push('text should include ' + quote(expected) + ', got ' + quote(text.slice(0, 240)));
            }
          }
          if (assertion.textEquals !== undefined) {
            const expected = normalize(assertion.textEquals);
            if (text !== expected) {
              failures.push('text should equal ' + quote(expected) + ', got ' + quote(text.slice(0, 240)));
            }
          }
          if (assertion.attribute !== undefined) {
            const actual = target.getAttribute(assertion.attribute);
            if (actual !== assertion.attributeValue) {
              failures.push('attribute ' + assertion.attribute + ': expected ' + quote(assertion.attributeValue) + ', got ' + quote(actual));
            }
          }
          if (assertion.value !== undefined) {
            const actual = 'value' in target ? target.value : undefined;
            if (actual !== assertion.value) {
              failures.push('value: expected ' + quote(assertion.value) + ', got ' + quote(actual));
            }
          }
        }
      }
    }
    if (assertion.urlIncludes !== undefined && !location.href.includes(assertion.urlIncludes)) {
      failures.push('url should include ' + quote(assertion.urlIncludes) + ', got ' + quote(location.href));
    }
    if (assertion.urlEquals !== undefined && location.href !== assertion.urlEquals) {
      failures.push('url should equal ' + quote(assertion.urlEquals) + ', got ' + quote(location.href));
    }
    if (assertion.titleIncludes !== undefined && !document.title.includes(assertion.titleIncludes)) {
      failures.push('title should include ' + quote(assertion.titleIncludes) + ', got ' + quote(document.title));
    }
    if (assertion.titleEquals !== undefined && document.title !== assertion.titleEquals) {
      failures.push('title should equal ' + quote(assertion.titleEquals) + ', got ' + quote(document.title));
    }
    return { index, name: assertion.name || '', ok: failures.length === 0, failures };
  });
}`;

async function runAssertions(assertions) {
  if (!assertions.length) return [];
  const raw = await cdp.evaluate(`(${ASSERTION_HELPER})(${JSON.stringify(assertions)})`);
  return Array.isArray(raw) ? raw : [];
}

const MASK_RECT_HELPER = String.raw`(selectors) => {
  const rects = [];
  const errors = [];
  for (const selector of selectors) {
    let matches;
    try {
      matches = document.querySelectorAll(selector);
    } catch (error) {
      errors.push({ selector, error: error.message });
      continue;
    }
    for (const el of matches) {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (cs.display === 'none' || cs.visibility === 'hidden' || r.width <= 0 || r.height <= 0) continue;
      const x1 = Math.max(0, r.left);
      const y1 = Math.max(0, r.top);
      const x2 = Math.min(innerWidth, r.right);
      const y2 = Math.min(innerHeight, r.bottom);
      if (x2 <= x1 || y2 <= y1) continue;
      rects.push({ selector, x: x1, y: y1, width: x2 - x1, height: y2 - y1 });
      if (rects.length >= 200) return { rects, errors };
    }
  }
  return { rects, errors };
}`;

async function createVisualComparison(base, pageInfo) {
  const currentPath = `${base}-viewport.png`;
  const baselinePath = path.join(VISUAL_BASELINE, path.basename(currentPath));
  const visual = {
    baseline: baselinePath,
    current: currentPath,
    baselineMissing: false,
    compared: false,
    passed: false,
    masks: [],
    maskErrors: [],
  };
  const selectors = [...VISUAL_MASKS, ...pageInfo.visualMasks];
  if (selectors.length) {
    try {
      const collected = await cdp.evaluate(`(${MASK_RECT_HELPER})(${JSON.stringify(selectors)})`);
      visual.masks = Array.isArray(collected?.rects) ? collected.rects : [];
      visual.maskErrors = Array.isArray(collected?.errors) ? collected.errors : [];
    } catch (error) {
      visual.maskErrors.push({
        selector: null,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  if (!fs.existsSync(baselinePath)) {
    visual.baselineMissing = true;
    visual.error = 'baseline missing';
    return visual;
  }
  try {
    const baseline = fs.readFileSync(baselinePath);
    const current = fs.readFileSync(currentPath);
    const compared = comparePngs(baseline, current, {
      threshold: VISUAL_THRESHOLD,
      colorThreshold: VISUAL_COLOR_THRESHOLD,
      masks: visual.masks,
      makeDiff: Boolean(VISUAL_DIFF),
    });
    Object.assign(visual, {
      compared: true,
      width: compared.width,
      height: compared.height,
      currentWidth: compared.currentWidth,
      currentHeight: compared.currentHeight,
      dimensionMismatch: Boolean(compared.dimensionMismatch),
      threshold: compared.threshold,
      colorThreshold: compared.colorThreshold,
      comparedPixels: compared.comparedPixels,
      maskedPixels: compared.maskedPixels,
      diffPixels: compared.diffPixels,
      diffRatio: compared.diffRatio,
      passed: compared.passed,
    });
    if (compared.diffPng && VISUAL_DIFF) {
      const diffPath = path.join(VISUAL_DIFF, `${path.basename(base)}-diff.png`);
      fs.writeFileSync(diffPath, compared.diffPng);
      visual.diffImage = diffPath;
    }
  } catch (error) {
    visual.error = error instanceof Error ? error.message : String(error);
  }
  return visual;
}

async function runSteps(steps) {
  const outcomes = [];
  for (const step of steps) {
    const started = Date.now();
    const outcome = { type: step.type };
    if (step.selector !== undefined) outcome.selector = step.selector;
    if (step.index !== undefined) outcome.index = step.index;
    if (step.key !== undefined) outcome.key = step.key;
    if (step.ms !== undefined) outcome.ms = step.ms;
    try {
      if (step.type === 'click') {
        const target = await cdp.evaluate(`(${STEP_TARGET_HELPER})(${JSON.stringify(step.selector)}, ${step.index ?? 0})`);
        if (!target?.ok) throw new Error(target?.error || 'could not resolve click target');
        outcome.target = target.target;
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: target.x, y: target.y, button: 'none' });
        await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: target.x, y: target.y, button: 'left', buttons: 1, clickCount: 1 });
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: target.x, y: target.y, button: 'left', buttons: 0, clickCount: 1 });
        await sleep(80);
      } else if (step.type === 'wait') {
        await sleep(step.ms);
      } else if (step.type === 'waitFor') {
        const timeoutMs = step.timeoutMs ?? WAIT_FOR_TIMEOUT_MS;
        outcome.timeoutMs = timeoutMs;
        const found = await cdp.waitForSelector(step.selector, timeoutMs);
        if (!found) throw new Error(`selector not visible within ${timeoutMs}ms`);
      } else if (step.type === 'fill') {
        const target = await cdp.evaluate(`(${STEP_TARGET_HELPER})(${JSON.stringify(step.selector)}, ${step.index ?? 0})`);
        if (!target?.ok) throw new Error(target?.error || 'could not resolve fill target');
        outcome.target = target.target;
        const filled = await cdp.evaluate(`(${STEP_FILL_HELPER})(${JSON.stringify(step.selector)}, ${step.index ?? 0}, ${JSON.stringify(step.value)})`);
        if (!filled?.ok) throw new Error(filled?.error || 'fill failed');
        outcome.valueLength = filled.valueLength;
        await sleep(40);
      } else if (step.type === 'press') {
        const keyInfo = STEP_KEYS.get(step.key.toLowerCase());
        if (!keyInfo) throw new Error(`unsupported key: ${step.key}`);
        await cdp.send('Input.dispatchKeyEvent', {
          type: 'rawKeyDown',
          key: keyInfo.key,
          code: keyInfo.code,
          windowsVirtualKeyCode: keyInfo.virtualKeyCode,
          nativeVirtualKeyCode: keyInfo.virtualKeyCode,
        });
        if (keyInfo.text) {
          await cdp.send('Input.dispatchKeyEvent', {
            type: 'char',
            text: keyInfo.text,
            unmodifiedText: keyInfo.text,
            key: keyInfo.key,
            code: keyInfo.code,
            windowsVirtualKeyCode: keyInfo.virtualKeyCode,
            nativeVirtualKeyCode: keyInfo.virtualKeyCode,
          });
        }
        await cdp.send('Input.dispatchKeyEvent', {
          type: 'keyUp',
          key: keyInfo.key,
          code: keyInfo.code,
          windowsVirtualKeyCode: keyInfo.virtualKeyCode,
          nativeVirtualKeyCode: keyInfo.virtualKeyCode,
        });
        await sleep(60);
      } else {
        throw new Error(`unsupported step type: ${step.type}`);
      }
      outcome.status = 'ok';
    } catch (error) {
      outcome.status = 'error';
      outcome.error = error instanceof Error ? error.message : String(error);
    }
    outcome.durationMs = Date.now() - started;
    outcomes.push(outcome);
    if (outcome.status === 'error') break;
  }
  return outcomes;
}

async function runChecks(pageInfo, theme, size) {
  const page = pageInfo.path;
  const waitFor = pageInfo.waitFor === undefined ? WAIT_FOR : pageInfo.waitFor;
  const waitExpression = pageInfo.waitExpression === undefined ? WAIT_EXPRESSION : pageInfo.waitExpression;
  const waitMs = pageInfo.wait ?? WAIT_MS;
  const result = {
    page,
    theme,
    size: size.label,
    url: null,
    finalUrl: null,
    loadTimedOut: false,
    waitFor: null,
    waitExpression: null,
    networkIdle: null,
    network: null,
    steps: [],
    assertions: [],
    screenshots: [],
    visual: null,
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
  const nav = await cdp.navigate(url, {
    waitMs,
    waitFor,
    waitExpression,
    idleMs: NETWORK_IDLE_MS,
    idleTimeoutMs: NETWORK_IDLE_TIMEOUT_MS,
    selectorTimeoutMs: WAIT_FOR_TIMEOUT_MS,
    expressionTimeoutMs: WAIT_EXPRESSION_TIMEOUT_MS,
  });
  result.loadTimedOut = !nav.loaded;
  if (!nav.loaded) result.notes.push('Page load event timed out; results may be incomplete.');
  result.waitFor = waitFor ? { selector: waitFor, found: nav.selectorFound, error: nav.selectorError } : null;
  result.waitExpression = waitExpression
    ? { expression: waitExpression, found: nav.expressionFound, error: nav.expressionError }
    : null;
  result.networkIdle = NETWORK_IDLE_MS > 0 ? {
    quietMs: NETWORK_IDLE_MS,
    reached: nav.networkIdle,
    ...(nav.networkIdle ? {} : { pending: nav.networkIdlePending }),
  } : null;
  if (nav.selectorFound === false) result.notes.push(`Selector wait failed: ${waitFor}`);
  if (nav.expressionFound === false) result.notes.push(`Expression wait failed: ${waitExpression}`);
  if (nav.networkIdle === false) result.notes.push(`Network idle wait timed out after ${NETWORK_IDLE_TIMEOUT_MS}ms.`);

  const clsRaw = await cdp.evaluate("JSON.stringify({ value: +(window.__cls || 0).toFixed(5), entries: (window.__clsEntries || []).slice(-10) })");
  result.cls = JSON.parse(clsRaw);
  if (pageInfo.steps.length) {
    result.steps = await runSteps(pageInfo.steps);
    try {
      result.finalUrl = await cdp.evaluate('location.href');
    } catch {
      result.finalUrl = null;
    }
    if (result.steps.some((step) => step.status === 'error')) {
      result.notes.push('Interaction steps failed; later checks ran in the resulting state.');
    }
  } else {
    result.finalUrl = url;
  }
  if (pageInfo.assertions.length) {
    try {
      result.assertions = await runAssertions(pageInfo.assertions);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      result.assertions = pageInfo.assertions.map((assertion, index) => ({
        index,
        name: assertion.name || '',
        ok: false,
        failures: [`could not evaluate assertions: ${message}`],
      }));
    }
  }
  const overflow = await cdp.evaluate("({ docScrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, bodyScrollWidth: document.body.scrollWidth })");
  result.overflow = {
    ...overflow,
    overflowing: overflow.docScrollWidth > overflow.clientWidth + 1,
  };

  if (SCREENSHOT_DIR) {
    const base = screenshotBasePath(pageInfo, size, theme);
    try {
      await cdp.captureScreenshot(`${base}-viewport.png`, false);
      result.screenshots.push({ kind: 'viewport', path: `${base}-viewport.png` });
      if (VISUAL_BASELINE) result.visual = await createVisualComparison(base, pageInfo);
      if (SCREENSHOT_FULL) {
        const full = await cdp.captureScreenshot(`${base}-full.png`, true);
        result.screenshots.push({ kind: 'full', path: `${base}-full.png`, truncated: Boolean(full.truncated) });
        if (full.truncated) result.notes.push('Full-page screenshot truncated at 16000px.');
      }
    } catch (error) {
      result.screenshotError = error instanceof Error ? error.message : String(error);
      result.notes.push(`Screenshot capture failed: ${result.screenshotError}`);
      if (VISUAL_BASELINE && !result.visual) {
        result.visual = { compared: false, passed: false, error: 'viewport screenshot failed' };
      }
    }
  }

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

  result.network = {
    failedCount: cdp.state.network.failedCount,
    httpErrorCount: cdp.state.network.httpErrorCount,
    failed: cdp.state.network.failed.slice(0, 20),
    httpErrors: cdp.state.network.httpErrors.slice(0, 20),
  };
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
  if (result.waitFor?.error) {
    flags.waitFor = `${result.waitFor.selector}: ${result.waitFor.error}`.slice(0, 180);
  } else if (result.waitFor && result.waitFor.found === false) {
    flags.waitFor = `${result.waitFor.selector} not visible within ${WAIT_FOR_TIMEOUT_MS}ms`;
  }
  if (result.waitExpression?.error) {
    flags.waitExpression = `${result.waitExpression.expression}: ${result.waitExpression.error}`.slice(0, 180);
  } else if (result.waitExpression && result.waitExpression.found === false) {
    flags.waitExpression = `${result.waitExpression.expression} was not truthy within ${WAIT_EXPRESSION_TIMEOUT_MS}ms`;
  }
  const failedStep = result.steps.find((step) => step.status === 'error');
  if (failedStep) {
    flags.steps = `${failedStep.type}${failedStep.selector ? `(${failedStep.selector})` : ''}: ${failedStep.error}`.slice(0, 180);
  }
  const failedAssertions = result.assertions.filter((assertion) => !assertion.ok);
  if (failedAssertions.length) {
    const first = failedAssertions[0];
    const label = first.name || `#${first.index + 1}`;
    const detail = first.failures?.[0] || 'assertion failed';
    flags.assertions = `${failedAssertions.length}/${result.assertions.length} failed: ${label}: ${detail}`.slice(0, 180);
  }
  if (result.visual) {
    const visual = result.visual;
    if (visual.error) flags.visual = `visual: ${visual.error}`.slice(0, 180);
    else if (visual.dimensionMismatch) {
      flags.visual = `dimension mismatch: baseline ${visual.width}x${visual.height}, current ${visual.currentWidth}x${visual.currentHeight}`;
    } else if (!visual.passed) {
      if (!visual.comparedPixels) flags.visual = 'all compared pixels are masked';
      else flags.visual = `${(visual.diffRatio * 100).toFixed(3)}% pixels differ (threshold ${(visual.threshold * 100).toFixed(3)}%)`;
    }
    if (visual.maskErrors?.length) {
      const first = visual.maskErrors[0];
      flags.visualMask = `${first.selector ? `${first.selector}: ` : ''}${first.error}`.slice(0, 180);
    }
  }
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
  if (SCREENSHOT_DIR) {
    try {
      fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    } catch (error) {
      fatal(`Cannot create screenshots directory ${SCREENSHOT_DIR}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (VISUAL_BASELINE) {
    if (!fs.existsSync(VISUAL_BASELINE) || !fs.statSync(VISUAL_BASELINE).isDirectory()) {
      fatal(`--visual-baseline directory not found: ${VISUAL_BASELINE}`);
    }
  }
  if (VISUAL_DIFF) {
    try {
      fs.mkdirSync(VISUAL_DIFF, { recursive: true });
    } catch (error) {
      fatal(`Cannot create visual-diff directory ${VISUAL_DIFF}: ${error instanceof Error ? error.message : String(error)}`);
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
      pages: PAGES.map((page) => ({
        path: page.path,
        waitFor: page.waitFor === undefined ? WAIT_FOR : page.waitFor,
        waitExpression: page.waitExpression === undefined ? WAIT_EXPRESSION : page.waitExpression,
        wait: page.wait ?? WAIT_MS,
        steps: page.steps,
        assertions: page.assertions,
        visualMasks: page.visualMasks,
      })),
      sizes: SIZES,
      themes: THEME_LIST,
      waitMs: WAIT_MS,
      waitFor: WAIT_FOR,
      waitForTimeoutMs: WAIT_FOR_TIMEOUT_MS,
      waitExpression: WAIT_EXPRESSION,
      waitExpressionTimeoutMs: WAIT_EXPRESSION_TIMEOUT_MS,
      networkIdleMs: NETWORK_IDLE_MS,
      networkIdleTimeoutMs: NETWORK_IDLE_TIMEOUT_MS,
      screenshots: SCREENSHOT_DIR ? { dir: SCREENSHOT_DIR, fullPage: SCREENSHOT_FULL } : null,
      visual: VISUAL_BASELINE ? {
        baseline: VISUAL_BASELINE,
        diffDir: VISUAL_DIFF,
        threshold: VISUAL_THRESHOLD,
        colorThreshold: VISUAL_COLOR_THRESHOLD,
        masks: VISUAL_MASKS,
      } : null,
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
        process.stderr.write(`QA ${page.path} | ${size.label} | ${theme}\n`);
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
