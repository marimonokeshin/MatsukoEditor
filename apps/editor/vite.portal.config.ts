import { defineConfig } from 'vite';

// Yahibo Studio Portal の Web 版（1 枚の HTML にまとめて、リポジトリ直下の src/yahibo-portal.html にする。scripts/build-portal.mjs）
export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'dist-portal',
    emptyOutDir: true,
    target: 'es2020',
    minify: false,
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    modulePreload: false,
    rollupOptions: { input: 'portal-web.html', output: { inlineDynamicImports: true } },
  },
});
