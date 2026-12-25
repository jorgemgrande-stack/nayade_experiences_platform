/**
 * Producto Net de sector PAGADO → expediente de implantación (11/11/2026): nadie paga sin preparación técnica.
 *
 * Cuando un pedido con un producto `net_bundle` de empresa (Hotel, Restaurant, Care, Ski, Travel, Social Token Net)
 * queda ACTIVO por cualquier circuito (compra desde el panel, conversión de la prueba, contratación en la web u otro
 * pedido), o cuando se aceptan unas condiciones personalizadas que lo incluyen, se abre solo (idempotente) el
 * expediente de implantación de esa empresa y solución (`ImplementationService.openPaid`). Life Net es personal: no.
 *
 * Reglas: solo lo NUEVO de un pedido (en un cambio, lo que no estaba en el pedido anterior); nunca rompe la activación
 * (un fallo solo se registra y se puede abrir el expediente a mano); no toca licencias ni cobros.
 */
import { opsLog } from "../_core/ops/log";
import { netProductOf } from "../../shared/netProducts";
import { connectAssistedOf } from "../../shared/connectAssisted";
import type { CommercialOrder } from "../orchestrator/types";
import type { CatalogPort } from "../subscriptions/ports";
import type { OrderNotifier } from "../orchestrator/service";
import type { ImplementationService, PaidCircuit } from "./service";

export const PAID_NET_ACTOR = "system:paid-net";

/** Claves de `keys` que son un producto Net de sector de empresa (`net_bundle` del catálogo, no personal). */
export async function sectorNetKeys(catalog: Pick<CatalogPort, "product">, keys: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  for (const key of Array.from(new Set(keys))) {
    const net = netProductOf(key);
    if (!net || net.segment !== "business") continue;
    const p = await catalog.product(key).catch(() => null);
    if (p && (p.catalogFamily ?? "net_bundle") === "net_bundle") out.push(key);
  }
  return out;
}

/**
 * Claves de `keys` que son un producto Connect de contratación asistida (shared/connectAssisted.ts): en unas condiciones
 * personalizadas sus licencias quedan pendientes de implantación hasta que se inicia su expediente. Las ampliaciones
 * asistidas (usuarios, almacenamiento, sedes) no conceden capacidades, solo límites: no abren expediente. Pura.
 */
export function assistedConnectKeys(keys: readonly string[]): string[] {
  return Array.from(new Set(keys)).filter((k) => connectAssistedOf(k) !== null);
}

/** Circuito de un pedido activado, por su tipo y su clave. Puro. */
export function circuitOf(o: Pick<CommercialOrder, "kind" | "idempotencyKey">): PaidCircuit {
  if (o.kind === "trial_conversion") return "trial_conversion";
  if (o.idempotencyKey.startsWith("purchase-")) return "panel_purchase";
  if (o.idempotencyKey.startsWith("ss-")) return "public_checkout";
  return "order";
}

export interface PaidNetDeps {
  implementation: Pick<ImplementationService, "openPaid"> & Partial<Pick<ImplementationService, "retryActivation">>;
  catalog: Pick<CatalogPort, "product">;
  /** Pedido anterior de un cambio (para abrir solo lo nuevo). */
  previousOrder?: (id: number) => Promise<Pick<CommercialOrder, "request"> | null>;
  /**
   * Activa las licencias pendientes de implantación de un producto (`LicensingService.activatePendingSetup`): para un
   * Connect asistido cuyo expediente ya estaba INICIADO (la implantación ya se hizo: no se espera a otra).
   */
  activateSolution?: ((subscriptionId: number, solutionKey: string, actor: string) => Promise<{ activated: string[]; blocked?: unknown[] }>) | null;
}

