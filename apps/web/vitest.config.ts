import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    env: {
      AUTH_SECRET: "test-secret-that-is-long-enough-for-tests",
      SETUP_CODE: "test-setup-code",
      APP_URL: "https://applier.test",
    },
  },
});
