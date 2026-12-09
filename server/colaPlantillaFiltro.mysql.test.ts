/**
 * Cola de envíos y registro: el filtro por plantilla acepta el nombre que se ve en pantalla, la categoría y la clave
 * interna (opt-in, REGISTRY_TEST_DATABASE_URL). El recuento y la paginación son los del mismo filtro.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startEssentialApp, data, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

describe.skipIf(!URL_)("emailCommunications: filtro por plantilla", () => {
  let ess: EssentialApp;
  let agente = "";
  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "colaplantilla");
    agente = await ess.login("a", "agente");
    const job = (key: string, n: number) =>
      ess.sql("a", "INSERT INTO email_scheduled_jobs (relatedEntityType, relatedEntityId, templateKey, ruleId, scheduledFor, status, attempts, recipientEmail) VALUES ('quote', ?, ?, 0, NOW(), 'pending', 0, ?)", [n, key, `cliente${n}@prueba.example`]);
    let n = 0;
    for (const key of ["commercial_reminder_1", "commercial_reminder_2", "commercial_reminder_3", "reservation_confirm", "confirmation", "clave_antigua_sin_catalogo"]) {
      for (let i = 0; i < 3; i++) await job(key, ++n);
    }
    await ess.sql("a", "INSERT INTO email_comm_log (templateKey, triggerEvent, channel, recipientEmail, subject, status, isAutomatic) VALUES ('reservation_confirm', 'x', 'email', 'a@prueba.example', 'Reserva', 'sent', 1), ('quote', 'x', 'email', 'b@prueba.example', 'Presupuesto', 'sent', 1)");
  }, 300_000);
  afterAll(async () => {
    await ess?.close();
  });

  const jobs = async (input: Record<string, unknown>) => {
    const r = await ess.q("a", "emailCommunications.listScheduledJobs", input, agente);
    expect(r.status).toBe(200);
    return data(r) as { rows: any[]; total: number };
  };
  const keys = (r: { rows: any[] }) => Array.from(new Set(r.rows.map((x) => x.templateKey))).sort();

  it("por el nombre que se ve, sin distinguir mayúsculas ni acentos", async () => {
    const r = await jobs({ template: "Recordatorio comercial" });
    expect([r.total, keys(r)]).toEqual([9, ["commercial_reminder_1", "commercial_reminder_2", "commercial_reminder_3"]]);
    expect((await jobs({ template: "confirmacion de reserva" })).total).toBe(3);
    // «Confirmación» está en dos nombres (reserva y confirmación completa)
    expect(keys(await jobs({ template: "CONFIRMACIÓN" }))).toEqual(["confirmation", "reservation_confirm"]);
  });

  it("por la categoría y por la clave interna, completa o parcial, y por claves fuera del catálogo", async () => {
    expect((await jobs({ template: "Presupuestos" })).total).toBe(9);
    expect(keys(await jobs({ template: "reminder_2" }))).toEqual(["commercial_reminder_2"]);
    expect(keys(await jobs({ template: "commercial_reminder_1" }))).toEqual(["commercial_reminder_1"]);
    expect(keys(await jobs({ template: "sin_catalogo" }))).toEqual(["clave_antigua_sin_catalogo"]);
    expect((await jobs({ template: "no existe esta plantilla" })).total).toBe(0);
    // Un guion bajo escrito a mano no actúa como comodín
    expect((await jobs({ template: "reminder_%" })).total).toBe(0);
  });

  it("el recuento y la paginación son los del filtro, combinado con el estado", async () => {
    const pages = [];
    for (let offset = 0; offset < 9; offset += 4) {
      const p = await jobs({ template: "Recordatorio comercial", limit: 4, offset });
      expect(p.total).toBe(9);
      pages.push(...p.rows.map((x) => x.id));
    }
    expect(pages).toHaveLength(9);
    expect(new Set(pages).size).toBe(9);
    expect((await jobs({ template: "Recordatorio comercial", status: "sent" })).total).toBe(0);
    expect((await jobs({ templateKey: "commercial_reminder_1" })).total).toBe(3); // el filtro exacto sigue disponible
  });

  it("el registro se filtra igual", async () => {
    const r = await ess.q("a", "emailCommunications.listCommLog", { isAutomatic: true, template: "Confirmación de reserva" }, agente);
    expect(r.status).toBe(200);
    expect([data(r).total, data(r).rows.map((x: any) => x.templateKey)]).toEqual([1, ["reservation_confirm"]]);
  });
});
