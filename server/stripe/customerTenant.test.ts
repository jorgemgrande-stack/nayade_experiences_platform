/**
 * `tenant_id` del Customer de Stripe hacia delante (decisión 01/12, P1 bis): al activar la plataforma de una empresa
 * que ya tiene Customer sin tenant (creado por un servicio externo o un cargo), se completa; nunca se cambia uno ya
 * anotado ni se toma el de otro Customer (clave única). Sin relleno de datos existentes. Datos sintéticos.
 */
import { describe, it, expect } from "vitest";
import type { ProvisioningService } from "../_core/provisioning/service";
import { attachCustomerTenant, createContractActivation } from "../crm/activation";
import type { Company, Contact, Contract } from "../crm/types";
import { MemoryStripeStore } from "./store";

const now = Date.UTC(2026, 11, 1, 12);

describe("MemoryStripeStore.attachCustomerTenant", () => {
  it("completa el tenant vacío una vez; no toca otro tenant ni roba el de otro Customer; sin Customer no hace nada", async () => {
    const store = new MemoryStripeStore("test");
    await store.linkCustomer({ companyId: 1, tenantId: null, stripeCustomerId: "cus_ext_1", now });
    await store.linkCustomer({ companyId: 2, tenantId: "t-dos", stripeCustomerId: "cus_saas_2", now });
    await store.linkCustomer({ companyId: 3, tenantId: null, stripeCustomerId: "cus_ext_3", now });

    expect(await store.attachCustomerTenant(1, "t-uno", now)).toBe("attached");
    expect(await store.customerByCompany(1)).toEqual({ companyId: 1, tenantId: "t-uno", stripeCustomerId: "cus_ext_1" });
    expect(await store.attachCustomerTenant(1, "t-uno", now)).toBe("already");
    expect(await store.attachCustomerTenant(1, "t-otro", now)).toBe("other_tenant");
    expect((await store.customerByCompany(1))?.tenantId).toBe("t-uno");
    // El tenant de la empresa 2 ya tiene Customer: la 3 no se lo lleva y sigue sin tenant
    expect(await store.attachCustomerTenant(3, "t-dos", now)).toBe("taken");
    expect((await store.customerByCompany(3))?.tenantId).toBeNull();
    expect(await store.attachCustomerTenant(99, "t-nadie", now)).toBe("no_customer");
  });

  it("el Customer del otro modo (pruebas/live) no se ve ni se toca, pero su tenant sigue ocupado", async () => {
    const test = new MemoryStripeStore("test");
    const live = test.withMode("live");
    await live.linkCustomer({ companyId: 5, tenantId: null, stripeCustomerId: "cus_live_5", now });
    await live.linkCustomer({ companyId: 6, tenantId: "t-seis", stripeCustomerId: "cus_live_6", now });
    await test.linkCustomer({ companyId: 7, tenantId: null, stripeCustomerId: "cus_test_7", now });
    expect(await test.attachCustomerTenant(5, "t-cinco", now)).toBe("no_customer");
    expect((await live.customerByCompany(5))?.tenantId).toBeNull();
    expect(await test.attachCustomerTenant(7, "t-seis", now)).toBe("taken");
  });
});

describe("activación de la plataforma: enlace Customer y tenant", () => {
  const company = (id: number, name: string): Company => ({ id, name, tenantId: null } as unknown as Company);
  const contact: Contact = { id: 1, companyId: 1, name: "Rep", email: "rep@sintetica.example", isPrimary: true, status: "active" } as unknown as Contact;
  const contract: Contract = { id: 1, companyId: 1, planId: null, modules: [] } as unknown as Contract;
  const provisioning = { run: async () => ({ status: "completed", adminInviteToken: null, domain: null }) } as unknown as ProvisioningService;

  it("al activar, el Customer sin tenant queda enlazado; el ya anotado no cambia; sin almacén no pasa nada", async () => {
    const store = new MemoryStripeStore("test");
    await store.linkCustomer({ companyId: 1, tenantId: null, stripeCustomerId: "cus_ext_1", now });
    await store.linkCustomer({ companyId: 2, tenantId: "t-previo", stripeCustomerId: "cus_2", now });
    const port = createContractActivation({ provisioning, platformDomain: "elephant.test", actor: { type: "operator", id: "test" }, stripeCustomers: () => store });
    const a = await port.activate({ contract, company: company(1, "Mixta Externo Primero SL"), contact });
    expect(a.tenantId).toBe("mixta-externo-primero-sl");
    expect((await store.customerByCompany(1))?.tenantId).toBe("mixta-externo-primero-sl");
    await port.activate({ contract, company: company(2, "Otra SL"), contact });
    expect((await store.customerByCompany(2))?.tenantId).toBe("t-previo");
    // Sin Customer: el alta sigue igual
    await expect(port.activate({ contract, company: company(3, "Sin Customer SL"), contact })).resolves.toEqual({ tenantId: "sin-customer-sl" });
    const sinAlmacen = createContractActivation({ provisioning, platformDomain: "elephant.test", actor: { type: "operator", id: "test" } });
    await expect(sinAlmacen.activate({ contract, company: company(4, "Cuarta SL"), contact })).resolves.toEqual({ tenantId: "cuarta-sl" });
  });

  it("un fallo del almacén no rompe el alta", async () => {
    const roto = { attachCustomerTenant: async () => { throw new Error("sin conexión"); } };
    expect(await attachCustomerTenant(roto, 1, "t")).toBe("failed");
    expect(await attachCustomerTenant(undefined, 1, "t")).toBe("skipped");
    const port = createContractActivation({ provisioning, platformDomain: "elephant.test", actor: { type: "operator", id: "test" }, stripeCustomers: () => roto });
    await expect(port.activate({ contract, company: company(1, "Resiste SL"), contact })).resolves.toEqual({ tenantId: "resiste-sl" });
  });
});
