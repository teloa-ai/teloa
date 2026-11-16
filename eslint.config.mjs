import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import prettier from 'eslint-config-prettier/flat'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default defineConfig(
  globalIgnores([
    '**/node_modules/**',
    'packages/**/lib/**',
    'packages/cli/libexec/**',
    '**/dist/**',
    '**/coverage/**',
    '.runtime/**',
    '**/.cache/**',
    '**/venv/**',
    '.agents/**',
    '.claude/**',
    '**/fixtures/**',
    '**/__snapshots__/**',
    'packages/harness-dsh/compat/**',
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
    files: ['packages/client/*/src/**/*.{js,jsx,ts,tsx}'],
    languageOptions: {
      globals: {
        ...Object.fromEntries(Object.keys(globals.node).map((name) => [name, 'off'])),
        ...globals.browser,
      },
    },
  },
  prettier,
)
