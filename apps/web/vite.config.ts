import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

/**
 * Adds a preload for the primary font, whose filename only exists after the build hashes it.
 *
 * Without this the browser must download the stylesheet before it learns the font's URL, which is one avoidable
 * round trip before text can render in the right face. Only the latin face is preloaded: preloading latin-ext
 * would spend 82 kB on the majority of pages that never use a character outside latin-1.
 *
 * `crossorigin` is required on font preloads even for same-origin files — a preload without it is fetched twice.
 */
function preloadFonts(): Plugin {
  return {
    name: "createsphere-preload-fonts",
    apply: "build",
    transformIndexHtml(html, ctx) {
      const latin = Object.keys(ctx.bundle ?? {}).find(
        (f) => /inter-latin-wght-normal.*\.woff2$/.test(f),
      );
      if (!latin) return html;
      const tag = `    <link rel="preload" as="font" type="font/woff2" crossorigin href="/${latin}">\n`;
      return html.replace("</head>", `${tag}  </head>`);
    },
  };
}

export default defineConfig({
  plugins: [react(), preloadFonts()],
  resolve: {
    alias: {
      "@createsphere/types": path.resolve(__dirname, "../../packages/types/src"),
      "@createsphere/validation": path.resolve(__dirname, "../../packages/validation/src"),
      "@createsphere/shared-config": path.resolve(__dirname, "../../packages/shared-config/src"),
      "@createsphere/api-client": path.resolve(__dirname, "../../packages/api-client/src"),
      "@createsphere/ui": path.resolve(__dirname, "../../packages/ui/src"),
      "@createsphere/game-engine": path.resolve(__dirname, "../../packages/game-engine/src"),
    },
  },
  server: {
    host: "0.0.0.0",
    port: 5173,
    allowedHosts: true,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: "dist",
    rollupOptions: {
      output: {
        /**
         * Splits only the libraries the *first* page needs, so their hashes survive app deploys.
         *
         * The first attempt also split MUI into a vendor chunk, and initial JavaScript went *up* 49% — from 118.5
         * to 176.3 kB gzipped. A manualChunks rule wins over Rollup's own analysis: it collected every MUI module
         * used anywhere, including components only reachable from lazy routes, into one chunk that the entry then
         * had to load. Route splitting still worked; the libraries it relies on were hoisted out from under it.
         *
         * React, React DOM and the scheduler are different: they are in the eager graph regardless, and they do not
         * change when a page changes. Those are the ones worth isolating.
         */
        manualChunks(id) {
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return "vendor-react";
          if (/node_modules\/@tanstack\/react-query\//.test(id)) return "vendor-query";
          return undefined;
        },
      },
    },
    sourcemap: false,
    // Vite injects a modulepreload polyfill for browsers that lack it. Every browser this app supports (and every
    // browser that can run a passkey flow) has had modulepreload for years, so the polyfill is pure weight.
    modulePreload: { polyfill: false },
  },
});
