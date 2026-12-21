import { defineConfig, devices } from "@playwright/test";

/**
 * Configuración de los specs e2e/*.spec.ts contra la pila aislada de la validación visual remota (sin servidor propio).
 * Entorno: BASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD (empresa A de laboratorio, contraseña efímera). Evidencias solo ante error.
 */
export default defineConfig({
  testDir: "../../e2e",
  timeout: 120_000,
  retries: 0,
  workers: 1,
  outputDir: process.env.PW_OUT ?? "../../ci-out/e2e-specs",
  reporter: [["list"], ["json", { outputFile: process.env.PW_JSON ?? "../../ci-out/e2e-specs.json" }]],
  use: {
    baseURL: process.env.BASE_URL,
    headless: true,
    screenshot: process.env.PW_EVIDENCIAS === "true" ? "on" : "only-on-failure",
    video: process.env.PW_EVIDENCIAS === "true" ? "on" : "retain-on-failure",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
