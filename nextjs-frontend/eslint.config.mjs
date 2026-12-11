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
      'react-hooks/preserve-manual-memoization': 'off'
    }
  }
];

export default eslintConfig;
