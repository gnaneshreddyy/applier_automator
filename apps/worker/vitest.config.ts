import { defineConfig } from "vitest/config";

/** Each form test opens a browser, and more than a few at once would slow all of them down. */
export default defineConfig({ test: { maxConcurrency: 4 } });
