/**
 * Inicio y Pendientes de Admin 2.0 (referencia visual): reglas puras de los pendientes, geometría del gráfico y claves de
 * texto ES/DE. Sin navegador ni red.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { buildPendientes, pendientesTotal } from "../client/src/components/be-ui/home/pendientesModel";
import { bucketSeries, niceScale, smoothPath } from "../client/src/components/be-ui/home/homeChart";
import es from "../shared/i18n/locales/es/home";
import de from "../shared/i18n/locales/de/home";

const base = { days: 30 as const, can: { leads: true, quotes: true, orders: true, isAdmin: true } };
const plan = (pending: string[]) => ({
  steps: ["welcome", "company", "fiscal", "brand", "finish"].map((id) => ({ id: id as never, status: (pending.includes(id) ? "pending" : "done") as "pending" | "done", recommended: id === "brand", byData: false })),
  hidden: [], nextStep: null, percent: 50, done: 2, total: 5, completedAt: null,
}) as never;

describe("pendientes: lista agrupada", () => {
  it("sin datos no hay nada (todo al día) y un módulo sin contratar no genera incidencia", () => {
    const r = buildPendientes({ ...base, can: { ...base.can, leads: false, quotes: false, orders: false } });
    expect(r.items).toEqual([]);
    expect(r.partial).toBe(false);
  });

  it("llamadas por devolver y conversaciones: solo contadores, sin datos personales", () => {
    const r = buildPendientes({ ...base, callbacks: 3, chats: { waiting: 2, truncated: false } });
    expect(r.items.map((i) => i.id)).toEqual(["callbacks", "chats"]);
    expect(JSON.stringify(r.items)).not.toMatch(/\+34|@|phone|preview/i);
    expect(r.items[0].href).toBe("/admin/atencion-comercial/centralita");
  });

  it("un contador a 0 no crea fila; null = lista parcial, nunca 0", () => {
    const r = buildPendientes({ ...base, own: [{ key: "requestsUnanswered", count: 0 }, { key: "quotesWaiting", count: null }, { key: "leadsUnattended", count: 4 }], callbacks: 0, chats: { waiting: 0, truncated: false } });
    expect(r.items.map((i) => i.id)).toEqual(["leadsUnattended"]);
    expect(r.partial).toBe(true);
  });

  it("respeta la capacidad: sin presupuestos no aparecen presupuestos", () => {
    const r = buildPendientes({ ...base, can: { ...base.can, quotes: false }, own: [{ key: "quotesWaiting", count: 5 }] });
    expect(r.items).toEqual([]);
  });

  it("tareas: vencidas tienen prioridad sobre las propias; enlaza a su listado", () => {
    expect(buildPendientes({ ...base, tasks: { minePending: 3, mineOverdue: 1 } }).items.map((i) => i.id)).toEqual(["tasksOverdue"]);
    expect(buildPendientes({ ...base, tasks: { minePending: 3, mineOverdue: 0 } }).items[0]).toMatchObject({ id: "tasksMine", href: "/admin/crm/tareas" });
  });

  it("orden de urgencia en la actividad y grupos: actividad, contrato, configuración", () => {
    const r = buildPendientes({
      ...base,
      callbacks: 1,
      own: [{ key: "quotesWaiting", count: 2 }, { key: "requestsUnanswered", count: 1 }],
      overview: { state: "trial", trial: { daysLeft: 2 }, plan: { key: "business", name: "Business" }, limits: [{ metric: "users", included: 3, used: 3 }], readOnly: [] },
      plan: plan(["brand", "fiscal"]),
    });
    expect(r.items.map((i) => i.group)).toEqual(["activity", "activity", "activity", "contract", "contract", "setup", "setup"]);
    expect(r.items[0].tone).toBe("red");
    expect(r.items.find((i) => i.id === "trial")?.tone).toBe("amber");
    expect(r.items.find((i) => i.id === "seats")).toBeTruthy();
  });

  it("contrato y configuración solo para administración", () => {
    const r = buildPendientes({ ...base, can: { ...base.can, isAdmin: false }, overview: { state: "suspended", trial: null, plan: null, limits: [], readOnly: [] }, plan: plan(["brand"]) });
    expect(r.items).toEqual([]);
  });

  it("el total suma registros (un paso de configuración cuenta 1)", () => {
    const r = buildPendientes({ ...base, callbacks: 3, chats: { waiting: 1, truncated: false }, plan: plan(["brand"]) });
    expect(pendientesTotal(r.items)).toBe(5);
  });

  it("WhatsApp con la página llena avisa de «o más»", () => {
    expect(buildPendientes({ ...base, chats: { waiting: 100, truncated: true } }).items[0].titleKey).toBe("chatsMany");
  });
});

describe("gráfico de Inicio", () => {
  it("agrupa la serie diaria en tramos que suman lo mismo", () => {
    const daily = Array.from({ length: 30 }, (_, i) => i + 1);
    const { sums, ends } = bucketSeries(daily, 15);
    expect(sums).toHaveLength(15);
    expect(sums.reduce((a, b) => a + b, 0)).toBe(daily.reduce((a, b) => a + b, 0));
    expect(ends[ends.length - 1]).toBe(29);
    expect(bucketSeries([5, 6, 7], 15).sums).toEqual([5, 6, 7]);
  });
  it("escala con cuatro intervalos redondos", () => {
    expect(niceScale(3820)).toEqual({ max: 4000, step: 1000 });
    expect(niceScale(18)).toEqual({ max: 20, step: 5 });
    expect(niceScale(0)).toEqual({ max: 4, step: 1 });
  });
  it("la curva empieza en M y enlaza con C", () => {
    expect(smoothPath([[0, 10], [10, 20]])).toBe("M0,10 C5,10 5,20 10,20");
  });
});

describe("textos ES/DE de Inicio y Pendientes", () => {
  const keys = (o: unknown, p = ""): string[] => Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => (typeof v === "object" && v ? keys(v, `${p}${k}.`) : [`${p}${k}`]));
  it("DE tiene exactamente las claves de ES en ref y pend", () => {
    const e = es as unknown as Record<string, unknown>;
    const d = de as unknown as Record<string, unknown>;
    for (const ns of ["ref", "pend"]) expect(keys(d[ns]).sort()).toEqual(keys(e[ns]).sort());
  });
  it("cada clave de elemento que genera el modelo existe en ES", () => {
    const items = ((es as unknown as { pend: { item: Record<string, string> } }).pend.item);
    const r = buildPendientes({
      ...base, callbacks: 1, chats: { waiting: 1, truncated: true }, tasks: { minePending: 1, mineOverdue: 1 },
      own: [{ key: "requestsUnanswered", count: 1 }, { key: "leadsUnattended", count: 1 }, { key: "quotesWaiting", count: 1 }, { key: "paidOrders", count: 1 }],
      feed: ["cancellation", "pending_payment", "tpv_alert", "community"].map((kind) => ({ kind, total: 1, ctaAllPath: "/admin/x" })),
      enrollments: [{ editionId: 1, productTitle: "X", requested: 1, waitlisted: 0, href: "/admin/x" }],
      overview: { state: "trial_expired", trial: null, plan: null, limits: [{ metric: "users", included: 1, used: 1 }], readOnly: ["a"] },
      fiscalMissing: true, plan: plan(["brand"]),
    });
    for (const it of r.items) {
      if (it.titleKey !== "setupStep") expect(items[it.titleKey], it.titleKey).toBeTruthy();
      if (it.detailKey) expect(items[it.detailKey], it.detailKey).toBeTruthy();
    }
  });
});

describe("aislamiento de la hoja de Inicio", () => {
  it("el CSS de Inicio solo cuelga de html[data-be-admin] y no usa fuentes de menos de 12 px", () => {
    const css = fs.readFileSync(path.join(__dirname, "../client/src/components/be-ui/modulos/inicio.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const selectors = [...css.matchAll(/([^{}]+)\{/g)].map((m) => m[1].trim()).filter((s) => s && !s.startsWith("@"));
    expect(selectors.length).toBeGreaterThan(40);
    expect(selectors.flatMap((s) => s.split(",").map((x) => x.trim())).filter((s) => !s.startsWith("html[data-be-admin]"))).toEqual([]);
    expect([...css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1])).filter((n) => n < 12)).toEqual([]);
  });
});
