// End-to-end tests against the real apps/server (engine-only bot, in-memory DB) and vite.
// E2E_API_COMMAND overrides the server command (e.g. a fake API server for local checks).
// The tutor is on, talking to the fake Messages API in e2e/fake-tutor (#75): no Claude call, no cost.
import { defineConfig, devices } from "@playwright/test";
import { FAKE_API_KEY, FAKE_TUTOR_PORT } from "./e2e/fake-tutor/fake-anthropic.ts";

const API_PORT = 3101;
const WEB_PORT = 5174;
const FAKE_TUTOR_URL = `http://127.0.0.1:${FAKE_TUTOR_PORT}`;
const ci = Boolean(process.env["CI"]);

export default defineConfig({
  testDir: "./e2e",
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  workers: 1,
  timeout: 60_000,
  reporter: ci ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      // The fake Claude Messages API (#75). Only this config starts it; it listens on 127.0.0.1.
      command: "node --experimental-strip-types --disable-warning=ExperimentalWarning e2e/fake-tutor/main.ts",
      url: `${FAKE_TUTOR_URL}/health`,
      env: { FAKE_ANTHROPIC_PORT: String(FAKE_TUTOR_PORT) },
      // Never reuse: a server already on this port would not have the fake env (review 117).
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      command: process.env["E2E_API_COMMAND"] ?? "pnpm --filter @chess-tutor/server start",
      port: API_PORT,
      // Coaching on, but e2e calls only the local fake (fake-tutor/): the SDK reads ANTHROPIC_BASE_URL,
      // and the key is a dummy the fake checks. These override any real key in .env or the shell.
      env: {
        PORT: String(API_PORT),
        DB_PATH: ":memory:",
        LICHESS_TOKEN: "",
        ANTHROPIC_API_KEY: FAKE_API_KEY,
        ANTHROPIC_AUTH_TOKEN: "",
        ANTHROPIC_BASE_URL: FAKE_TUTOR_URL,
      },
      // Never reuse: a running dev server may hold a real ANTHROPIC_API_KEY and would get tutor traffic (review 117).
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: "pipe",
    },
    {
      command: `pnpm exec vite --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      env: { SERVER_PORT: String(API_PORT) },
      reuseExistingServer: !ci,
      timeout: 60_000,
    },
  ],
});
