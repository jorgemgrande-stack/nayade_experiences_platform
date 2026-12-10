/**
 * De dónde sale cada acceso de una empresa: incluido en el plan, comprado, concedido sin cargo, activado por el equipo
 * o prueba. Solo LEE y solo explica: quién tiene acceso lo siguen decidiendo las licencias (`decide`), las concesiones
 * (`mergeCapabilities`) y los módulos, con las mismas reglas que aplica la empresa.
 */
import type { QuoteCatalogProduct } from "../catalog/quote";
import { CAPABILITIES } from "../catalog/capabilities";
import { decide, type CapabilityGrant } from "../_core/capabilities/model";
import { courtesyState, isCourtesySource, type CourtesyGrant } from "../_core/courtesy/model";
import type { Entitlement } from "../_core/modules/entitlements";
import type { ModuleManifest } from "../_core/modules/contract";
import type { TenantModuleEntry } from "../_core/modules/catalog";
import { LIMIT_METRICS } from "../_core/limits/store";
import { capabilitiesOf } from "./service";

export type AccessOrigin = "base" | "plan" | "purchased" | "courtesy" | "team" | "trial" | "other";

export interface OriginSubscription {
  id: number;
  reference: string | null;
  status: "trialing" | "active" | "canceled";
  /** Partidas vigentes (con condiciones personalizadas, también las del acuerdo en vigor). */
  lines: Array<{ productKey: string; quantity: number }>;
}

export interface AccessOriginsInput {
  manifests: readonly ModuleManifest[];
  entitlements: readonly Entitlement[];
  /** Licencias efectivas: contratadas más concedidas. */
  grants: readonly CapabilityGrant[];
  courtesy: readonly CourtesyGrant[];
  subscriptions: readonly OriginSubscription[];
  catalog: Map<string, QuoteCatalogProduct>;
  now: number;
}

export interface AccessPlan {
  key: string;
  name: string;
  origin: AccessOrigin;
  reference: string | null;
  validUntil: number | null;
}
export interface AccessExtension {
  key: string;
  name: string;
  quantity: number;
  origin: AccessOrigin;
  status: "active" | "pending_setup";
  reference: string | null;
  validUntil: number | null;
}
export interface AccessOrigins {
  plans: AccessPlan[];
  /** Módulo → orígenes de su acceso vigente (vacío = sin acceso). */
  modules: Record<string, AccessOrigin[]>;
  extensions: AccessExtension[];
  /** Cuotas cuyo límite incluye una concesión sin cargo vigente. */
  courtesyLimits: string[];
  /** Módulo → producto del catálogo con el que se asigna (para abrir «Asignar» con él elegido). */
  products: Record<string, string>;
}

/** ¿La licencia da acceso hoy (aunque sea de solo lectura)? La misma regla que usa el acceso a módulos. */
const allows = (g: CapabilityGrant, now: number) => decide([{ ...g, siteId: "" }], g.capabilityId, { write: false, now }).allowed;

/**
 * Módulos con el acceso que concede una capacidad (contratada o concedida), como hace la empresa: sin licencia de módulo
 * vigente, la capacidad del módulo lo habilita. `viaCapability` distingue esas filas: no hay licencia de módulo que
 * suspender o retirar.
 */
export function withCapabilityModules(
  entries: TenantModuleEntry[],
  manifests: readonly ModuleManifest[],
  grants: readonly CapabilityGrant[],
  now: number,
): Array<TenantModuleEntry & { viaCapability?: boolean }> {
  return entries.map((e) => {
    if (e.state === "included" || e.state === "active") return e;
    const capability = manifests.find((m) => m.id === e.id)?.capability;
    const mine = capability ? grants.filter((g) => g.capabilityId === capability && allows(g, now)) : [];
    if (!mine.length) return e;
    const until = mine.some((g) => g.validUntil === null) ? null : Math.max(...mine.map((g) => g.validUntil!));
    return { ...e, state: "active" as const, validUntil: until === null ? null : new Date(until).toISOString(), viaCapability: true };
  });
}

const capabilityName = new Map(CAPABILITIES.map((c) => [c.id, c.name]));

