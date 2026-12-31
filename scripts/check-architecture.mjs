import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRoot = fileURLToPath(new URL('../', import.meta.url));
const CODE_EXT_RE = /\.(?:js|mjs|cjs|ts|tsx)$/i;
const SKIP_DIRS = new Set(['node_modules', '.next', 'out']);
const RESOLVE_EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.d.ts', '.json'];

function walkCodeFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkCodeFiles(fullPath, out);
    } else if (CODE_EXT_RE.test(entry.name)) {
      out.push(fullPath);
    }
  }
  return out;
}

function toPosixRel(root, absPath) {
  return path.relative(root, absPath).replace(/\\/g, '/');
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
  const specs = [];
  const prefixAlternation = ['\\.', ...aliasPrefixes.map(escapeRegExp)].join('|');
  const staticImportRe = new RegExp(
    `(?:import|export)\\s+(?:[^'"]*?\\s+from\\s+)?['"]((?:${prefixAlternation})[^'"]+)['"]`,
    'g'
  );
  const dynamicImportRe = new RegExp(
    `import\\(\\s*['"]((?:${prefixAlternation})[^'"]+)['"]\\s*\\)`,
    'g'
  );
  for (const match of source.matchAll(staticImportRe)) {
    if (match[1]) specs.push(match[1]);
  }
  for (const match of source.matchAll(dynamicImportRe)) {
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
    if (toLayer === 'app' || toLayer.startsWith('backend/') || toFile.startsWith('backend/') || toFile === 'server.js') {
      return `${fromFile} (nextjs-frontend) must not import ${toFile} (${toLayer})`;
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

function loadBaseline(root, baselinePathOption) {
  if (baselinePathOption === null) return [];
  const isExplicit = typeof baselinePathOption === 'string';
  const baselinePath = isExplicit
    ? path.resolve(root, baselinePathOption)
    : path.join(root, 'scripts', 'architecture-baseline.json');

  if (!fs.existsSync(baselinePath)) {
    if (isExplicit) {
      throw new Error(`Architecture baseline file not found: ${baselinePath}`);
    }
    return [];
  }

  const parsed = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  const entries = Array.isArray(parsed) ? parsed : parsed?.allowedViolations;
  if (!Array.isArray(entries)) {
    throw new Error(`Invalid architecture baseline format in ${baselinePath}`);
  }
  return entries.map((entry) => ({
    from: String(entry.from || '').replace(/\\/g, '/'),
    to: String(entry.to || '').replace(/\\/g, '/')
  }));
}

export function checkArchitecture(root = defaultRoot, options = {}) {
  const frontendAliases = loadFrontendPathAliases(root);
  const aliasPrefixes = frontendAliases
    .filter((alias) => alias.kind === 'prefix')
    .map((alias) => alias.prefix);
  const baselineEntries = loadBaseline(root, options.baselinePath);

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
    ...walkCodeFiles(path.join(root, 'backend')),
    ...walkCodeFiles(path.join(root, 'shared')),
    ...walkCodeFiles(path.join(root, 'nextjs-frontend'))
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
  const contractViolations = checkStaticContracts(root);
  const ok =
    cycles.length === 0 &&
    missingTargets.length === 0 &&
    layerViolations.length === 0 &&
    staleBaselineEntries.length === 0 &&
    contractViolations.length === 0;

  return {
    moduleCount: graph.size,
    edgeCount: [...graph.values()].reduce((acc, list) => acc + list.length, 0),
    cycles,
    missingTargets,
    layerViolations,
    baselinedViolations,
    staleBaselineEntries,
    contractViolations,
    ok
  };
}

const CSS_SHIMS = [
  'admin', 'auth', 'cropper', 'base', 'chat', 'atlas', 'atlas-chat',
  'atlas-scene', 'dashboard', 'orbit', 'personas', 'response-lab',
  'story-studio', 'studio', 'styles'
];

const FORBIDDEN_PUBLIC_JS_MIRRORS = [
  'ambient-canvas.js', 'loading-bar.js', 'orbit-motion.js', 'universe-scene.js'
];

function checkStaticContracts(root) {
  const violations = [];
  const readIfExists = (rel) => {
    const abs = path.join(root, rel);
    return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
  };

  // 1. Single-source CSS shims and zero legacy public/js mirrors
  if (fs.existsSync(path.join(root, 'nextjs-frontend', 'app'))) {
    if (fs.existsSync(path.join(root, 'nextjs-frontend', 'styles'))) {
      for (const name of CSS_SHIMS) {
        const appCssRel = `nextjs-frontend/app/${name}.css`;
        const styleCssRel = `nextjs-frontend/styles/${name}.css`;
        const appCss = readIfExists(appCssRel);
        if (appCss === null) {
          violations.push(`Missing CSS shim ${appCssRel}`);
        } else if (appCss.trim() !== `@import '../styles/${name}.css';`) {
          violations.push(`${appCssRel} must import directly from ../styles/${name}.css`);
        }
        if (!fs.existsSync(path.join(root, styleCssRel))) {
          violations.push(`Missing source stylesheet ${styleCssRel}`);
        }
      }
    }

    for (const jsFile of FORBIDDEN_PUBLIC_JS_MIRRORS) {
      const mirrorRel = `nextjs-frontend/public/js/${jsFile}`;
      if (fs.existsSync(path.join(root, mirrorRel))) {
        violations.push(`Forbidden legacy public JS mirror present: ${mirrorRel}`);
      }
    }

    // 2. /create route alias re-exports from /characters/create without duplication
    const createAlias = readIfExists('nextjs-frontend/app/create/page.tsx');
    if (createAlias !== null) {
      if (createAlias.includes('function StudioFallback')) {
        violations.push('nextjs-frontend/app/create/page.tsx must not duplicate StudioFallback');
      }
      if (!createAlias.includes("from '@/app/characters/create/page'")) {
        violations.push("nextjs-frontend/app/create/page.tsx must re-export from '@/app/characters/create/page'");
      }
    }
  }

  // 3. Command safety & non-blocking process execution
  const setupMemory = readIfExists('scripts/setup-memory.js');
  if (setupMemory !== null) {
    if (setupMemory.includes('execSync(')) {
      violations.push('scripts/setup-memory.js must use execFileSync instead of execSync');
    }
    if (!setupMemory.includes('execFileSync')) {
      violations.push('scripts/setup-memory.js must invoke Python via execFileSync');
    }
  }

  const prepareAudit = readIfExists('scripts/prepare-audit.js');
  if (prepareAudit !== null && !prepareAudit.includes('$env:AUDIT_PROMPT_FILE')) {
    violations.push('scripts/prepare-audit.js must pass file paths via $env:AUDIT_PROMPT_FILE');
  }

  const memoryClient = readIfExists('backend/ai/memory/memoryClient.js');
  if (memoryClient !== null) {
    if (memoryClient.includes('execSync(')) {
      violations.push('backend/ai/memory/memoryClient.js must not call blocking execSync');
    }
    if (!memoryClient.includes('execFile(')) {
      violations.push('backend/ai/memory/memoryClient.js must check Python asynchronously via execFile');
    }
  }

  // 4. Avatar download script security & batch transaction invariants
  const downloadAvatars = readIfExists('backend/scripts/download_avatars.js');
  if (downloadAvatars !== null) {
    if (!downloadAvatars.includes('ALLOWED_AVATAR_HOSTS')) {
      violations.push('backend/scripts/download_avatars.js must enforce ALLOWED_AVATAR_HOSTS SSRF allowlist');
    }
    if (!downloadAvatars.includes('UPDATE characters SET avatar = ?')) {
      violations.push('backend/scripts/download_avatars.js must use parameterized SQL queries');
    }
    if (!downloadAvatars.includes('Promise.allSettled(')) {
      violations.push('backend/scripts/download_avatars.js must batch downloads with Promise.allSettled');
    }
    if (!downloadAvatars.includes('BEGIN TRANSACTION')) {
      violations.push('backend/scripts/download_avatars.js must wrap batch updates in a SQL transaction');
    }
  }

  return violations;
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
  if (report.contractViolations.length > 0) {
    console.error(`Static contract violations (${report.contractViolations.length}):`);
    for (const item of report.contractViolations) console.error('  - ' + item);
  }
  if (!report.ok) process.exitCode = 1;
}
