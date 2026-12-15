import type { Actor } from "../_core/tenantRegistry/service";
import type { TenantRegistryReader } from "../_core/tenantRegistry/store";
import { LICENSE_CLASSES, type InternalDesignation, type LicenseClass } from "./model";
import type { InternalTenantStore } from "./store";

export class InternalTenantError extends Error {
  constructor(public code: "not_found" | "invalid_input" | "invalid_state", message: string) {
    super(message);
    this.name = "InternalTenantError";
  }
}

export interface InternalTenantDeps {
  store: InternalTenantStore;
  tenants: Pick<TenantRegistryReader, "getTenant">;
  audit?: (tenantId: string, actor: Actor, action: string, details: Record<string, unknown>) => Promise<unknown>;
  now?: () => number;
}

const NOT_ELIGIBLE = new Set(["deleting", "deleted", "archived"]);

/**
 * Designación de empresas internas. Solo el plano de control la invoca (el API exige un superadministrador con sesión).
 * Idempotente y reversible: revocar no borra nada de la empresa; solo deja de tratarla como interna.
 */
export class InternalTenantService {
  constructor(private d: InternalTenantDeps) {}
  private now = () => (this.d.now ? this.d.now() : Date.now());

  async list(): Promise<InternalDesignation[]> {
    return this.d.store.list();
  }
  async get(tenantId: string) {
    return { designation: await this.d.store.get(tenantId), events: await this.d.store.events(tenantId) };
  }

  async designate(tenantId: string, input: { licenseClass?: LicenseClass; companyId?: number | null; reason: string }, actor: Actor): Promise<{ designation: InternalDesignation; changed: boolean }> {
    const licenseClass = input.licenseClass ?? "corporate_internal";
    if (!LICENSE_CLASSES.includes(licenseClass)) throw new InternalTenantError("invalid_input", "Clase de licencia no válida");
    const reason = input.reason.trim();
    if (reason.length < 5) throw new InternalTenantError("invalid_input", "Indica el motivo (mínimo 5 caracteres)");
    const tenant = await this.d.tenants.getTenant(tenantId);
    if (!tenant) throw new InternalTenantError("not_found", "La empresa no existe en el registro");
    if (NOT_ELIGIBLE.has(tenant.status)) throw new InternalTenantError("invalid_state", "La empresa está archivada o en baja");
    const made = await this.d.store.designate({ tenantId, licenseClass, companyId: input.companyId ?? null, reason, actor: `${actor.type}:${actor.id}`, at: this.now() });
    if (!made) return { designation: (await this.d.store.get(tenantId))!, changed: false };
    await this.d.audit?.(tenantId, actor, "internal_tenant.designated", { licenseClass, reason });
    return { designation: made, changed: true };
  }

  async linkCompany(tenantId: string, companyId: number | null, actor: Actor): Promise<InternalDesignation> {
    const d = await this.d.store.linkCompany(tenantId, companyId);
    if (!d) throw new InternalTenantError("invalid_state", "La empresa no figura como interna");
    await this.d.audit?.(tenantId, actor, "internal_tenant.company_linked", { companyId });
    return d;
  }

  async revoke(tenantId: string, reason: string, actor: Actor): Promise<{ designation: InternalDesignation }> {
    const r = reason.trim();
    if (r.length < 5) throw new InternalTenantError("invalid_input", "Indica el motivo (mínimo 5 caracteres)");
    const done = await this.d.store.revoke({ tenantId, reason: r, actor: `${actor.type}:${actor.id}`, at: this.now() });
    if (!done) throw new InternalTenantError("invalid_state", "La empresa no figura como interna");
    await this.d.audit?.(tenantId, actor, "internal_tenant.revoked", { reason: r });
    return { designation: done };
  }
}
