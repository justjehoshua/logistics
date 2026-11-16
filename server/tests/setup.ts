import { config } from "dotenv";
import { afterAll } from "vitest";

// Load the TEST settings BEFORE anything imports env.ts (dotenv never overrides existing values)
config({ path: ".env.test", override: true, quiet: true }); // quiet: no startup message in test output
process.env.NODE_ENV = "test";

// Safety net: tests delete data, so refuse to run against anything but a *_test database
const url = process.env.DATABASE_URL ?? "";
if (!/_test(\?|$)/.test(url)) {
  throw new Error(
    "Refusing to run tests: DATABASE_URL must point to a database whose name ends in _test",
  );
}

// Close the connection pool when each test file finishes, so Vitest can exit
afterAll(async () => {
  const { pool } = await import("../src/db/pool.js");
  await pool.end();
});
