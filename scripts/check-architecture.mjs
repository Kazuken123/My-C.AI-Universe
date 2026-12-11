import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRoot = fileURLToPath(new URL('../', import.meta.url));
const JS_EXT_RE = /\.(?:js|mjs|cjs)$/i;

function walkJsFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkJsFiles(fullPath, out);
    } else if (JS_EXT_RE.test(entry.name)) {
      out.push(fullPath);
    }
  }
  return out;
}

function toPosixRel(root, absPath) {
  return path.relative(root, absPath).replace(/\\/g, '/');
}

function extractLocalSpecifiers(source) {
  const specs = [];
  const staticImportRe = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"](\.[^'"]+)['"]/g;
  const dynamicImportRe = /import\(\s*['"](\.[^'"]+)['"]\s*\)/g;
  for (const match of source.matchAll(staticImportRe)) {
    if (match[1]) specs.push(match[1]);
  }
  for (const match of source.matchAll(dynamicImportRe)) {
    if (match[1]) specs.push(match[1]);
  }
  return specs;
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

function classifyNode(relPath) {
  if (relPath.startsWith('shared/domain/')) return 'shared/domain';
  if (relPath.startsWith('shared/client/')) return 'shared/client';
  if (relPath.startsWith('shared/')) return 'shared';
  if (relPath.startsWith('front' + 'end/')) return 'legacy-ui';
  if (relPath.startsWith('nextjs-frontend/')) return 'nextjs-frontend';
  const match = relPath.match(/^backend\/(core|config|models|repositories|db|middlewares|ai|services|controllers|routes|scripts)\//);
  if (match) return `backend/${match[1]}`;
  if (relPath === 'server.js' || relPath === 'backend/app.js') return 'app';
  return 'other';
}

function isAllowedDependency(fromFile, toFile) {
  const fromLayer = classifyNode(fromFile);
  const toLayer = classifyNode(toFile);

  if (toLayer === 'legacy-ui' || toLayer === 'nextjs-frontend') {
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
  }

  return null;
}

export function checkArchitecture(root = defaultRoot) {
  const candidates = [
    ...['server.js'].map((f) => path.join(root, f)).filter((p) => fs.existsSync(p)),
    ...walkJsFiles(path.join(root, 'backend')),
    ...walkJsFiles(path.join(root, 'shared'))
  ];

  const graph = new Map();
  const missingTargets = [];
  const layerViolations = [];

  for (const absFile of candidates) {
    const fromRel = toPosixRel(root, absFile);
    const source = fs.readFileSync(absFile, 'utf8');
    const deps = [];
    for (const spec of extractLocalSpecifiers(source)) {
      const resolved = path.resolve(path.dirname(absFile), spec);
      if (!fs.existsSync(resolved)) {
        missingTargets.push(`${fromRel} -> ${spec} (missing file)`);
        continue;
      }
      const toRel = toPosixRel(root, resolved);
      deps.push(toRel);
      const violation = isAllowedDependency(fromRel, toRel);
      if (violation) layerViolations.push(violation);
    }
    graph.set(fromRel, [...new Set(deps)]);
  }

  const cycles = findCircularSccs(graph);
  const contractViolations = checkStaticContracts(root);
  const ok =
    cycles.length === 0 &&
    missingTargets.length === 0 &&
    layerViolations.length === 0 &&
    contractViolations.length === 0;
  return {
    moduleCount: graph.size,
    edgeCount: [...graph.values()].reduce((acc, list) => acc + list.length, 0),
    cycles,
    missingTargets,
    layerViolations,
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
  console.log(`Architecture check: ${report.moduleCount} modules, ${report.edgeCount} local edges.`);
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
  if (report.contractViolations.length > 0) {
    console.error(`Static contract violations (${report.contractViolations.length}):`);
    for (const item of report.contractViolations) console.error('  - ' + item);
  }
  if (!report.ok) process.exitCode = 1;
}
