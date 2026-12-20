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

export const CSS_SHIMS = [
  'admin',
  'auth',
  'cropper',
  'base',
  'chat',
  'atlas',
  'atlas-chat',
  'atlas-scene',
  'dashboard',
  'orbit',
  'personas',
  'response-lab',
  'story-studio',
  'studio',
  'styles'
];

export const FORBIDDEN_PUBLIC_JS_MIRRORS = [
  'ambient-canvas.js',
  'loading-bar.js',
  'orbit-motion.js',
  'universe-scene.js'
];

// Quarantined legacy UI layout and mixed test files that still read application source files with readFileSync.
// Do NOT add new entries here; write behavioral runtime tests or architecture rules in scripts/check-architecture.mjs instead.
export const LEGACY_STATIC_GREP_ALLOWLIST = new Set([
  'chat-feedback-and-access.test.js',
  'chats-dedup-and-stream-resilience.test.mjs',
  'colab-glm.test.mjs',
  'dashboard-story-and-taskbar-ui.test.mjs',
  'delta-01-controller-and-cropper.test.js',
  'delta-05-nextjs-ux-perf.test.js',
  'gemma4-cloud-pipeline.test.js',
  'google-auth.test.mjs',
  'm2-adversarial-stress.test.mjs',
  'media-and-expressions.test.mjs',
  'media-asset-store.test.mjs',
  'modal-dialog-a11y.test.mjs',
  'motion-preference.test.mjs',
  'opt-01-admin-performance.test.js',
  'opt-04-cropper-perf.test.js',
  'opt-06-perf-loading-and-history.test.js',
  'scene-lifecycle.test.js',
  'scene-playback.test.js',
  'sec-01-entity-id.test.js',
  'sec-03-ssrf-and-upstream.test.js',
  'settings-popup-and-sidebar.test.mjs',
  'story-e2e.test.mjs',
  'story-migration.test.mjs',
  'structure-admin-controller.test.js',
  'structure-create-route.test.js',
  'structure-cropper.test.js',
  'structure-models-and-scripts.test.js',
  'ui-navigation.test.js',
  'universe-scene.test.js',
  'voice-roleplay.test.mjs'
]);

const TEST_FILE_RE = /\.test\.(?:js|mjs)$/;
const APP_SOURCE_PATH_RE = /['"`](?:\.\.\/)*(?:backend|nextjs-frontend|scripts|memory-service|shared|cloud_training)(?:\/|['"`])|['"`](?:\.\.\/)*server\.js['"`]/;

function stripImportsAndComments(source) {
  return source
    // Strip block comments and line comments
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1')
    // Strip single-line and multi-line static import/export-from statements
    .replace(/^\s*(?:import|export)\s+[\s\S]*?\bfrom\s+['"][^'"]+['"]\s*;?/gm, '')
    .replace(/^\s*import\s+['"][^'"]+['"]\s*;?/gm, '')
    // Strip dynamic import('...')
    .replace(/\bimport\s*\(\s*['"][^'"]+['"]\s*\)/g, '');
}

