import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';

const eslintConfig = [
  {
    ignores: [
      '.next/**',
      'out/**',
      'build/**',
      'node_modules/**',
      'next-env.d.ts'
    ]
  },
  ...nextCoreWebVitals,
  {
    // Keep standard hooks rules (rules-of-hooks, exhaustive-deps) active while
    // disabling React Compiler-only rules introduced in eslint-plugin-react-hooks v7.
    rules: {
      'react-hooks/set-state-in-effect': 'off',
      'react-hooks/refs': 'off',
      'react-hooks/immutability': 'off',
      'react-hooks/preserve-manual-memoization': 'off',
      'jsx-a11y/label-has-associated-control': [
        'error',
        {
          depth: 3
        }
      ],
      'jsx-a11y/control-has-associated-label': [
        'error',
        {
          ignoreElements: ['audio', 'canvas', 'embed', 'input', 'textarea', 'tr', 'video'],
          ignoreRoles: [
            'grid',
            'listbox',
            'menu',
            'menubar',
            'radiogroup',
            'row',
            'tablist',
            'toolbar',
            'tree',
            'treegrid'
          ],
          depth: 3
        }
      ]
    }
  }
];

export default eslintConfig;
