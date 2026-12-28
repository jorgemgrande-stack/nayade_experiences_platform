/** Entrada de «Cobros con incidencia» en el menú del panel: quién la ve, con qué plan, en ambos menús y en alemán. */
import { describe, expect, it } from "vitest";
import { LEGACY_SECTIONS, TASK_NAV, resolveNav, routeAccess, type NavContext, type NavSection } from "../shared/adminNav";
import { groupNavForReference, refNavHrefs } from "../shared/adminNavGroups";
import { localizeNav } from "../shared/i18n/navLabels";

const HREF = "/admin/pagos/incidencias";
const ctx = (role: string, capabilities: string[]): NavContext => ({
  role,
  isFlagVisible: () => true,
  isModuleVisible: () => true,
  capabilityState: (id) => (capabilities.includes(id) ? "active" : null),
});
const entries = (nav: NavSection[] | ReturnType<typeof resolveNav>) =>
  nav.flatMap((s) => s.items.flatMap((i) => [i, ...(i.children ?? [])])).filter((i) => i.href === HREF);

describe("menú: cobros con incidencia", () => {
  it("la ve la administración de una empresa que cobra; no el equipo ni quien no cobra en línea", () => {
    for (const cap of ["shop-orders", "bill-payments", "crm-quotes", "bookings-generic"]) {
      expect(entries(resolveNav(TASK_NAV, ctx("admin", [cap]))), cap).toHaveLength(1);
      expect(routeAccess(HREF, ctx("admin", [cap]).capabilityState), cap).toBe("allowed");
    }
    expect(entries(resolveNav(TASK_NAV, ctx("agente", ["shop-orders", "bill-payments"])))).toHaveLength(0);
    expect(entries(resolveNav(TASK_NAV, ctx("admin", ["cms-editor"])))).toHaveLength(0);
    expect(routeAccess(HREF, ctx("admin", ["cms-editor"]).capabilityState)).toBe("not_included");
  });

  it("en el menú de siempre va dentro de Contabilidad, solo para la administración", () => {
    expect(entries(resolveNav(LEGACY_SECTIONS, ctx("admin", [])))).toHaveLength(1);
    expect(entries(resolveNav(LEGACY_SECTIONS, ctx("agente", [])))).toHaveLength(0);
    expect(entries(resolveNav(LEGACY_SECTIONS, ctx("controler", [])))).toHaveLength(0);
  });

  it("en alemán y en la carpeta de facturación del menú agrupado", () => {
    const nav = resolveNav(TASK_NAV, ctx("admin", ["shop-orders", "bill-invoices"]));
    expect(entries(localizeNav(nav, "es"))[0].label).toBe("Cobros con incidencia");
    expect(entries(localizeNav(nav, "de"))[0].label).toBe("Zahlungen mit Problemen");
    const grouped = groupNavForReference(nav);
    expect(refNavHrefs(grouped).filter((h) => h === HREF)).toHaveLength(1);
    const billing = grouped.groups.find((g) => g.id === "negocio")!.entries.find((e) => e.id === "g-facturacion")!;
    expect(billing.entries!.some((e) => e.item?.href === HREF)).toBe(true);
  });
});
