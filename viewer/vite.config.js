import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

/** llms.txt next to the page, where AI agents look for it. The development server finds the file by itself */
const forAgents = { name: 'llms-txt', generateBundle() { this.emitFile({ type: 'asset', fileName: 'llms.txt', source: readFileSync(new URL('llms.txt', import.meta.url)) }); } };

export default defineConfig({
  base: './', // works from any folder, also when served by GitHub Pages or a container
  worker: { format: 'es' },
  plugins: [forAgents],
  assetsInclude: ['**/*.elf'],
  server: { fs: { allow: ['..'] } }, // the models live next to this folder
  build: { target: 'es2023', chunkSizeWarningLimit: 900 },
});
