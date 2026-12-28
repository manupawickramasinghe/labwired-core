import { defineConfig } from 'vite';

export default defineConfig({
  base: './', // works from any folder, also when served by GitHub Pages or a container
  worker: { format: 'es' },
  assetsInclude: ['**/*.elf'],
  server: { fs: { allow: ['..'] } }, // the models live next to this folder
  build: { target: 'es2023', chunkSizeWarningLimit: 900 },
});
