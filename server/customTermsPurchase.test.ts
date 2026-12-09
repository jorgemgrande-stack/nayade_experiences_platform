/**
 * Compra de complementos con un contrato de condiciones personalizadas (10/12/2026).
 *
 * Una compra suelta añadiría una partida en Stripe que el acuerdo retira en su sincronización y que la suscripción
 * interna rechaza (no concedería la licencia). Por eso la compra no se ofrece y, si alguien llega al diálogo desde una
 * pestaña abierta, el servidor responde con el mismo texto que el panel, sin tocar pedidos, Stripe ni importes.
 */
import { describe, expect, it, vi } from "vitest";
import { ModulePurchaseService, PurchaseError, type PurchaseDeps } from "./stripe/purchases";
import { hasLiveCustomTermItems, tenantHasCustomTerms } from "./subscriptions/customTerms";
import { customTermsText } from "../shared/connectMarketplace";
import { panelCatalog } from "./commerce/panelCatalog";

const NOW = Date.UTC(2026, 11, 10, 9, 0, 0);
const DAY = 86_400_000;

type Item = { id: number; termsId: number | null; priceKind: string; effectiveFrom: number; effectiveTo: number | null };
const item = (o: Partial<Item> = {}): Item => ({ id: 1, termsId: 7, priceKind: "monthly", effectiveFrom: NOW - 20 * DAY, effectiveTo: null, ...o });

function stores(opts: { subs: Array<{ id: number; companyId: number; tenantId: string | null; status: string }>; items: Record<number, Item[]>; companyId?: number | null }) {
  const crm = { list: vi.fn(async (_t: string, f: { tenantId?: string }) => (opts.companyId === null || f.tenantId === undefined ? [] : [{ id: opts.companyId ?? 5 }])) };
  const subscriptions = { list: vi.fn(async (f: { companyId?: number }) => opts.subs.filter((s) => s.companyId === f.companyId)), items: vi.fn(async (id: number) => opts.items[id] ?? []) };
  return { crm, subscriptions } as never as { crm: Parameters<typeof tenantHasCustomTerms>[0]["crm"]; subscriptions: Parameters<typeof tenantHasCustomTerms>[0]["subscriptions"] };
}

describe("tenantHasCustomTerms: la regla única del catálogo del panel y de la compra", () => {
  const several = { id: 10, companyId: 5, tenantId: "several-energy", status: "active" };

  it("suscripción viva con partidas de un acuerdo → sí (Several, SUB-2026-000010)", async () => {
    const s = stores({ subs: [several], items: { 10: [item()] } });
    expect(await tenantHasCustomTerms({ ...s, now: () => NOW }, "several-energy")).toBe(true);
  });

  it("suscripción estándar (partidas sin acuerdo) → no", async () => {
    const s = stores({ subs: [{ ...several, id: 11 }], items: { 11: [item({ termsId: null })] } });
    expect(await tenantHasCustomTerms({ ...s, now: () => NOW }, "several-energy")).toBe(false);
  });

  it("acuerdo ya terminado, cancelada, sin empresa o de otra plataforma → no", async () => {
    const ended = stores({ subs: [several], items: { 10: [item({ effectiveTo: NOW - DAY })] } });
    expect(await tenantHasCustomTerms({ ...ended, now: () => NOW }, "several-energy")).toBe(false);
    const canceled = stores({ subs: [{ ...several, status: "canceled" }], items: { 10: [item()] } });
    expect(await tenantHasCustomTerms({ ...canceled, now: () => NOW }, "several-energy")).toBe(false);
    const noCompany = stores({ subs: [several], items: { 10: [item()] }, companyId: null });
    expect(await tenantHasCustomTerms({ ...noCompany, now: () => NOW }, "several-energy")).toBe(false);
    const other = stores({ subs: [{ ...several, tenantId: "otra-empresa" }], items: { 10: [item()] } });
    expect(await tenantHasCustomTerms({ ...other, now: () => NOW }, "several-energy")).toBe(false);
  });

  it("un acuerdo programado para el futuro también cuenta (la suscripción ya se cambia desde él)", () => {
    expect(hasLiveCustomTermItems([item({ effectiveFrom: NOW + 5 * DAY })], NOW)).toBe(true);
    // Cerrado antes de empezar: no
    expect(hasLiveCustomTermItems([item({ effectiveFrom: NOW + 5 * DAY, effectiveTo: NOW + 5 * DAY })], NOW)).toBe(false);
    // Un servicio de pago único de un acuerdo no es una cuota recurrente
    expect(hasLiveCustomTermItems([item({ priceKind: "one_off" })], NOW)).toBe(false);
  });
});

