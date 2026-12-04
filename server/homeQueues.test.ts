/**
 * Colas del Inicio: la cifra y el listado que abre salen de la misma definición, el enlace lleva solo el nombre de la
 * cola y un listado filtrado y vacío nunca se convierte en «todo».
 */
import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { editionLabelWithout } from "../shared/coreHomeSummary";
import { recentActivityTitleParts } from "../shared/recentActivityTitle";
import { HOME_QUEUES, HOME_QUEUE_ENTITY, homeQueueFromSearch, homeQueueHref, isWebRequestSource } from "../shared/homeQueues";

vi.mock("./_core/capabilities/access", () => ({ getCapabilityAccess: () => ({ check: async () => ({ allowed: false }) }) }));
vi.mock("./db", () => ({ getDb: async () => null }));

const read = (p: string) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");

describe("colas del Inicio", () => {
  it("el enlace abre su pantalla y la pantalla recupera la misma cola y periodo", () => {
    for (const key of HOME_QUEUES) {
      const href = homeQueueHref(key, 90);
      expect(homeQueueFromSearch(href.split("?")[1], HOME_QUEUE_ENTITY[key])).toEqual({ key, days: 90 });
    }
    expect(homeQueueFromSearch("inicio=receivable&dias=30", "leads")).toBeNull(); // cola de otra pantalla
    expect(homeQueueFromSearch("inicio=inventada", "leads")).toBeNull();
    expect(homeQueueFromSearch("inicio=requestsNew&dias=999", "leads")).toEqual({ key: "requestsNew", days: 30 });
  });

  it("solicitud (formulario web) y oportunidad son grupos que no se solapan", () => {
    for (const s of ["web", "web_solicitud_plaza", "web_experiencia", "landing_presupuesto", null]) expect(isWebRequestSource(s)).toBe(true);
    for (const s of ["admin_crm", "manual", "ghl_webhook", "presupuesto_directo"]) expect(isWebRequestSource(s)).toBe(false);
  });

  it("sin la capacidad contratada la cola está vacía y el filtro no devuelve «todo»", async () => {
    const { homeQueueIds, homeQueueFilterIds } = await import("./coreHomeQueuesDb");
    expect(await homeQueueIds({ key: "collected", days: 30 })).toEqual([]);
    expect(await homeQueueFilterIds({ key: "requestsNew", days: 30 })).toEqual([-1]);
  });

  it("los cuatro listados del CRM filtran en el servidor con la cola y avisan de ello", () => {
    const router = read("server/routers/crm.ts");
    for (const t of ["leads.id", "quotes.id", "reservations.id", "invoices.id"]) expect(router).toContain(`inArray(${t}, await homeQueueFilterIds(input.homeQueue))`);
    for (const [tab, entity] of [["Leads", "leads"], ["Quotes", "quotes"], ["Reservations", "reservations"], ["Invoices", "invoices"]]) {
      expect(read(`client/src/pages/admin/crm/tabs/${tab}Tab.tsx`)).toContain(`useHomeQueue("${entity}")`);
    }
    expect(read("client/src/pages/admin/crm/CRMDashboard.tsx")).toContain("<HomeQueueBanner entity={tab} />");
  });

  it("la agenda no repite el nombre de la oferta en la etiqueta de la convocatoria", () => {
    expect(editionLabelWithout("MORNING IMPULSE · 07.12.2026 · 08:00", "MORNING IMPULSE")).toBe("");
    expect(editionLabelWithout("Retiro · Grupo de invierno", "Retiro")).toBe("Grupo de invierno");
    expect(editionLabelWithout("MORNING IMPULSE", "MORNING IMPULSE")).toBe("");
    expect(editionLabelWithout("Edición de primavera", "Retiro")).toBe("Edición de primavera");
  });
});

describe("Inicio según el rol y el idioma", () => {
  it("sin acceso al catálogo la agenda lleva al calendario, no a la ficha de convocatorias", () => {
    expect(read("client/src/pages/admin/home/EssentialHome.tsx")).toContain("canOpenEditions={canCatalog}");
    const card = read("client/src/pages/admin/home/AgendaCard.tsx");
    expect(card).toContain("href={canOpenEditions ? g.href : a.calendarHref}");
    expect(card).toContain("canOpenEditions ? a.nextAfter.href : a.calendarHref");
  });

  it("la actividad reciente se dice en el idioma del panel", () => {
    expect(recentActivityTitleParts("lead", "Nueva oportunidad")).toEqual({ key: "home.recent.kind.lead", ref: "" });
    expect(recentActivityTitleParts("invoice", "Factura 2026-0042")).toEqual({ key: "home.recent.kind.invoice", ref: "2026-0042" });
    expect(recentActivityTitleParts("order", "Pedido de Ana")).toEqual({ key: "home.recent.kind.order", ref: "Ana" });
    expect(recentActivityTitleParts("order", "Venta de mostrador")).toBeNull();
  });
});
