import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist', '**/node_modules', '.tmp', 'test-results', 'playwright-report'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  { files: ['web/src/**/*.{ts,tsx}'], ...reactHooks.configs.flat.recommended },
  { rules: { 'no-undef': 'off', '@typescript-eslint/no-explicit-any': 'error' } },
  { files: ['**/test/**', 'e2e/**'], rules: { '@typescript-eslint/no-explicit-any': 'off' } },
);
