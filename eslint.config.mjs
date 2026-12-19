import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

const NODE_BUILTINS = [
  'fs',
  'fs/promises',
  'path',
  'os',
  'crypto',
  'url',
  'child_process',
  'electron',
  'electron-updater',
];

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'dist-electron/**',
      'release/**',
      'node_modules/**',
      'build/**',
      'fixtures/**',
      'scripts/**',
      '*.cjs',
      'eslint.config.mjs',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  // 1. Enforce strict process & runtime boundaries (Context Through Directory Structure)
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'no-restricted-imports': [
        'error',
        {
          paths: NODE_BUILTINS.map((name) => ({
            name,
            message:
              'Renderer code (`src/`) cannot import Node or Electron modules. Put shared contracts in `shared/` or expose an IPC method via `electron/preload.ts`.',
          })),
          patterns: [
            {
              group: ['node:*'],
              message:
                'Renderer code (`src/`) cannot import Node built-ins. Move host logic into `electron/` and expose via `DesktopApi`.',
            },
            {
              group: ['**/electron/**', '../electron/*', '../../electron/*'],
              message:
                'Renderer code (`src/`) cannot import from `electron/`. Move shared types, constants, or sanitizers into `shared/`.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['electron/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'react',
              message: 'Electron main/preload (`electron/`) cannot import React.',
            },
            {
              name: 'react-dom',
              message: 'Electron main/preload (`electron/`) cannot import React DOM.',
            },
          ],
          patterns: [
            {
              group: ['**/src/**', '../src/*', '../../src/*'],
              message:
                'Electron main/preload (`electron/`) cannot import renderer code (`src/`). Move shared types, constants, or sanitizers into `shared/`.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['shared/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            ...NODE_BUILTINS.map((name) => ({
              name,
              message: '`shared/` must stay runtime-agnostic (no Node or Electron imports).',
            })),
            { name: 'react', message: '`shared/` must stay runtime-agnostic (no React imports).' },
          ],
          patterns: [
            {
              group: ['node:*', '**/src/**', '**/electron/**'],
              message: '`shared/` cannot depend on `src/`, `electron/`, or Node built-ins.',
            },
          ],
        },
      ],
    },
  },
  // 2. Categorically eliminate raw `useEffect` and imperative timers from UI components
  {
    files: ['src/components/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            ...NODE_BUILTINS.map((name) => ({
              name,
              message:
                'Renderer code (`src/`) cannot import Node or Electron modules. Move shared contracts to `shared/`.',
            })),
            {
              name: 'react',
              importNames: ['useEffect'],
              message:
                'Avoid raw `useEffect` in UI components (`src/components/`). Derive state during render, handle transitions in event callbacks, or encapsulate external subscriptions in a focused hook under `src/hooks/`.',
            },
          ],
          patterns: [
            {
              group: ['node:*', '**/electron/**', '../electron/*', '../../electron/*'],
              message: 'Renderer components cannot import from Node or `electron/`.',
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'MemberExpression[object.name="React"][property.name="useEffect"]',
          message:
            'Avoid `React.useEffect` in UI components (`src/components/`). Encapsulate external effects in a focused hook under `src/hooks/`.',
        },
        {
          selector:
            'CallExpression[callee.name=/^(setTimeout|setInterval|requestAnimationFrame|requestIdleCallback)$/]',
          message:
            'Avoid raw imperative timers in UI components. Fix the state/event lifecycle (e.g. pointer capture, `autoFocus`) or wrap in a deterministic hook under `src/hooks/`.',
        },
        {
          selector:
            'CallExpression[callee.type="MemberExpression"][callee.property.name=/^(setTimeout|setInterval|requestAnimationFrame|requestIdleCallback)$/]',
          message:
            'Avoid raw imperative timers (`window.setTimeout`, `window.requestAnimationFrame`, etc.) in UI components. Fix the underlying lifecycle or wrap in a deterministic hook under `src/hooks/`.',
        },
      ],
    },
  }
);
