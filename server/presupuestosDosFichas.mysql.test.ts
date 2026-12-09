/**
 * Listado de presupuestos cuando una oportunidad tiene VARIAS fichas de cliente (opt-in, REGISTRY_TEST_DATABASE_URL).
 * El listado y el recuento parten de los presupuestos: ninguno se repite ni infla el número de páginas.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startEssentialApp, data, type Co, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const PAGE = 10;

describe.skipIf(!URL_)("crm.quotes.list — oportunidad con dos fichas de cliente", () => {
  let ess: EssentialApp;
  const cookie = {} as Record<Co, string>;
  /** Ids de la empresa A en el orden esperado: más recientes primero y, a igualdad de fecha, id mayor */
  let expected: number[] = [];
  let doubleLead = 0;
  let doubleClients: number[] = [];

  async function seed(co: Co, prefix: string, others: number) {
    const lead = async (name: string, email: string) => {
      await ess.sql(co, "INSERT INTO leads (name, email, company) VALUES (?, ?, ?)", [name, email, `${name} SL`]);
      return (await ess.sql(co, "SELECT id FROM leads WHERE email = ?", [email]))[0].id as number;
    };
    const client = async (leadId: number, email: string) => {
      await ess.sql(co, "INSERT INTO clients (leadId, name, email) VALUES (?, ?, ?)", [leadId, `${prefix} ficha`, email]);
      return (await ess.sql(co, "SELECT id FROM clients WHERE email = ?", [email]))[0].id as number;
    };
    const quote = async (n: number, leadId: number, createdAt: string, status = "borrador") => {
      const num = `${prefix}-${String(n).padStart(4, "0")}`;
      await ess.sql(co, "INSERT INTO quotes (quoteNumber, leadId, agentId, title, subtotal, total, status, createdAt) VALUES (?, ?, 1, ?, 100, 121, ?, ?)", [num, leadId, `Presupuesto ${n}`, status, createdAt]);
      return (await ess.sql(co, "SELECT id FROM quotes WHERE quoteNumber = ?", [num]))[0].id as number;
    };

    const rows: { id: number; createdAt: string }[] = [];
    const add = async (n: number, leadId: number, createdAt: string, status?: string) => rows.push({ id: await quote(n, leadId, createdAt, status), createdAt });

    const twice = await lead(`${prefix} Doble`, `doble@${prefix.toLowerCase()}.example`);
    const clientsOfTwice = [await client(twice, `ficha1@${prefix.toLowerCase()}.example`), await client(twice, `ficha2@${prefix.toLowerCase()}.example`)];
    for (let n = 1; n <= others; n++) {
      const l = await lead(`${prefix} Otro ${n}`, `otro${n}@${prefix.toLowerCase()}.example`);
      // El primero se queda sin ficha de cliente
      if (n > 1) await client(l, `ficha-otro${n}@${prefix.toLowerCase()}.example`);
      // Parejas con la misma fecha: el orden debe seguir siendo estable
      await add(n, l, `2026-01-${String(Math.ceil(n / 2)).padStart(2, "0")} 10:00:00`);
    }
    // Los dos presupuestos de la oportunidad doble caen a ambos lados del límite de la primera página
    await add(901, twice, "2026-01-05 12:00:00", "enviado");
    await add(902, twice, "2026-01-07 12:00:00", "enviado");
    rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
    return { ids: rows.map((r) => r.id), twice, clientsOfTwice };
  }

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "presudup");
    for (const co of ["a", "b"] as Co[]) cookie[co] = await ess.login(co, "agente");
    const a = await seed("a", "ALFA", 23);
    expected = a.ids;
    doubleLead = a.twice;
    doubleClients = a.clientsOfTwice;
    await seed("b", "BETA", 2);
  }, 300_000);
  afterAll(async () => {
    await ess?.close();
  });

  const list = async (co: Co, input: Record<string, unknown> = {}) => {
    const r = await ess.q(co, "crm.quotes.list", input, cookie[co]);
    expect(r.status).toBe(200);
    return data(r) as { rows: any[]; total: number };
  };

  it("cada presupuesto sale una vez: total, límites de página y orden estable", async () => {
    const pages = [] as any[];
    for (let offset = 0; offset < expected.length; offset += PAGE) {
      const page = await list("a", { limit: PAGE, offset });
      expect(page.total).toBe(25);
      expect(page.rows).toHaveLength(Math.min(PAGE, expected.length - offset));
      pages.push(...page.rows);
    }
    expect(pages.map((r) => r.id)).toEqual(expected);
    // Una fila más allá del total: nada
    expect((await list("a", { limit: PAGE, offset: 25 })).rows).toEqual([]);
  });

  it("búsqueda por cliente y filtros: el recuento es el del mismo conjunto", async () => {
    for (const search of ["ALFA Doble", "doble@alfa.example", "ALFA Doble SL"]) {
      const r = await list("a", { search });
      expect(r.total).toBe(2);
      expect(r.rows.map((x) => x.quoteNumber)).toEqual(["ALFA-0902", "ALFA-0901"]);
    }
    const paged = await list("a", { search: "ALFA Doble", limit: 1, offset: 1 });
    expect([paged.total, paged.rows.map((x) => x.quoteNumber)]).toEqual([2, ["ALFA-0901"]]);
    const sent = await list("a", { status: "enviado" });
    expect([sent.total, sent.rows.length]).toEqual([2, 2]);
    const range = await list("a", { from: "2026-01-05T00:00:00Z", to: "2026-01-07T23:59:59Z" });
    expect(range.total).toBe(range.rows.length);
    expect(new Set(range.rows.map((x) => x.id)).size).toBe(range.rows.length);
  });

  it("enlaza con la ficha más antigua, admite oportunidades sin ficha y conserva las fichas", async () => {
    const r = await list("a", { search: "ALFA Doble" });
    expect(r.rows.map((x) => x.clientId)).toEqual([doubleClients[0], doubleClients[0]]);
    expect((await list("a", { search: "otro1@alfa.example" })).rows.map((x) => x.clientId)).toEqual([null]);
    const kept = await ess.sql("a", "SELECT id FROM clients WHERE leadId = ? ORDER BY id", [doubleLead]);
    expect(kept.map((c: any) => c.id)).toEqual(doubleClients);
  });

  it("cada empresa ve solo lo suyo", async () => {
    const b = await list("b");
    expect([b.total, b.rows.length]).toEqual([4, 4]);
    expect(b.rows.every((x) => x.quoteNumber.startsWith("BETA-"))).toBe(true);
    expect((await list("b", { search: "ALFA" })).total).toBe(0);
  });
});
