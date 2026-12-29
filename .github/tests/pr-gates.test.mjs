import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { verify } from '../pr-evidence.mjs';

const base = 'a'.repeat(40);
const head = 'b'.repeat(40);
const report = {
  ok: true, command: 'pr preflight', baseSha: base, headSha: head,
  files: [{ path: 'core/filter.mjs', additions: 1 }, { path: 'core/filter.test.mjs', additions: 2 }],
};
const template = readFileSync(new URL('../pull_request_template.md', import.meta.url), 'utf8');
const values = [
  'Fix running filter in both views', 'behavior', 'npm test passed', 'README.md',
  'passed', base, head, 'validated and built https://example.org/filter.svg',
  'yes', 'https://example.org/filter.png',
];
let index = 0;
const body = template.replace(/: <[^>]+>/g, () => ': ' + values[index++]);
const prose = body.replace('Change: behavior', 'Change: no-flow')
  .replace(/Diagram:.+/, 'Diagram: exempt because spelling only')
  .replace('Visible: yes', 'Visible: no').replace(/Screenshots:.+/, 'Screenshots: none');

test('complete behavioral and docs-only submissions pass', () => {
  verify(body, report, base, head);
  verify(prose, { ...report, files: [{ path: 'docs/testing.md' }] }, base, head);
});

for (const [name, input, overrides, reason] of [
  ['blank template', template, {}, /Scope/],
  ['missing tests', body, { files: report.files.slice(0, 1) }, /changed tests/],
  ['deleted tests', body, { files: [report.files[0], { path: 'tests/foo.js', additions: 0 }] }, /changed tests/],
  ['missing diagram', body.replace(/Diagram:.+/, ''), {}, /Diagram/],
  ['stale report', body, { headSha: base }, /preflight/],
  ['failed preflight', body, { ok: false }, /preflight/],
  ['stale head', body.replace(head, base), {}, /Head/],
  ['stale merge base', body.replace(base, head), {}, /Merge base/],
  ['misclassified behavior', prose, {}, /Change/],
  ['rename to docs', prose, { files: [{ basePath: 'install.sh', path: 'README.md' }] }, /Change/],
  ['missing docs', body.replace(/Docs:.+/, ''), {}, /Docs/],
  ['hidden evidence', '<!--' + body.replace(/<!--.*?-->/g, '') + '-->', {}, /Scope/],
  ['duplicate field', body + '\nHead: ' + head, {}, /Head/],
  ['missing screenshot', body.replace(/Screenshots:.+/, 'Screenshots: none'), {}, /Screenshots/],
]) {
  test(name, () => assert.throws(() => verify(input, { ...report, ...overrides }, base, head), reason));
}

test('body text is data and evidence URLs are never fetched', () => {
  verify(body.replace('Fix running filter', 'Literal $(exit 1) and `exit 1`'), report, base, head);
});

test('an exemption needs an explanation even for documentation', () => {
  assert.throws(() => verify(prose.replace('exempt because spelling only', 'none'),
    { ...report, files: [{ path: 'README.md' }] }, base, head), /rationale/);
});

test('a test-only change can explain its exemption', () => {
  verify(prose, { ...report, files: [report.files[1]] }, base, head);
});
