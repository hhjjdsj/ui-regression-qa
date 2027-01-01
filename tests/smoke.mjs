#!/usr/bin/env node
/**
 * Small end-to-end smoke test for ui-regression-qa.
 *
 * Requires Node 22+ and a local Chromium browser. It runs the real helper
 * against tests/fixture, asserts the expected clean/broken flags, checks
 * screenshots, and exercises BOM-prefixed per-page config with a selector wait.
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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-regression-qa-test-'));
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

function checkSkillMetadata() {
  const skill = fs.readFileSync(path.join(ROOT, 'SKILL.md'), 'utf8');
  const frontmatterMatch = /^---\n([\s\S]*?)\n---\n/.exec(skill);
  assert.ok(frontmatterMatch, 'SKILL.md must start with YAML frontmatter');
  const frontmatter = frontmatterMatch[1];
  assert.match(frontmatter, /^name: ui-regression-qa$/m);
  const description = /^description: "(.*)"$/m.exec(frontmatter)?.[1] || '';
  assert.ok(description.length > 0 && description.length <= 1024, 'description must fit the Agent Skills limit');
  assert.match(frontmatter, /^license: MIT$/m);
  assert.match(frontmatter, /^compatibility: /m);
  assert.ok(fs.existsSync(path.join(ROOT, 'LICENSE')));
  assert.ok(fs.existsSync(path.join(ROOT, 'AGENTS.md')));
  pass('package metadata and required files');
}

checkSkillMetadata();

const firstReportPath = path.join(tempDir, 'report-main.json');
const shotsDir = path.join(tempDir, 'shots');
runHelper([
  '--dist', FIXTURE,
  '--page', '/good.html',
  '--page', '/broken.html',
  '--sizes', '320x700',
  '--themes', 'none',
  '--wait', '250',
  '--network-idle', '200',
  '--row-selectors', '.qa-row',
  '--screenshots', shotsDir,
  '--screenshot-full',
  '--out', firstReportPath,
]);

const mainReport = readReport(firstReportPath);
assert.equal(mainReport.results.length, 2);

const good = resultFor(mainReport, '/good.html');
assert.deepEqual(good.flags, {}, `clean fixture should have no flags: ${JSON.stringify(good.flags)}`);
assert.equal(good.networkIdle.reached, true);
assert.equal(good.waitFor, null);
assert.ok(
  good.rowClicks.some((row) => row.selector === '.qa-row' && row.pass === true && row.failed === 0),
  'whole-row selector should pass on good fixture',
);
assert.ok(good.screenshots.some((shot) => shot.kind === 'viewport' && fs.existsSync(shot.path)));
assert.ok(good.screenshots.some((shot) => shot.kind === 'full' && fs.existsSync(shot.path)));
for (const shot of good.screenshots) {
  assert.ok(fs.statSync(shot.path).size > 100, `${shot.kind} screenshot should not be empty`);
}
pass('clean fixture, row click, network idle, viewport and full screenshots');

const broken = resultFor(mainReport, '/broken.html');
for (const flag of [
  'overflow',
  'missingAlt',
  'unlabeledFields',
  'unnamedInteractive',
  'skippedHeadings',
  'duplicateIds',
  'axe',
]) {
  assert.ok(Object.prototype.hasOwnProperty.call(broken.flags, flag), `broken fixture should flag ${flag}`);
}
assert.ok(broken.flags.axe > 0, 'broken fixture should include an axe contrast finding');
pass('broken fixture flags: overflow, DOM baseline, and axe contrast');

const configPath = path.join(tempDir, 'pages.json');
const configReportPath = path.join(tempDir, 'report-config.json');
fs.writeFileSync(
  configPath,
  `\uFEFF${JSON.stringify({
    pages: [
      {
        path: '/needs-wait.html',
        waitFor: '.late-target',
        waitExpression: 'window.__QA_READY__ === true',
        wait: 100,
        assertions: [{ name: 'delayed content is present', selector: '.late-target', count: 1, textIncludes: 'Content arrived' }],
      },
      { path: '/good.html' },
      {
        path: '/interactive.html',
        steps: [
          { type: 'click', selector: '#open-panel' },
          { type: 'waitFor', selector: '#panel' },
          { type: 'fill', selector: '#query', value: 'ze' },
          { type: 'press', key: 'Enter' },
          { type: 'waitFor', selector: '#applied' },
          { type: 'wait', ms: 100 },
        ],
        assertions: [
          { name: 'dialog is open', selector: '#panel', attribute: 'open', attributeValue: '' },
          { name: 'query was filled', selector: '#query', value: 'ze' },
          { name: 'applied result is present', selector: '#applied', count: 1, textIncludes: 'low-contrast' },
          { name: 'url contains the fixture path', urlIncludes: '/interactive.html' },
          { name: 'title describes the fixture', titleIncludes: 'interactive fixture' },
        ],
      },
      {
        path: '/broken.html',
        steps: [{ type: 'click', selector: '.missing-step-target' }],
        assertions: [{ name: 'broken fixture has a row', selector: '.qa-row', count: 1 }],
      },
    ],
  })}`,
  'utf8',
);
runHelper([
  '--dist', FIXTURE,
  '--config', configPath,
  '--sizes', '320x700',
  '--themes', 'none',
  '--wait', '150',
  '--out', configReportPath,
]);

const configReport = readReport(configReportPath);
const delayed = resultFor(configReport, '/needs-wait.html');
assert.deepEqual(delayed.flags, {}, `delayed fixture should be clean once the selector appears: ${JSON.stringify(delayed.flags)}`);
assert.equal(delayed.waitFor.selector, '.late-target');
assert.equal(delayed.waitFor.found, true);
assert.equal(delayed.waitFor.error, null);
assert.equal(delayed.waitExpression.expression, 'window.__QA_READY__ === true');
assert.equal(delayed.waitExpression.found, true);
assert.equal(delayed.waitExpression.error, null);
assert.equal(delayed.assertions.length, 1);
assert.equal(delayed.assertions[0].ok, true);
pass('BOM-prefixed --config with per-page selector and expression waits');

const noSelector = resultFor(configReport, '/good.html');
assert.equal(noSelector.waitFor, null);
pass('pages without a waitFor stay unguarded');

const interactive = resultFor(configReport, '/interactive.html');
assert.deepEqual(
  interactive.steps.map((step) => step.type),
  ['click', 'waitFor', 'fill', 'press', 'waitFor', 'wait'],
);
assert.ok(interactive.steps.every((step) => step.status === 'ok'), `all interaction steps should succeed: ${JSON.stringify(interactive.steps)}`);
assert.equal(interactive.steps.find((step) => step.type === 'fill').valueLength, 2);
assert.equal(interactive.dialogs.active, 1);
assert.ok(Object.prototype.hasOwnProperty.call(interactive.flags, 'unlabeledFields'));
assert.ok(Object.prototype.hasOwnProperty.call(interactive.flags, 'axe'));
assert.ok(interactive.finalUrl && interactive.finalUrl.endsWith('/interactive.html'));
pass('click, waitFor, fill, press, and wait steps reach the final dialog state');
assert.equal(interactive.assertions.length, 5);
assert.ok(interactive.assertions.every((assertion) => assertion.ok), `all interactive assertions should pass: ${JSON.stringify(interactive.assertions)}`);
pass('passing semantic assertions cover attribute, value, count, text, URL, and title');

const failedStep = resultFor(configReport, '/broken.html');
assert.equal(failedStep.steps.length, 1);
assert.equal(failedStep.steps[0].status, 'error');
assert.match(failedStep.steps[0].error, /no element matches selector/);
assert.ok(Object.prototype.hasOwnProperty.call(failedStep.flags, 'steps'));
pass('a failing interaction step is reported as a hard flag');
assert.equal(failedStep.assertions.length, 1);
assert.equal(failedStep.assertions[0].ok, false);
assert.match(failedStep.assertions[0].failures[0], /count: expected 1, got 0/);
assert.ok(Object.prototype.hasOwnProperty.call(failedStep.flags, 'assertions'));
pass('a failing semantic assertion is reported separately from step failures');

fs.rmSync(tempDir, { recursive: true, force: true });
console.log('All ui-regression-qa smoke checks passed.');
