import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(__dirname, '..');
const DEFAULT_OUT_DIR = '.notebooklm-packs';
const MAX_WORDS_PER_PART = 300_000;

const TEXT_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.d.ts',
  '.json', '.md', '.txt', '.html', '.css', '.sql', '.py',
  '.yml', '.yaml', '.toml', '.example', '.sh', '.ps1'
]);

const EXCLUDED_PATH_PATTERNS = [
  /^node_modules\//,
  /^frontend\/assets\/vendor\//,
  /^nextjs-frontend\/public\/assets\//,
  /^nextjs-frontend\/public\/images\//,
  /^nextjs-frontend\/\.next\//,
  /^nextjs-frontend\/package-lock\.json$/,
  /^package-lock\.json$/,
  /^data\/training\//,
  /^cloud_training\//,
  /^scripts\/eval\/results\//,
  /^(?:docs\/)?how-my-website-works\.html$/,
  /^repomix-/,
  /^\.notebooklm-packs\//,
  /\.jsonl$/i,
  /\.diff$/i
];

function isTextFile(relPath) {
  const normalized = relPath.replace(/\\/g, '/');
  if (EXCLUDED_PATH_PATTERNS.some((re) => re.test(normalized))) return false;
  const base = path.basename(normalized);
  if (base === '.env.example' || base === '.gitignore' || base === '.node-version') return true;
  if (normalized.endsWith('.d.ts')) return true;
  return TEXT_EXTENSIONS.has(path.extname(normalized).toLowerCase());
}

function getFenceLang(relPath) {
  const ext = path.extname(relPath).toLowerCase();
  const map = {
    '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
    '.ts': 'typescript', '.tsx': 'tsx', '.jsx': 'jsx',
    '.json': 'json', '.md': 'markdown', '.html': 'html',
    '.css': 'css', '.sql': 'sql', '.py': 'python',
    '.yml': 'yaml', '.yaml': 'yaml', '.sh': 'bash', '.ps1': 'powershell'
  };
  return map[ext] || '';
}

function countWords(text) {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

function getRepoFiles(repoRoot) {
  // Include both tracked files and newly created non-gitignored files so packs stay current before `git add`.
  const out = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard'],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024
    }
  );
  return out
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/\\/g, '/'))
    .filter(Boolean);
}

function getGitHistoryMarkdown(repoRoot) {
  try {
    const logOut = execFileSync(
      'git',
      ['log', '--date=short', '--format=### %h (%ad) %s', '--stat'],
      {
        cwd: repoRoot,
        encoding: 'utf8',
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024
      }
    );
    const trimmed = logOut.replace(/\r\n/g, '\n').trim();
    if (!trimmed) return null;
    return {
      relPath: 'git-history.log',
      text: `## Generated: \`git log --stat\` (Repository Commit History)\n\n${trimmed}\n\n`,
      words: countWords(trimmed)
    };
  } catch {
    return null;
  }
}

const AUDIT_ROOT_FILES = new Set([
  'SECURITY_AUDIT.md',
  'SECURITY_CODE_REVIEW.md',
  'TEST_INFRA.md',
  'TEST_READY.md'
]);

const PACK_GROUPS = [
  {
    id: '06-audits-mistakes-and-history',
    title: '06 - Audits, Vulnerabilities, Project Mistakes & Git History',
    includeGitHistory: true,
    match: (f) =>
      AUDIT_ROOT_FILES.has(f) ||
      f === 'docs/audit-history.md' ||
      f === 'docs/project-mistakes.md' ||
      f.startsWith('docs/audits/')
  },
  {
    id: '01-core-docs-and-rules',
    title: '01 - Core Docs, Rules & Graphify Report',
    match: (f) =>
      [
        'README.md',
        'PROJECT.md',
        'PRODUCT.md',
        'DESIGN.md',
        'AGENTS.md',
        'PROGRESS.md',
        'GLOSSARY.md'
      ].includes(f) ||
      f.startsWith('.agents/rules/') ||
      f.startsWith('.agents/workflows/') ||
      f.startsWith('docs/') ||
      f === 'graphify-out/GRAPH_REPORT.md'
  },
  {
    id: '02-backend-code',
    title: '02 - Backend, AI Pipeline & Memory Service',
    match: (f) =>
      ['package.json', '.env.example', 'server.js'].includes(f) ||
      f.startsWith('backend/') ||
      f.startsWith('memory-service/')
  },
  {
    id: '03-frontend-express',
    title: '03 - Express Frontend (HTML, CSS, Shared Core & JS)',
    match: (f) => f.startsWith('frontend/')
  },
  {
    id: '04-frontend-nextjs',
    title: '04 - Next.js Frontend (App Router & Components)',
    match: (f) => f.startsWith('nextjs-frontend/')
  },
  {
    id: '05-scripts-and-tests',
    title: '05 - Automation Scripts & Test Suites',
    match: (f) => f.startsWith('scripts/') || f.startsWith('tests/')
  }
];

function formatFileSection(relPath, content) {
  const lang = getFenceLang(relPath);
  // Use 4-backtick fences when content contains triple backticks (common in .md docs).
  const fence = content.includes('```') ? '````' : '```';
  return `## File: \`${relPath}\`\n\n${fence}${lang}\n${content.replace(/\r\n/g, '\n').trimEnd()}\n${fence}\n\n`;
}

