import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function buildLineIndex(source) {
  const rawLines = source.split('\n');
  const lines = [];
  let offset = 0;
  for (let i = 0; i < rawLines.length; i += 1) {
    const text = rawLines[i];
    const trimmed = text.trim();
    const isCommentOrEmpty =
      trimmed.length === 0 ||
      trimmed.startsWith('//') ||
      trimmed.startsWith('/*') ||
      trimmed.startsWith('*') ||
      trimmed === '*/';
    const leadingWhitespace = text.length - text.trimStart().length;
    lines.push({
      line: i + 1,
      start: offset,
      end: offset + text.length,
      anchor: offset + leadingWhitespace,
      executable: !isCommentOrEmpty
    });
    offset += text.length + 1; // +1 for '\n'
  }
  return lines;
}

function findFirstLineAtOrAfter(lines, offset) {
  let lo = 0;
  let hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].anchor < offset) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * Merges V8 coverage JSON files emitted via NODE_V8_COVERAGE across child processes
 * and computes aggregate line coverage for included project source files.
 */
export function collectV8LineCoverage({
  coverageDir,
  root,
  includePrefixes = ['backend/', 'shared/'],
  includeFiles = ['server.js'],
  minLineCoverage = 0
} = {}) {
  const resolvedRoot = path.resolve(root);
  const fileIndexCache = new Map();
  const mergedByFile = new Map();

  if (coverageDir && existsSync(coverageDir)) {
    const entries = readdirSync(coverageDir)
      .filter((name) => name.endsWith('.json'))
      .sort();

    for (const entry of entries) {
      let parsed;
      try {
        parsed = JSON.parse(readFileSync(path.join(coverageDir, entry), 'utf8'));
      } catch {
        continue;
      }
      if (!parsed || !Array.isArray(parsed.result)) continue;

      for (const script of parsed.result) {
        if (!script || typeof script.url !== 'string' || !script.url.startsWith('file://')) continue;
        let absPath;
        try {
          absPath = fileURLToPath(script.url);
        } catch {
          continue;
        }
        const relPath = path.relative(resolvedRoot, absPath).replace(/\\/g, '/');
        if (relPath.startsWith('..') || relPath.includes('node_modules/')) continue;
        const included =
          includeFiles.includes(relPath) ||
          includePrefixes.some((prefix) => relPath.startsWith(prefix));
        if (!included || !existsSync(absPath)) continue;

        let lines = fileIndexCache.get(absPath);
        if (!lines) {
          lines = buildLineIndex(readFileSync(absPath, 'utf8'));
          fileIndexCache.set(absPath, lines);
        }

        const ranges = [];
        for (const fn of script.functions || []) {
          for (const range of fn.ranges || []) {
            if (
              typeof range.startOffset === 'number' &&
              typeof range.endOffset === 'number' &&
              range.endOffset > range.startOffset
            ) {
              ranges.push(range);
            }
          }
        }
        if (ranges.length === 0) continue;

        // Apply outermost ranges first so nested uncovered/covered blocks override outer counts.
        ranges.sort((a, b) => (b.endOffset - b.startOffset) - (a.endOffset - a.startOffset));

        const perProcessCounts = new Int32Array(lines.length).fill(-1);
        for (const range of ranges) {
          let idx = findFirstLineAtOrAfter(lines, range.startOffset);
          while (idx < lines.length && lines[idx].anchor < range.endOffset) {
            if (lines[idx].executable) {
              perProcessCounts[idx] = range.count;
            }
            idx += 1;
          }
        }

        let record = mergedByFile.get(relPath);
        if (!record) {
          record = { coverable: new Set(), covered: new Set() };
          mergedByFile.set(relPath, record);
        }
        for (let i = 0; i < perProcessCounts.length; i += 1) {
          if (perProcessCounts[i] >= 0) {
            record.coverable.add(i);
            if (perProcessCounts[i] > 0) {
              record.covered.add(i);
            }
          }
        }
      }
    }
  }

  let totalLines = 0;
  let coveredLines = 0;
  for (const record of mergedByFile.values()) {
    totalLines += record.coverable.size;
    coveredLines += record.covered.size;
  }

  const threshold = Number.isFinite(Number(minLineCoverage)) ? Math.max(0, Number(minLineCoverage)) : 0;
  const linePct = totalLines > 0 ? Number(((coveredLines / totalLines) * 100).toFixed(2)) : 0;
  const passed = threshold <= 0 || (totalLines > 0 && linePct >= threshold);

  return {
    files: mergedByFile.size,
    coveredLines,
    totalLines,
    linePct,
    minLineCoverage: threshold,
    passed
  };
}
