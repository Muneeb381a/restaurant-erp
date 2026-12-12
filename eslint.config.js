import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/release/**',
      'apps/desktop/resources/**',
      '.vercel/**',
      '**/coverage/**',
      '**/node_modules/**',
      'apps/api/src/db/types.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.name='parseFloat']",
          message: 'Never use floats for money (CLAUDE.md rule 1). Use integer paisa helpers.',
        },
      ],
    },
  },
);
