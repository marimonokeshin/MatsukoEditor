import { defineConfig } from 'vite';

// Yahibo Media Browser の Web 版（1 枚の HTML にまとめて、リポジトリ直下の src/yahibo-media.html にする。scripts/build-media.mjs）
export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'dist-media',
    emptyOutDir: true,
    target: 'es2020',
    minify: false,
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    modulePreload: false,
    rollupOptions: { input: 'media-web.html', output: { inlineDynamicImports: true } },
  },
});
