import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['**/dist/**', '**/node_modules/**', '**/coverage/**', 'supabase/.temp/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: ['apps/api/**/*.ts', 'scripts/**/*.mjs', '*.js'],
    languageOptions: { globals: globals.node },
  },
  {
    // The Zapier integration is plain CommonJS, as Zapier's platform loads it.
    files: ['integrations/zapier/**/*.js'],
    languageOptions: { globals: globals.node, sourceType: 'commonjs' },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // The frontend must never reach into server code or server secrets.
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@adnest/api', '@adnest/api/*', '**/apps/api/**'],
              message:
                'The web app must not import from the API. Put shared code in @adnest/shared.',
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'MemberExpression[property.name=/SERVICE_ROLE/i]',
          message: 'The service-role key must never be used in the web app.',
        },
        {
          selector: "MemberExpression[object.name='process'][property.name='env']",
          message: 'Use the validated env from @/config/env, not process.env.',
        },
      ],
    },
  },
  prettier,
);
