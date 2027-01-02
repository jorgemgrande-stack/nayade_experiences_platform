/** Fija cómo se lanza el navegador aislado: cambiar la lista de argumentos o el entorno tiene que romper estas pruebas. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls: Array<Record<string, unknown>> = [];
let failure: Error | null = null;
let hangClose = false;
let killed: string[] = [];
vi.mock("puppeteer-core", () => ({
  default: {
    launch: async (o: Record<string, unknown>) => {
      calls.push(o);
      if (failure) throw failure;
      return { close: () => (hangClose ? new Promise<void>(() => {}) : Promise.resolve()), once: () => {}, process: () => ({ kill: (s: string) => { killed.push(s); } }) };
    },
  },
}));
vi.mock("fs", async (orig) => ({ ...(await orig<typeof import("fs")>()), existsSync: () => true }));

import { launchIsolatedBrowser } from "./pdfGenerator";

const ALLOWED_ENV = ["PATH", "SystemRoot", "SystemDrive", "windir", "ProgramFiles", "LANG", "HOME", "APPDATA", "LOCALAPPDATA", "TMPDIR", "TEMP", "TMP", "XDG_CONFIG_HOME", "XDG_CACHE_HOME"];
const WEAKENING = /sandbox|single-process|no-zygote|disable-web-security|ignore-certificate|remote-debugging-port|disable-site-isolation/i;

beforeEach(() => {
  calls.length = 0;
  failure = null;
  hangClose = false;
  killed = [];
  vi.stubEnv("DATABASE_URL", "dato-sintetico");
  vi.stubEnv("JWT_SECRET", "dato-sintetico");
});
afterEach(() => vi.unstubAllEnvs());

describe("navegador aislado: opciones de arranque", () => {
  it("por defecto con sandbox, entorno limpio, perfil desechable, control por tubería y sin ventanas emergentes", async () => {
    const browser = await launchIsolatedBrowser(["--x=1"]);
    const o = calls[0] as { args: string[]; env: Record<string, string>; userDataDir: string; pipe: boolean; ignoreDefaultArgs: string[] };
    expect(o.args.filter((a) => WEAKENING.test(a))).toEqual([]);
    expect(o.args).toContain("--x=1");
    expect(Object.keys(o.env).filter((k) => !ALLOWED_ENV.includes(k))).toEqual([]);
    expect(Object.values(o.env)).not.toContain("dato-sintetico");
    expect(o.pipe).toBe(true);
    expect(o.ignoreDefaultArgs).toEqual(["--disable-popup-blocking"]);
    expect(o.userDataDir.startsWith(o.env.HOME)).toBe(true);
    await browser.close();
  });
  it("solo quien lo pide expresamente arranca sin sandbox, con el resto del aislamiento intacto", async () => {
    await (await launchIsolatedBrowser([], { sandbox: false })).close();
    const o = calls[0] as { args: string[]; env: Record<string, string> };
    expect(o.args.filter((a) => WEAKENING.test(a))).toEqual(["--no-sandbox", "--disable-setuid-sandbox"]);
    expect(Object.values(o.env)).not.toContain("dato-sintetico");
  });
  it("si el navegador no responde al cerrar, se mata su proceso", async () => {
    hangClose = true;
    const browser = await launchIsolatedBrowser();
    vi.useFakeTimers();
    try {
      const closing = browser.close();
      await vi.advanceTimersByTimeAsync(10_000);
      vi.useRealTimers();
      await closing;
    } finally {
      vi.useRealTimers();
    }
    expect(killed).toEqual(["SIGKILL"]);
  });
  it("si el arranque falla no hay segundo intento", async () => {
    failure = new Error("No usable sandbox");
    await expect(launchIsolatedBrowser()).rejects.toThrow(/sandbox/);
    expect(calls).toHaveLength(1);
  });
});
