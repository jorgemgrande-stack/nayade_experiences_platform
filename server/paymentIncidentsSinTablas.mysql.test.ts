/** La pantalla de cobros con incidencia de una empresa SIN la migración 0119 responde vacía, no falla (MySQL real). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startEssentialApp, data, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

describe.skipIf(!URL_)("cobros con incidencia sin las tablas de la recuperación (MySQL real)", () => {
  let ess: EssentialApp;
  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "sininc");
  }, 300_000);
  afterAll(async () => void (await ess?.close()));

  it("lista vacía para su administración y campana sin error; el equipo no entra", async () => {
    const tables = await ess.sql("a", "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('post_payment_effects', 'payment_notifications')");
    expect(tables).toEqual([]);
    const admin = await ess.login("a", "admin");
    const list = await ess.q("a", "notifications.paymentIncidentList", undefined, admin);
    expect(list.status, list.text).toBe(200);
    expect(data(list)).toEqual([]);
    expect((await ess.q("a", "notifications.feed", undefined, admin)).status).toBe(200);
    expect((await ess.q("a", "notifications.paymentIncidentList", undefined, await ess.login("a", "agente"))).status).toBe(403);
  });
});
