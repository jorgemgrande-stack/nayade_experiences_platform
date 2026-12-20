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

import { AttachmentService, MemoryAttachmentStore } from "./_core/support/attachments";
import { UNSCANNED_MAX_MS, ATTACHMENT_SCAN_MODE_KEY } from "./_core/support/attachmentAntivirus";

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 3)]);
const makeMode = (o: Parameters<typeof make>[0] = {}) => {
  let now = NOW;
  const settings = new MemSettings();
  let requeued = 0;
  const av = new AttachmentAntivirus({ settings: settings as never, scanner: o.scanner === undefined ? scanner({}) : o.scanner, switchOn: o.switchOn ?? true, tableReady: o.tableReady ?? true, now: () => now, onActivated: async () => ++requeued });
  return { settings, av, tick: (ms: number) => (now += ms), requeued: () => requeued };
};

describe("modo temporal «sin analizar»", () => {
  it("por defecto no está permitido; habilitarlo exige motivo, interruptor y tabla, y no necesita el servicio antivirus", async () => {
    const { av } = makeMode({ scanner: null });
    expect(await av.unscannedAllowed()).toBe(false);
    expect(await av.gate()).toBe(false);
    await expect(av.allowUnscanned("corto", 0, "operator:x")).rejects.toMatchObject({ code: "invalid_input" });
    const off = makeMode({ scanner: null, switchOn: false });
    await expect(off.av.allowUnscanned("Decisión de Dirección", 0, "operator:x")).rejects.toMatchObject({ code: "requirements_not_met", failed: ["switch"] });
    const out = await av.allowUnscanned("Decisión expresa de Dirección", 0, "operator:jorge");
    expect(out.mode).toBe("unscanned");
    expect(out.unscanned).toMatchObject({ allowed: true, expiresAt: NOW + UNSCANNED_MAX_MS });
    expect(await av.gate()).toBe(true);
    expect(await av.initialScan()).toBe("unscanned");
  });

  it("caduca solo a los 30 días y se cierra al instante a mano; ajuste corrupto o almacén caído = no permitido", async () => {
    const m = makeMode({ scanner: null });
    await m.av.allowUnscanned("Decisión expresa de Dirección", 0, "operator:x");
    m.tick(UNSCANNED_MAX_MS - 1000);
    expect(await m.av.unscannedAllowed()).toBe(true);
    m.tick(2000);
    expect(await m.av.unscannedAllowed()).toBe(false);
    await m.av.allowUnscanned("Renovación expresa de Dirección", 1, "operator:x");
    expect(await m.av.unscannedAllowed()).toBe(true);
    await m.av.disallowUnscanned("Cierre por decisión de Dirección", 2, "operator:x");
    expect(await m.av.unscannedAllowed()).toBe(false);
    m.settings.rows.set(ATTACHMENT_SCAN_MODE_KEY, { value: { mode: "unscanned_allowed" }, version: 9 });
    expect(await m.av.unscannedAllowed()).toBe(false);
    m.settings.rows.set(ATTACHMENT_SCAN_MODE_KEY, { value: { mode: "unscanned_allowed", by: "x", at: 1, reason: "r", expiresAt: NOW + 3 * UNSCANNED_MAX_MS }, version: 10 });
    expect(await m.av.unscannedAllowed()).toBe(true);
    m.settings.failing = true;
    expect(await m.av.unscannedAllowed()).toBe(false);
  });

  it("activar el antivirus apaga el modo, devuelve lo subido a cuarentena y a partir de ahí los archivos nacen pendientes", async () => {
    const m = makeMode();
    await m.av.allowUnscanned("Decisión expresa de Dirección", 0, "operator:x");
    await m.av.activate("Servicio validado por Dirección", 0, "operator:x");
    expect(m.requeued()).toBe(1);
    expect(await m.av.unscannedAllowed()).toBe(false);
    expect((await m.av.status()).mode).toBe("scan");
    expect(await m.av.initialScan()).toBe("pending");
    await expect(m.av.allowUnscanned("Decisión expresa de Dirección", 2, "operator:x")).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("una caída del servicio antivirus tras activarlo NUNCA habilita el modo: los archivos siguen en cuarentena", async () => {
    let up = true;
    const flaky: FileScanner = { scan: async () => ({ verdict: "clean" }), health: async () => ({ up, version: "ClamAV 1.4", signaturesAt: NOW - 3600_000 }) };
    const m = makeMode({ scanner: flaky });
    await m.av.activate("Servicio validado por Dirección", 0, "operator:x");
    up = false;
    expect(await m.av.initialScan()).toBe("pending");
    expect(await m.av.unscannedAllowed()).toBe(false);
    expect(await m.av.gate()).toBe(true); // el análisis sigue activado: los archivos esperan en cuarentena, no se abren
    expect((await m.av.status()).mode).toBe("scan");
  });
});

describe("archivos «Sin analizar» (servicio)", () => {
  const boot = (allowed: () => Promise<boolean>) => {
    const store = new MemoryAttachmentStore();
    const files = new AttachmentService(store, { initialScan: "unscanned", unscannedAllowed: allowed });
    return { files, store };
  };
  const up = (files: AttachmentService) => files.upload({ id: 1, tenantId: "acme" }, { name: "ficticio.png", data: PNG }, "customer:acme/persona@ficticia.example");

  it("nace «unscanned» (nunca limpio); sin el modo vigente no se abre; con el modo y sin aceptar el aviso tampoco; con ambos sí", async () => {
    let allowed = false;
    const { files } = boot(async () => allowed);
    const a = await up(files);
    expect(a.scanStatus).toBe("unscanned");
    await expect(files.open(1, a.id, { tenantId: "acme", acceptUnscanned: true })).rejects.toMatchObject({ code: "scanning" });
    allowed = true;
    await expect(files.open(1, a.id, { tenantId: "acme" })).rejects.toMatchObject({ code: "unscanned" });
    const f = await files.open(1, a.id, { tenantId: "acme", acceptUnscanned: true });
    expect(f.scanStatus).toBe("unscanned");
    allowed = false; // reversión: cerrado al instante
    await expect(files.open(1, a.id, { tenantId: "acme", acceptUnscanned: true })).rejects.toMatchObject({ code: "scanning" });
  });

  it("aislamiento: otra empresa no lo abre aunque se acepte el aviso", async () => {
    const { files } = boot(async () => true);
    const a = await up(files);
    await expect(files.open(1, a.id, { tenantId: "beta", acceptUnscanned: true })).rejects.toMatchObject({ code: "not_found" });
  });

  it("si el estado del modo falla, falla cerrado (no se abre)", async () => {
    const { files } = boot(async () => { throw new Error("db"); });
    const a = await up(files);
    await expect(files.open(1, a.id, { tenantId: "acme", acceptUnscanned: true })).rejects.toMatchObject({ code: "scanning" });
  });

  it("al activar el antivirus lo «sin analizar» vuelve a cuarentena; bloqueados y fallidos NO se liberan", async () => {
    const { files, store } = boot(async () => true);
    const a = await up(files);
    const b = await up(files);
    const c = await up(files);
    const rows = (store as unknown as { rows: Map<number, { scanStatus: string }> }).rows;
    rows.get(b.id)!.scanStatus = "blocked";
    rows.get(c.id)!.scanStatus = "failed";
    expect(await files.requeueUnscanned()).toBe(1);
    expect(rows.get(a.id)!.scanStatus).toBe("pending");
    expect(rows.get(b.id)!.scanStatus).toBe("blocked");
    expect(rows.get(c.id)!.scanStatus).toBe("failed");
    await expect(files.open(1, a.id, { tenantId: "acme", acceptUnscanned: true })).rejects.toMatchObject({ code: "scanning" });
  });
});

describe("alcance «todas las empresas» (decisión separada de la puerta global y del modo sin análisis)", () => {
  const build = (gate = true) => {
    const settings = new MemSettings();
    let t = NOW;
    const access = new AttachmentAccess({ settings: settings as never, now: () => t, gate: async () => gate });
    return { settings, access, tick: (ms: number) => (t += ms) };
  };
  const R = "Habilitación general temporal decidida por Dirección";

  it("por defecto está apagado: sin altas individuales ninguna empresa usa adjuntos", async () => {
    const { access } = build();
    expect((await access.scope()).allActive).toBe(false);
    expect(await access.allowed("acme")).toBe(false);
  });

  it("habilitar «todas» exige motivo, caduca a los 30 días y no sustituye a la puerta global", async () => {
    const { access } = build();
    await expect(access.setScope("enable_all", { reason: "corto" }, 0, "operator:a")).rejects.toMatchObject({ code: "invalid_input" });
    const s = await access.setScope("enable_all", { reason: R }, 0, "operator:a");
    expect(s.allActive).toBe(true);
    expect(s.expiresAt).toBe(NOW + 30 * 24 * 3600_000);
    expect(await access.allowed("acme")).toBe(true);
    expect(await access.allowed("otra")).toBe(true);
    const closedGate = build(false);
    await closedGate.access.setScope("enable_all", { reason: R }, 0, "operator:a");
    expect(await closedGate.access.allowed("acme")).toBe(false);
  });

  it("caduca solo y revertir lo cierra al instante, conservando las altas individuales", async () => {
    const { access, tick } = build();
    await access.setScope("enable_all", { reason: R }, 0, "operator:a");
    tick(31 * 24 * 3600_000);
    expect(await access.allowed("acme")).toBe(false);
    const { access: a2 } = build();
    await a2.setScope("enable_all", { reason: R }, 0, "operator:a");
    await a2.set({ tenantId: "listada", enabled: true, reason: R }, 0, "operator:a");
    await a2.setScope("disable_all", { reason: R }, 1, "operator:a");
    expect(await a2.allowed("acme")).toBe(false);
    expect(await a2.allowed("listada")).toBe(true);
  });

  it("la denegación expresa gana a «todas» y a las altas; se puede quitar; no se pisan versiones", async () => {
    const { access } = build();
    await access.setScope("enable_all", { reason: R }, 0, "operator:a");
    await access.set({ tenantId: "listada", enabled: true, reason: R }, 0, "operator:a");
    await access.setScope("deny", { tenantId: "listada", reason: R }, 1, "operator:a");
    await access.setScope("deny", { tenantId: "excluida", reason: R }, 2, "operator:a");
    expect(await access.allowed("listada")).toBe(false);
    expect(await access.allowed("excluida")).toBe(false);
    expect(await access.allowed("acme")).toBe(true);
    await expect(access.setScope("undeny", { tenantId: "excluida", reason: R }, 2, "operator:a")).rejects.toBeDefined();
    await access.setScope("undeny", { tenantId: "excluida", reason: R }, 3, "operator:a");
    expect(await access.allowed("excluida")).toBe(true);
    await expect(access.setScope("deny", { tenantId: "NO VALIDA!", reason: R }, 4, "operator:a")).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("falla cerrado: ajuste corrupto o base de datos caída deniega a todas", async () => {
    const { access, settings } = build();
    await access.setScope("enable_all", { reason: R }, 0, "operator:a");
    settings.rows.set("support.attachments.scope", { value: { mode: "all" }, version: 9 });
    expect(await access.allowed("acme")).toBe(false);
    settings.rows.set("support.attachments.scope", { value: { mode: "all", by: "x", at: NOW, reason: R, expiresAt: NOW + 1000, denied: [] }, version: 10 });
    expect(await access.allowed("acme")).toBe(true);
    settings.failing = true;
    expect(await access.allowed("acme")).toBe(false);
  });
});

describe("alcance «General con revisión» (permanente, con antivirus obligatorio)", () => {
  const DAY = 24 * 3600_000;
  const R = "Alcance general permanente decidido por Dirección (20/12)";
  const build = (o: { active?: boolean; ready?: boolean; gate?: boolean } = {}) => {
    const settings = new MemSettings();
    let t = NOW;
    const flags = { active: o.active ?? true, ready: o.ready ?? true, gate: o.gate ?? true };
    const access = new AttachmentAccess({ settings: settings as never, now: () => t, gate: async () => flags.gate, scanningActive: async () => flags.active, scanningReady: async () => flags.ready });
    return { settings, access, flags, tick: (ms: number) => (t += ms) };
  };

  it("se establece con motivo y exige el antivirus activado y sano AHORA; sin eso no se concede", async () => {
    await expect(build().access.setScope("enable_standing", { reason: "corto" }, 0, "operator:a")).rejects.toMatchObject({ code: "invalid_input" });
    await expect(build({ active: false }).access.setScope("enable_standing", { reason: R }, 0, "operator:a")).rejects.toMatchObject({ code: "invalid_input" });
    await expect(build({ ready: false }).access.setScope("enable_standing", { reason: R }, 0, "operator:a")).rejects.toMatchObject({ code: "invalid_input" });
    const { access } = build();
    const s = await access.setScope("enable_standing", { reason: R }, 0, "operator:a");
    expect(s).toMatchObject({ mode: "standing", standing: true, allActive: true, expiresAt: null, reviewDueAt: NOW + 90 * DAY, reviewOverdue: false });
    expect(await access.allowed("acme")).toBe(true);
    expect(await access.allowed("otra")).toBe(true);
  });

  it("NO caduca: pasados 200 días el servicio sigue y solo consta la revisión vencida", async () => {
    const { access, tick } = build();
    await access.setScope("enable_standing", { reason: R }, 0, "operator:a");
    tick(89 * DAY);
    expect((await access.scope()).reviewOverdue).toBe(false);
    tick(2 * DAY);
    let s = await access.scope();
    expect(s.reviewOverdue).toBe(true);
    expect(s.allActive).toBe(true);
    expect(await access.allowed("acme")).toBe(true);
    tick(200 * DAY);
    expect(await access.allowed("acme")).toBe(true);
    s = await access.scope();
    expect(s.standing).toBe(true);
  });

  it("confirmar la revisión mueve el vencimiento 90 días; solo existe en modo general", async () => {
    const { access, tick } = build();
    await expect(access.setScope("confirm_review", { reason: R }, 0, "operator:a")).rejects.toMatchObject({ code: "invalid_input" });
    await access.setScope("enable_standing", { reason: R }, 0, "operator:a");
    tick(95 * DAY);
    const s = await access.setScope("confirm_review", { reason: "Revisado: ClamAV sano, sin hallazgos" }, 1, "operator:b");
    expect(s.reviewOverdue).toBe(false);
    expect(s.reviewDueAt).toBe(NOW + 95 * DAY + 90 * DAY);
    expect(s.reviewedBy).toBe("operator:b");
    expect(s.allActive).toBe(true);
  });

  it("ClamAV obligatorio: con el análisis desactivado o el modo «sin analizar» no aplica; al reactivar vuelve sin tocar el ajuste", async () => {
    const { access, flags } = build();
    await access.setScope("enable_standing", { reason: R }, 0, "operator:a");
    flags.active = false; // análisis desactivado (solo el modo temporal sin analizar podría mantener la puerta abierta)
    expect((await access.scope()).allActive).toBe(false);
    expect(await access.allowed("acme")).toBe(false);
    flags.active = true;
    expect(await access.allowed("acme")).toBe(true);
    flags.gate = false;
    expect(await access.allowed("acme")).toBe(false);
  });

  it("sin la dependencia del antivirus o si falla al consultarla, no aplica (falla cerrado)", async () => {
    const settings = new MemSettings();
    const noDep = new AttachmentAccess({ settings: settings as never, now: () => NOW, gate: async () => true });
    settings.rows.set("support.attachments.scope", { value: { mode: "standing", by: "x", at: NOW, reason: R, expiresAt: null, reviewDueAt: NOW + 1000, denied: [] }, version: 1 });
    expect(await noDep.allowed("acme")).toBe(false);
    const throwing = new AttachmentAccess({ settings: settings as never, now: () => NOW, gate: async () => true, scanningActive: async () => { throw new Error("db"); } });
    expect(await throwing.allowed("acme")).toBe(false);
  });

  it("denegaciones individuales, aislamiento y revocación inmediata siguen mandando", async () => {
    const { access } = build();
    await access.setScope("enable_standing", { reason: R }, 0, "operator:a");
    await access.setScope("deny", { tenantId: "excluida", reason: R }, 1, "operator:a");
    expect(await access.allowed("excluida")).toBe(false);
    expect(await access.allowed("acme")).toBe(true);
    const keep = await access.scope();
    expect(keep.standing).toBe(true);
    expect(keep.reviewDueAt).toBe(NOW + 90 * DAY); // denegar no reinicia ni cancela la revisión
    await access.set({ tenantId: "listada", enabled: true, reason: R }, 0, "operator:a");
    const off = await access.setScope("disable_all", { reason: R }, 2, "operator:a");
    expect(off).toMatchObject({ mode: "listed", standing: false, allActive: false, reviewDueAt: null });
    expect(await access.allowed("acme")).toBe(false);
    expect(await access.allowed("listada")).toBe(true);
    expect(await access.allowed("excluida")).toBe(false);
  });

  it("el alcance temporal de 30 días sigue funcionando igual y sin revisión", async () => {
    const { access, tick } = build();
    const s = await access.setScope("enable_all", { reason: R }, 0, "operator:a");
    expect(s).toMatchObject({ mode: "all", standing: false, reviewDueAt: null, expiresAt: NOW + 30 * DAY });
    tick(31 * DAY);
    expect(await access.allowed("acme")).toBe(false);
  });

  it("un ajuste general guardado sin campos de revisión (formato antiguo) no rompe la lectura", async () => {
    const { settings, access } = build();
    settings.rows.set("support.attachments.scope", { value: { mode: "all", by: "x", at: NOW, reason: R, expiresAt: NOW + 1000, denied: [] }, version: 3 });
    expect(await access.allowed("acme")).toBe(true);
  });
});