describe("ModulePurchaseService con un contrato personalizado", () => {
  const touched = vi.fn();
  const deps = (customTerms: boolean | undefined): PurchaseDeps =>
    ({
      enabled: true,
      mode: "live",
      namespace: "production",
      billingMode: "classic",
      customTerms: customTerms === undefined ? undefined : async () => customTerms,
      // Nada de pedidos, Stripe ni importes cuando hay contrato personalizado: cualquier acceso lo delata
      // La idempotencia mira primero si la clave ya tiene pedido (una clave nueva no encuentra nada)
      orders: { byKey: async () => null },
      crmStore: { list: async () => (touched("crm"), []) },
      orchestrator: { list: async () => (touched("orders"), []) },
      catalog: { product: async (k: string) => ({ key: k, name: k === "connect-academy" ? "Elephant Academy" : k }) },
      gateway: new Proxy({}, { get: () => () => touched("stripe") }),
    }) as never;

  it("vista previa: el mismo texto que el panel, con el producto, y sin tocar pedidos ni Stripe", async () => {
    touched.mockClear();
    const svc = new ModulePurchaseService(deps(true));
    const err = await svc.preview("several-energy", { add: ["connect-academy"] }).catch((e) => e);
    expect(err).toBeInstanceOf(PurchaseError);
    expect(err).toMatchObject({ code: "unavailable", message: customTermsText("Elephant Academy") });
    expect(err.message).toBe("Tu suscripción tiene condiciones personalizadas. Contacta con tu gestor para añadir Elephant Academy");
    expect(touched).not.toHaveBeenCalled();
  });

  it("confirmar desde una pestaña abierta: el mismo rechazo, antes de crear ningún pedido", async () => {
    touched.mockClear();
    const svc = new ModulePurchaseService(deps(true));
    const err = await svc.purchase("several-energy", { add: ["connect-academy"] }, { idempotencyKey: "k".repeat(24), actor: "tenant:several-energy" }).catch((e) => e);
    expect(err).toMatchObject({ code: "unavailable", message: customTermsText("Elephant Academy") });
    expect(touched).not.toHaveBeenCalled();
  });

  it("sin producto concreto (varios o ninguno) habla de la contratación", async () => {
    const svc = new ModulePurchaseService(deps(true));
    const err = await svc.preview("several-energy", { add: ["a", "b"] }).catch((e) => e);
    expect(err.message).toBe("Tu suscripción tiene condiciones personalizadas. Contacta con tu gestor para modificar tu contratación");
  });

  it("suscripción estándar: la guardia no actúa y sigue el circuito de siempre (empresa sin pedido → su propio motivo)", async () => {
    touched.mockClear();
    for (const flag of [false, undefined]) {
      const svc = new ModulePurchaseService(deps(flag));
      const err = await svc.preview("empresa-estandar", { add: ["connect-academy"] }).catch((e) => e);
      expect(err).toMatchObject({ code: "not_found", message: "Empresa no encontrada" });
    }
    expect(touched).toHaveBeenCalledWith("crm");
  });
});

describe("el catálogo del panel avisa del contrato personalizado", () => {
  it("customTerms llega siempre: true cuando se sabe, false si no se pudo leer", () => {
    expect(panelCatalog([], { version: "v", purchasesEnabled: true, customTerms: true }).customTerms).toBe(true);
    expect(panelCatalog([], { version: "v", purchasesEnabled: true }).customTerms).toBe(false);
  });
});
