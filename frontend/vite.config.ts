import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { readApiBaseUrl, securityPolicyPlugin } from './production-build';

/** Only for builds: the development server needs inline scripts and has a default address. */
function productionPlugins(mode: string): Plugin[] {
  // Vercel sets VERCEL for every build.
  const { VITE_API_BASE_URL, VERCEL } = loadEnv(mode, '.', ['VITE_', 'VERCEL']);
  return [securityPolicyPlugin(readApiBaseUrl(VITE_API_BASE_URL, Boolean(VERCEL)))];
}

export default defineConfig(({ command, mode }) => ({
  plugins: [react(), tailwindcss(), ...(command === 'build' ? productionPlugins(mode) : [])],
  server: {
    port: 5173,
    strictPort: true,
    // Of the backend, the development server may read only the shared definitions.
    fs: {
      allow: [
        '.',
        '../backend/src/common/activity-options.ts',
        '../backend/src/common/deal-pipeline.ts',
      ],
    },
  },
  build: {
    rollupOptions: {
      output: {
        // Libraries change rarely, so browsers can keep them when only the app changes.
        manualChunks: (id) => (id.includes('node_modules') ? 'vendor' : undefined),
      },
    },
  },
}));
