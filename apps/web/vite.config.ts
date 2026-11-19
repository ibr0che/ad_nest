import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import { validateWebEnv } from './src/config/envSchema.ts';

export default defineConfig(({ mode }) => {
  // Fail `vite` and `vite build` immediately if the environment is incomplete.
  if (mode !== 'test') {
    const result = validateWebEnv(loadEnv(mode, import.meta.dirname, 'VITE_'));
    if (!result.ok) {
      console.error(
        `\nInvalid environment configuration for apps/web:\n${result.problems
          .map((problem) => `  - ${problem}`)
          .join('\n')}\n\nCopy apps/web/.env.example to apps/web/.env and fill it in.\n`,
      );
      process.exit(1);
    }
  }

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, './src'),
      },
    },
    server: {
      port: 5173,
      strictPort: true,
    },
    test: {
      environment: 'jsdom',
      globals: false,
      setupFiles: ['./src/__tests__/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
      env: {
        VITE_SUPABASE_URL: 'https://test-project.supabase.co',
        VITE_SUPABASE_ANON_KEY: 'test-anon-key',
        VITE_API_URL: 'http://localhost:4000',
      },
    },
  };
});
