/**
 * «Asignar plan o complemento» sin cargo (plano de control).
 *
 * Una sola herramienta para todo el catálogo publicado: planes base, módulos Net, complementos Connect y sus packs,
 * extras y ampliaciones de usuarios, sedes y almacenamiento. Reutiliza el catálogo, `capabilitiesOf` y el alta normal
 * de plataforma. NO crea suscripciones, pedidos, facturas ni nada en Stripe: solo escribe en las tablas de concesiones
 * (registro 0020), que el Core superpone a lo contratado.
 */
import type { QuoteCatalog, QuoteCatalogProduct } from "../catalog/quote";
import { CAPABILITIES } from "../catalog/capabilities";
import { capabilitiesOf } from "../licensing/service";
import { assistedRegistryOf } from "../../shared/addonAssisted";
import { decide, type CapabilityGrant } from "../_core/capabilities/model";
import type { CapabilityReader } from "../_core/capabilities/store";
import { LIMIT_METRICS, type LimitMetric, type TenantLimit, type TenantLimitReader } from "../_core/limits/store";
import { courtesyState, isCourtesySource, mergeCapabilities, mergeLimits, type CourtesyGrant, type CourtesyLimit, type CourtesyState } from "../_core/courtesy/model";
import type { CourtesyStore } from "../_core/courtesy/store";
import type { Actor } from "../_core/tenantRegistry/service";
import { sourceLabel } from "../licensing/heldCapabilities";
import { planOfGrants } from "./plan";

export class CourtesyError extends Error {
  constructor(
    public code: "not_found" | "invalid_input" | "invalid_state" | "conflict",
    message: string,
  ) {
    super(message);
    this.name = "CourtesyError";
  }
}

export type CourtesyActor = Actor;

export interface CourtesyCompany {
  id: number;
  name: string;
  status: string;
  tenantId: string | null;
}
export interface CourtesyContact {
  id: number;
  name: string;
  email: string;
}

export interface CourtesyDeps {
  store: CourtesyStore;
  /** Licencias CONTRATADAS (sin concesiones). */
  capabilities: CapabilityReader;
  limits?: TenantLimitReader;
  catalog: () => Promise<QuoteCatalog>;
  crm: {
    company(id: number): Promise<CourtesyCompany | null>;
    /** Contactos activos con correo: posibles administradores de la plataforma. */
    admins(companyId: number): Promise<CourtesyContact[]>;
    log(companyId: number, text: string, author: string): Promise<void>;
  };
  /** Alta normal de plataforma (la misma del CRM). Sin ella no se puede conceder un plan a una empresa sin plataforma. */
  platform?: {
    check(tenantId: string, companyId: number): Promise<{ available: boolean; reason: string | null; domain: string }>;
    onboard(companyId: number, input: { tenantId: string; adminContactId: number }, actor: CourtesyActor): Promise<{ status: "completed" | "incomplete"; domain: string; notes: string[]; provisioning: { failedStep?: string | null } }>;
  };
  suggestTenantId(name: string): string;
  audit?: (tenantId: string, actor: CourtesyActor, action: string, details: Record<string, unknown>) => Promise<unknown>;
  subscriptions?: {
    get(id: number): Promise<{ id: number; status: string; tenantId: string | null; companyId: number } | null>;
    items(id: number): Promise<Array<{ productKey: string; effectiveFrom: number; effectiveTo: number | null }>>;
  };
  now?: () => number;
}

const GRANTABLE_FAMILIES = new Set(["core_plan", "net_module", "net_bundle", "connect", "connect_bundle", "extra", "addon"]);
const METRIC_LABELS: Record<string, string> = {
  users: "Usuarios",
  sites: "Sedes",
  storage_gb: "Almacenamiento (GB)",
  learning_storage_gb: "Almacenamiento de Academy (GB)",
  contacts: "Contactos",
  orders_month: "Pedidos al mes",
  fiscal_entities: "Entidades fiscales",
  websites: "Webs",
  rooms: "Habitaciones",
  instructors: "Instructores",
  equipment: "Equipos de alquiler",
  agents: "Agentes",
  professionals: "Profesionales",
  household_members: "Miembros del hogar",
};
const capabilityName = new Map(CAPABILITIES.map((c) => [c.id, c.name]));

