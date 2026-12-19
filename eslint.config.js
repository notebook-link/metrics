const js = require('@eslint/js');
const jupyter = require('@jupyter/eslint-plugin');
const { defineConfig, globalIgnores } = require('eslint/config');
const prettier = require('eslint-plugin-prettier/recommended');
const tseslint = require('typescript-eslint');

module.exports = defineConfig(
  globalIgnores([
    '**/.*',
    '**/*.d.ts',
    'lib/',
    'dist/',
    'coverage/',
    'notebook_metrics/labextension/',
    'ui-tests/playwright-report/',
    'ui-tests/test-results/'
  ]),
  jupyter.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { parser: tseslint.parser }
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    extends: [js.configs.recommended, tseslint.configs.recommended, prettier],
    languageOptions: {
      parserOptions: { project: './tsconfig.json', tsconfigRootDir: __dirname }
    },
    rules: {
      '@typescript-eslint/naming-convention': [
        'error',
        {
          selector: 'interface',
          format: ['PascalCase'],
          custom: { regex: '^I[A-Z]', match: true }
        }
      ],
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { args: 'none', caughtErrors: 'none' }
      ],
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-namespace': 'off',
      quotes: ['error', 'single', { avoidEscape: true }],
      curly: ['error', 'all'],
      eqeqeq: 'error',
      'prefer-arrow-callback': 'error'
    }
  },
  {
    files: ['src/metrics.ts'],
    // ESLint flags exported Lumino tokens that share a name with their interface.
    rules: { 'no-useless-assignment': 'off' }
  }
);
