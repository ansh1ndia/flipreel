import { defineConfig } from 'astro/config';

const isPages = process.env.GITHUB_PAGES === 'true';

export default defineConfig({
  output: 'static',
  site: isPages ? 'https://ansh1ndia.github.io' : undefined,
  base: isPages ? '/flipreel' : '/',
  build: {
    inlineStylesheets: 'auto',
  },
  server: {
    port: 5173,
    host: '127.0.0.1',
  },
  vite: {
    worker: {
      format: 'es',
    },
  },
});
