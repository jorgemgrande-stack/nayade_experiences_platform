import { describe, expect, it } from "vitest";
import { AttachmentAccess } from "./_core/support/attachmentAccess";
import { AttachmentAntivirus, AntivirusError, ATTACHMENT_ANTIVIRUS_KEY } from "./_core/support/attachmentAntivirus";
import type { FileScanner, ScannerHealth } from "./_core/files/scan/scanner";

class MemSettings {
  rows = new Map<string, { value: unknown; version: number }>();
  failing = false;
  async get(k: string) {
    if (this.failing) throw new Error("db");
    return this.rows.get(k) ?? null;
  }
  async save(k: string, value: unknown, expected: number, _by: string, _note: string, _now: number) {
    if (this.failing) throw new Error("db");
    const cur = this.rows.get(k)?.version ?? 0;
    if (cur !== expected) throw Object.assign(new Error("conflict"), { code: "conflict" });
    const row = { value, version: cur + 1 };
    this.rows.set(k, row);
    return row;
  }
}
const NOW = Date.UTC(2026, 11, 18, 12);
const scanner = (h: Partial<ScannerHealth> | (() => never)): FileScanner => ({
  scan: async () => ({ verdict: "clean" }),
  health: async () => (typeof h === "function" ? h() : { up: true, version: "ClamAV 1.4.1/27500", signaturesAt: NOW - 2 * 3600_000, ...h }),
});
const make = (o: { scanner?: FileScanner | null; switchOn?: boolean; tableReady?: boolean; scanOff?: boolean } = {}) => {
  const settings = new MemSettings();
  const av = new AttachmentAntivirus({ settings: settings as never, scanner: o.scanner === undefined ? scanner({}) : o.scanner, switchOn: o.switchOn ?? true, tableReady: o.tableReady ?? true, scanOff: o.scanOff, now: () => NOW });
  return { settings, av };
};

describe("control del análisis antivirus de adjuntos", () => {
  it("por defecto está desactivado y el estado explica los requisitos reales", async () => {
    const { av } = make();
    const s = await av.status();
    expect(s.active).toBe(false);
    expect(s.canActivate).toBe(true);
    expect(s.requirements.every((r) => r.ok)).toBe(true);
    expect(await av.active()).toBe(false);
  });

  it("activar re-valida contra el servicio real y queda auditado con motivo", async () => {
    const { av, settings } = make();
    const out = await av.activate("Servicio validado por Dirección", 0, "operator:jorge");
    expect(out.active).toBe(true);
    expect(out.setting).toMatchObject({ by: "operator:jorge", reason: "Servicio validado por Dirección" });
    expect(settings.rows.get(ATTACHMENT_ANTIVIRUS_KEY)?.version).toBe(1);
    expect(await av.active()).toBe(true);
  });

  it.each([
    ["sin servicio configurado", { scanner: null }, "scanner_configured"],
    ["servicio caído", { scanner: scanner({ up: false, reason: "timeout" }) }, "scanner_up"],
    ["firmas de hace 72 h", { scanner: scanner({ signaturesAt: NOW - 72 * 3600_000 }) }, "signatures_fresh"],
    ["sin información de firmas", { scanner: scanner({ signaturesAt: null }) }, "signatures_fresh"],
    ["interruptor del servidor apagado", { switchOn: false }, "switch"],
    ["tabla sin migrar", { tableReady: false }, "table"],
    ["análisis desactivado a propósito", { scanOff: true }, "scan_enabled"],
  ])("no activa con %s y no guarda nada", async (_n, o, id) => {
    const { av, settings } = make(o as never);
    await expect(av.activate("Intento de activación", 0, "operator:x")).rejects.toMatchObject({ code: "requirements_not_met", failed: expect.arrayContaining([id]) });
    expect(settings.rows.size).toBe(0);
    expect((await av.status()).canActivate).toBe(false);
  });

  it("un servicio que lanza al comprobar la salud cuenta como caído (nunca activa)", async () => {
    const { av } = make({ scanner: scanner(() => { throw new Error("boom"); }) });
    await expect(av.activate("Intento de activación", 0, "operator:x")).rejects.toBeInstanceOf(AntivirusError);
  });

  it("exige motivo y respeta la versión esperada", async () => {
    const { av } = make();
    await expect(av.activate("corto", 0, "operator:x")).rejects.toMatchObject({ code: "invalid_input" });
    await av.activate("Servicio validado por Dirección", 0, "operator:x");
    await expect(av.activate("Servicio validado por Dirección", 0, "operator:y")).rejects.toMatchObject({ code: "conflict" });
  });

  it("desactivar es inmediato y no necesita requisitos", async () => {
    const { av } = make();
    await av.activate("Servicio validado por Dirección", 0, "operator:x");
    const out = await av.deactivate("Pausa por mantenimiento", 1, "operator:x");
    expect(out.active).toBe(false);
    expect(await av.active()).toBe(false);
  });

  it("falla cerrado: valor corrupto o almacén caído = no activo", async () => {
    const { av, settings } = make();
    settings.rows.set(ATTACHMENT_ANTIVIRUS_KEY, { value: { active: "sí" }, version: 3 });
    expect(await av.active()).toBe(false);
    settings.rows.set(ATTACHMENT_ANTIVIRUS_KEY, { value: { active: true, by: "x", at: 1, reason: "r" }, version: 4 });
    expect(await av.active()).toBe(true);
    settings.failing = true;
    expect(await av.active()).toBe(false);
  });

  it("la puerta global se suma a la lista por empresa: sin activación nadie tiene adjuntos, y se corta al desactivar", async () => {
    const { av, settings } = make();
    const access = new AttachmentAccess({ settings: settings as never, gate: () => av.active() });
    await access.set({ tenantId: "acme", enabled: true, reason: "Piloto de una empresa" }, 0, "operator:x");
    expect(await access.allowed("acme")).toBe(false);
    await av.activate("Servicio validado por Dirección", 0, "operator:x");
    expect(await access.allowed("acme")).toBe(true);
    expect(await access.allowed("beta")).toBe(false);
    await av.deactivate("Pausa por mantenimiento", 1, "operator:x");
    expect(await access.allowed("acme")).toBe(false);
  });
});