function splitSectionsIntoParts(group, sections, maxWords) {
  const chunks = [];
  let current = [];
  let currentWords = 0;

  for (const section of sections) {
    if (current.length > 0 && currentWords + section.words > maxWords) {
      chunks.push(current);
      current = [];
      currentWords = 0;
    }
    current.push(section);
    currentWords += section.words;
  }
  if (current.length > 0) chunks.push(current);

  return chunks.map((chunk, idx) => {
    const suffix = chunks.length > 1 ? `-part${idx + 1}` : '';
    const partLabel = chunks.length > 1 ? ` (Part ${idx + 1}/${chunks.length})` : '';
    const body = chunk.map((s) => s.text).join('');
    const header = `# ${group.title}${partLabel}\n\nIncluded files (${chunk.length}):\n${chunk.map((s) => `- \`${s.relPath}\``).join('\n')}\n\n---\n\n`;
    const fullText = header + body;
    const sha256 = crypto.createHash('sha256').update(fullText, 'utf8').digest('hex');
    return {
      fileName: `${group.id}${suffix}.md`,
      title: `${group.title}${partLabel}`,
      fileCount: chunk.length,
      words: countWords(fullText),
      bytes: Buffer.byteLength(fullText, 'utf8'),
      sha256,
      content: fullText
    };
  });
}

/**
 * Generates NotebookLM-ready Markdown source packs for the repository.
 * Keeps each pack under MAX_WORDS_PER_PART and records SHA-256 hashes in manifest.json.
 */
export function buildNotebookLmPacks({
  repoRoot = DEFAULT_ROOT,
  outDirName = DEFAULT_OUT_DIR,
  maxWordsPerPart = MAX_WORDS_PER_PART
} = {}) {
  const outDir = path.join(repoRoot, outDirName);
  fs.mkdirSync(outDir, { recursive: true });

  const previousManifestPath = path.join(outDir, 'manifest.json');
  let previousManifest = { packs: [] };
  if (fs.existsSync(previousManifestPath)) {
    try {
      previousManifest = JSON.parse(fs.readFileSync(previousManifestPath, 'utf8'));
    } catch {
      previousManifest = { packs: [] };
    }
  }
  const prevHashByName = new Map(
    (previousManifest.packs || []).map((p) => [p.fileName, p.sha256])
  );

  const repoFiles = getRepoFiles(repoRoot).filter(isTextFile);
  const extraLocalDocs = ['graphify-out/GRAPH_REPORT.md'].filter((rel) =>
    fs.existsSync(path.join(repoRoot, rel))
  );
  const allCandidates = Array.from(new Set([...repoFiles, ...extraLocalDocs])).sort();

  const assigned = new Set();
  const generatedPacks = [];

  // Process groups in order; audit/history group claims audit files before docs/ catches docs/*.
  for (const group of PACK_GROUPS) {
    const groupFiles = allCandidates.filter((rel) => {
      if (assigned.has(rel)) return false;
      return group.match(rel);
    });
    groupFiles.forEach((rel) => assigned.add(rel));

    const sections = [];
    for (const relPath of groupFiles) {
      const absPath = path.join(repoRoot, relPath);
      if (!fs.existsSync(absPath)) continue;
      const raw = fs.readFileSync(absPath, 'utf8');
      const text = formatFileSection(relPath, raw);
      sections.push({ relPath, text, words: countWords(text) });
    }

    if (group.includeGitHistory) {
      const gitHistory = getGitHistoryMarkdown(repoRoot);
      if (gitHistory) sections.push(gitHistory);
    }

    if (sections.length === 0) continue;
    const parts = splitSectionsIntoParts(group, sections, maxWordsPerPart);
    generatedPacks.push(...parts);
  }

  generatedPacks.sort((a, b) => a.fileName.localeCompare(b.fileName));

  // Remove stale .md packs that are no longer part of the current manifest.
  const nextNames = new Set(generatedPacks.map((p) => p.fileName));
  for (const entry of fs.readdirSync(outDir)) {
    if (entry.endsWith('.md') && !nextNames.has(entry)) {
      fs.unlinkSync(path.join(outDir, entry));
    }
  }

  const manifestPacks = generatedPacks.map((pack) => {
    const dest = path.join(outDir, pack.fileName);
    fs.writeFileSync(dest, pack.content, 'utf8');
    const changed = prevHashByName.get(pack.fileName) !== pack.sha256;
    return {
      fileName: pack.fileName,
      title: pack.title,
      fileCount: pack.fileCount,
      words: pack.words,
      bytes: pack.bytes,
      sha256: pack.sha256,
      changed
    };
  });

  const manifest = {
    generatedAt: new Date().toISOString(),
    outDir: outDirName,
    packs: manifestPacks
  };
  fs.writeFileSync(previousManifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  return manifest;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const manifest = buildNotebookLmPacks();
  console.log(`Generated ${manifest.packs.length} NotebookLM packs in ${manifest.outDir}/:`);
  for (const p of manifest.packs) {
    const kb = (p.bytes / 1024).toFixed(1);
    const status = p.changed ? 'UPDATED' : 'UNCHANGED';
    console.log(`- ${p.fileName} (${p.fileCount} files, ${p.words} words, ${kb} KB) [${status}]`);
  }
}
