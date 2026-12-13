import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRoot = fileURLToPath(new URL('../', import.meta.url));
const CODE_EXT_RE = /\.(?:js|mjs|cjs|ts|tsx)$/i;
const SKIP_DIRS = new Set(['node_modules', '.next', 'out']);
const IGNORED_RELATIVE_DIRS = new Set(['scripts/eval/results']);
const RESOLVE_EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.d.ts', '.json'];

function toPosixRel(root, absPath) {
  return path.relative(root, absPath).replace(/\\/g, '/');
}

function walkCodeFiles(dir, root, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const relDir = toPosixRel(root, fullPath);
      if (IGNORED_RELATIVE_DIRS.has(relDir)) continue;
      walkCodeFiles(fullPath, root, out);
    } else if (CODE_EXT_RE.test(entry.name)) {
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

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function loadFrontendPathAliases(root) {
  const frontendRoot = path.join(root, 'nextjs-frontend');
  const tsconfigPath = path.join(frontendRoot, 'tsconfig.json');
  let baseUrl = frontendRoot;
  let paths = { '@/*': ['./*'] };

  if (fs.existsSync(tsconfigPath)) {
    const raw = fs.readFileSync(tsconfigPath, 'utf8');
    const parsed = JSON.parse(raw);
    const compilerOptions = parsed?.compilerOptions || {};
    if (typeof compilerOptions.baseUrl === 'string' && compilerOptions.baseUrl.trim()) {
      baseUrl = path.resolve(frontendRoot, compilerOptions.baseUrl);
    }
    if (compilerOptions.paths && typeof compilerOptions.paths === 'object') {
      paths = compilerOptions.paths;
    }
  }

  const aliases = [];
  for (const [pattern, targets] of Object.entries(paths)) {
    if (!Array.isArray(targets) || targets.length === 0) continue;
    if (pattern.endsWith('/*')) {
      const prefix = pattern.slice(0, -1);
      aliases.push({
        kind: 'prefix',
        prefix,
        targets: targets.map((target) =>
          path.resolve(baseUrl, target.endsWith('/*') ? target.slice(0, -1) : target)
        )
      });
    } else {
      aliases.push({
        kind: 'exact',
        pattern,
        targets: targets.map((target) => path.resolve(baseUrl, target))
      });
    }
  }
  return aliases;
}

function extractLocalSpecifiers(source, aliasPrefixes = ['@/']) {
  const cleaned = stripComments(source);
  const specs = [];
  const prefixAlternation = ['\\.', ...aliasPrefixes.map(escapeRegExp)].join('|');
  const staticImportRe = new RegExp(
    `(?:import|export)\\s+(?:type\\s+)?(?:[^'"]*?\\s+from\\s+)?['"]((?:${prefixAlternation})[^'"]+)['"]`,
    'g'
  );
  const dynamicImportRe = new RegExp(
    `import\\(\\s*['"]((?:${prefixAlternation})[^'"]+)['"]\\s*\\)`,
    'g'
  );
  for (const match of cleaned.matchAll(staticImportRe)) {
    if (match[1]) specs.push(match[1]);
  }
  for (const match of cleaned.matchAll(dynamicImportRe)) {
    if (match[1]) specs.push(match[1]);
  }
  return specs;
}

function resolveFileCandidate(basePath) {
  if (fs.existsSync(basePath) && fs.statSync(basePath).isFile()) {
    return basePath;
  }

  for (const ext of RESOLVE_EXTENSIONS) {
    const withExt = basePath + ext;
    if (fs.existsSync(withExt) && fs.statSync(withExt).isFile()) {
      return withExt;
    }
  }

  if (/\.(?:js|mjs|cjs)$/i.test(basePath)) {
    const stem = basePath.replace(/\.(?:js|mjs|cjs)$/i, '');
    for (const ext of ['.ts', '.tsx', '.d.ts']) {
      const tsCandidate = stem + ext;
      if (fs.existsSync(tsCandidate) && fs.statSync(tsCandidate).isFile()) {
        return tsCandidate;
      }
    }
  }

  if (fs.existsSync(basePath) && fs.statSync(basePath).isDirectory()) {
    for (const ext of RESOLVE_EXTENSIONS) {
      const indexCandidate = path.join(basePath, 'index' + ext);
      if (fs.existsSync(indexCandidate) && fs.statSync(indexCandidate).isFile()) {
        return indexCandidate;
      }
    }
  }

  return null;
}

function resolveLocalImport(absFile, fromRel, spec, frontendAliases) {
  if (spec.startsWith('.')) {
    return resolveFileCandidate(path.resolve(path.dirname(absFile), spec));
  }

  if (fromRel.startsWith('nextjs-frontend/')) {
    for (const alias of frontendAliases) {
      if (alias.kind === 'prefix' && spec.startsWith(alias.prefix)) {
        const rest = spec.slice(alias.prefix.length);
        for (const targetBase of alias.targets) {
          const resolved = resolveFileCandidate(path.resolve(targetBase, rest));
          if (resolved) return resolved;
        }
      } else if (alias.kind === 'exact' && spec === alias.pattern) {
        for (const targetBase of alias.targets) {
          const resolved = resolveFileCandidate(targetBase);
          if (resolved) return resolved;
        }
      }
    }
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
  if (relPath.startsWith('nextjs-frontend/')) return 'nextjs-frontend';
  const match = relPath.match(/^backend\/(core|config|models|repositories|db|middlewares|ai|services|controllers|routes|scripts)\//);
  if (match) return `backend/${match[1]}`;
  if (relPath === 'server.js' || relPath === 'backend/app.js') return 'app';
  return 'other';
}

export function isAllowedDependency(fromFile, toFile) {
  const fromLayer = classifyNode(fromFile);
  const toLayer = classifyNode(toFile);

  if (fromLayer !== 'nextjs-frontend' && toLayer === 'nextjs-frontend') {
    return `${fromFile} (${fromLayer}) must not import ${toFile} (nextjs-frontend)`;
  }

  if (fromLayer === 'nextjs-frontend') {
    if (
      toLayer === 'app' ||
      toLayer === 'gemini-relay' ||
      toLayer.startsWith('backend/') ||
      toFile.startsWith('backend/') ||
      toFile.startsWith('gemini-relay/') ||
      toFile === 'server.js'
    ) {
      return `${fromFile} (nextjs-frontend) must not import ${toFile} (${toLayer})`;
    }
    return null;
  }

  if (fromLayer === 'gemini-relay') {
    if (toLayer !== 'gemini-relay') {
      return `${fromFile} (gemini-relay) must not import ${toFile} (${toLayer})`;
    }
    return null;
  }

  if (fromLayer === 'shared/domain') {
    if (toLayer !== 'shared/domain') {
      return `${fromFile} (shared/domain) must not import ${toFile} (${toLayer})`;
    }
  } else if (fromLayer === 'shared/client' || fromLayer === 'shared') {
    if (!toLayer.startsWith('shared')) {
      return `${fromFile} (${fromLayer}) must not import ${toFile} (${toLayer})`;
    }
  } else if (fromLayer === 'backend/config') {
    if (!['backend/config', 'backend/core', 'shared/domain'].includes(toLayer)) {
      return `${fromFile} (backend/config) must not import ${toFile} (${toLayer})`;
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
    if (!['backend/middlewares', 'backend/services', 'backend/core', 'backend/config', 'shared/domain'].includes(toLayer)) {
      return `${fromFile} (backend/middlewares) must not import ${toFile} (${toLayer})`;
    }
  } else if (fromLayer === 'backend/controllers') {
    if (
      !['backend/controllers', 'backend/services', 'backend/ai', 'backend/models', 'backend/middlewares', 'backend/core', 'backend/config'].includes(toLayer) &&
      !toLayer.startsWith('shared')
    ) {
      return `${fromFile} (backend/controllers) must not import ${toFile} (${toLayer})`;
    }
  } else if (fromLayer === 'backend/routes') {
    if (
      !['backend/routes', 'backend/controllers', 'backend/middlewares', 'backend/core', 'backend/config'].includes(toLayer) &&
      !toLayer.startsWith('shared')
    ) {
      return `${fromFile} (backend/routes) must not import ${toFile} (${toLayer})`;
    }
  } else if (fromLayer === 'backend/scripts') {
    if (['backend/routes', 'backend/controllers', 'nextjs-frontend'].includes(toLayer)) {
      return `${fromFile} (backend/scripts) must not import ${toFile} (${toLayer})`;
    }
  } else if (fromLayer === 'app') {
    if (toLayer === 'nextjs-frontend') {
      return `${fromFile} (app) must not import ${toFile} (${toLayer})`;
    }
  }

  return null;
}

function loadBaseline(root, options = {}) {
  if (Array.isArray(options.allowlist)) {
    return options.allowlist.map((entry) => ({
      from: String(entry.from || '').replace(/\\/g, '/'),
      to: String(entry.to || '').replace(/\\/g, '/')
    }));
  }

  const baselinePathOption = options.baselinePath !== undefined ? options.baselinePath : options.allowlistPath;
  if (baselinePathOption === null) return [];

  const isExplicit = typeof baselinePathOption === 'string';
  let baselinePath = isExplicit
    ? path.resolve(root, baselinePathOption)
    : path.join(root, 'scripts', 'architecture-baseline.json');

  if (!fs.existsSync(baselinePath)) {
    if (isExplicit) {
      throw new Error(`Architecture baseline file not found: ${baselinePath}`);
    }
    const legacyAllowlistPath = path.join(root, 'scripts', 'architecture-allowlist.json');
    if (fs.existsSync(legacyAllowlistPath)) {
      baselinePath = legacyAllowlistPath;
    } else {
      return [];
    }
  }

  const parsed = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  const entries = Array.isArray(parsed)
    ? parsed
    : (Array.isArray(parsed?.allowedViolations) ? parsed.allowedViolations : parsed?.edges);
  if (!Array.isArray(entries)) {
    throw new Error(`Invalid architecture baseline format in ${baselinePath}`);
  }
  return entries
    .filter((entry) => entry?.from && entry?.to)
    .map((entry) => ({
      from: String(entry.from).replace(/\\/g, '/'),
      to: String(entry.to).replace(/\\/g, '/')
    }));
}

export function checkArchitecture(root = defaultRoot, options = {}) {
  const frontendAliases = loadFrontendPathAliases(root);
  const aliasPrefixes = frontendAliases
    .filter((alias) => alias.kind === 'prefix')
    .map((alias) => alias.prefix);
  const baselineEntries = loadBaseline(root, options);

  const baselineMap = new Map();
  const staleBaselineEntries = [];
  for (const entry of baselineEntries) {
    const key = `${entry.from} -> ${entry.to}`;
    if (baselineMap.has(key)) {
      staleBaselineEntries.push(`${key} (duplicate baseline entry)`);
    } else {
      baselineMap.set(key, false);
    }
  }

  const candidates = [
    ...['server.js'].map((f) => path.join(root, f)).filter((p) => fs.existsSync(p)),
    ...walkCodeFiles(path.join(root, 'backend'), root),
    ...walkCodeFiles(path.join(root, 'shared'), root),
    ...walkCodeFiles(path.join(root, 'gemini-relay'), root),
    ...walkCodeFiles(path.join(root, 'nextjs-frontend'), root)
  ];

  const graph = new Map();
  const missingTargets = [];
  const layerViolations = [];
  const baselinedViolations = [];

  for (const absFile of candidates) {
    const fromRel = toPosixRel(root, absFile);
    const source = fs.readFileSync(absFile, 'utf8');
    const deps = [];
    const seenEdges = new Set();
    const specifiers = extractLocalSpecifiers(
      source,
      fromRel.startsWith('nextjs-frontend/') ? aliasPrefixes : []
    );

    for (const spec of specifiers) {
      const resolved = resolveLocalImport(absFile, fromRel, spec, frontendAliases);
      if (!resolved) {
        missingTargets.push(`${fromRel} -> ${spec} (missing file)`);
        continue;
      }
      const toRel = toPosixRel(root, resolved);
      deps.push(toRel);
      const edgeKey = `${fromRel} -> ${toRel}`;
      if (seenEdges.has(edgeKey)) continue;
      seenEdges.add(edgeKey);

      const violation = isAllowedDependency(fromRel, toRel);
      if (violation) {
        if (baselineMap.has(edgeKey)) {
          baselineMap.set(edgeKey, true);
          baselinedViolations.push(violation);
        } else {
          layerViolations.push(violation);
        }
      }
    }
    graph.set(fromRel, [...new Set(deps)]);
  }

  for (const [key, matched] of baselineMap.entries()) {
    if (!matched) {
      staleBaselineEntries.push(`${key} (stale baseline entry — remove from scripts/architecture-baseline.json)`);
    }
  }

  const cycles = findCircularSccs(graph);
  const ok =
    cycles.length === 0 &&
    missingTargets.length === 0 &&
    layerViolations.length === 0 &&
    staleBaselineEntries.length === 0;

  return {
    moduleCount: graph.size,
    edgeCount: [...graph.values()].reduce((acc, list) => acc + list.length, 0),
    cycles,
    missingTargets,
    layerViolations,
    baselinedViolations,
    staleBaselineEntries,
    allowlistedViolations: baselinedViolations,
    staleAllowlist: staleBaselineEntries,
    ok
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = checkArchitecture();
  const baselineNote =
    report.baselinedViolations.length > 0
      ? ` (${report.baselinedViolations.length} baselined legacy violations)`
      : '';
  console.log(`Architecture check: ${report.moduleCount} modules, ${report.edgeCount} local edges.${baselineNote}`);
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
  if (report.staleBaselineEntries.length > 0) {
    console.error(`Stale architecture baseline entries (${report.staleBaselineEntries.length}):`);
    for (const item of report.staleBaselineEntries) console.error('  - ' + item);
  }
  if (!report.ok) process.exitCode = 1;
}
