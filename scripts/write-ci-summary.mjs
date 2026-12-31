import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { formatMarkdownSummary } from './run-tests.js';

function formatPct(covered, total) {
  if (!total) return 'N/A';
  return ((covered / total) * 100).toFixed(2) + '%';
}

export function parseLcovSummary(lcovText) {
  let linesFound = 0;
  let linesHit = 0;
  let functionsFound = 0;
  let functionsHit = 0;
  let branchesFound = 0;
  let branchesHit = 0;

  for (const rawLine of lcovText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith('LF:')) linesFound += Number(line.slice(3)) || 0;
    else if (line.startsWith('LH:')) linesHit += Number(line.slice(3)) || 0;
    else if (line.startsWith('FNF:')) functionsFound += Number(line.slice(4)) || 0;
    else if (line.startsWith('FNH:')) functionsHit += Number(line.slice(4)) || 0;
    else if (line.startsWith('BRF:')) branchesFound += Number(line.slice(4)) || 0;
    else if (line.startsWith('BRH:')) branchesHit += Number(line.slice(4)) || 0;
  }

  return {
    lines: { covered: linesHit, total: linesFound, pct: formatPct(linesHit, linesFound) },
    functions: { covered: functionsHit, total: functionsFound, pct: formatPct(functionsHit, functionsFound) },
    branches: { covered: branchesHit, total: branchesFound, pct: formatPct(branchesHit, branchesFound) }
  };
}

function unescapeXmlEntities(text) {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

export function parseJUnitSummary(junitXml) {
  let total = 0;
  let failed = 0;
  const failures = [];

  let cursor = 0;
  while (cursor < junitXml.length) {
    const start = junitXml.indexOf('<testcase ', cursor);
    if (start === -1) break;
    const tagEnd = junitXml.indexOf('>', start);
    if (tagEnd === -1) break;
    total++;

    const openTag = junitXml.slice(start, tagEnd + 1);
    const nameMatch = openTag.match(/name="([^"]*)"/);
    const name = nameMatch ? unescapeXmlEntities(nameMatch[1]) : `testcase-${total}`;

    if (openTag.endsWith('/>')) {
      cursor = tagEnd + 1;
      continue;
    }

    const closeIdx = junitXml.indexOf('</testcase>', tagEnd + 1);
    if (closeIdx === -1) break;
    const body = junitXml.slice(tagEnd + 1, closeIdx);
    const failStart = body.indexOf('<failure');
    if (failStart !== -1) {
      failed++;
      const failTagEnd = body.indexOf('>', failStart);
      const failClose = body.indexOf('</failure>', failTagEnd + 1);
      const messageMatch = body.slice(failStart, failTagEnd + 1).match(/message="([^"]*)"/);
      const inner = failTagEnd !== -1 && failClose !== -1
        ? unescapeXmlEntities(body.slice(failTagEnd + 1, failClose).trim())
        : '';
      const message = messageMatch ? unescapeXmlEntities(messageMatch[1]) : 'Test failed';
      failures.push({ name, message, excerpt: inner || message });
    }
    cursor = closeIdx + '</testcase>'.length;
  }

  return { total, passed: total - failed, failed, failures };
}

export function buildCombinedSummary({
  backendResultsPath = '',
  backendCoverageSummaryPath = '',
  frontendJunitPath = '',
  frontendLcovPath = ''
} = {}) {
  const sections = ['## CI Test & Coverage Summary', ''];

  if (backendResultsPath && existsSync(backendResultsPath)) {
    const backendSummary = JSON.parse(readFileSync(backendResultsPath, 'utf8'));
    sections.push(formatMarkdownSummary(backendSummary));
  }

  if (frontendJunitPath && existsSync(frontendJunitPath)) {
    const fe = parseJUnitSummary(readFileSync(frontendJunitPath, 'utf8'));
    sections.push(
      '### Frontend Test Results',
      '',
      '| Suite | Total | Passed | Failed |',
      '| --- | ---: | ---: | ---: |',
      `| \`nextjs-frontend\` | ${fe.total} | ${fe.passed} | ${fe.failed} |`,
      ''
    );
    if (fe.failures.length > 0) {
      sections.push('#### Failed Frontend Tests', '');
      for (const failure of fe.failures) {
        const excerpt = failure.excerpt.slice(-4096).replace(/```/g, '`\u200b``');
        sections.push(`<details><summary><code>${failure.name}</code> (${failure.message})</summary>`, '');
        sections.push('```text');
        sections.push(excerpt);
        sections.push('```', '');
        sections.push('</details>', '');
      }
    }
  }

  const coverageRows = [];
  if (backendCoverageSummaryPath && existsSync(backendCoverageSummaryPath)) {
    const cov = JSON.parse(readFileSync(backendCoverageSummaryPath, 'utf8'));
    const t = cov.total || {};
    const fmt = m => (m && typeof m.pct === 'number' ? `${m.pct.toFixed(2)}% (${m.covered}/${m.total})` : 'N/A');
    coverageRows.push(`| Backend (\`c8\` / V8) | ${fmt(t.lines)} | ${fmt(t.branches)} | ${fmt(t.functions)} |`);
  }
  if (frontendLcovPath && existsSync(frontendLcovPath)) {
    const lcov = parseLcovSummary(readFileSync(frontendLcovPath, 'utf8'));
    const fmt = m => (m.total ? `${m.pct} (${m.covered}/${m.total})` : 'N/A');
    coverageRows.push(`| Frontend (\`node --test\`) | ${fmt(lcov.lines)} | ${fmt(lcov.branches)} | ${fmt(lcov.functions)} |`);
  }

  if (coverageRows.length > 0) {
    sections.push(
      '### Code Coverage Summary',
      '',
      '| Target | Lines | Branches | Functions |',
      '| --- | ---: | ---: | ---: |',
      ...coverageRows,
      ''
    );
  }

  return sections.join('\n') + '\n';
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const markdown = buildCombinedSummary({
    backendResultsPath: process.env.BACKEND_RESULTS_PATH || '',
    backendCoverageSummaryPath: process.env.BACKEND_COVERAGE_SUMMARY_PATH || '',
    frontendJunitPath: process.env.FRONTEND_JUNIT_PATH || '',
    frontendLcovPath: process.env.FRONTEND_LCOV_PATH || ''
  });
  const stepSummary = process.env.GITHUB_STEP_SUMMARY || '';
  if (stepSummary) {
    appendFileSync(stepSummary, markdown, 'utf8');
  } else {
    process.stdout.write(markdown);
  }
}
