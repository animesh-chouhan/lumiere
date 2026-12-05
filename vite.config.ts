import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

// Two pages from one app: the operator studio and the audience projector output.
export default defineConfig({
  plugins: [react()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1024, // three.js; served locally, not over a network
    rollupOptions: {
      input: {
        studio: resolve(import.meta.dirname, 'index.html'),
        projector: resolve(import.meta.dirname, 'projector.html'),
      },
    },
  },
});
