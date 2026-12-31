import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRoot = fileURLToPath(new URL('../', import.meta.url));

function readText(root, relPath) {
  const fullPath = path.join(root, relPath);
  if (!existsSync(fullPath)) return null;
  return readFileSync(fullPath, 'utf8');
}

function readJson(root, relPath, errors) {
  const raw = readText(root, relPath);
  if (raw === null) {
    errors.push(`Missing required file: ${relPath}`);
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    errors.push(`Invalid JSON in ${relPath}: ${err.message}`);
    return null;
  }
}

function parseLeadingMajor(spec) {
  if (typeof spec !== 'string') return null;
  const match = spec.trim().match(/^(?:>=|\^|~)?v?(\d+)/);
  return match ? Number(match[1]) : null;
}

export function checkConfigDrift(root = defaultRoot) {
  const errors = [];

  // 1. Authoritative Node runtime pin (.node-version)
  const nodeVersionRaw = readText(root, '.node-version');
  const pinnedNodeMajor = parseLeadingMajor(nodeVersionRaw);
  if (!pinnedNodeMajor) {
    errors.push('Missing or invalid .node-version file (expected a Node major version such as 22).');
  }

  // 2. Package manifests
  const rootPkg = readJson(root, 'package.json', errors);
  const rootLock = readJson(root, 'package-lock.json', errors);
  const frontendPkg = readJson(root, 'nextjs-frontend/package.json', errors);
  const relayPkg = readJson(root, 'gemini-relay/package.json', errors);

  if (pinnedNodeMajor) {
    const engineManifests = [
      ['package.json', rootPkg],
      ['nextjs-frontend/package.json', frontendPkg],
      ['gemini-relay/package.json', relayPkg]
    ];

    for (const [label, pkg] of engineManifests) {
      if (!pkg) continue;
      const engineNode = pkg.engines?.node;
      const engineMajor = parseLeadingMajor(engineNode);
      if (!engineNode || engineMajor !== pinnedNodeMajor) {
        errors.push(
          `${label}: engines.node (${JSON.stringify(engineNode)}) must align with .node-version (${pinnedNodeMajor}).`
        );
      }
    }

    if (frontendPkg) {
      const typesNode = frontendPkg.devDependencies?.['@types/node'];
      const typesMajor = parseLeadingMajor(typesNode);
      if (!typesNode || typesMajor !== pinnedNodeMajor) {
        errors.push(
          `nextjs-frontend/package.json: devDependencies["@types/node"] (${JSON.stringify(typesNode)}) must target Node ${pinnedNodeMajor}.`
        );
      }
    }
  }

  // 3. CI workflow runtime alignment
  const ciWorkflow = readText(root, '.github/workflows/ci-cd.yml');
  if (ciWorkflow === null) {
    errors.push('Missing required file: .github/workflows/ci-cd.yml');
  } else {
    const hasVersionFile = /node-version-file:\s*['"]?\.node-version['"]?/.test(ciWorkflow);
    if (!hasVersionFile) {
      errors.push(".github/workflows/ci-cd.yml: actions/setup-node must configure node-version-file: '.node-version'.");
    }
    if (/node-version:\s*\$\{\{\s*inputs\.node_version\s*\|\|\s*'24'\s*\}\}/.test(ciWorkflow)) {
      errors.push('.github/workflows/ci-cd.yml: actions/setup-node must not default to Node 24 when inputs.node_version is unset.');
    }
    if (!ciWorkflow.includes('workflow_dispatch:') || !ciWorkflow.includes("'24'")) {
      errors.push(".github/workflows/ci-cd.yml: workflow_dispatch must keep optional Node '24' testing support.");
    }
  }

  // 4. ESLint flat config alignment across root and nextjs-frontend
  if (existsSync(path.join(root, 'nextjs-frontend/.eslintrc.json'))) {
    errors.push('nextjs-frontend/.eslintrc.json must be removed in favor of nextjs-frontend/eslint.config.mjs.');
  }
  if (!existsSync(path.join(root, 'nextjs-frontend/eslint.config.mjs'))) {
    errors.push('Missing required ESLint flat config: nextjs-frontend/eslint.config.mjs.');
  }
  if (frontendPkg) {
    const lintScript = frontendPkg.scripts?.lint || '';
    if (lintScript.includes('next lint')) {
      errors.push(`nextjs-frontend/package.json: scripts.lint (${JSON.stringify(lintScript)}) must invoke ESLint CLI directly instead of "next lint".`);
    }
    const frontendEslint = frontendPkg.devDependencies?.eslint;
    const frontendEslintMajor = parseLeadingMajor(frontendEslint);
    if (!frontendEslintMajor || frontendEslintMajor < 9) {
      errors.push(
        `nextjs-frontend/package.json: devDependencies.eslint (${JSON.stringify(frontendEslint)}) must use a supported ESLint flat-config release (>=9).`
      );
    }
    const rootEslintMajor = parseLeadingMajor(rootPkg?.devDependencies?.eslint);
    if (rootEslintMajor && frontendEslintMajor && frontendEslintMajor !== rootEslintMajor) {
      errors.push(
        `ESLint major version drift: root uses ^${rootEslintMajor} while nextjs-frontend uses ${frontendEslint}.`
      );
    }
  }

  // 5. Application version alignment (package.json, package-lock.json, README.md)
  const readme = readText(root, 'README.md');
  if (readme === null) {
    errors.push('Missing required file: README.md');
  }
  if (rootPkg?.version) {
    const version = rootPkg.version;
    if (rootLock) {
      if (rootLock.version !== version) {
        errors.push(`package-lock.json: top-level version (${rootLock.version}) does not match package.json (${version}).`);
      }
      const rootLockPkgVersion = rootLock.packages?.['']?.version;
      if (rootLockPkgVersion !== version) {
        errors.push(`package-lock.json: packages[""].version (${rootLockPkgVersion}) does not match package.json (${version}).`);
      }
    }
    if (readme !== null) {
      const firstLine = readme.split(/\r?\n/, 1)[0] || '';
      if (!firstLine.includes(`v${version}`)) {
        errors.push(`README.md line 1 must reference application version v${version} matching package.json.`);
      }
    }
  }

  // 6. Memory-service framework documentation alignment
  const memoryReqs = readText(root, 'memory-service/requirements.txt');
  if (memoryReqs !== null && readme !== null && /^flask==/im.test(memoryReqs)) {
    if (/memory-service[^\n]*FastAPI/i.test(readme)) {
      errors.push('README.md documents memory-service as FastAPI, but memory-service/requirements.txt pins Flask.');
    }
  }

  return {
    ok: errors.length === 0,
    errors
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = checkConfigDrift();
  if (!result.ok) {
    console.error(`Config drift check failed (${result.errors.length} issue${result.errors.length === 1 ? '' : 's'}):`);
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exitCode = 1;
  } else {
    console.log('Config drift check passed: runtime, engines, ESLint flat config, version, and docs are aligned.');
  }
}
