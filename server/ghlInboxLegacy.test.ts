import { describe, it, expect } from "vitest";
import { ghlInboxLegacyAvailable } from "./ghlInboxLegacy";

const pool = (settings: Array<{ key: string; value: string }>, conversations: number, fail = false) => ({
  execute: async (sql: string) => {
    if (fail) throw new Error("tabla ausente");
    if (sql.includes("site_settings")) return [settings];
    return [Array.from({ length: conversations }, () => ({ x: 1 }))];
  },
});
const noCreds = async () => false;

describe("Bandeja GoHighLevel heredada: solo para quien ya trabaja con GHL", () => {
  it("una empresa nueva con WhatsApp AI (sin credenciales ni conversaciones) no la tiene", async () => {
    expect(await ghlInboxLegacyAvailable(pool([], 0), noCreds)).toBe(false);
  });
  it("sin tablas heredadas tampoco, y sin lanzar", async () => {
    expect(await ghlInboxLegacyAvailable(pool([], 0, true), noCreds)).toBe(false);
  });
  it("credenciales de la bandeja guardadas: se conserva", async () => {
    expect(await ghlInboxLegacyAvailable(pool([{ key: "ghlInboxToken", value: "x" }], 0), noCreds)).toBe(true);
  });
  it("una clave vacía no cuenta", async () => {
    expect(await ghlInboxLegacyAvailable(pool([{ key: "ghlInboxToken", value: "" }], 0), noCreds)).toBe(false);
  });
  it("credenciales de la cuenta de GHL: se conserva", async () => {
    expect(await ghlInboxLegacyAvailable(pool([], 0), async () => true)).toBe(true);
  });
  it("conversaciones ya recibidas: se conserva el acceso a su historial", async () => {
    expect(await ghlInboxLegacyAvailable(pool([], 3), noCreds)).toBe(true);
  });
});
