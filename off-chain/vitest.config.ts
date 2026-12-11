import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The devnet tests share one faucet and one chain: run files one at a time.
    fileParallelism: false,
  },
});
