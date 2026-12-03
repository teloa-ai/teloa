import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import prettier from 'eslint-config-prettier/flat'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import { importBoundaries } from './scripts/architecture/import-boundaries.mjs'

export default defineConfig(
  globalIgnores([
    '**/node_modules/**',
    'packages/**/lib/**',
    '**/dist/**',
    '**/coverage/**',
    '.runtime/**',
    '**/.cache/**',
    '**/venv/**',
    '.agents/**',
    '.claude/**',
    '**/fixtures/**',
    '**/__snapshots__/**',
    'packages/teloa/workbench/public/assets/dsh-context-*-*.js',
    'packages/teloa/workbench/public/assets/dsh-stats-*-*.js',
    'packages/teloa/workbench/vendor/session-projection.js',
  ]),
  {
    files: ['**/*.{js,mjs,cjs,jsx}'],
    extends: [js.configs.recommended],
    languageOptions: {
      globals: globals.node,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
  {
    files: ['**/*.{ts,tsx,mts,cts}'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: { globals: globals.node },
  },
  {
    files: [
      'packages/client/*/src/**/*.{js,jsx,ts,tsx}',
      'packages/teloa/workbench/src/**/*.{js,jsx,ts,tsx}',
    ],
    languageOptions: {
      globals: {
        ...Object.fromEntries(Object.keys(globals.node).map((name) => [name, 'off'])),
        ...globals.browser,
      },
    },
  },
  {
    files: ['packages/teloa/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}'],
    plugins: { teloa: { rules: { 'import-boundaries': importBoundaries } } },
    rules: { 'teloa/import-boundaries': 'error' },
  },
  prettier,
)
