import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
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
  build: { outDir: "dist", sourcemap: false },
});
