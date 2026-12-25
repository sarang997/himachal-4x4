import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/dist-bench/**', '**/dist-test/**', '**/dist-himachal/**', '**/dist-himachal-test/**', '**/node_modules/**', 'test-results/**', 'playwright-report/**'] },
  ...tseslint.configs.recommended,
  { rules: { '@typescript-eslint/no-unused-expressions': ['error', { allowShortCircuit: true, allowTernary: true }] } },
  {
    // The simulation must run headless, so rendering code may never leak into it.
    files: ['packages/**/*.ts', 'apps/server/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: ['three', 'three/*', '**/apps/client/**'] }],
      'no-restricted-globals': ['error', 'window', 'document', 'navigator', 'requestAnimationFrame'],
      'no-restricted-properties': ['error', { object: 'Math', property: 'random', message: 'Use seeded hashing.' }],
    },
  },
);
