import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative paths, so the site works under https://<user>.github.io/<repo>/
  base: './',
  build: {
    target: 'es2020',
    rollupOptions: {
      input: {
        admin: resolve(import.meta.dirname, 'index.html'),
        sign: resolve(import.meta.dirname, 'sign.html'),
      },
    },
  },
  server: { port: 5173, strictPort: true },
});