function hasSourceGrepReadFileSync(source) {
  const code = stripImportsAndComments(source);
  // Match actual readFileSync(...) calls (not preceded by a quote character)
  const callRe = /(?:^|[^\w'"`])(?:fs\.)?readFileSync\s*\(([^;\n]+)/gm;
  let match;
  while ((match = callRe.exec(code)) !== null) {
    const argSnippet = match[1];
    // Case 1: direct application source path inside readFileSync(...)
    if (APP_SOURCE_PATH_RE.test(argSnippet)) {
      return true;
    }
    // Case 2: variable or helper passed to readFileSync (e.g. readFileSync(pyPath, ...) or read(rel))
    // Check if the first argument is a temp/fixture/gitignore path (known safe)
    if (/\b(?:tempDir|tmpDir|tmpdir|reportPath|HOOKS_JSON|gitignore|destPath)\b/i.test(argSnippet)) {
      continue;
    }
    // Extract identifier references from the first argument and check if any binding or helper call targets app source
    const firstArg = argSnippet.split(',')[0];
    const idents = [...firstArg.matchAll(/\b([A-Za-z_$][\w$]*)\b/g)]
      .map((m) => m[1])
      .filter((id) => !['path', 'resolve', 'join', 'process', 'cwd', 'new', 'URL', 'import', 'meta', 'url', 'fs', 'utf8', 'ROOT', 'root', 'rootDir', 'REPO_ROOT'].includes(id));

    for (const ident of idents) {
      // Variable declaration initialized with an app source path (e.g. const pyPath = path.resolve(..., 'memory-service/...'))
      const declRe = new RegExp(`\\b(?:const|let|var)\\s+${ident}\\s*=\\s*[^;]+`, 'g');
      for (const decl of code.matchAll(declRe)) {
        if (APP_SOURCE_PATH_RE.test(decl[0])) return true;
      }
      // Loop variable iterating over app source paths (e.g. for (const file of ['../nextjs-frontend/...']))
      const loopRe = new RegExp(`\\bfor\\s*\\(\\s*(?:const|let|var)\\s+${ident}\\s+of\\s+\\[[\\s\\S]*?\\]`, 'g');
      for (const loop of code.matchAll(loopRe)) {
        if (APP_SOURCE_PATH_RE.test(loop[0])) return true;
      }
    }

    // Case 3: wrapper helper function like `const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')`
    const lineStart = code.lastIndexOf('\n', match.index) + 1;
    const lineText = code.slice(lineStart, match.index + match[0].length);
    const helperMatch = lineText.match(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*\(/);
    if (helperMatch) {
      const helperName = helperMatch[1];
      const helperCallRe = new RegExp(`\\b${helperName}\\s*\\(([^\\n)]+)\\)`, 'g');
      for (const hCall of code.matchAll(helperCallRe)) {
        if (APP_SOURCE_PATH_RE.test(hCall[1])) return true;
      }
    }
  }
  return false;
}

export function checkCssDeduplication(root = defaultRoot) {
  const violations = [];
  const nextRoot = path.join(root, 'nextjs-frontend');
  if (!fs.existsSync(nextRoot)) {
    return violations;
  }

  const stylesDir = path.join(nextRoot, 'styles');
  if (fs.existsSync(stylesDir)) {
    for (const name of CSS_SHIMS) {
      const shimPath = path.join(nextRoot, 'app', `${name}.css`);
      const targetCssPath = path.join(stylesDir, `${name}.css`);
      if (!fs.existsSync(targetCssPath)) {
        violations.push(`Missing stylesheet nextjs-frontend/styles/${name}.css`);
      }
      if (!fs.existsSync(shimPath)) {
        violations.push(`Missing CSS shim nextjs-frontend/app/${name}.css`);
        continue;
      }
      const content = fs.readFileSync(shimPath, 'utf8').trim();
      const expected = `@import '../styles/${name}.css';`;
      if (content !== expected) {
        violations.push(`nextjs-frontend/app/${name}.css must contain only "${expected}"`);
      }
    }
  }

  for (const jsFile of FORBIDDEN_PUBLIC_JS_MIRRORS) {
    const mirrorPath = path.join(nextRoot, 'public', 'js', jsFile);
    if (fs.existsSync(mirrorPath)) {
      violations.push(`nextjs-frontend/public/js/${jsFile} mirror must be deleted`);
    }
  }

  return violations;
}

export function checkStaticGrepTests(root = defaultRoot, allowlist = LEGACY_STATIC_GREP_ALLOWLIST) {
  const violations = [];
  const testsDir = path.join(root, 'tests');
  if (!fs.existsSync(testsDir)) {
    return violations;
  }

  const testFiles = fs.readdirSync(testsDir)
    .filter((name) => TEST_FILE_RE.test(name))
    .sort();

  for (const fileName of testFiles) {
    const source = fs.readFileSync(path.join(testsDir, fileName), 'utf8');
    if (!hasSourceGrepReadFileSync(source)) continue;

    if (!allowlist.has(fileName)) {
      violations.push(
        `tests/${fileName} reads application source files via readFileSync. ` +
        'Write a behavioral runtime test or add an architecture rule in scripts/check-architecture.mjs instead.'
      );
    }
  }

  return violations;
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
  const cssDeduplicationViolations = checkCssDeduplication(root);
  const staticGrepViolations = checkStaticGrepTests(root);
  const ok =
    cycles.length === 0 &&
    missingTargets.length === 0 &&
    layerViolations.length === 0 &&
    staleBaselineEntries.length === 0 &&
    cssDeduplicationViolations.length === 0 &&
    staticGrepViolations.length === 0;

  return {
    moduleCount: graph.size,
    edgeCount: [...graph.values()].reduce((acc, list) => acc + list.length, 0),
    cycles,
    missingTargets,
    layerViolations,
    baselinedViolations,
    staleBaselineEntries,
    cssDeduplicationViolations,
    staticGrepViolations,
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
  if (report.cssDeduplicationViolations.length > 0) {
    console.error(`CSS deduplication violations (${report.cssDeduplicationViolations.length}):`);
    for (const item of report.cssDeduplicationViolations) console.error('  - ' + item);
  }
  if (report.staticGrepViolations.length > 0) {
    console.error(`Unlisted static source-grep test files (${report.staticGrepViolations.length}):`);
    for (const item of report.staticGrepViolations) console.error('  - ' + item);
  }
  if (!report.ok) process.exitCode = 1;
}
