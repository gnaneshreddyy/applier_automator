// Preloaded into programs that `pnpm start` runs, so none is left behind when its window closes.
if (process.connected) process.once("disconnect", () => process.exit());
