/**
 * Aviso al propietario por correo (fila 115): sustituye al servicio heredado Forge.
 *  (a) sin destinatario no lanza y devuelve false;
 *  (b) con NOTIFY_EMAIL llama a sendEmail con categoría «operational» y el título;
 *  (c) el pago de un presupuesto por Stripe Connect avisa al propietario y un fallo del aviso no rompe el flujo.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const sendEmail = vi.fn();
const logDirectEmail = vi.fn();
const settings = new Map<string, string>();

vi.mock("./mailer", () => ({ sendEmail: (p: any) => sendEmail(p) }));
vi.mock("./emailManager", () => ({ logDirectEmail: (p: any) => logDirectEmail(p) }));
vi.mock("./tenantBrand", () => ({ companyName: () => "Empresa Prueba" }));
vi.mock("./_core/tenant", () => ({ isMultiTenant: () => false }));
vi.mock("./config", () => ({
  getBusinessEmail: async (type: string) => settings.get(`biz:${type}`) ?? "",
  getSystemSetting: async (key: string, d: string) => settings.get(key) ?? d,
}));

import { notifyOwner } from "./_core/notification";
import { ownerNoticeEmail } from "./adapters/notification";

const ENV_KEYS = ["NOTIFY_EMAIL", "ADMIN_EMAIL"] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  sendEmail.mockReset();
  logDirectEmail.mockReset();
  logDirectEmail.mockResolvedValue(undefined);
  settings.clear();
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("notifyOwner por correo", () => {
  it("(a) sin destinatario: no lanza, no envía y devuelve false", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await expect(notifyOwner({ title: "Prueba", content: "Sin destinatario" })).resolves.toBe(false);
    expect(sendEmail).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it("(b) con NOTIFY_EMAIL llama a sendEmail con categoría operational y el título", async () => {
    process.env.NOTIFY_EMAIL = "avisos@empresa.example";
    sendEmail.mockResolvedValue(true);
    await expect(notifyOwner({ title: "Reserva pagada", content: "Referencia X" })).resolves.toBe(true);
    expect(sendEmail).toHaveBeenCalledOnce();
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: "avisos@empresa.example",
      category: "operational",
      subject: expect.stringContaining("Reserva pagada"),
      text: "Referencia X",
    }));
  });

  it("con NOTIFY_EMAIL registra el envío en Envíos (logDirectEmail) con destinatario y asunto", async () => {
    process.env.NOTIFY_EMAIL = "avisos@empresa.example";
    sendEmail.mockResolvedValue(true);
    await expect(notifyOwner({ title: "Presupuesto pagado", content: "PR-1" })).resolves.toBe(true);
    expect(logDirectEmail).toHaveBeenCalledOnce();
    expect(logDirectEmail).toHaveBeenCalledWith(expect.objectContaining({
      templateKey: "owner_notice",
      triggerEvent: "owner_notice",
      recipientEmail: "avisos@empresa.example",
      subject: expect.stringContaining("Presupuesto pagado"),
      sent: true,
      isAutomatic: true,
    }));
  });

  it("si el registro en Envíos falla, el aviso sigue siendo correcto", async () => {
    process.env.NOTIFY_EMAIL = "avisos@empresa.example";
    sendEmail.mockResolvedValue(true);
    logDirectEmail.mockRejectedValue(new Error("BD de comunicaciones caída"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(notifyOwner({ title: "T", content: "C" })).resolves.toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    warn.mockRestore();
  });

  it("sin variables, usa el correo de la empresa (alertas → reservas → contacto legal)", async () => {
    settings.set("biz:reservations", "reservas@empresa.example");
    expect(await ownerNoticeEmail()).toBe("reservas@empresa.example");
    settings.set("biz:admin_alerts", "admin@empresa.example");
    expect(await ownerNoticeEmail()).toBe("admin@empresa.example");
    settings.clear();
    settings.set("site_legal_email", "legal@empresa.example");
    expect(await ownerNoticeEmail()).toBe("legal@empresa.example");
  });

  it("si el mailer lanza, devuelve false sin propagar", async () => {
    process.env.NOTIFY_EMAIL = "avisos@empresa.example";
    sendEmail.mockRejectedValue(new Error("SMTP caído"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(notifyOwner({ title: "T", content: "C" })).resolves.toBe(false);
    warn.mockRestore();
  });
});

describe("(c) pago de presupuesto por Stripe Connect", () => {
  const notifyOwnerMock = vi.fn();
  const rows: Record<string, any[]> = {};
  const fakeDb = {
    select: () => ({
      from: (table: any) => ({
        where: () => ({ limit: async () => rows[table === quotesTable ? "quotes" : "leads"] ?? [] }),
      }),
    }),
  };
  let quotesTable: any;

  it("avisa al propietario con número, importe y cliente; un fallo del aviso no rompe el flujo", async () => {
    vi.resetModules();
    vi.doMock("./_core/notification", () => ({ notifyOwner: (p: any) => notifyOwnerMock(p) }));
    vi.doMock("./db", () => ({ getDb: async () => fakeDb, logActivity: async () => {} }));
    vi.doMock("./learningFlow", () => ({ changeLearningAccessForQuote: async () => {}, flagPartialQuoteRefund: async () => {} }));
    const schema = await import("../drizzle/schema");
    quotesTable = schema.quotes;
    rows.quotes = [{ quoteNumber: "PR-2026-0007", title: "Retiro de otoño", total: "250.00", currency: "EUR", leadId: 3 }];
    rows.leads = [{ name: "Ana López", email: "ana@example.com" }];

    const { notifyQuotePaid } = await import("./paymentsConnect/quotePort");

    notifyOwnerMock.mockResolvedValue(true);
    await notifyQuotePaid(7, "stripe:pi_123");
    expect(notifyOwnerMock).toHaveBeenCalledOnce();
    const payload = notifyOwnerMock.mock.calls[0][0];
    expect(payload.title).toContain("PR-2026-0007");
    expect(payload.content).toContain("250,00 €");
    expect(payload.content).toContain("Ana López");
    expect(payload.content).toContain("stripe:pi_123");

    notifyOwnerMock.mockReset();
    notifyOwnerMock.mockRejectedValue(new Error("aviso roto"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(notifyQuotePaid(7, "stripe:pi_123")).resolves.toBeUndefined();
    expect(notifyOwnerMock).toHaveBeenCalledOnce();
    err.mockRestore();
  });

  it("markPaid invoca el aviso tras aplicar el pago", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync(new URL("./paymentsConnect/quotePort.ts", import.meta.url), "utf8");
    const markPaid = src.slice(src.indexOf("async markPaid("));
    expect(markPaid).toContain("await notifyQuotePaid(quoteId, reference)");
  });
});
