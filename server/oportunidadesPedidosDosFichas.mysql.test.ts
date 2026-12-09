/**
 * Oportunidades y pedidos cuando una oportunidad tiene VARIAS fichas de cliente (opt-in, REGISTRY_TEST_DATABASE_URL):
 * cada oportunidad y cada pedido salen una vez y el total coincide con las filas.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startEssentialApp, data, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

describe.skipIf(!URL_)("crm.leads.list y crm.reservations.list — oportunidad con dos fichas", () => {
  let ess: EssentialApp;
  let agente = "";
  let firstClient = 0;
  let doubleLead = 0;
  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "leadsdup");
    agente = await ess.login("a", "agente");
    const sql = (q: string, p: unknown[] = []) => ess.sql("a", q, p);
    const lead = async (n: number) => {
      await sql("INSERT INTO leads (name, email, createdAt) VALUES (?, ?, ?)", [`Lead ${n}`, `lead${n}@prueba.example`, `2026-02-${String(1 + (n % 20)).padStart(2, "0")} 10:00:00`]);
      return (await sql("SELECT id FROM leads WHERE email = ?", [`lead${n}@prueba.example`]))[0].id as number;
    };
    for (let n = 1; n <= 24; n++) {
      const id = await lead(n);
      await sql("INSERT INTO clients (leadId, name, email) VALUES (?, ?, ?)", [id, `Ficha ${n}`, `ficha${n}@prueba.example`]);
      if (n === 7) {
        doubleLead = id;
        await sql("INSERT INTO clients (leadId, name, email) VALUES (?, ?, ?)", [id, "Segunda ficha 7", "ficha7b@prueba.example"]);
      }
      await sql("INSERT INTO quotes (quoteNumber, leadId, agentId, title, subtotal, total) VALUES (?, ?, 1, 'P', 10, 12.1)", [`Q-${n}`, id]);
      const [q] = await sql("SELECT id FROM quotes WHERE quoteNumber = ?", [`Q-${n}`]);
      await sql("INSERT INTO reservations (product_id, product_name, booking_date, amount_total, customer_name, merchant_order, created_at, updated_at, quote_id, status) VALUES (1, 'Servicio', '2026-03-01', 1000, ?, ?, ?, ?, ?, 'paid')", [`Cliente ${n}`, `MO${String(n).padStart(8, "0")}`, 1_770_000_000_000 + n, 1_770_000_000_000 + n, q.id]);
    }
    firstClient = (await sql("SELECT MIN(id) AS id FROM clients WHERE leadId = ?", [doubleLead]))[0].id;
  }, 300_000);
  afterAll(async () => {
    await ess?.close();
  });

  const pages = async (proc: string, size: number) => {
    const out: any[] = [];
    let total = 0;
    for (let offset = 0; offset < 30; offset += size) {
      const r = await ess.q("a", proc, { limit: size, offset }, agente);
      expect(r.status).toBe(200);
      total = data(r).total;
      out.push(...data(r).rows);
    }
    return { out, total };
  };

  it("oportunidades: una fila por oportunidad, total y páginas coherentes, ficha más antigua", async () => {
    const { out, total } = await pages("crm.leads.list", 10);
    expect(total).toBe(24);
    expect(out).toHaveLength(24);
    expect(new Set(out.map((l) => l.id)).size).toBe(24);
    expect(out.find((l) => l.id === doubleLead).clientId).toBe(firstClient);
    expect((await ess.sql("a", "SELECT COUNT(*) AS n FROM clients WHERE leadId = ?", [doubleLead]))[0].n).toBe(2);
  });

  it("pedidos: una fila por pedido con el mismo criterio", async () => {
    const { out, total } = await pages("crm.reservations.list", 10);
    expect(total).toBe(24);
    expect(out).toHaveLength(24);
    expect(new Set(out.map((r) => r.id)).size).toBe(24);
    expect(out.find((r) => r.customerName === "Cliente 7").clientId).toBe(firstClient);
  });
});
