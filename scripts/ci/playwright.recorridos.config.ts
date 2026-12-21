import { defineConfig, devices } from "@playwright/test";
/** Recorridos transversales: specs de scripts/ci/recorridos contra la pila aislada. Evidencias solo ante error. */
export default defineConfig({
  testDir: "./recorridos",
  testMatch: /.*\.spec\.ts/,
  timeout: 150_000,
  retries: 0,
  workers: 1,
  outputDir: process.env.PW_OUT ?? "../../ci-out/recorridos-pw",
  reporter: [["list"], ["json", { outputFile: process.env.PW_JSON ?? "../../ci-out/recorridos.json" }]],
  use: { headless: true, screenshot: "only-on-failure", video: "off", trace: "off" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
