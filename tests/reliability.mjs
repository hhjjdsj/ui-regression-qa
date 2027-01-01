#!/usr/bin/env node
/**
 * Reliability regressions for the QA runner itself.
 *
 * Covers waits that time out, custom readiness expressions, network HTTP-error
 * diagnostics, and early config validation. Smoke behaviour lives in smoke.mjs.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HELPER = path.join(ROOT, 'assets', 'browser-qa.mjs');
const FIXTURE = path.join(ROOT, 'tests', 'fixture');
const pass = (message) => console.log(`ok - ${message}`);
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-regression-qa-reliability-'));
process.on('exit', () => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {}
});

function runHelper(args) {
  const result = spawnSync(process.execPath, [HELPER, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 180_000,
  });
  if (result.error) throw result.error;
  return result;
}

function mustRun(args) {
  const result = runHelper(args);
  if (result.status !== 0) {
    throw new Error(`helper exited ${result.status}\nSTDOUT:\n${result.stdout}\nSTDERR:\n${result.stderr}`);
  }
  return result;
}

function readReport(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function resultFor(report, page) {
  const result = report.results.find((entry) => entry.page === page);
  assert.ok(result, `missing result for ${page}`);
  return result;
}

const timeoutConfigPath = path.join(tempDir, 'timeouts.json');
fs.writeFileSync(
  timeoutConfigPath,
  JSON.stringify({
    pages: [
      { path: '/good.html', waitFor: '.missing-selector' },
      { path: '/broken.html', waitExpression: 'window.__NEVER_READY__ === true' },
      { path: '/needs-wait.html', waitExpression: 'new Promise(() => {})' },
    ],
  }),
  'utf8',
);
const timeoutReportPath = path.join(tempDir, 'timeouts-report.json');
mustRun([
  '--dist', FIXTURE,
  '--config', timeoutConfigPath,
  '--sizes', '320x700',
  '--themes', 'none',
  '--wait', '100',
  '--wait-for-timeout', '1000',
  '--wait-expression-timeout', '1000',
  '--out', timeoutReportPath,
]);
const timeoutReport = readReport(timeoutReportPath);
const selectorTimeout = resultFor(timeoutReport, '/good.html');
assert.equal(selectorTimeout.waitFor.found, false);
assert.ok(Object.prototype.hasOwnProperty.call(selectorTimeout.flags, 'waitFor'));
assert.match(selectorTimeout.flags.waitFor, /not visible within 1000ms/);
const expressionTimeout = resultFor(timeoutReport, '/broken.html');
assert.equal(expressionTimeout.waitExpression.found, false);
assert.ok(Object.prototype.hasOwnProperty.call(expressionTimeout.flags, 'waitExpression'));
assert.match(expressionTimeout.flags.waitExpression, /not truthy within 1000ms/);
const unsettledExpression = resultFor(timeoutReport, '/needs-wait.html');
assert.equal(unsettledExpression.waitExpression.found, false);
assert.match(unsettledExpression.waitExpression.error, /expression did not settle within 1000ms/);
assert.ok(Object.prototype.hasOwnProperty.call(unsettledExpression.flags, 'waitExpression'));
pass('selector, false-expression, and never-settling-promise waits time out');

const expressionReportPath = path.join(tempDir, 'expression-report.json');
mustRun([
  '--dist', FIXTURE,
  '--page', '/needs-wait.html',
  '--sizes', '320x700',
  '--themes', 'none',
  '--wait', '50',
  '--wait-expression', 'window.__QA_READY__ === true',
  '--wait-expression-timeout', '2000',
  '--out', expressionReportPath,
]);
const expression = resultFor(readReport(expressionReportPath), '/needs-wait.html');
assert.equal(expression.waitExpression.found, true);
assert.equal(expression.waitExpression.error, null);
assert.deepEqual(expression.flags, {});
pass('--wait-expression waits for a late window readiness flag');

const networkReportPath = path.join(tempDir, 'network-report.json');
mustRun([
  '--dist', FIXTURE,
  '--page', '/network.html',
  '--sizes', '320x700',
  '--themes', 'none',
  '--wait', '300',
  '--out', networkReportPath,
]);
const networkResult = resultFor(readReport(networkReportPath), '/network.html');
assert.ok(networkResult.network.httpErrorCount >= 2, 'missing image and fetch should both be HTTP errors');
assert.ok(networkResult.network.httpErrors.some((entry) => entry.url.includes('missing-image.png')));
assert.ok(networkResult.network.httpErrors.some((entry) => entry.url.includes('missing-api.json')));
assert.ok(networkResult.network.httpErrors.every((entry) => entry.status >= 400));
pass('HTTP error diagnostics capture missing resources and failed fetches');

const invalidConfigPath = path.join(tempDir, 'invalid.json');
fs.writeFileSync(
  invalidConfigPath,
  JSON.stringify({ pages: [{ path: '/', steps: [{ type: 'click' }] }] }),
  'utf8',
);
const invalid = runHelper(['--dist', FIXTURE, '--config', invalidConfigPath]);
assert.notEqual(invalid.status, 0, 'invalid step config should fail before launching the browser');
assert.match(invalid.stderr, /selector must be a non-empty string/);
pass('invalid config fails fast with a clear validation error');

console.log('All ui-regression-qa reliability checks passed.');
