import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@createsphere/shared-config": path.resolve(__dirname, "../../packages/shared-config/src"),
      "@createsphere/types": path.resolve(__dirname, "../../packages/types/src"),
      "@createsphere/validation": path.resolve(__dirname, "../../packages/validation/src"),
      "@createsphere/game-engine": path.resolve(__dirname, "../../packages/game-engine/src"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
