import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

const tokenLoggingSelector =
  "CallExpression[callee.object.name=/^(console|logger|log)$/]:has(Identifier[name=/^(accessToken|refreshToken|idToken|token|password|passwd|secret|credential|credentials|authorization|authHeader|apiKey)$/i])";

const tokenStorageKeyPattern =
  '/token|jwt|bearer|credential|secret|password|authorization/i';

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'coverage/**',
      'node_modules/**',
      'test-results/**',
      'playwright-report/**',
      'e2e/.tmp/**',
    ],
  },
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      // The classic hook rules are stable; the React-Compiler rule set is
      // intentionally not enabled for this scaffold.
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
  {
    // Security/privacy guards for the read-only audit console.
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'no-console': 'error',
      'no-restricted-syntax': [
        'error',
        {
          selector: tokenLoggingSelector,
          message:
            'Do not log tokens, credentials or authorization material.',
        },
        {
          selector: `CallExpression[callee.object.name=/^(localStorage|sessionStorage)$/][callee.property.name='setItem'] > Literal:first-child[value=${tokenStorageKeyPattern}]`,
          message:
            'Do not store tokens or credentials in browser storage.',
        },
        {
          selector: `MemberExpression[object.name=/^(localStorage|sessionStorage)$/][property.name=${tokenStorageKeyPattern}]`,
          message:
            'Do not access token or credential keys in browser storage.',
        },
        {
          selector: `AssignmentExpression[left.object.name=/^(localStorage|sessionStorage)$/][left.property.name=${tokenStorageKeyPattern}]`,
          message:
            'Do not store tokens or credentials in browser storage.',
        },
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message:
            'dangerouslySetInnerHTML is forbidden; render audit payloads as inert React text.',
        },
        {
          selector: "Property[key.name='dangerouslySetInnerHTML']",
          message:
            'dangerouslySetInnerHTML is forbidden; render audit payloads as inert React text.',
        },
        {
          selector:
            "MemberExpression[object.name='document'][property.name='cookie']",
          message:
            'document.cookie is forbidden; the console must not read or write cookies.',
        },
      ],
    },
  },
);