export interface GrantableProduct {
  key: string;
  name: string;
  family: string;
  /** Hay que ponerlo en marcha después de concederlo (conector asistido). */
  needsSetup: boolean;
  /** Ampliaciones: qué suma cada unidad. */
  pack: { metric: string; metricLabel: string; step: number } | null;
}

export interface AssignInput {
  productKey: string;
  quantity?: number;
  /** ms; null = sin vencimiento. */
  endsAt: number | null;
}

export interface CourtesyPreview {
  product: GrantableProduct;
  quantity: number;
  endsAt: number | null;
  /** La empresa no tiene plataforma: se creará con el alta normal. */
  needsPlatform: boolean;
  capabilities: Array<{ id: string; name: string; alreadyBy: string | null }>;
  limits: Array<{ metric: string; label: string; from: number | null; to: number | null }>;
  /** Cupos propios que incluye el producto (habitaciones, almacenamiento de Academy…). */
  quotas: Array<{ metric: string; label: string; included: number | null }>;
  blockers: string[];
  warnings: string[];
}

export type CourtesyView = CourtesyGrant & { state: CourtesyState };

const metricLabel = (m: string) => METRIC_LABELS[m] ?? m;
const fmtDate = (ms: number) => new Intl.DateTimeFormat("es-ES", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Madrid" }).format(ms);
export const validityText = (endsAt: number | null) => (endsAt === null ? "sin vencimiento" : `hasta el ${fmtDate(endsAt)}`);

/** Cupo incluido por un producto, siguiendo la herencia de planes. undefined = no lo define. */
function included(p: QuoteCatalogProduct | undefined, metric: string, byKey: Map<string, QuoteCatalogProduct>): number | null | undefined {
  for (let x = p, i = 0; x && i < 10; x = x.inherits ? byKey.get(x.inherits) : undefined, i++) {
    const q = x.quotas.find((y) => y.metric === metric);
    if (q) return q.included;
  }
  return undefined;
}

const describe = (p: QuoteCatalogProduct): GrantableProduct => ({
  key: p.key,
  name: p.name,
  family: p.family,
  needsSetup: (p.family === "connect" || p.family === "connect_bundle") && (!!assistedRegistryOf(p.key) || p.capabilities.includes("phone")),
  pack: p.addonFor ? { metric: p.addonFor.metric, metricLabel: metricLabel(p.addonFor.metric), step: p.addonFor.step } : null,
});

export class CourtesyService {
  private now: () => number;
  constructor(private d: CourtesyDeps) {
    this.now = d.now ?? Date.now;
  }

  private async catalog() {
    const c = await this.d.catalog();
    return new Map(c.products.map((p) => [p.key, p]));
  }

  private grantable(p: QuoteCatalogProduct, byKey: Map<string, QuoteCatalogProduct>): boolean {
    if (!GRANTABLE_FAMILIES.has(p.family) || p.legacy) return false;
    if (p.addonFor) return (LIMIT_METRICS as readonly string[]).includes(p.addonFor.metric);
    return capabilitiesOf(p, byKey).size > 0;
  }

  async products(): Promise<GrantableProduct[]> {
    const byKey = await this.catalog();
    return Array.from(byKey.values())
      .filter((p) => this.grantable(p, byKey))
      .map(describe);
  }

  private async company(id: number) {
    const c = await this.d.crm.company(id);
    if (!c) throw new CourtesyError("not_found", "Empresa no encontrada");
    return c;
  }

  /** Lo que la empresa tiene hoy: contratado, concedido y la suma de ambos. */
  private async access(tenantId: string | null) {
    const now = this.now();
    if (!tenantId) return { paid: [] as CapabilityGrant[], paidLimits: [] as TenantLimit[], courtesy: [] as CourtesyGrant[], grants: [] as CapabilityGrant[] };
    const [paid, paidLimits, courtesy] = await Promise.all([this.d.capabilities.list(tenantId), this.d.limits?.limits(tenantId) ?? Promise.resolve([] as TenantLimit[]), this.d.store.list(tenantId)]);
    return { paid, paidLimits, courtesy, grants: mergeCapabilities(paid, courtesy, now) };
  }

  async list(companyId: number): Promise<CourtesyView[]> {
    await this.company(companyId);
    const now = this.now();
    return (await this.d.store.byCompany(companyId)).map((g) => ({ ...g, state: courtesyState(g, now) })).sort((a, b) => b.id - a.id);
  }

  async context(companyId: number) {
    const company = await this.company(companyId);
    const a = await this.access(company.tenantId);
    return {
      company,
      plan: planOfGrants(a.grants, this.now()),
      grants: await this.list(companyId),
      products: await this.products(),
      /** Solo cuando falta la plataforma: datos para crearla. */
      platform: company.tenantId ? null : { available: !!this.d.platform, suggestedTenantId: this.d.suggestTenantId(company.name), admins: await this.d.crm.admins(companyId) },
    };
  }

  private candidate(p: QuoteCatalogProduct, byKey: Map<string, QuoteCatalogProduct>, quantity: number, currentPlan: string | null): { capabilities: string[]; limits: CourtesyLimit[] } {
    const capabilities = Array.from(capabilitiesOf(p, byKey)).sort();
    const limits: CourtesyLimit[] = [];
    if (p.family === "core_plan") {
      for (const metric of LIMIT_METRICS) {
        const v = included(p, metric, byKey);
        if (v !== undefined) limits.push({ metric, mode: "plan", value: v });
      }
    } else if (p.addonFor) {
      const metric = p.addonFor.metric as LimitMetric;
      const floor = currentPlan ? (included(byKey.get(currentPlan), metric, byKey) ?? null) : null;
      limits.push({ metric, mode: "add", value: quantity * p.addonFor.step, floor });
    }
    return { capabilities, limits };
  }

  async preview(companyId: number, input: AssignInput): Promise<CourtesyPreview & { draft: { capabilities: string[]; limits: CourtesyLimit[] } }> {
    const now = this.now();
    const company = await this.company(companyId);
    const byKey = await this.catalog();
    const p = byKey.get(input.productKey);
    if (!p || !this.grantable(p, byKey)) throw new CourtesyError("invalid_input", "Ese producto no se puede conceder");
    const product = describe(p);
    const quantity = p.addonFor ? (input.quantity ?? 1) : 1;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000) throw new CourtesyError("invalid_input", "Cantidad no válida");
    if (input.endsAt !== null && input.endsAt <= now) throw new CourtesyError("invalid_input", "La fecha de fin debe ser futura");

    const a = await this.access(company.tenantId);
    const plan = planOfGrants(a.grants, now);
    const blockers: string[] = [];
    const warnings: string[] = [];
    if (company.status !== "active") blockers.push("La empresa no está activa: actívala en su ficha antes de asignarle nada.");
    const isPlan = p.family === "core_plan";
    const needsPlatform = !company.tenantId;
    if (needsPlatform && !isPlan) blockers.push("La empresa todavía no tiene plataforma: concédele primero un plan base.");
    if (needsPlatform && isPlan && !this.d.platform) blockers.push("El alta de plataformas no está disponible en este entorno.");
    if (!isPlan && !needsPlatform) {
      if (!plan) blockers.push("Necesita un plan base activo (contratado o concedido).");
      const plans = p.addonFor?.plans.length ? p.addonFor.plans : p.compatibleWith;
      if (plan && plans.length && !plans.includes(plan)) blockers.push(`No es compatible con el plan actual: requiere ${plans.map((k) => byKey.get(k)?.name ?? k).join(" o ")}.`);
      for (const dep of p.dependencies) {
        const needed = Array.from(capabilitiesOf(byKey.get(dep), byKey));
        if (!needed.every((c) => decide(a.grants, c, { write: true, now }).allowed)) blockers.push(`Requiere antes «${byKey.get(dep)?.name ?? dep}».`);
      }
    }
    if (a.courtesy.some((g) => g.productKey === p.key && courtesyState(g, now) === "active")) blockers.push("Ya tiene una concesión vigente de este producto: amplíala o retírala desde su fila.");

    const draft = this.candidate(p, byKey, quantity, plan);
    const capabilities = draft.capabilities.map((id) => {
      const paid = a.paid.find((g) => g.capabilityId === id && !isCourtesySource(g.source) && decide([g], id, { write: true, now }).allowed);
      return { id, name: capabilityName.get(id) ?? id, alreadyBy: paid ? sourceLabel(paid.source) : null };
    });
    if (capabilities.length && capabilities.every((c) => c.alreadyBy)) warnings.push("La empresa ya tiene todo este acceso por su contratación: la concesión no le añade nada mientras la mantenga.");

    const hypothetical: CourtesyGrant = {
      id: 0,
      tenantId: company.tenantId ?? "",
      companyId,
      productKey: p.key,
      productName: p.name,
      family: p.family,
      quantity,
      status: "active",
      setupPending: product.needsSetup,
      capabilities: draft.capabilities,
      limits: draft.limits,
      endsAt: input.endsAt,
      reason: "",
      createdBy: "",
      createdAt: now,
      updatedBy: "",
      updatedAt: now,
      closedReason: null,
    };
    const before = mergeLimits(a.paidLimits, a.courtesy, now);
    const after = mergeLimits(a.paidLimits, [...a.courtesy, hypothetical], now);
    const current = (list: TenantLimit[], metric: LimitMetric): number | null => {
      const row = list.find((l) => l.metric === metric);
      if (row) return row.limit;
      const v = plan ? included(byKey.get(plan), metric, byKey) : undefined;
      return v === undefined ? 0 : v;
    };
    const limits = draft.limits.map((l) => ({ metric: l.metric, label: metricLabel(l.metric), from: current(before, l.metric), to: current(after, l.metric) }));
    const own = new Map<string, number | null>();
    for (const k of [p.key, ...p.bundleOf]) for (const q of byKey.get(k)?.quotas ?? []) if (!(LIMIT_METRICS as readonly string[]).includes(q.metric)) own.set(q.metric, q.included);
    const quotas = Array.from(own, ([metric, v]) => ({ metric, label: metricLabel(metric), included: v }));
    if (product.needsSetup) warnings.push("Quedará como «Concedido» hasta que el equipo lo configure y lo marques como «Operativo».");

    return { product, quantity, endsAt: input.endsAt, needsPlatform, capabilities, limits, quotas, blockers, warnings, draft };
  }

  async grant(companyId: number, input: AssignInput & { reason: string; platform?: { tenantId: string; adminContactId: number } }, actor: CourtesyActor): Promise<{ grant: CourtesyView; platform: { domain: string; notes: string[] } | null }> {
    const reason = input.reason.trim();
    if (reason.length < 5) throw new CourtesyError("invalid_input", "Indica el motivo interno (mínimo 5 caracteres)");
    const pre = await this.preview(companyId, input);
    if (pre.blockers.length) throw new CourtesyError("invalid_state", pre.blockers.join(" "));
    let company = await this.company(companyId);
    let platform: { domain: string; notes: string[] } | null = null;
    if (!company.tenantId) {
      if (!input.platform) throw new CourtesyError("invalid_input", "Indica el identificador de la plataforma y su administrador");
      // El alta normal es idempotente y reanudable: si falla, no se concede nada y se puede repetir
      const r = await this.d.platform!.onboard(companyId, input.platform, actor);
      if (r.status !== "completed") throw new CourtesyError("conflict", `El alta de la plataforma no terminó (${r.provisioning.failedStep ?? "pendiente"}). No se ha concedido nada: vuelve a intentarlo.`);
      platform = { domain: r.domain, notes: r.notes };
      company = await this.company(companyId);
      if (!company.tenantId) throw new CourtesyError("conflict", "La plataforma no quedó enlazada a la empresa");
    }
    const author = `${actor.type}:${actor.id}`;
    const created = await this.d.store.create({
      tenantId: company.tenantId,
      companyId,
      productKey: pre.product.key,
      productName: pre.product.name,
      family: pre.product.family,
      quantity: pre.quantity,
      setupPending: pre.product.needsSetup,
      capabilities: pre.draft.capabilities,
      limits: pre.draft.limits,
      endsAt: input.endsAt,
      reason,
      createdBy: author,
      createdAt: this.now(),
    });
    if (!created) throw new CourtesyError("conflict", "Ya tiene una concesión vigente de este producto");
    await this.trace(created, actor, "courtesy.granted", `Concesión sin cargo: «${created.productName}»${created.quantity > 1 ? ` ×${created.quantity}` : ""}, ${validityText(created.endsAt)}. Motivo: ${reason}`);
    return { grant: { ...created, state: "active" }, platform };
  }

  /**
   * Licencia corporativa (empresa interna): concede EXACTAMENTE las capacidades indicadas, sin plan base ni los límites
   * de un plan, sin vencimiento y revocable con `revoke`. Solo la usa Mi Big Elephant, tras comprobar la designación
   * interna; no se expone en la API de cortesías para clientes.
   */
  async grantDirect(companyId: number, input: { productKey: string; productName: string; family: string; capabilities: string[]; needsSetup: boolean; reason: string }, actor: CourtesyActor): Promise<{ grant: CourtesyView }> {
    const reason = input.reason.trim();
    if (reason.length < 5) throw new CourtesyError("invalid_input", "Indica el motivo interno (mínimo 5 caracteres)");
    if (!input.capabilities.length) throw new CourtesyError("invalid_input", "El producto no concede ninguna capacidad");
    const company = await this.company(companyId);
    if (!company.tenantId) throw new CourtesyError("invalid_state", "La empresa todavía no tiene plataforma");
    if (company.status !== "active") throw new CourtesyError("invalid_state", "La empresa no está activa");
    const created = await this.d.store.create({
      tenantId: company.tenantId,
      companyId,
      productKey: input.productKey,
      productName: input.productName,
      family: input.family,
      quantity: 1,
      setupPending: input.needsSetup,
      capabilities: Array.from(new Set(input.capabilities)).sort(),
      limits: [],
      endsAt: null,
      reason,
      createdBy: `${actor.type}:${actor.id}`,
      createdAt: this.now(),
    });
    if (!created) throw new CourtesyError("conflict", "Ya tiene una licencia vigente de este producto");
    await this.trace(created, actor, "courtesy.granted", `Licencia corporativa sin cargo de «${created.productName}», sin vencimiento. Motivo: ${reason}`);
    return { grant: { ...created, state: "active" } };
  }

  private async existing(id: number) {
    const g = await this.d.store.get(id);
    if (!g) throw new CourtesyError("not_found", "Concesión no encontrada");
    if (g.status !== "active") throw new CourtesyError("invalid_state", g.status === "revoked" ? "La concesión ya está retirada" : "La concesión ya fue sustituida por el pago");
    return g;
  }

  /** Nueva vigencia (futura o sin vencimiento). Sirve también para reactivar una concesión vencida. */
  async extend(id: number, endsAt: number | null, reason: string, actor: CourtesyActor): Promise<CourtesyView> {
    const g = await this.existing(id);
    const now = this.now();
    if (endsAt !== null && endsAt <= now) throw new CourtesyError("invalid_input", "La fecha de fin debe ser futura");
    if (reason.trim().length < 5) throw new CourtesyError("invalid_input", "Indica el motivo interno (mínimo 5 caracteres)");
    if (courtesyState(g, now) === "expired" && (await this.d.store.list(g.tenantId)).some((x) => x.id !== g.id && x.productKey === g.productKey && courtesyState(x, now) === "active"))
      throw new CourtesyError("conflict", "Ya hay otra concesión vigente de este producto");
    const next = await this.d.store.update(id, { endsAt }, { action: "extended", actor: `${actor.type}:${actor.id}`, reason: reason.trim(), at: now });
    if (!next) throw new CourtesyError("conflict", "La concesión cambió mientras tanto: recarga la ficha");
    await this.trace(next, actor, "courtesy.extended", `Concesión sin cargo de «${next.productName}»: nueva vigencia, ${validityText(endsAt)}. Motivo: ${reason.trim()}`);
    return { ...next, state: courtesyState(next, now) };
  }

  async revoke(id: number, reason: string, actor: CourtesyActor): Promise<CourtesyView> {
    await this.existing(id);
    if (reason.trim().length < 5) throw new CourtesyError("invalid_input", "Indica el motivo interno (mínimo 5 caracteres)");
    const next = await this.d.store.update(id, { status: "revoked", closedReason: reason.trim() }, { action: "revoked", actor: `${actor.type}:${actor.id}`, reason: reason.trim(), at: this.now() });
    if (!next) throw new CourtesyError("conflict", "La concesión cambió mientras tanto: recarga la ficha");
    await this.trace(next, actor, "courtesy.revoked", `Concesión sin cargo de «${next.productName}» retirada. Motivo: ${reason.trim()}`);
    return { ...next, state: "revoked" };
  }

  /** «Concedido» → «Operativo»: el equipo ya ha configurado el conector. */
  async markOperational(id: number, actor: CourtesyActor): Promise<CourtesyView> {
    const g = await this.existing(id);
    const now = this.now();
    if (!g.setupPending) throw new CourtesyError("invalid_state", "Esta concesión ya está operativa");
    const next = await this.d.store.update(id, { setupPending: false }, { action: "operational", actor: `${actor.type}:${actor.id}`, reason: null, at: now });
    if (!next) throw new CourtesyError("conflict", "La concesión cambió mientras tanto: recarga la ficha");
    await this.trace(next, actor, "courtesy.operational", `Concesión sin cargo de «${next.productName}» marcada como operativa`);
    return { ...next, state: courtesyState(next, now) };
  }

  async history(id: number) {
    const g = await this.d.store.get(id);
    if (!g) throw new CourtesyError("not_found", "Concesión no encontrada");
    return this.d.store.events(g.tenantId, id);
  }

  /**
   * Pago confirmado de una suscripción: las concesiones del MISMO producto (o incluido en un pack pagado) quedan
   * sustituidas, para no sumar licencias ni cupos dos veces. Idempotente: se puede llamar en cada cobro.
   */
  async supersedeBySubscription(subscriptionId: number, actor: CourtesyActor = { type: "system", id: "pago-confirmado" }): Promise<number> {
    const subs = this.d.subscriptions;
    if (!subs) return 0;
    const sub = await subs.get(subscriptionId);
    if (!sub || sub.status !== "active") return 0;
    const tenantId = sub.tenantId ?? (await this.d.crm.company(sub.companyId))?.tenantId ?? null;
    if (!tenantId) return 0;
    const now = this.now();
    const mine = (await this.d.store.list(tenantId)).filter((g) => g.status === "active");
    if (!mine.length) return 0;
    const byKey = await this.catalog();
    const paid = new Set<string>();
    for (const i of await subs.items(subscriptionId)) {
      if (i.effectiveFrom > now || (i.effectiveTo !== null && i.effectiveTo <= now)) continue;
      paid.add(i.productKey);
      byKey.get(i.productKey)?.bundleOf.forEach((k) => paid.add(k));
    }
    let n = 0;
    for (const g of mine.filter((x) => paid.has(x.productKey))) {
      const why = `Sustituida por el pago (suscripción #${subscriptionId})`;
      const next = await this.d.store.update(g.id, { status: "superseded", closedReason: why }, { action: "superseded", actor: `${actor.type}:${actor.id}`, reason: why, at: now });
      if (!next) continue;
      n++;
      await this.trace(next, actor, "courtesy.superseded", `Concesión sin cargo de «${next.productName}» sustituida por el pago (suscripción #${subscriptionId})`);
    }
    return n;
  }

  /** Traza en la ficha de la empresa y en el historial de la plataforma (además de la propia tabla de eventos). */
  private async trace(g: CourtesyGrant, actor: CourtesyActor, action: string, text: string) {
    const author = `${actor.type}:${actor.id}`;
    const quiet = (what: string) => (e: unknown) => console.error(JSON.stringify({ ctx: "Courtesy", event: `${what}_failed`, grantId: g.id, error: e instanceof Error ? e.name : "error" }));
    await this.d.crm.log(g.companyId, text.slice(0, 1000), author).catch(quiet("timeline"));
    await this.d.audit?.(g.tenantId, actor, action, { grantId: g.id, product: g.productKey, endsAt: g.endsAt }).catch(quiet("audit"));
  }
}