export function accessOrigins(i: AccessOriginsInput): AccessOrigins {
  const { catalog, now } = i;
  const live = i.subscriptions.filter((s) => s.status !== "canceled");
  const free = i.courtesy.filter((c) => courtesyState(c, now) === "active");
  const isPlan = (key: string) => catalog.get(key)?.family === "core_plan";
  const planCapabilities = new Map(live.map((s) => [s.id, new Set(s.lines.filter((l) => isPlan(l.productKey)).flatMap((l) => Array.from(capabilitiesOf(catalog.get(l.productKey), catalog))))]));

  const originOf = (source: string, capabilityId: string | null): AccessOrigin => {
    if (isCourtesySource(source)) return "courtesy";
    if (source.startsWith("trial:")) return "trial";
    if (source.startsWith("subscription:")) {
      const id = Number(source.slice("subscription:".length));
      if (live.find((s) => s.id === id)?.status === "trialing") return "trial";
      return capabilityId && planCapabilities.get(id)?.has(capabilityId) ? "plan" : "purchased";
    }
    if (source === "operator" || source === "crm") return "team";
    return "other";
  };

  const plans: AccessPlan[] = [];
  for (const s of live) {
    for (const l of s.lines.filter((x) => isPlan(x.productKey))) {
      if (plans.some((p) => p.key === l.productKey && p.reference === s.reference)) continue;
      plans.push({ key: l.productKey, name: catalog.get(l.productKey)!.name, origin: s.status === "trialing" ? "trial" : "purchased", reference: s.reference, validUntil: null });
    }
  }
  for (const c of free.filter((x) => x.family === "core_plan")) plans.push({ key: c.productKey, name: c.productName, origin: "courtesy", reference: null, validUntil: c.endsAt });

  const modules: Record<string, AccessOrigin[]> = {};
  for (const m of i.manifests) {
    const found = new Set<AccessOrigin>();
    if (m.includedInBase) found.add("base");
    else {
      const e = i.entitlements.find((x) => x.moduleId === m.id);
      if (e && e.status === "active" && (!e.validUntil || e.validUntil.getTime() > now)) found.add(originOf(e.source, m.capability ?? null));
      if (m.capability) for (const g of i.grants) if (g.capabilityId === m.capability && allows(g, now)) found.add(originOf(g.source, g.capabilityId));
    }
    modules[m.id] = Array.from(found);
  }

  const extensions: AccessExtension[] = [];
  const covered = new Set<string>();
  const pending = (capabilities: Set<string>, source: string) => i.grants.some((g) => g.source === source && capabilities.has(g.capabilityId) && g.status === "pending_setup");
  for (const s of live) {
    for (const l of s.lines.filter((x) => !isPlan(x.productKey))) {
      if (extensions.some((x) => x.key === l.productKey && x.reference === s.reference)) continue;
      const p = catalog.get(l.productKey);
      const caps = capabilitiesOf(p, catalog);
      caps.forEach((c) => covered.add(c));
      extensions.push({ key: l.productKey, name: p?.name ?? l.productKey, quantity: l.quantity, origin: s.status === "trialing" ? "trial" : "purchased", status: pending(caps, `subscription:${s.id}`) ? "pending_setup" : "active", reference: s.reference, validUntil: null });
    }
  }
  for (const c of free.filter((x) => x.family !== "core_plan")) {
    c.capabilities.forEach((x) => covered.add(x));
    extensions.push({ key: c.productKey, name: c.productName, quantity: c.quantity, origin: "courtesy", status: c.setupPending ? "pending_setup" : "active", reference: null, validUntil: c.endsAt });
  }
  // Activado por el equipo fuera de cualquier plan o compra: módulos con licencia propia y capacidades sueltas
  const inPlan = new Set<string>(Array.from(planCapabilities.values()).flatMap((x) => Array.from(x)));
  free.filter((x) => x.family === "core_plan").forEach((x) => x.capabilities.forEach((c) => inPlan.add(c)));
  for (const m of i.manifests.filter((x) => !x.includedInBase)) {
    const e = i.entitlements.find((x) => x.moduleId === m.id);
    if (!e || e.status !== "active" || (e.validUntil && e.validUntil.getTime() <= now)) continue;
    if (m.capability && (covered.has(m.capability) || inPlan.has(m.capability))) continue;
    if (m.capability) covered.add(m.capability);
    extensions.push({ key: m.id, name: m.name, quantity: 1, origin: originOf(e.source, m.capability ?? null), status: "active", reference: null, validUntil: e.validUntil ? e.validUntil.getTime() : null });
  }
  for (const g of i.grants) {
    if (g.source !== "operator" || !allows(g, now) || covered.has(g.capabilityId) || inPlan.has(g.capabilityId)) continue;
    covered.add(g.capabilityId);
    extensions.push({ key: g.capabilityId, name: capabilityName.get(g.capabilityId) ?? g.capabilityId, quantity: 1, origin: "team", status: g.status === "pending_setup" ? "pending_setup" : "active", reference: null, validUntil: g.validUntil });
  }

  // Además de los límites propios de la concesión, las cuotas que trae el producto concedido (p. ej. el espacio de Academy)
  const ownQuotas = (key: string) =>
    [key, ...(catalog.get(key)?.bundleOf ?? [])].flatMap((k) => (catalog.get(k)?.quotas ?? []).filter((q) => !(LIMIT_METRICS as readonly string[]).includes(q.metric) && q.included !== 0).map((q) => q.metric));
  const courtesyLimits = Array.from(new Set(free.flatMap((c) => [...c.limits.map((l) => l.metric as string), ...ownQuotas(c.productKey)])));

  const products: Record<string, string> = {};
  for (const m of i.manifests) {
    if (m.includedInBase || !m.capability) continue;
    const candidates = Array.from(catalog.values()).filter((p) => ["connect", "net_module", "net_bundle"].includes(p.family) && capabilitiesOf(p, catalog).has(m.capability!));
    // De un módulo Net se vende el producto completo (hereda las funciones de sus partes); del resto, el que la trae
    const found = candidates.find((p) => p.family === "net_bundle") ?? candidates.find((p) => p.capabilities.includes(m.capability!));
    if (found) products[m.id] = found.key;
  }

  return { plans, modules, extensions, courtesyLimits, products };
}
