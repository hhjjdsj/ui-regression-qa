#!/usr/bin/env node
/**
 * Visual-baseline regression checks.
 *
 * Builds a baseline from tests/fixture, then proves:
 * - an unchanged page passes comparison;
 * - added visible elements exceed the default threshold unless masked;
 * - masks work both from --visual-mask and a page's visualMasks config.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng } from '../assets/png-compare.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HELPER = path.join(ROOT, 'assets', 'browser-qa.mjs');
const FIXTURE = path.join(ROOT, 'tests', 'fixture');
const pass = (message) => console.log(`ok - ${message}`);
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-regression-qa-visual-'));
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

const baselineDir = path.join(tempDir, 'baseline');
const baselineReportPath = path.join(tempDir, 'baseline-report.json');
runHelper([
  '--dist', FIXTURE,
  '--page', '/good.html',
  '--sizes', '320x700',
  '--themes', 'none',
  '--wait', '100',
  '--screenshots', baselineDir,
  '--out', baselineReportPath,
]);
const baselineResult = resultFor(readReport(baselineReportPath), '/good.html');
const baselineShot = baselineResult.screenshots.find((shot) => shot.kind === 'viewport');
assert.ok(baselineShot && fs.existsSync(baselineShot.path));
assert.ok(baselineResult.visual === null);
pass('baseline viewport screenshot captured without visual comparison');

const unchangedShotsDir = path.join(tempDir, 'current-unchanged');
const unchangedReportPath = path.join(tempDir, 'unchanged-report.json');
runHelper([
  '--dist', FIXTURE,
  '--page', '/good.html',
  '--page', '/broken.html',
  '--sizes', '320x700',
  '--themes', 'none',
  '--wait', '100',
  '--screenshots', unchangedShotsDir,
  '--visual-baseline', baselineDir,
  '--out', unchangedReportPath,
]);
const unchanged = resultFor(readReport(unchangedReportPath), '/good.html');
assert.equal(unchanged.visual.passed, true);
assert.equal(unchanged.visual.diffPixels, 0);
assert.equal(unchanged.visual.dimensionMismatch, false);
assert.deepEqual(unchanged.flags, {});
pass('an unchanged page passes the visual baseline');

const missingBaseline = resultFor(readReport(unchangedReportPath), '/broken.html');
assert.equal(missingBaseline.visual.baselineMissing, true);
assert.match(missingBaseline.visual.error, /baseline missing/);
assert.ok(Object.prototype.hasOwnProperty.call(missingBaseline.flags, 'visual'));
pass('a missing visual baseline is surfaced as a hard flag');

const changedFixture = path.join(tempDir, 'fixture-changed');
fs.cpSync(FIXTURE, changedFixture, { recursive: true });
const changedGood = path.join(changedFixture, 'good.html');
const overlay = `
    <div class="volatile-cli" style="position:fixed;left:8px;bottom:8px;width:100px;height:60px;background:#a00;color:#fff;font:700 18px sans-serif;display:grid;place-items:center">A</div>
    <div class="volatile-config" style="position:fixed;right:8px;bottom:8px;width:100px;height:60px;background:#00a;color:#fff;font:700 18px sans-serif;display:grid;place-items:center">B</div>`;
fs.writeFileSync(changedGood, fs.readFileSync(changedGood, 'utf8').replace('</main>', `${overlay}\n  </main>`));

const changedShotsDir = path.join(tempDir, 'current-changed');
const diffDir = path.join(tempDir, 'diff');
const changedReportPath = path.join(tempDir, 'changed-report.json');
runHelper([
  '--dist', changedFixture,
  '--page', '/good.html',
  '--sizes', '320x700',
  '--themes', 'none',
  '--wait', '100',
  '--screenshots', changedShotsDir,
  '--visual-baseline', baselineDir,
  '--visual-diff', diffDir,
  '--out', changedReportPath,
]);
const changed = resultFor(readReport(changedReportPath), '/good.html');
assert.equal(changed.visual.passed, false);
assert.ok(changed.visual.diffPixels > 0);
assert.ok(changed.flags.visual);
assert.ok(changed.visual.diffImage && fs.existsSync(changed.visual.diffImage));
assert.equal(decodePng(fs.readFileSync(changed.visual.diffImage)).width, 320);
pass('a changed page fails visual comparison and writes a decodable diff image');

const maskConfigPath = path.join(tempDir, 'mask-config.json');
fs.writeFileSync(
  maskConfigPath,
  JSON.stringify({
    pages: [
      { path: '/good.html', visualMasks: ['.volatile-config'] },
    ],
  }),
  'utf8',
);
const maskedShotsDir = path.join(tempDir, 'current-masked');
const maskedReportPath = path.join(tempDir, 'masked-report.json');
runHelper([
  '--dist', changedFixture,
  '--config', maskConfigPath,
  '--sizes', '320x700',
  '--themes', 'none',
  '--wait', '100',
  '--screenshots', maskedShotsDir,
  '--visual-baseline', baselineDir,
  '--visual-diff', diffDir,
  '--visual-mask', '.volatile-cli',
  '--out', maskedReportPath,
]);
const masked = resultFor(readReport(maskedReportPath), '/good.html');
assert.equal(masked.visual.passed, true);
assert.equal(masked.visual.diffPixels, 0);
assert.ok(masked.visual.maskedPixels > 0);
assert.deepEqual(masked.flags, {});
assert.ok(masked.visual.masks.some((rect) => rect.selector === '.volatile-cli'));
assert.ok(masked.visual.masks.some((rect) => rect.selector === '.volatile-config'));
pass('CLI and page-config masks exclude volatile elements from comparison');

console.log('All ui-regression-qa visual checks passed.');
