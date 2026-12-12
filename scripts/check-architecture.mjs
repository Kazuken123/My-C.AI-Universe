import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRoot = fileURLToPath(new URL('../', import.meta.url));
const SOURCE_EXT_RE = /\.(?:js|mjs|cjs|ts|tsx)$/i;
const DTS_EXT_RE = /\.d\.ts$/i;
const IGNORED_DIR_NAMES = new Set(['node_modules', '.next', 'out']);
const IGNORED_RELATIVE_DIRS = new Set([
  'scripts/eval/results',
  'nextjs-frontend/tests'
]);
const RESOLVE_EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.d.ts'];

function toPosixRel(root, absPath) {
  return path.relative(root, absPath).replace(/\\/g, '/');
}

function walkSourceFiles(dir, root, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIR_NAMES.has(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const relDir = toPosixRel(root, fullPath);
      if (IGNORED_RELATIVE_DIRS.has(relDir)) continue;
      walkSourceFiles(fullPath, root, out);
    } else if (SOURCE_EXT_RE.test(entry.name) && !DTS_EXT_RE.test(entry.name)) {
      out.push(fullPath);
    }
  }
  return out;
}

function stripComments(source) {
  let out = '';
  let i = 0;
  const len = source.length;
  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < len && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      out += ' ';
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      const quote = ch;
      out += ch;
      i++;
      while (i < len) {
        const c = source[i];
        out += c;
        i++;
        if (c === '\\' && i < len) {
          out += source[i];
          i++;
          continue;
        }
        if (c === quote) break;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function extractLocalSpecifiers(source) {
  const cleaned = stripComments(source);
  const specs = [];
  const staticImportRe = /(?:^|[\n;])\s*(?:import|export)\s+(?:type\s+)?(?:[^'";\n]*?\s+from\s+|[^'";]*?\s+from\s+)?['"]((?:\.|@\/)[^'"]+)['"]/g;
  const dynamicImportRe = /\bimport\(\s*['"]((?:\.|@\/)[^'"]+)['"]\s*\)/g;
  for (const match of cleaned.matchAll(staticImportRe)) {
    if (match[1]) specs.push(match[1]);
  }
  for (const match of cleaned.matchAll(dynamicImportRe)) {
    if (match[1]) specs.push(match[1]);
  }
  return specs;
}

function isFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function resolveImportTarget(root, absFile, fromRel, spec) {
  let basePath;
  if (spec.startsWith('@/')) {
    if (!fromRel.startsWith('nextjs-frontend/')) return null;
    basePath = path.resolve(root, 'nextjs-frontend', spec.slice(2));
  } else {
    basePath = path.resolve(path.dirname(absFile), spec);
  }

  if (isFile(basePath)) return basePath;

  for (const ext of RESOLVE_EXTENSIONS) {
    if (isFile(basePath + ext)) return basePath + ext;
  }

  if (/\.js$/i.test(basePath)) {
    const stem = basePath.slice(0, -3);
    for (const ext of ['.ts', '.tsx']) {
      if (isFile(stem + ext)) return stem + ext;
    }
  }

  for (const ext of RESOLVE_EXTENSIONS) {
    const indexCandidate = path.join(basePath, `index${ext}`);
    if (isFile(indexCandidate)) return indexCandidate;
  }

  return null;
}

function findCircularSccs(graph) {
  let index = 0;
  const stack = [];
  const onStack = new Set();
  const indices = new Map();
  const lowlink = new Map();
  const sccs = [];

  function strongConnect(node) {
    indices.set(node, index);
    lowlink.set(node, index);
    index++;
    stack.push(node);
    onStack.add(node);

    for (const dep of graph.get(node) || []) {
      if (!graph.has(dep)) continue;
      if (!indices.has(dep)) {
        strongConnect(dep);
        lowlink.set(node, Math.min(lowlink.get(node), lowlink.get(dep)));
      } else if (onStack.has(dep)) {
        lowlink.set(node, Math.min(lowlink.get(node), indices.get(dep)));
      }
    }

    if (lowlink.get(node) === indices.get(node)) {
      const component = [];
      let member;
      do {
        member = stack.pop();
        onStack.delete(member);
        component.push(member);
      } while (member !== node);
      if (component.length > 1) {
        sccs.push(component);
      }
    }
  }

  for (const node of graph.keys()) {
    if (!indices.has(node)) strongConnect(node);
  }
  return sccs;
}

export function classifyNode(relPath) {
  if (relPath.startsWith('shared/domain/')) return 'shared/domain';
  if (relPath.startsWith('shared/client/')) return 'shared/client';
  if (relPath.startsWith('shared/')) return 'shared';
  if (relPath.startsWith('gemini-relay/')) return 'gemini-relay';
  if (relPath.startsWith('front' + 'end/')) return 'legacy-ui';
  if (relPath.startsWith('nextjs-frontend/')) return 'nextjs-frontend';
  const match = relPath.match(/^backend\/(core|config|models|repositories|db|middlewares|ai|services|controllers|routes|scripts)\//);
  if (match) return `backend/${match[1]}`;
  if (relPath === 'server.js' || relPath === 'backend/app.js') return 'app';
  return 'other';
}

export function isAllowedDependency(fromFile, toFile) {
  const fromLayer = classifyNode(fromFile);
  const toLayer = classifyNode(toFile);

  if (toLayer === 'legacy-ui' || (toLayer === 'nextjs-frontend' && fromLayer !== 'nextjs-frontend')) {
    return `${fromFile} imports forbidden UI path ${toFile}`;
  }

  if (fromLayer === 'shared/domain') {
    if (toLayer !== 'shared/domain') {
      return `${fromFile} (shared/domain) must not import ${toFile} (${toLayer})`;
    }
  } else if (fromLayer === 'shared/client' || fromLayer === 'shared') {
    if (!toLayer.startsWith('shared')) {
      return `${fromFile} (${fromLayer}) must not import ${toFile} (${toLayer})`;
    }
  } else if (fromLayer === 'gemini-relay') {
    if (toLayer !== 'gemini-relay') {
      return `${fromFile} (gemini-relay) must not import ${toFile} (${toLayer})`;
    }
  } else if (fromLayer === 'nextjs-frontend') {
    if (toLayer.startsWith('backend/') || toLayer === 'app' || toLayer === 'gemini-relay') {
      return `${fromFile} (nextjs-frontend) must not import ${toFile} (${toLayer})`;
    }
  } else if (fromLayer === 'backend/core') {
    if (!['backend/core', 'backend/config', 'shared/domain'].includes(toLayer)) {
      return `${fromFile} (backend/core) must not import ${toFile} (${toLayer})`;
    }
  } else if (fromLayer === 'backend/models') {
    if (!['backend/models', 'backend/core', 'backend/config', 'shared/domain'].includes(toLayer)) {
      return `${fromFile} (backend/models) must not import ${toFile} (${toLayer})`;
    }
  } else if (fromLayer === 'backend/repositories') {
    if (['backend/services', 'backend/controllers', 'backend/routes', 'backend/ai'].includes(toLayer)) {
      return `${fromFile} (backend/repositories) has upward import to ${toFile} (${toLayer})`;
    }
  } else if (fromLayer === 'backend/db') {
    if (['backend/ai', 'backend/controllers', 'backend/services', 'backend/routes'].includes(toLayer)) {
      return `${fromFile} (backend/db) has upward import to ${toFile} (${toLayer})`;
    }
  } else if (fromLayer === 'backend/ai') {
    if (['backend/controllers', 'backend/routes'].includes(toLayer)) {
      return `${fromFile} (backend/ai) has upward import to ${toFile} (${toLayer})`;
    }
  } else if (fromLayer === 'backend/services') {
    if (['backend/controllers', 'backend/routes'].includes(toLayer)) {
      return `${fromFile} (backend/services) has upward import to ${toFile} (${toLayer})`;
    }
  } else if (fromLayer === 'backend/middlewares') {
    if (['backend/controllers', 'backend/routes', 'backend/repositories', 'backend/db'].includes(toLayer)) {
      return `${fromFile} (backend/middlewares) must not import ${toFile} (${toLayer})`;
    }
  } else if (fromLayer === 'backend/controllers') {
    if (['backend/repositories', 'backend/db'].includes(toLayer)) {
      return `${fromFile} (backend/controllers) must not import ${toFile} (${toLayer})`;
    }
  } else if (fromLayer === 'backend/routes') {
    if (!['backend/controllers', 'backend/middlewares', 'backend/routes', 'backend/config'].includes(toLayer)) {
      return `${fromFile} (backend/routes) must not import ${toFile} (${toLayer})`;
    }
  }

  return null;
}

function loadAllowlist(root, options = {}) {
  const entries = new Map();
  if (Array.isArray(options.allowlist)) {
    for (const item of options.allowlist) {
      const key = `${item.from} -> ${item.to}`;
      entries.set(key, item);
    }
    return entries;
  }

  const allowlistPath = options.allowlistPath || path.join(root, 'scripts', 'architecture-allowlist.json');
  if (!fs.existsSync(allowlistPath)) return entries;

  const raw = JSON.parse(fs.readFileSync(allowlistPath, 'utf8'));
  const edges = Array.isArray(raw?.edges) ? raw.edges : [];
  for (const item of edges) {
    if (!item?.from || !item?.to) continue;
    const key = `${item.from} -> ${item.to}`;
    entries.set(key, item);
  }
  return entries;
}

export function checkArchitecture(root = defaultRoot, options = {}) {
  const candidates = [
    ...['server.js'].map((f) => path.join(root, f)).filter((p) => fs.existsSync(p)),
    ...walkSourceFiles(path.join(root, 'backend'), root),
    ...walkSourceFiles(path.join(root, 'shared'), root),
    ...walkSourceFiles(path.join(root, 'gemini-relay'), root),
    ...walkSourceFiles(path.join(root, 'nextjs-frontend'), root)
  ];

  const allowlist = loadAllowlist(root, options);
  const matchedAllowlist = new Set();

  const graph = new Map();
  const missingTargets = [];
  const layerViolations = [];
  const allowlistedViolations = [];

  for (const absFile of candidates) {
    const fromRel = toPosixRel(root, absFile);
    const source = fs.readFileSync(absFile, 'utf8');
    const deps = [];
    for (const spec of extractLocalSpecifiers(source)) {
      const resolved = resolveImportTarget(root, absFile, fromRel, spec);
      if (!resolved) {
        missingTargets.push(`${fromRel} -> ${spec} (missing file)`);
        continue;
      }
      const toRel = toPosixRel(root, resolved);
      deps.push(toRel);
      const violation = isAllowedDependency(fromRel, toRel);
      if (violation) {
        const edgeKey = `${fromRel} -> ${toRel}`;
        if (allowlist.has(edgeKey)) {
          matchedAllowlist.add(edgeKey);
          allowlistedViolations.push(edgeKey);
        } else {
          layerViolations.push(violation);
        }
      }
    }
    graph.set(fromRel, [...new Set(deps)]);
  }

  const staleAllowlist = [...allowlist.keys()].filter((key) => !matchedAllowlist.has(key));
  const cycles = findCircularSccs(graph);
  const ok = cycles.length === 0
    && missingTargets.length === 0
    && layerViolations.length === 0
    && staleAllowlist.length === 0;

  return {
    moduleCount: graph.size,
    edgeCount: [...graph.values()].reduce((acc, list) => acc + list.length, 0),
    cycles,
    missingTargets,
    layerViolations,
    allowlistedViolations: [...new Set(allowlistedViolations)],
    staleAllowlist,
    ok
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = checkArchitecture();
  const ratchetNote = report.allowlistedViolations.length > 0
    ? ` (${report.allowlistedViolations.length} legacy allowlisted)`
    : '';
  console.log(`Architecture check: ${report.moduleCount} modules, ${report.edgeCount} local edges${ratchetNote}.`);
  if (report.cycles.length > 0) {
    console.error(`Circular dependencies (${report.cycles.length}):`);
    for (const cycle of report.cycles) console.error('  - ' + cycle.join(' <-> '));
  }
  if (report.missingTargets.length > 0) {
    console.error(`Missing local import targets (${report.missingTargets.length}):`);
    for (const item of report.missingTargets) console.error('  - ' + item);
  }
  if (report.layerViolations.length > 0) {
    console.error(`Layer boundary violations (${report.layerViolations.length}):`);
    for (const item of report.layerViolations) console.error('  - ' + item);
  }
  if (report.staleAllowlist.length > 0) {
    console.error(`Stale architecture allowlist entries (${report.staleAllowlist.length}) — remove from scripts/architecture-allowlist.json:`);
    for (const item of report.staleAllowlist) console.error('  - ' + item);
  }
  if (!report.ok) process.exitCode = 1;
}
