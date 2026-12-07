import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    // The renderer and its shader support form the main application bundle.
    chunkSizeWarningLimit: 1200,
  },
});
