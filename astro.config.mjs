import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import { getPrimaryOrigin } from './src/lib/apex-origin.ts';

export default defineConfig({
  site: getPrimaryOrigin(),
  output: 'static',
  trailingSlash: 'always',
  build: {
    format: 'directory',
  },
  vite: {
    plugins: [tailwindcss()],
  },
});
