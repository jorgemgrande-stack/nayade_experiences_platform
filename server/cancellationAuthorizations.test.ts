import { describe, expect, it, vi } from "vitest";
import { CrmService } from "./crm/service";
import { MemoryCrmStore } from "./crm/store";
import { decideCancellation, listCancellationRequests, type CancellationAuthorizationDeps } from "./commerce/cancellationAuthorizations";
import { receiveManagementRequest } from "./commerce/subscriptionRequests";

async function setup(cancel: CancellationAuthorizationDeps["cancel"] = vi.fn(async () => ({ cancelAt: Date.UTC(2027, 0, 13), periodEnd: null }))) {
  const store = new MemoryCrmStore();
  const crm = new CrmService({ store });
  const company = await crm.createCompany({ name: "Empresa Ejemplo SL" }, "prueba");
  await store.update("companies", company.id, { tenantId: "t-ejemplo" });
  const alerts: unknown[] = [];
  const ask = (kind: "cancel" | "plan_change", message?: string) =>
    receiveManagementRequest({ enabled: () => true, crm, store, onCancelRequest: async (x) => void alerts.push(x) }, "t-ejemplo", { kind, message, requester: { name: "Persona Admin", email: "admin@ejemplo.test" } });
  return { d: { crm, store, cancel } as CancellationAuthorizationDeps, ask, alerts, cancel };
}

describe("bajas por autorizar", () => {
  it("solo las bajas entran en la cola, con un aviso por solicitud nueva", async () => {
    const x = await setup();
    await x.ask("plan_change");
    await x.ask("cancel", "Cerramos el negocio");
    await x.ask("cancel");
    const list = await listCancellationRequests(x.d);
    expect(list.pending).toBe(1);
    expect(list.requests).toHaveLength(1);
    expect(list.requests[0]).toMatchObject({ status: "received", companyName: "Empresa Ejemplo SL", tenantId: "t-ejemplo" });
    expect(list.requests[0].detail).toContain("Cerramos el negocio");
    expect(x.alerts).toHaveLength(1);
  });

  it("autorizar programa la baja una vez y la cierra; no se puede decidir dos veces", async () => {
    const x = await setup();
    const { request } = await x.ask("cancel");
    const id = Number(request.reference.slice(3));
    expect(await decideCancellation(x.d, id, { action: "authorize" }, "user:1")).toMatchObject({ status: "completed" });
    expect(x.cancel).toHaveBeenCalledTimes(1);
    expect(x.cancel).toHaveBeenCalledWith("t-ejemplo", "", expect.objectContaining({ actor: "user:1" }));
    await expect(decideCancellation(x.d, id, { action: "authorize" }, "user:1")).rejects.toMatchObject({ code: "invalid_state" });
  });

  it("si el sistema de cobros la rechaza sigue pendiente y se puede tramitar a mano; rechazar exige motivo", async () => {
    const x = await setup(vi.fn(async () => Promise.reject(new Error("sin suscripción"))));
    const { request } = await x.ask("cancel");
    const id = Number(request.reference.slice(3));
    await expect(decideCancellation(x.d, id, { action: "authorize" }, "user:1")).rejects.toThrow("sin suscripción");
    expect((await listCancellationRequests(x.d)).pending).toBe(1);
    await expect(decideCancellation(x.d, id, { action: "reject" }, "user:1")).rejects.toMatchObject({ code: "note_required" });
    expect(await decideCancellation(x.d, id, { action: "manual", note: "Gestionada en la factura manual" }, "user:1")).toMatchObject({ status: "completed" });
  });

  it("rechazada: queda cerrada sin tocar el sistema de cobros", async () => {
    const x = await setup();
    const { request } = await x.ask("cancel");
    expect(await decideCancellation(x.d, Number(request.reference.slice(3)), { action: "reject", note: "Sigue con nosotros" }, "user:1")).toMatchObject({ status: "closed" });
    expect(x.cancel).not.toHaveBeenCalled();
  });
});