export function paidNetOpener(d: PaidNetDeps) {
  const open = async (keys: string[], base: { companyId: number; contractId: number | null; subscriptionId: number | null; circuit: PaidCircuit; reference: string }, select: (keys: string[]) => Promise<string[]> | string[] = (k) => sectorNetKeys(d.catalog, k)) => {
    const opened: number[] = [];
    for (const key of await select(keys)) {
      try {
        const r = await d.implementation.openPaid({ ...base, solutionKey: key }, PAID_NET_ACTOR);
        opened.push(r.order.id);
        if (r.created) opsLog("info", "Implementation", "paid_net_opened", { companyId: base.companyId, solutionKey: key, orderId: r.order.id, circuit: base.circuit });
      } catch (e) {
        opsLog("warn", "Implementation", "paid_net_open_failed", { companyId: base.companyId, solutionKey: key, circuit: base.circuit, error: e instanceof Error ? e.name : "error" });
      }
    }
    return opened;
  };
  return {
    /** Pedido que acaba de quedar ACTIVO (aviso `activate` del orquestador). */
    async fromOrder(o: Pick<CommercialOrder, "id" | "kind" | "idempotencyKey" | "reference" | "companyId" | "contractId" | "subscriptionId" | "previousOrderId" | "request">): Promise<number[]> {
      if (!o.companyId) return [];
      let keys = (o.request?.items ?? []).map((i) => i.key);
      if (o.previousOrderId && d.previousOrder) {
        const prev = await d.previousOrder(o.previousOrderId).catch(() => null);
        const had = new Set((prev?.request?.items ?? []).map((i) => i.key));
        keys = keys.filter((k) => !had.has(k));
      }
      if (!keys.length) return [];
      return open(keys, { companyId: o.companyId, contractId: o.contractId, subscriptionId: o.subscriptionId, circuit: circuitOf(o), reference: o.reference ?? `#${o.id}` });
    },
    /** Condiciones personalizadas aceptadas y activadas: productos de sus partidas. */
    async fromTerms(i: { companyId: number; contractId: number | null; subscriptionId: number | null; productKeys: string[]; reference: string }): Promise<number[]> {
      if (!i.productKeys.length) return [];
      return open(i.productKeys, { companyId: i.companyId, contractId: i.contractId, subscriptionId: i.subscriptionId, circuit: "custom_terms", reference: i.reference });
    },
    /**
     * Condiciones personalizadas aceptadas y activadas: expediente (idempotente) de cada producto Connect de
     * contratación asistida de sus partidas. Sus licencias esperan en `pending_setup` hasta que se inicia.
     */
    async assistedFromTerms(i: { companyId: number; contractId: number | null; subscriptionId: number | null; productKeys: string[]; reference: string }): Promise<number[]> {
      const opened: number[] = [];
      for (const key of assistedConnectKeys(i.productKeys)) {
        try {
          const r = await d.implementation.openPaid({ companyId: i.companyId, contractId: i.contractId, subscriptionId: i.subscriptionId, circuit: "custom_terms", reference: i.reference, solutionKey: key }, PAID_NET_ACTOR);
          opened.push(r.order.id);
          if (r.created) opsLog("info", "Implementation", "assisted_connect_opened", { companyId: i.companyId, solutionKey: key, orderId: r.order.id });
          // Expediente ya iniciado (implantación hecha antes): sus licencias no tienen que esperar a otro
          // (por el expediente: así lo que quede pendiente de preparación técnica consta en él y se puede reintentar)
          if (r.order.status === "started" && i.subscriptionId !== null) {
            if (d.implementation.retryActivation && r.order.subscriptionId !== null) await d.implementation.retryActivation(r.order.id, PAID_NET_ACTOR);
            else if (d.activateSolution) {
              // Camino residual (expediente sin suscripción propia aún): lo pendiente de preparación técnica no se ignora, consta en el registro
              const res = await d.activateSolution(i.subscriptionId, key, PAID_NET_ACTOR);
              if (res.blocked?.length) opsLog("warn", "Implementation", "assisted_connect_pending_technical", { companyId: i.companyId, solutionKey: key, orderId: r.order.id, blocked: res.blocked.length });
            }
          }
        } catch (e) {
          opsLog("warn", "Implementation", "assisted_connect_open_failed", { companyId: i.companyId, solutionKey: key, error: e instanceof Error ? e.name : "error" });
        }
      }
      return opened;
    },
  };
}
export type PaidNetOpener = ReturnType<typeof paidNetOpener>;

/**
 * Aviso del orquestador con la apertura del expediente al ACTIVARSE un pedido (además del aviso de siempre, si lo hay).
 * Se ejecutan los dos aunque uno falle; ninguno forma parte de la transición.
 */
export function withPaidNet(notify: OrderNotifier | undefined, ref: { run?: PaidNetOpener }): OrderNotifier | undefined {
  return async (e) => {
    const jobs: Array<Promise<unknown>> = [];
    if (e.action === "activate" && ref.run) jobs.push(ref.run.fromOrder(e.order));
    if (notify) jobs.push(notify(e));
    const out = await Promise.allSettled(jobs);
    const failed = out.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failed) throw failed.reason;
  };
}

/**
 * Productos que un acuerdo de condiciones personalizadas AÑADE respecto a los acuerdos anteriores de la empresa (en
 * vigor, programados, sustituidos o vencidos): solo eso abre expediente al aceptarse (una revisión no reabre lo que ya
 * estaba contratado). Pura.
 */
export function addedByTerms(terms: { id: number; lines: Array<{ productKey: string | null }> }, before: Array<{ id: number; lines: Array<{ productKey: string | null }> }>): string[] {
  const had = new Set(before.filter((t) => t.id !== terms.id).flatMap((t) => t.lines.map((l) => l.productKey)).filter((k): k is string => !!k));
  return Array.from(new Set(terms.lines.map((l) => l.productKey).filter((k): k is string => !!k && !had.has(k))));
}
