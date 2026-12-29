import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const docs = /^(?:[^/]+\.md|(?:docs|\.agents|\.github\/ISSUE_TEMPLATE)\/.+\.(?:md|png|jpg|svg)|\.github\/pull_request_template\.md)$/;
const test = /(?:^|\/)(?:[^/]+\.(?:test|spec)\.[cm]?[jt]s|tests?\/.+\.(?:[cm]?[jt]s|sh|rs)|[^/]+_test\.rs)$/;
const sha = /^[a-f0-9]{40}$/;

function requireEvidence(ok, field) {
  if (!ok) throw new Error('Missing, invalid or stale evidence for ' + field);
}

export function verify(body, report, base, head) {
  requireEvidence(sha.test(base) && sha.test(head) && report.ok === true &&
    report.command === 'pr preflight' && report.baseSha === base &&
    report.headSha === head && report.files?.length, 'Archify preflight');
  const lines = body.replace(/<!--[\s\S]*?(?:-->|$)/g, '').split(/\r?\n/);
  function field(name) {
    const matches = lines.filter(line => line.startsWith(name + ':'));
    const value = matches[0]?.slice(name.length + 1).trim();
    requireEvidence(matches.length === 1 && value && !/^(?:<|tbd\b|todo\b|n\/a$|-+$)/i.test(value), name);
    return value;
  }

  field('Scope');
  requireEvidence(/^npm test passed\b/i.test(field('Tests')), 'Tests');
  field('Docs');
  requireEvidence(field('Preflight') === 'passed', 'Preflight');
  requireEvidence(field('Merge base') === base, 'Merge base');
  requireEvidence(field('Head') === head, 'Head');

  // Check both sides of renames. A deleted or purely renamed test adds no coverage.
  const paths = report.files.flatMap(f => f.basePath ? [f.basePath, f.path] : [f.path]);
  const change = field('Change');
  if (change === 'behavior') {
    requireEvidence(report.files.some(f => test.test(f.path) && f.additions > 0), 'changed tests');
    requireEvidence(/^validated and built https:\/\/[^\s/]+\/\S+$/.test(field('Diagram')), 'Diagram');
  } else {
    requireEvidence(change === 'no-flow' && paths.every(p => docs.test(p) || test.test(p)), 'Change');
    requireEvidence(/^exempt because \S.+/.test(field('Diagram')), 'Diagram rationale');
  }
  const visible = field('Visible');
  requireEvidence(['yes', 'no'].includes(visible), 'Visible');
  const screenshots = field('Screenshots');
  requireEvidence(visible === 'yes' ? /^https:\/\/[^\s/]+\/\S+/.test(screenshots) : screenshots === 'none', 'Screenshots');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const read = path => JSON.parse(readFileSync(path, 'utf8'));
  const pr = read(process.env.GITHUB_EVENT_PATH).pull_request;
  requireEvidence(sha.test(pr.base.sha) && sha.test(pr.head.sha), 'event revisions');
  const base = execFileSync('git', ['merge-base', pr.base.sha, pr.head.sha], { encoding: 'utf8' }).trim();
  verify(pr.body ?? '', read(process.argv[2]), base, pr.head.sha);
  console.log('Evidence fields and revisions match. Independent human review required.');
}
