import js from '@eslint/js';
import globals from 'globals';

const sharedRules = {
  'no-unused-vars': ['error', {
    argsIgnorePattern: '^_',
    varsIgnorePattern: '^_',
    caughtErrorsIgnorePattern: '^_',
    ignoreRestSiblings: true
  }],
  'no-constant-condition': ['error', { checkLoops: false }],
  'no-empty': ['error', { allowEmptyCatch: true }],
  'no-control-regex': 'off',
  'no-useless-escape': 'off',
  eqeqeq: ['error', 'smart'],
  'no-unreachable': 'error',
  'no-dupe-keys': 'error'
};

export default [
  {
    ignores: [
      'node_modules/**',
      'frontend/**',
      'nextjs-frontend/**',
      'data/**',
      'graphify-out/**',
      '.notebooklm-packs/**',
      'memory-service/**',
      'scripts/eval/results/**',
      '.next/**',
      'out/**'
    ]
  },
  js.configs.recommended,
  {
    files: [
      'server.js',
      'backend/**/*.js',
      'scripts/**/*.{js,mjs}',
      'gemini-relay/**/*.js',
      'cloud_training/**/*.js',
      'tests/**/*.{js,mjs}'
    ],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: {
        ...globals.node
      }
    },
    rules: sharedRules
  },
  {
    files: ['shared/client/**/*.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: {
        ...globals.browser
      }
    },
    rules: sharedRules
  },
  {
    files: ['shared/domain/**/*.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: {
        ...globals.es2024
      }
    },
    rules: sharedRules
  },
  {
    files: ['shared/*.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: {
        ...globals.es2024,
        URL: 'readonly'
      }
    },
    rules: sharedRules
  }
];
