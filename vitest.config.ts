import { cloudflareTest } from "@cloudflare/vitest-plugin";
import path from "node:path";
import { defineConfig } from "vitest/config";

process.env.WRANGLER_LOG_PATH ??= "/private/tmp/email-mcp-wrangler-logs";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "ui"),
    },
  },
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
    }),
  ],
});
