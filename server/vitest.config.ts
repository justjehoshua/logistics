import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["./tests/setup.ts"], // runs before every test file
    fileParallelism: false, // all files share ONE database, so they run one at a time
    testTimeout: 30000, // bcrypt cost 12 is deliberately slow
    hookTimeout: 30000,
  },
});
