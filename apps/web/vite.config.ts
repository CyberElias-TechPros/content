import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";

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

/**
 * Emits `sw.js` with a precache list of the real, hashed filenames.
 *
 * A hand-written service worker cannot know those names, and a manifest generated at runtime would cost a round
 * trip on the very visit it exists to speed up. Generating it during the build means the worker is correct from
 * the first install.
 *
 * The version is derived from the entry chunk's hash, so any change to app code produces a new cache namespace and
 * the old one is dropped on activate.
 */
function serviceWorker(): Plugin {
  return {
    name: "createsphere-service-worker",
    apply: "build",
    /*
     * `closeBundle` rather than `generateBundle`: at generateBundle time the HTML plugin has not necessarily
     * written index.html into the bundle yet, so reading it produced an empty list and a service worker that
     * precached nothing — a silent, invisible failure. By closeBundle the file is on disk, which is also the exact
     * text a browser will be served.
     */
    closeBundle() {
      const distDir = path.resolve(__dirname, "dist");
      const html = readFileSync(path.join(distDir, "index.html"), "utf8");

      /*
       * Take the shell from index.html rather than by filename pattern.
       *
       * A `^assets/index-` pattern matched a second, lazily-loaded shared chunk as well — Rollup names shared
       * chunks by their most-used module — so the precache list contained a file the first paint never loads, and
       * the cache version could be derived from the wrong hash. The HTML is the authoritative list of what the
       * entry needs.
       */
      const referenced = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
      const fonts = readdirSync(path.join(distDir, "assets"))
        .filter((f) => /^inter-latin-wght-normal.*\.woff2$/.test(f))
        .map((f) => `/assets/${f}`);
      const precache = ["/", "/index.html", ...new Set([...referenced, ...fonts])];

      const entry = referenced.find((f) => /\/assets\/index-.*\.js$/.test(f)) ?? "";
      const version = entry.match(/index-(.*)\.js$/)?.[1] ?? "dev";

      const template = readFileSync(path.join(__dirname, "sw-template.js"), "utf8");
      const source = template
        .replace("__VERSION__", version)
        .replace("__PRECACHE__", JSON.stringify(precache, null, 2));

      writeFileSync(path.join(distDir, "sw.js"), source);
      console.log(`  sw.js: precaching ${precache.length} files (version ${version})`);
    },
  };
}

export default defineConfig({
  plugins: [react(), preloadFonts(), serviceWorker()],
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
